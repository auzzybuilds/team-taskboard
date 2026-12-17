export type TaskStatus = 'todo' | 'doing' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';

export interface User {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface Board {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  taskCount: number;
  counts: { todo: number; doing: number; done: number };
}

export interface Task {
  id: string;
  boardId: string;
  title: string;
  notes: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  dueDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskPage {
  tasks: Task[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface TaskListQuery {
  limit?: number;
  cursor?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  q?: string;
}

export interface BoardInput {
  name?: string;
  description?: string;
}

export interface TaskInput {
  title?: string;
  notes?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  assignee?: string;
  dueDate?: string | null;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export const STATUS_COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: 'todo', label: 'Todo' },
  { id: 'doing', label: 'Doing' },
  { id: 'done', label: 'Done' },
];

export const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high'];
