import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import {
  SESSION_COOKIE,
  FixedWindowLimiter,
  authFrom,
  authRateLimit,
  createSession,
  parseCookies,
  requireAuth,
  revokeSession,
  sessionCookieOptions,
} from './auth';
import { openDatabase } from './db';
import { ApiError, errorPayload, isUniqueConstraint } from './errors';
import { log } from './logger';
import { DUMMY_PASSWORD_HASH, hashPassword, toPublicUser, verifyPassword } from './security';
import type {
  BoardDto,
  BoardRow,
  BoardWithCountsRow,
  TaskDto,
  TaskRow,
  UserRow,
} from './types';
import {
  boardCreateSchema,
  boardUpdateSchema,
  loginSchema,
  parseInput,
  registerSchema,
  taskCreateSchema,
  taskQuerySchema,
  taskUpdateSchema,
} from './validation';

export interface AppOptions {
  dbPath: string;
  webDist?: string;
  authRateLimit?: { max: number; windowMs: number };
  logRequests?: boolean;
  cookieSecure?: boolean;
  allowedOrigins?: string[];
  trustProxy?: boolean;
}

export interface CreatedApp {
  app: Express;
  db: Database.Database;
}

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<void>;

function asyncRoute(handler: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res, next).catch(next);
  };
}

const BOARD_SELECT = `
  SELECT b.id, b.owner_id, b.name, b.description, b.created_at, b.updated_at,
    (SELECT count(*) FROM tasks t WHERE t.board_id = b.id) AS task_count,
    (SELECT count(*) FROM tasks t WHERE t.board_id = b.id AND t.status = 'todo') AS todo_count,
    (SELECT count(*) FROM tasks t WHERE t.board_id = b.id AND t.status = 'doing') AS doing_count,
    (SELECT count(*) FROM tasks t WHERE t.board_id = b.id AND t.status = 'done') AS done_count
  FROM boards b
`;

function mapBoard(row: BoardWithCountsRow): BoardDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    taskCount: Number(row.task_count),
    counts: {
      todo: Number(row.todo_count),
      doing: Number(row.doing_count),
      done: Number(row.done_count),
    },
  };
}

function mapTask(row: TaskRow): TaskDto {
  return {
    id: row.id,
    boardId: row.board_id,
    title: row.title,
    notes: row.notes,
    status: row.status,
    priority: row.priority,
    assignee: row.assignee,
    dueDate: row.due_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getOwnedBoard(db: Database.Database, userId: string, boardId: string): BoardWithCountsRow {
  const row = db
    .prepare(`${BOARD_SELECT} WHERE b.id = ? AND b.owner_id = ?`)
    .get(boardId, userId) as BoardWithCountsRow | undefined;
  if (!row) {
    throw new ApiError(404, 'board_not_found', 'Board not found.');
  }
  return row;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function encodeTaskCursor(row: TaskRow): string {
  return Buffer.from(JSON.stringify([row.created_at, row.id]), 'utf8').toString('base64url');
}

function decodeTaskCursor(value: string): { createdAt: string; id: string } {
  try {
    const decoded = Buffer.from(value, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string' &&
      parsed[0].length > 0 &&
      parsed[0].length <= 64 &&
      parsed[1].length > 0 &&
      parsed[1].length <= 128
    ) {
      return { createdAt: parsed[0], id: parsed[1] };
    }
  } catch {
    // Fall through to the error below.
  }
  throw new ApiError(400, 'invalid_cursor', 'Cursor is not valid.');
}

function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function createApp(options: AppOptions): CreatedApp {
  const db = openDatabase(options.dbPath);
  const app = express();
  app.disable('x-powered-by');
  if (options.trustProxy) {
    // Trust exactly one reverse-proxy hop. req.ip then uses the rightmost
    // X-Forwarded-For address and req.protocol uses X-Forwarded-Proto.
    app.set('trust proxy', 1);
  }

  const logRequests = options.logRequests !== false;
  const cookieSecure = options.cookieSecure === true;
  const allowedOrigins = (options.allowedOrigins ?? [])
    .map((origin) => normalizeOrigin(origin))
    .filter((origin): origin is string => origin !== null);
  const limiter = new FixedWindowLimiter(
    options.authRateLimit?.max ?? 20,
    options.authRateLimit?.windowMs ?? 15 * 60 * 1000,
  );

  app.use((req, res, next) => {
    const requestId = randomUUID().replace(/-/g, '').slice(0, 16);
    // Capture the full path before mounted routers strip their prefix from req.url.
    const requestPath = req.originalUrl.split('?')[0];
    res.locals.requestId = requestId;
    res.setHeader('X-Request-ID', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
    if (cookieSecure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    );
    if (requestPath.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      if (!logRequests) {
        return;
      }
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      log('info', 'request', {
        requestId,
        method: req.method,
        path: requestPath,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        ip: req.ip,
      });
    });
    next();
  });

  app.use((req, res, next) => {
    if (!req.path.startsWith('/api') || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      next();
      return;
    }
    const origin = req.headers.origin;
    if (!origin) {
      next();
      return;
    }
    const host = req.get('host');
    const ownOrigin = host ? normalizeOrigin(`${req.protocol}://${host}`) : null;
    const normalizedOrigin = normalizeOrigin(origin);
    if (
      normalizedOrigin !== null &&
      (normalizedOrigin === ownOrigin || allowedOrigins.includes(normalizedOrigin))
    ) {
      next();
      return;
    }
    next(new ApiError(403, 'csrf_failed', 'Cross-origin request blocked.'));
  });

  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok' });
  });

  app.post(
    '/api/auth/register',
    authRateLimit(limiter),
    asyncRoute(async (req, res) => {
      const input = parseInput(registerSchema, req.body);
      const passwordHash = await hashPassword(input.password);
      const userId = randomUUID();
      const boardId = randomUUID();
      const now = new Date().toISOString();

      let session: { token: string; expiresAt: string };
      try {
        session = db.transaction(() => {
          db.prepare(
            'INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)',
          ).run(userId, input.email, input.name, passwordHash, now);
          db.prepare(
            'INSERT INTO boards (id, owner_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          ).run(
            boardId,
            userId,
            'My tasks',
            'First board. Rename it or create another.',
            now,
            now,
          );
          return createSession(db, userId);
        })();
      } catch (error) {
        if (isUniqueConstraint(error)) {
          throw new ApiError(409, 'email_taken', 'An account with this email already exists.');
        }
        throw error;
      }

      res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions(cookieSecure));
      res.status(201).json({
        user: { id: userId, email: input.email, name: input.name, createdAt: now },
      });
    }),
  );

  app.post(
    '/api/auth/login',
    authRateLimit(limiter),
    asyncRoute(async (req, res) => {
      const input = parseInput(loginSchema, req.body);
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(input.email) as
        | UserRow
        | undefined;
      const passwordOk = await verifyPassword(
        input.password,
        user?.password_hash ?? DUMMY_PASSWORD_HASH,
      );
      if (!user || !passwordOk) {
        throw new ApiError(401, 'invalid_credentials', 'Email or password is incorrect.');
      }
      const session = createSession(db, user.id);
      res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions(cookieSecure));
      res.json({ user: toPublicUser(user) });
    }),
  );

  app.post('/api/auth/logout', (req, res) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) {
      revokeSession(db, token);
    }
    res.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: cookieSecure,
      path: '/',
    });
    res.status(204).end();
  });

  app.get('/api/auth/me', requireAuth(db), (_req, res) => {
    res.json({ user: authFrom(res).user });
  });

  const boardsRouter = express.Router();
  boardsRouter.use(requireAuth(db));

  boardsRouter.get('/', (_req, res) => {
    const auth = authFrom(res);
    const rows = db
      .prepare(`${BOARD_SELECT} WHERE b.owner_id = ? ORDER BY b.created_at ASC, b.id ASC`)
      .all(auth.user.id) as BoardWithCountsRow[];
    res.json({ boards: rows.map(mapBoard) });
  });

  boardsRouter.post('/', (req, res) => {
    const auth = authFrom(res);
    const input = parseInput(boardCreateSchema, req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO boards (id, owner_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, auth.user.id, input.name, input.description, now, now);
    res.status(201).location(`/api/boards/${id}`).json({
      id,
      name: input.name,
      description: input.description,
      createdAt: now,
      updatedAt: now,
      taskCount: 0,
      counts: { todo: 0, doing: 0, done: 0 },
    });
  });

  boardsRouter.get('/:boardId', (req, res) => {
    const auth = authFrom(res);
    const row = getOwnedBoard(db, auth.user.id, String(req.params.boardId));
    res.json(mapBoard(row));
  });

  boardsRouter.patch('/:boardId', (req, res) => {
    const auth = authFrom(res);
    const boardId = String(req.params.boardId);
    getOwnedBoard(db, auth.user.id, boardId);
    const input = parseInput(boardUpdateSchema, req.body);
    const sets: string[] = [];
    const params: unknown[] = [];
    if (input.name !== undefined) {
      sets.push('name = ?');
      params.push(input.name);
    }
    if (input.description !== undefined) {
      sets.push('description = ?');
      params.push(input.description);
    }
    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), boardId);
    db.prepare(`UPDATE boards SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    const updated = getOwnedBoard(db, auth.user.id, boardId);
    res.json(mapBoard(updated));
  });

  boardsRouter.delete('/:boardId', (req, res) => {
    const auth = authFrom(res);
    const result = db
      .prepare('DELETE FROM boards WHERE id = ? AND owner_id = ?')
      .run(String(req.params.boardId), auth.user.id);
    if (result.changes === 0) {
      throw new ApiError(404, 'board_not_found', 'Board not found.');
    }
    res.status(204).end();
  });

  boardsRouter.get('/:boardId/tasks', (req, res) => {
    const auth = authFrom(res);
    const board = getOwnedBoard(db, auth.user.id, String(req.params.boardId));
    const query = parseInput(taskQuerySchema, { ...req.query });
    let sql = 'SELECT * FROM tasks WHERE board_id = ?';
    const params: unknown[] = [board.id];
    if (query.status !== undefined) {
      sql += ' AND status = ?';
      params.push(query.status);
    }
    if (query.priority !== undefined) {
      sql += ' AND priority = ?';
      params.push(query.priority);
    }
    if (query.q) {
      const like = `%${escapeLike(query.q)}%`;
      sql += " AND (title LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\' OR assignee LIKE ? ESCAPE '\\')";
      params.push(like, like, like);
    }
    if (query.cursor) {
      const cursor = decodeTaskCursor(query.cursor);
      sql += ' AND (created_at < ? OR (created_at = ? AND id < ?))';
      params.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }
    const limit = query.limit ?? 50;
    sql += ' ORDER BY created_at DESC, id DESC LIMIT ?';
    params.push(limit + 1);
    const rows = db.prepare(sql).all(...params) as TaskRow[];
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    res.json({
      tasks: page.map(mapTask),
      hasMore,
      nextCursor: hasMore && last ? encodeTaskCursor(last) : null,
    });
  });

  boardsRouter.post('/:boardId/tasks', (req, res) => {
    const auth = authFrom(res);
    const board = getOwnedBoard(db, auth.user.id, String(req.params.boardId));
    const input = parseInput(taskCreateSchema, req.body);
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `
      INSERT INTO tasks (id, board_id, title, notes, status, priority, assignee, due_date, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
    ).run(
      id,
      board.id,
      input.title,
      input.notes,
      input.status,
      input.priority,
      input.assignee,
      input.dueDate,
      now,
      now,
    );
    const task: TaskDto = {
      id,
      boardId: board.id,
      title: input.title,
      notes: input.notes,
      status: input.status,
      priority: input.priority,
      assignee: input.assignee,
      dueDate: input.dueDate,
      createdAt: now,
      updatedAt: now,
    };
    res.status(201).location(`/api/tasks/${id}`).json(task);
  });

  const tasksRouter = express.Router();
  tasksRouter.use(requireAuth(db));

  tasksRouter.patch('/:taskId', (req, res) => {
    const auth = authFrom(res);
    const taskId = String(req.params.taskId);
    const existing = db
      .prepare(
        `
        SELECT t.* FROM tasks t
        JOIN boards b ON b.id = t.board_id
        WHERE t.id = ? AND b.owner_id = ?
        `,
      )
      .get(taskId, auth.user.id) as TaskRow | undefined;
    if (!existing) {
      throw new ApiError(404, 'task_not_found', 'Task not found.');
    }
    const input = parseInput(taskUpdateSchema, req.body);
    const sets: string[] = [];
    const params: unknown[] = [];
    if (input.title !== undefined) {
      sets.push('title = ?');
      params.push(input.title);
    }
    if (input.notes !== undefined) {
      sets.push('notes = ?');
      params.push(input.notes);
    }
    if (input.status !== undefined) {
      sets.push('status = ?');
      params.push(input.status);
    }
    if (input.priority !== undefined) {
      sets.push('priority = ?');
      params.push(input.priority);
    }
    if (input.assignee !== undefined) {
      sets.push('assignee = ?');
      params.push(input.assignee);
    }
    if (input.dueDate !== undefined) {
      sets.push('due_date = ?');
      params.push(input.dueDate);
    }
    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), taskId);
    db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    const updated = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as TaskRow;
    res.json(mapTask(updated));
  });

  tasksRouter.delete('/:taskId', (req, res) => {
    const auth = authFrom(res);
    const result = db
      .prepare(
        `
        DELETE FROM tasks
        WHERE id = ? AND board_id IN (SELECT id FROM boards WHERE owner_id = ?)
        `,
      )
      .run(String(req.params.taskId), auth.user.id);
    if (result.changes === 0) {
      throw new ApiError(404, 'task_not_found', 'Task not found.');
    }
    res.status(204).end();
  });

  app.use('/api/boards', boardsRouter);
  app.use('/api/tasks', tasksRouter);

  app.use('/api', (_req, _res, next) => {
    next(new ApiError(404, 'not_found', 'Resource not found.'));
  });

  const webDist = options.webDist ? path.resolve(options.webDist) : undefined;
  const indexHtml = webDist ? path.join(webDist, 'index.html') : undefined;
  const hasWebBuild = Boolean(webDist && indexHtml && fs.existsSync(indexHtml));
  if (webDist && hasWebBuild) {
    app.use(express.static(webDist));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(indexHtml as string);
    });
  }

  app.use((_req, _res, next) => {
    next(new ApiError(404, 'not_found', 'Resource not found.'));
  });

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const requestId = (res.locals.requestId as string | undefined) ?? 'unknown';
    if (error instanceof ApiError) {
      if (error.headers) {
        for (const [key, value] of Object.entries(error.headers)) {
          res.setHeader(key, value);
        }
      }
      res
        .status(error.status)
        .json(errorPayload(requestId, error.code, error.message, error.details));
      return;
    }
    if (error instanceof URIError) {
      res
        .status(400)
        .json(errorPayload(requestId, 'invalid_request', 'Malformed request path or query string.'));
      return;
    }
    const typed = error as { type?: string };
    if (typed && typed.type === 'entity.parse.failed') {
      res.status(400).json(errorPayload(requestId, 'invalid_json', 'Request body must be valid JSON.'));
      return;
    }
    if (typed && typed.type === 'entity.too.large') {
      res
        .status(413)
        .json(errorPayload(requestId, 'payload_too_large', 'Request body must be at most 64 KB.'));
      return;
    }
    log('error', 'unhandled_error', {
      requestId,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    res
      .status(500)
      .json(errorPayload(requestId, 'internal_error', 'An unexpected error occurred.'));
  });

  return { app, db };
}

export type { BoardRow };
