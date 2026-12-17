export type TaskStatus = 'todo' | 'doing' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface BoardRow {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface BoardWithCountsRow extends BoardRow {
  task_count: number;
  todo_count: number;
  doing_count: number;
  done_count: number;
}

export interface BoardCounts {
  todo: number;
  doing: number;
  done: number;
}

export interface BoardDto {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  taskCount: number;
  counts: BoardCounts;
}

export interface TaskRow {
  id: string;
  board_id: string;
  title: string;
  notes: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string;
  due_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskDto {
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
