import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import {
  DEFAULT_USER,
  TEST_PASSWORD,
  expectError,
  makeAgent,
  makeApp,
  registerUser,
} from './helpers';

let dbToClose: Database.Database | undefined;

afterEach(() => {
  dbToClose?.close();
  dbToClose = undefined;
});

function setup(overrides: Parameters<typeof makeApp>[0] = {}) {
  const { app, db } = makeApp(overrides);
  dbToClose = db;
  return { app, db, agent: makeAgent(app) };
}

describe('auth', () => {
  it('registers a user with a scrypt password hash, hashed session token and starter board', async () => {
    const { db, agent } = setup();
    const { response } = await registerUser(agent);

    expect(response.status).toBe(201);
    expect(response.body.user).toMatchObject({ email: DEFAULT_USER.email, name: DEFAULT_USER.name });
    expect(response.body.user.id).toBeTypeOf('string');
    expect(response.body.user).not.toHaveProperty('passwordHash');
    expect(response.body).not.toHaveProperty('password');

    const setCookie = String(response.headers['set-cookie']);
    expect(setCookie).toContain('taskdeck_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).not.toContain('Secure');

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(DEFAULT_USER.email) as {
      id: string;
      password_hash: string;
    };
    expect(user.password_hash.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(user.password_hash).not.toContain(TEST_PASSWORD);
    expect(user.password_hash.split('$')).toHaveLength(6);

    const rawToken = /taskdeck_session=([^;]+)/.exec(setCookie)?.[1];
    expect(rawToken).toBeTruthy();
    const session = db.prepare('SELECT token_hash FROM sessions WHERE user_id = ?').get(user.id) as {
      token_hash: string;
    };
    expect(session.token_hash).toBe(createHash('sha256').update(rawToken as string).digest('hex'));
    expect(session.token_hash).not.toBe(rawToken);

    const board = db.prepare('SELECT name FROM boards WHERE owner_id = ?').get(user.id) as {
      name: string;
    };
    expect(board.name).toBe('My tasks');
  });

  it('rejects duplicate emails case-insensitively and invalid input without echoing passwords', async () => {
    const { agent } = setup();
    await registerUser(agent);

    const duplicate = await agent
      .post('/api/auth/register')
      .send({ ...DEFAULT_USER, email: 'AVERY@example.com' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('email_taken');

    const invalidCases = [
      { ...DEFAULT_USER, email: 'not-an-email' },
      { ...DEFAULT_USER, email: 'short@example.com', password: 'short' },
      { ...DEFAULT_USER, email: 'blank@example.com', password: '          ' },
      { ...DEFAULT_USER, email: 'extra@example.com', isAdmin: true },
      { ...DEFAULT_USER, email: 'noname@example.com', name: '   ' },
    ];
    for (const payload of invalidCases) {
      const response = await agent.post('/api/auth/register').send(payload);
      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe('validation_error');
      expect(Array.isArray(response.body.error.details)).toBe(true);
      expect(response.text).not.toContain(String(payload.password));
    }
  });

  it('logs in with valid credentials and rejects wrong password and unknown email the same way', async () => {
    const { app, agent } = setup();
    await registerUser(agent);

    const wrongPassword = await makeAgent(app)
      .post('/api/auth/login')
      .send({ email: DEFAULT_USER.email, password: 'wrong-password-123' });
    const unknownEmail = await makeAgent(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: TEST_PASSWORD });
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body.error).toEqual(unknownEmail.body.error);
    expect(wrongPassword.body.error.code).toBe('invalid_credentials');

    const fresh = makeAgent(app);
    const login = await fresh
      .post('/api/auth/login')
      .send({ email: 'AVERY@example.com', password: TEST_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.email).toBe(DEFAULT_USER.email);
    expect(String(login.headers['set-cookie'])).toContain('taskdeck_session=');

    const me = await fresh.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(DEFAULT_USER.email);

    const anonymous = await makeAgent(app).get('/api/auth/me');
    expectError(anonymous, 401, 'unauthorized');

    const tampered = await makeAgent(app)
      .get('/api/auth/me')
      .set('Cookie', 'taskdeck_session=not-a-real-token');
    expectError(tampered, 401, 'unauthorized');
  });

  it('logout revokes only the current session and clears the cookie', async () => {
    const { app, agent } = setup();
    await registerUser(agent);
    const second = makeAgent(app);
    const login = await second
      .post('/api/auth/login')
      .send({ email: DEFAULT_USER.email, password: TEST_PASSWORD });
    expect(login.status).toBe(200);

    const logout = await agent.post('/api/auth/logout');
    expect(logout.status).toBe(204);
    expect(String(logout.headers['set-cookie'])).toContain('taskdeck_session=;');

    const firstMe = await agent.get('/api/auth/me');
    expectError(firstMe, 401, 'unauthorized');

    const secondMe = await second.get('/api/auth/me');
    expect(secondMe.status).toBe(200);
  });

  it('deletes and rejects an expired session', async () => {
    const { db, agent } = setup();
    const { response } = await registerUser(agent);
    const userId = response.body.user.id as string;
    db.prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?').run(
      '2020-01-01T00:00:00.000Z',
      userId,
    );

    const me = await agent.get('/api/auth/me');
    expectError(me, 401, 'unauthorized');
    const remaining = db.prepare('SELECT count(*) AS count FROM sessions WHERE user_id = ?').get(userId) as {
      count: number;
    };
    expect(remaining.count).toBe(0);
  });

  it('marks the cookie Secure when cookieSecure is enabled', async () => {
    const { agent } = setup({ cookieSecure: true });
    const { response } = await registerUser(agent);
    expect(String(response.headers['set-cookie'])).toContain('Secure');
  });

  it('rate limits register and login attempts per IP', async () => {
    const { app } = setup({ authRateLimit: { max: 2, windowMs: 60_000 } });
    const agent = makeAgent(app);
    const first = await registerUser(agent);
    expect(first.response.status).toBe(201);

    const second = await makeAgent(app)
      .post('/api/auth/login')
      .send({ email: DEFAULT_USER.email, password: TEST_PASSWORD });
    expect(second.status).toBe(200);

    const blocked = await makeAgent(app)
      .post('/api/auth/login')
      .send({ email: DEFAULT_USER.email, password: TEST_PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('rate_limited');
    expect(blocked.headers['retry-after']).toMatch(/^\d+$/);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });

  it('ignores X-Forwarded-For by default and uses the rightmost hop when trustProxy is enabled', async () => {
    const defaultSetup = setup({ authRateLimit: { max: 1, windowMs: 60_000 } });
    const spoofed = await makeAgent(defaultSetup.app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', '198.51.100.1')
      .send({ ...DEFAULT_USER, email: 'first@example.com' });
    expect(spoofed.status).toBe(201);
    const blocked = await makeAgent(defaultSetup.app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', '198.51.100.2')
      .send({ ...DEFAULT_USER, email: 'second@example.com' });
    expect(blocked.status).toBe(429);

    dbToClose?.close();
    const proxied = setup({
      authRateLimit: { max: 1, windowMs: 60_000 },
      trustProxy: true,
    });
    const first = await makeAgent(proxied.app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', '198.51.100.99, 203.0.113.10')
      .send({ ...DEFAULT_USER, email: 'proxy1@example.com' });
    expect(first.status).toBe(201);
    const sameClientSpoof = await makeAgent(proxied.app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', '198.51.100.100, 203.0.113.10')
      .send({ ...DEFAULT_USER, email: 'proxy2@example.com' });
    expect(sameClientSpoof.status).toBe(429);
    const otherClient = await makeAgent(proxied.app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', '203.0.113.11')
      .send({ ...DEFAULT_USER, email: 'proxy3@example.com' });
    expect(otherClient.status).toBe(201);
  });

  it('matches the HTTPS origin behind one trusted proxy', async () => {
    const { agent } = setup({ cookieSecure: true, trustProxy: true });
    const response = await agent
      .post('/api/auth/register')
      .set('Host', 'taskdeck.test')
      .set('X-Forwarded-Proto', 'https')
      .set('Origin', 'https://taskdeck.test')
      .send({ ...DEFAULT_USER, email: 'proxied-origin@example.com' });
    expect(response.status).toBe(201);
  });

  it('blocks cross-origin writes unless the origin is allowed', async () => {
    const { agent } = setup();
    const blocked = await agent
      .post('/api/auth/register')
      .set('Origin', 'https://evil.example')
      .send({ ...DEFAULT_USER, email: 'evil@example.com' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('csrf_failed');

    const sameOrigin = await agent
      .post('/api/auth/register')
      .set('Host', 'taskdeck.test')
      .set('Origin', 'http://taskdeck.test')
      .send({ ...DEFAULT_USER, email: 'same@example.com' });
    expect(sameOrigin.status).toBe(201);

    dbToClose?.close();
    const allowed = setup({ allowedOrigins: ['HTTPS://APP.EXAMPLE/'] });
    const allowedResponse = await allowed.agent
      .post('/api/auth/register')
      .set('Origin', 'https://app.example')
      .send({ ...DEFAULT_USER, email: 'allowed@example.com' });
    expect(allowedResponse.status).toBe(201);
  });
});
