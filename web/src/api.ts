import type {
  Board,
  BoardInput,
  LoginInput,
  RegisterInput,
  Task,
  TaskInput,
  TaskListQuery,
  TaskPage,
  User,
} from './types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const errorBody = (body as ApiErrorBody | null)?.error;
    throw new ApiError(
      response.status,
      errorBody?.code ?? 'request_failed',
      errorBody?.message ?? 'Something went wrong. Try again.',
      errorBody?.details,
    );
  }

  return body as T;
}

export const api = {
  me: () => request<{ user: User }>('/api/auth/me'),
  register: (input: RegisterInput) =>
    request<{ user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  login: (input: LoginInput) =>
    request<{ user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  listBoards: () => request<{ boards: Board[] }>('/api/boards'),
  createBoard: (input: BoardInput) =>
    request<Board>('/api/boards', { method: 'POST', body: JSON.stringify(input) }),
  updateBoard: (boardId: string, input: BoardInput) =>
    request<Board>(`/api/boards/${boardId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteBoard: (boardId: string) =>
    request<void>(`/api/boards/${boardId}`, { method: 'DELETE' }),
  listTasks: (boardId: string, query: TaskListQuery = {}) => {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.status) params.set('status', query.status);
    if (query.priority) params.set('priority', query.priority);
    if (query.q) params.set('q', query.q);
    const suffix = params.toString();
    return request<TaskPage>(`/api/boards/${boardId}/tasks${suffix ? `?${suffix}` : ''}`);
  },
  createTask: (boardId: string, input: TaskInput) =>
    request<Task>(`/api/boards/${boardId}/tasks`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateTask: (taskId: string, input: TaskInput) =>
    request<Task>(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteTask: (taskId: string) =>
    request<void>(`/api/tasks/${taskId}`, { method: 'DELETE' }),
};
