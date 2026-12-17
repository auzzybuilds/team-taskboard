import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { api } from './api';
import type { Board, Task, User } from './types';

vi.mock('./api', () => ({
  api: {
    me: vi.fn(),
    register: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    listBoards: vi.fn(),
    createBoard: vi.fn(),
    updateBoard: vi.fn(),
    deleteBoard: vi.fn(),
    listTasks: vi.fn(),
    createTask: vi.fn(),
    updateTask: vi.fn(),
    deleteTask: vi.fn(),
  },
}));

const mockedApi = vi.mocked(api);

const user: User = {
  id: 'user-1',
  email: 'avery@example.com',
  name: 'Avery Stone',
  createdAt: '2026-12-17T00:00:00.000Z',
};

const board: Board = {
  id: 'board-1',
  name: 'My tasks',
  description: 'First board. Rename it or create another.',
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
  taskCount: 0,
  counts: { todo: 0, doing: 0, done: 0 },
};

const task: Task = {
  id: 'task-1',
  boardId: 'board-1',
  title: 'Write launch notes',
  notes: 'Include rollout steps',
  status: 'todo',
  priority: 'high',
  assignee: 'Alice',
  dueDate: '2027-01-15',
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
};

function taskPage(tasks: Task[], hasMore = false, nextCursor: string | null = null) {
  return { tasks, hasMore, nextCursor };
}

function mockSignedIn(tasks: Task[] = []) {
  mockedApi.me.mockResolvedValue({ user });
  mockedApi.listBoards.mockResolvedValue({ boards: [board] });
  mockedApi.listTasks.mockResolvedValue(taskPage(tasks));
  mockedApi.logout.mockResolvedValue(undefined);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('TaskDeck app', () => {
  it('shows the sign-in screen when there is no session, then registers and opens the board', async () => {
    const browser = userEvent.setup();
    mockedApi.me.mockRejectedValue(new Error('unauthorized'));
    render(<App />);

    expect(await screen.findByRole('heading', { name: /sign in to taskdeck/i })).toBeTruthy();
    await browser.click(screen.getByRole('button', { name: 'Create account' }));

    await browser.type(screen.getByLabelText('Name'), 'Avery Stone');
    await browser.type(screen.getByLabelText('Email'), 'avery@example.com');
    await browser.type(screen.getByLabelText('Password'), 'correct-horse-battery');

    mockedApi.register.mockResolvedValue({ user });
    mockedApi.listBoards.mockResolvedValue({ boards: [board] });
    mockedApi.listTasks.mockResolvedValue(taskPage([]));
    await browser.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => {
      expect(mockedApi.register).toHaveBeenCalledWith({
        name: 'Avery Stone',
        email: 'avery@example.com',
        password: 'correct-horse-battery',
      });
    });
    expect(await screen.findByRole('heading', { name: 'My tasks' })).toBeTruthy();
    expect(screen.getByText('Avery Stone')).toBeTruthy();
  });

  it('shows the API error message when login fails', async () => {
    const browser = userEvent.setup();
    mockedApi.me.mockRejectedValue(new Error('unauthorized'));
    mockedApi.login.mockRejectedValue(new Error('Email or password is incorrect.'));
    render(<App />);

    expect(await screen.findByRole('heading', { name: /sign in to taskdeck/i })).toBeTruthy();
    await browser.type(screen.getByLabelText('Email'), 'avery@example.com');
    await browser.type(screen.getByLabelText('Password'), 'wrong-password');
    await browser.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Email or password is incorrect.');
    expect(mockedApi.login).toHaveBeenCalledWith({
      email: 'avery@example.com',
      password: 'wrong-password',
    });
  });

  it('creates a task and moves it to Done through the status control', async () => {
    const browser = userEvent.setup();
    mockSignedIn([]);
    mockedApi.createTask.mockResolvedValue(task);
    mockedApi.updateTask.mockResolvedValue({ ...task, status: 'done' });
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'My tasks' })).toBeTruthy();
    await browser.type(screen.getByLabelText('Task title'), 'Write launch notes');
    await browser.selectOptions(screen.getByLabelText('Priority'), 'high');
    await browser.type(screen.getByLabelText('Assignee'), 'Alice');
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2027-01-15' } });
    await browser.click(screen.getByRole('button', { name: 'Add task' }));

    await waitFor(() => {
      expect(mockedApi.createTask).toHaveBeenCalledWith('board-1', {
        title: 'Write launch notes',
        priority: 'high',
        assignee: 'Alice',
        dueDate: '2027-01-15',
      });
    });

    const todoColumn = screen.getByRole('region', { name: 'Todo tasks' });
    expect(within(todoColumn).getByText('Write launch notes')).toBeTruthy();

    await browser.selectOptions(screen.getByLabelText('Status for Write launch notes'), 'done');

    await waitFor(() => {
      expect(mockedApi.updateTask).toHaveBeenCalledWith('task-1', { status: 'done' });
    });
    const doneColumn = screen.getByRole('region', { name: 'Done tasks' });
    expect(within(doneColumn).getByText('Write launch notes')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Todo tasks' })).queryByText('Write launch notes')).toBeNull();
  });

  it('edits and deletes a task', async () => {
    const browser = userEvent.setup();
    mockSignedIn([task]);
    mockedApi.updateTask.mockResolvedValue({ ...task, title: 'Publish launch notes' });
    mockedApi.deleteTask.mockResolvedValue(undefined);
    render(<App />);

    const card = await screen.findByRole('article', { name: 'Write launch notes' });
    await browser.click(within(card).getByRole('button', { name: 'Edit' }));

    const editTitle = within(card).getByLabelText('Edit title');
    await browser.clear(editTitle);
    await browser.type(editTitle, 'Publish launch notes');
    await browser.click(within(card).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockedApi.updateTask).toHaveBeenCalledWith('task-1', {
        title: 'Publish launch notes',
        notes: 'Include rollout steps',
        priority: 'high',
        assignee: 'Alice',
        dueDate: '2027-01-15',
      });
    });
    const updatedCard = await screen.findByRole('article', { name: 'Publish launch notes' });
    await browser.click(within(updatedCard).getByRole('button', { name: 'Delete' }));
    expect(mockedApi.deleteTask).not.toHaveBeenCalled();
    await browser.click(within(updatedCard).getByRole('button', { name: 'Confirm delete' }));

    await waitFor(() => {
      expect(mockedApi.deleteTask).toHaveBeenCalledWith('task-1');
    });
    await waitFor(() => {
      expect(screen.queryByRole('article', { name: 'Publish launch notes' })).toBeNull();
    });
  });

  it('filters tasks and creates a new board', async () => {
    const browser = userEvent.setup();
    const secondTask: Task = {
      ...task,
      id: 'task-2',
      title: 'Buy coffee',
      notes: 'For the team room',
      priority: 'low',
      assignee: 'Sam',
      status: 'todo',
    };
    const newBoard: Board = {
      ...board,
      id: 'board-2',
      name: 'Launch plan',
      description: '',
      taskCount: 0,
      counts: { todo: 0, doing: 0, done: 0 },
    };
    mockSignedIn([task, secondTask]);
    mockedApi.createBoard.mockResolvedValue(newBoard);
    render(<App />);

    expect(await screen.findByText('Write launch notes')).toBeTruthy();
    expect(screen.getByText('Buy coffee')).toBeTruthy();

    await browser.type(screen.getByLabelText('Search tasks'), 'launch');
    expect(screen.getByText('Write launch notes')).toBeTruthy();
    expect(screen.queryByText('Buy coffee')).toBeNull();

    await browser.clear(screen.getByLabelText('Search tasks'));
    await browser.selectOptions(screen.getByLabelText('Filter by priority'), 'low');
    expect(screen.getByText('Buy coffee')).toBeTruthy();
    expect(screen.queryByText('Write launch notes')).toBeNull();
    await browser.selectOptions(screen.getByLabelText('Filter by priority'), 'all');

    await browser.type(screen.getByLabelText('New board name'), 'Launch plan');
    const createButtons = screen.getAllByRole('button', { name: 'Create board' });
    await browser.click(createButtons[createButtons.length - 1]);

    await waitFor(() => {
      expect(mockedApi.createBoard).toHaveBeenCalledWith({ name: 'Launch plan' });
    });
    expect(await screen.findByRole('heading', { name: 'Launch plan' })).toBeTruthy();
  });

  it('clears the previous board tasks when a board switch fails to load', async () => {
    const browser = userEvent.setup();
    const secondBoard: Board = { ...board, id: 'board-2', name: 'Launch plan' };
    mockedApi.me.mockResolvedValue({ user });
    mockedApi.listBoards.mockResolvedValue({ boards: [board, secondBoard] });
    mockedApi.listTasks.mockImplementation((boardId: string) =>
      boardId === 'board-1'
        ? Promise.resolve(taskPage([task]))
        : Promise.reject(new Error('Could not load tasks.')),
    );
    render(<App />);

    expect(await screen.findByText('Write launch notes')).toBeTruthy();
    await browser.click(screen.getByRole('button', { name: /Launch plan/ }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load tasks.');
    expect(screen.queryByText('Write launch notes')).toBeNull();
  });

  it('loads the next page of tasks and appends it to the board', async () => {
    const browser = userEvent.setup();
    const secondTask: Task = { ...task, id: 'task-2', title: 'Buy coffee', status: 'doing' };
    mockedApi.me.mockResolvedValue({ user });
    mockedApi.listBoards.mockResolvedValue({ boards: [board] });
    mockedApi.listTasks
      .mockResolvedValueOnce(taskPage([task], true, 'cursor-page-2'))
      .mockResolvedValueOnce(taskPage([secondTask], false, null));
    render(<App />);

    expect(await screen.findByText('Write launch notes')).toBeTruthy();
    const loadMore = screen.getByRole('button', { name: 'Load more tasks' });
    await browser.click(loadMore);

    await waitFor(() => {
      expect(mockedApi.listTasks).toHaveBeenLastCalledWith('board-1', {
        limit: 50,
        cursor: 'cursor-page-2',
        q: undefined,
        priority: undefined,
      });
    });
    expect(await screen.findByText('Buy coffee')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more tasks' })).toBeNull();
  });

  it('asks for confirmation before deleting a board', async () => {
    const browser = userEvent.setup();
    mockSignedIn([]);
    mockedApi.deleteBoard.mockResolvedValue(undefined);
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'My tasks' })).toBeTruthy();
    await browser.click(screen.getByRole('button', { name: 'Delete board' }));
    expect(mockedApi.deleteBoard).not.toHaveBeenCalled();
    await browser.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Delete board' })).toBeTruthy();

    await browser.click(screen.getByRole('button', { name: 'Delete board' }));
    await browser.click(screen.getByRole('button', { name: 'Confirm delete board' }));
    await waitFor(() => {
      expect(mockedApi.deleteBoard).toHaveBeenCalledWith('board-1');
    });
    expect(await screen.findByRole('heading', { name: 'Create your first board' })).toBeTruthy();
  });

  it('returns to sign-in when a board refresh gets a 401', async () => {
    const browser = userEvent.setup();
    mockSignedIn([]);
    mockedApi.listBoards.mockReset();
    mockedApi.listBoards
      .mockResolvedValueOnce({ boards: [board] })
      .mockRejectedValueOnce(Object.assign(new Error('Sign in to continue.'), { status: 401 }));
    mockedApi.createTask.mockResolvedValue(task);
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'My tasks' })).toBeTruthy();
    await browser.type(screen.getByLabelText('Task title'), 'Write launch notes');
    await browser.click(screen.getByRole('button', { name: 'Add task' }));

    expect(await screen.findByRole('heading', { name: /sign in to taskdeck/i })).toBeTruthy();
  });

  it('returns to the sign-in screen when the session expires during loading', async () => {
    mockSignedIn([]);
    mockedApi.listTasks.mockRejectedValue(
      Object.assign(new Error('Sign in to continue.'), { status: 401 }),
    );
    render(<App />);

    expect(await screen.findByRole('heading', { name: /sign in to taskdeck/i })).toBeTruthy();
  });

  it('logs out and returns to the sign-in screen', async () => {
    const browser = userEvent.setup();
    mockSignedIn([]);
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'My tasks' })).toBeTruthy();
    await browser.click(screen.getByRole('button', { name: 'Log out' }));

    await waitFor(() => {
      expect(mockedApi.logout).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole('heading', { name: /sign in to taskdeck/i })).toBeTruthy();
  });
});
