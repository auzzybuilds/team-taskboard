export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function errorPayload(
  requestId: string,
  code: string,
  message: string,
  details?: unknown,
): { error: { code: string; message: string; details?: unknown }; requestId: string } {
  const error: { code: string; message: string; details?: unknown } = { code, message };
  if (details !== undefined) {
    error.details = details;
  }
  return { error, requestId };
}

export function isUniqueConstraint(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.startsWith('SQLITE_CONSTRAINT');
}
