import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './api';
import type { User } from './types';

const fetchMock = vi.fn();

const user: User = {
  id: 'user-1',
  email: 'avery@example.com',
  name: 'Avery Stone',
  createdAt: '2026-12-17T00:00:00.000Z',
};

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as Response;
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api client', () => {
  it('sends JSON with credentials included', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { user }));
    const result = await api.login({ email: 'avery@example.com', password: 'correct-horse-battery' });

    expect(result.user.email).toBe('avery@example.com');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/api/auth/login');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(init.body).toBe(
      JSON.stringify({ email: 'avery@example.com', password: 'correct-horse-battery' }),
    );
  });

  it('turns an error response into an ApiError with code and message', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(401, {
        error: { code: 'invalid_credentials', message: 'Email or password is incorrect.' },
      }),
    );

    await expect(
      api.login({ email: 'avery@example.com', password: 'wrong-password' }),
    ).rejects.toMatchObject({
      status: 401,
      code: 'invalid_credentials',
      message: 'Email or password is incorrect.',
    });
    await expect(
      api.login({ email: 'avery@example.com', password: 'wrong-password' }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it('returns undefined for a 204 response and still sends credentials', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 204,
      text: async () => '',
    } as Response);

    const result = await api.logout();
    expect(result).toBeUndefined();
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/api/auth/logout');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(init.headers).toEqual({});
  });
});
