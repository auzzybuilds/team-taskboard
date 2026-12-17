import request from 'supertest';
import { createApp, type AppOptions } from '../src/app';

export const TEST_PASSWORD = 'correct-horse-battery';

export function makeApp(overrides: Partial<AppOptions> = {}) {
  const created = createApp({
    dbPath: ':memory:',
    logRequests: false,
    authRateLimit: { max: 1000, windowMs: 60_000 },
    ...overrides,
  });
  return { app: created.app, db: created.db };
}

export function makeAgent(app: Parameters<typeof request.agent>[0]) {
  return request.agent(app);
}

export type TestAgent = ReturnType<typeof makeAgent>;

export const DEFAULT_USER = {
  name: 'Avery Stone',
  email: 'avery@example.com',
  password: TEST_PASSWORD,
};

export async function registerUser(
  agent: TestAgent,
  overrides: Partial<typeof DEFAULT_USER> = {},
) {
  const payload = { ...DEFAULT_USER, ...overrides };
  const response = await agent.post('/api/auth/register').send(payload);
  return { response, payload };
}

export function expectError(
  response: { body: { error?: { code?: string; details?: unknown }; requestId?: string }; headers: Record<string, string> },
  status: number,
  code: string,
): void {
  if (response.status !== status) {
    throw new Error(`Expected status ${status}, got ${response.status}: ${JSON.stringify(response.body)}`);
  }
  if (response.body.error?.code !== code) {
    throw new Error(`Expected error code ${code}, got ${JSON.stringify(response.body)}`);
  }
  if (!response.body.requestId || response.body.requestId !== response.headers['x-request-id']) {
    throw new Error('Request ID missing or not echoed in the X-Request-ID header');
  }
}
