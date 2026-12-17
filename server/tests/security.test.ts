import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { FixedWindowLimiter } from '../src/auth';
import { log } from '../src/logger';
import { expectError, makeAgent, makeApp, registerUser } from './helpers';

let dbToClose: Database.Database | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  dbToClose?.close();
  dbToClose = undefined;
});

function setup(overrides: Parameters<typeof makeApp>[0] = {}) {
  const { app, db } = makeApp(overrides);
  dbToClose = db;
  return { app, db, agent: makeAgent(app) };
}

describe('health, errors and HTTP hardening', () => {
  it('returns health JSON with security headers and a request ID', async () => {
    const { agent } = setup();
    const response = await agent.get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-request-id']).toMatch(/^[a-f0-9]{16}$/);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['permissions-policy']).toBe('camera=(), geolocation=(), microphone=()');
    expect(response.headers['strict-transport-security']).toBeUndefined();
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('sends HSTS only when cookieSecure is enabled', async () => {
    const secure = setup({ cookieSecure: true });
    const response = await secure.agent.get('/api/health');
    expect(response.headers['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  it('uses the JSON error envelope for unknown routes', async () => {
    const { agent } = setup();
    const apiMissing = await agent.get('/api/not-a-route');
    expectError(apiMissing, 404, 'not_found');
    const webMissing = await agent.get('/not-a-route');
    expectError(webMissing, 404, 'not_found');
  });

  it('handles malformed JSON and oversized bodies', async () => {
    const { agent } = setup();
    const malformed = await agent
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send('{"name":');
    expectError(malformed, 400, 'invalid_json');

    const oversized = await agent
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name: 'A'.repeat(70 * 1024), email: 'big@example.com', password: 'correct-horse-battery' }));
    expectError(oversized, 413, 'payload_too_large');

    const wrongContentType = await agent
      .post('/api/auth/register')
      .set('Content-Type', 'text/plain')
      .send('name=Avery');
    expectError(wrongContentType, 422, 'validation_error');
  });

  it('logs the full request path without the query string', async () => {
    const writes: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    });
    const { agent } = setup({ logRequests: true });
    const response = await agent.get('/api/auth/me?probe=1');
    expect(response.status).toBe(401);
    await vi.waitFor(() => {
      const requestLogs = writes
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { message?: string; path?: string; status?: number })
        .filter((entry) => entry.message === 'request');
      expect(requestLogs).toHaveLength(1);
      expect(requestLogs[0]).toMatchObject({ path: '/api/auth/me', status: 401 });
    });
  });

  it('returns 400 for malformed percent-encoding in a path', async () => {
    const { agent } = setup();
    await registerUser(agent);
    const response = await agent.get('/api/boards/%E0%A4%A');
    expectError(response, 400, 'invalid_request');
  });

  it('treats empty task filter parameters as omitted', async () => {
    const { agent } = setup();
    await registerUser(agent);
    const board = await agent.post('/api/boards').send({ name: 'Filters' });
    expect(board.status).toBe(201);
    const tasks = await agent.get(`/api/boards/${board.body.id}/tasks?status=&q=`);
    expect(tasks.status).toBe(200);
    expect(tasks.body).toEqual({ tasks: [], hasMore: false, nextCursor: null });
  });

  it('bounds the auth rate limiter map under many distinct keys', () => {
    const limiter = new FixedWindowLimiter(100, 60_000);
    for (let i = 0; i < 10_005; i++) {
      expect(limiter.check(`ip-${i}`).allowed).toBe(true);
    }
    const hits = (limiter as unknown as { hits: Map<string, unknown> }).hits;
    expect(hits.size).toBeLessThanOrEqual(10_000);
    expect(hits.has('ip-0')).toBe(false);
    expect(limiter.check('ip-new').allowed).toBe(true);
    expect(hits.size).toBeLessThanOrEqual(10_000);
  });

  it('writes one JSON object per log line', () => {
    const writes: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    });
    log('info', 'request', { requestId: 'abc123', method: 'GET', path: '/api/health', status: 200 });
    expect(writes).toHaveLength(1);
    const parsed = JSON.parse(writes[0].trim());
    expect(parsed).toMatchObject({
      level: 'info',
      message: 'request',
      requestId: 'abc123',
      method: 'GET',
      status: 200,
    });
    expect(parsed.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
