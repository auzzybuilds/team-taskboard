import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { NextFunction, Request, Response } from 'express';
import { ApiError } from './errors';
import { generateSessionToken, hashToken, toPublicUser } from './security';
import type { PublicUser, UserRow } from './types';

export const SESSION_COOKIE = 'taskdeck_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface AuthContext {
  user: PublicUser;
  sessionId: string;
}

interface SessionUserRow {
  session_id: string;
  expires_at: string;
  id: string;
  email: string;
  name: string;
  created_at: string;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) {
    return cookies;
  }
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) {
      continue;
    }
    const name = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();
    if (!name) {
      continue;
    }
    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }
  return cookies;
}

export function findAuth(db: Database.Database, req: Request): AuthContext | null {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) {
    return null;
  }
  const row = db
    .prepare(
      `
      SELECT s.id AS session_id, s.expires_at, u.id, u.email, u.name, u.created_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
      `,
    )
    .get(hashToken(token)) as SessionUserRow | undefined;
  if (!row) {
    return null;
  }
  if (row.expires_at <= new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }
  return {
    user: toPublicUser(row as Pick<UserRow, 'id' | 'email' | 'name' | 'created_at'>),
    sessionId: row.session_id,
  };
}

export function requireAuth(db: Database.Database) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const auth = findAuth(db, req);
    if (!auth) {
      next(new ApiError(401, 'unauthorized', 'Sign in to continue.'));
      return;
    }
    res.locals.auth = auth;
    next();
  };
}

export function authFrom(res: Response): AuthContext {
  return res.locals.auth as AuthContext;
}

export function createSession(db: Database.Database, userId: string): { token: string; expiresAt: string } {
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
  const token = generateSessionToken();
  db.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(randomUUID(), userId, hashToken(token), expiresAt, nowIso);
  return { token, expiresAt };
}

export function revokeSession(db: Database.Database, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function sessionCookieOptions(cookieSecure: boolean): {
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure,
    path: '/',
    maxAge: SESSION_TTL_MS,
  };
}

export class FixedWindowLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  check(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const now = Date.now();
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      if (this.hits.size >= 10_000) {
        // Insertion order is also expiry order because every bucket uses the
        // same window. Drop expired entries from the front, then evict the
        // oldest active key so the map stays bounded under distinct-IP spray.
        for (const [existingKey, existing] of this.hits) {
          if (existing.resetAt > now) {
            break;
          }
          this.hits.delete(existingKey);
        }
        if (this.hits.size >= 10_000) {
          const oldestKey = this.hits.keys().next().value;
          if (oldestKey !== undefined) {
            this.hits.delete(oldestKey);
          }
        }
      }
      entry = { count: 1, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (entry.count >= this.max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    }
    entry.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

export function authRateLimit(limiter: FixedWindowLimiter) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const result = limiter.check(key);
    if (!result.allowed) {
      next(
        new ApiError(429, 'rate_limited', 'Too many sign-in attempts. Try again later.', undefined, {
          'Retry-After': String(result.retryAfterSeconds),
        }),
      );
      return;
    }
    next();
  };
}
