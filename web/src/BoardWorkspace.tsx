import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api } from './api';
import TaskCard from './TaskCard';
import TaskComposer from './TaskComposer';
import {
  PRIORITIES,
  STATUS_COLUMNS,
  type Board,
  type Task,
  type TaskInput,
  type User,
} from './types';

interface BoardWorkspaceProps {
  user: User;
  onSignedOut: () => void;
}

function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : 'Something went wrong. Try again.';
}

function isUnauthorized(caught: unknown): boolean {
  return (
    typeof caught === 'object' &&
    caught !== null &&
    'status' in caught &&
    (caught as { status?: unknown }).status === 401
  );
}

export default function BoardWorkspace({ user, onSignedOut }: BoardWorkspaceProps) {
  const [boards, setBoards] = useState<Board[]>([]);
  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loadingBoards, setLoadingBoards] = useState(true);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMoreTasks, setHasMoreTasks] = useState(false);
  const [nextTaskCursor, setNextTaskCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newBoardName, setNewBoardName] = useState('');
  const [editingBoard, setEditingBoard] = useState(false);
  const [confirmingBoardDelete, setConfirmingBoardDelete] = useState(false);
  const [boardBusy, setBoardBusy] = useState(false);
  const [boardNameDraft, setBoardNameDraft] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const loadedBoardRef = useRef<string | null>(null);
  const selectedBoardRef = useRef<string | null>(null);
  const boardRefreshSeq = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  function handleFailure(caught: unknown): void {
    if (isUnauthorized(caught)) {
      onSignedOut();
      return;
    }
    setError(messageOf(caught));
  }

  useEffect(() => {
    let active = true;
    api
      .listBoards()
      .then((result) => {
        if (!active) {
          return;
        }
        setBoards(result.boards);
        setSelectedBoardId((current) => {
          if (current && result.boards.some((board) => board.id === current)) {
            return current;
          }
          return result.boards[0]?.id ?? null;
        });
      })
      .catch((caught) => {
        if (active) {
          if (isUnauthorized(caught)) {
            onSignedOut();
          } else {
            setError(messageOf(caught));
          }
        }
      })
      .finally(() => {
        if (active) {
          setLoadingBoards(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    selectedBoardRef.current = selectedBoardId;
    if (!selectedBoardId) {
      loadedBoardRef.current = null;
      setTasks([]);
      setHasMoreTasks(false);
      setNextTaskCursor(null);
      setLoadingTasks(false);
      return;
    }
    let active = true;
    const boardChanged = loadedBoardRef.current !== selectedBoardId;
    loadedBoardRef.current = selectedBoardId;
    if (boardChanged) {
      setLoadingTasks(true);
      setError(null);
      setConfirmingBoardDelete(false);
      // Never show the previous board's tasks under a newly selected board.
      setTasks([]);
    }
    setHasMoreTasks(false);
    setNextTaskCursor(null);
    api
      .listTasks(selectedBoardId, {
        limit: 50,
        q: debouncedSearch || undefined,
        priority: priorityFilter === 'all' ? undefined : (priorityFilter as Task['priority']),
      })
      .then((result) => {
        if (active) {
          setTasks(result.tasks);
          setHasMoreTasks(Boolean(result.hasMore));
          setNextTaskCursor(result.nextCursor ?? null);
        }
      })
      .catch((caught) => {
        if (active) {
          setTasks([]);
          setHasMoreTasks(false);
          setNextTaskCursor(null);
          if (isUnauthorized(caught)) {
            onSignedOut();
          } else {
            setError(messageOf(caught));
          }
        }
      })
      .finally(() => {
        if (active && boardChanged) {
          setLoadingTasks(false);
        }
      });
    return () => {
      active = false;
    };
  }, [selectedBoardId, debouncedSearch, priorityFilter]);

  const selectedBoard = boards.find((board) => board.id === selectedBoardId) ?? null;

  function refreshBoards() {
    const sequence = ++boardRefreshSeq.current;
    api
      .listBoards()
      .then((result) => {
        // Ignore an older refresh that resolves after a newer one.
        if (sequence === boardRefreshSeq.current) {
          setBoards(result.boards);
        }
      })
      .catch((caught) => {
        if (sequence === boardRefreshSeq.current) {
          handleFailure(caught);
        }
      });
  }

  async function handleLogout() {
    setError(null);
    try {
      await api.logout();
      onSignedOut();
    } catch (caught) {
      handleFailure(caught);
    }
  }

  async function handleCreateBoard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (boardBusy) {
      return;
    }
    const name = newBoardName.trim();
    if (!name) {
      setError('Enter a board name.');
      return;
    }
    setBoardBusy(true);
    setError(null);
    try {
      const board = await api.createBoard({ name });
      setBoards((current) => [...current, board]);
      setNewBoardName('');
      setEditingBoard(false);
      setSelectedBoardId(board.id);
    } catch (caught) {
      handleFailure(caught);
    } finally {
      setBoardBusy(false);
    }
  }

  function startRenameBoard() {
    if (!selectedBoard) {
      return;
    }
    setBoardNameDraft(selectedBoard.name);
    setEditingBoard(true);
    setConfirmingBoardDelete(false);
  }

  async function handleRenameBoard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedBoard || boardBusy) {
      return;
    }
    const name = boardNameDraft.trim();
    if (!name) {
      setError('Enter a board name.');
      return;
    }
    setBoardBusy(true);
    setError(null);
    try {
      const updated = await api.updateBoard(selectedBoard.id, {
        name,
        description: selectedBoard.description,
      });
      setBoards((current) => current.map((board) => (board.id === updated.id ? updated : board)));
      setEditingBoard(false);
    } catch (caught) {
      handleFailure(caught);
    } finally {
      setBoardBusy(false);
    }
  }

  async function handleDeleteBoard() {
    if (!selectedBoard || boardBusy) {
      return;
    }
    setBoardBusy(true);
    setError(null);
    try {
      await api.deleteBoard(selectedBoard.id);
      boardRefreshSeq.current += 1;
      const remaining = boards.filter((board) => board.id !== selectedBoard.id);
      setBoards(remaining);
      setEditingBoard(false);
      setConfirmingBoardDelete(false);
      setSelectedBoardId(remaining[0]?.id ?? null);
    } catch (caught) {
      handleFailure(caught);
    } finally {
      setBoardBusy(false);
    }
  }

  async function handleCreateTask(input: TaskInput): Promise<boolean> {
    if (!selectedBoard) {
      return false;
    }
    setError(null);
    try {
      const created = await api.createTask(selectedBoard.id, input);
      setTasks((current) => [created, ...current]);
      refreshBoards();
      return true;
    } catch (caught) {
      handleFailure(caught);
      return false;
    }
  }

  async function handleUpdateTask(taskId: string, input: TaskInput): Promise<boolean> {
    setError(null);
    try {
      const updated = await api.updateTask(taskId, input);
      setTasks((current) => current.map((task) => (task.id === taskId ? updated : task)));
      refreshBoards();
      return true;
    } catch (caught) {
      handleFailure(caught);
      return false;
    }
  }

  async function handleLoadMoreTasks() {
    if (!selectedBoardId || !nextTaskCursor || loadingMore) {
      return;
    }
    const boardId = selectedBoardId;
    setLoadingMore(true);
    setError(null);
    try {
      const result = await api.listTasks(boardId, {
        limit: 50,
        cursor: nextTaskCursor,
        q: debouncedSearch || undefined,
        priority: priorityFilter === 'all' ? undefined : (priorityFilter as Task['priority']),
      });
      if (selectedBoardRef.current !== boardId) {
        return;
      }
      setTasks((current) => {
        const seen = new Set(current.map((task) => task.id));
        return [...current, ...result.tasks.filter((task) => !seen.has(task.id))];
      });
      setHasMoreTasks(Boolean(result.hasMore));
      setNextTaskCursor(result.nextCursor ?? null);
    } catch (caught) {
      handleFailure(caught);
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleDeleteTask(taskId: string): Promise<boolean> {
    setError(null);
    try {
      await api.deleteTask(taskId);
      setTasks((current) => current.filter((task) => task.id !== taskId));
      refreshBoards();
      return true;
    } catch (caught) {
      handleFailure(caught);
      return false;
    }
  }

  const visibleTasks = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return tasks
      .filter((task) => priorityFilter === 'all' || task.priority === priorityFilter)
      .filter(
        (task) =>
          !needle ||
          task.title.toLowerCase().includes(needle) ||
          task.notes.toLowerCase().includes(needle) ||
          task.assignee.toLowerCase().includes(needle),
      );
  }, [tasks, search, priorityFilter]);

  const totals = useMemo(
    () => ({
      todo: tasks.filter((task) => task.status === 'todo').length,
      doing: tasks.filter((task) => task.status === 'doing').length,
      done: tasks.filter((task) => task.status === 'done').length,
    }),
    [tasks],
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">TD</span>
          <span className="brand-name">TaskDeck</span>
        </div>
        <div className="user-area">
          <span className="user-text">
            <strong>{user.name}</strong>
            <span>{user.email}</span>
          </span>
          <button className="button button-ghost button-small" type="button" onClick={() => void handleLogout()}>
            Log out
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className="sidebar" aria-label="Boards">
          <div className="sidebar-head">
            <h2>Boards</h2>
            <span className="count-pill">{boards.length}</span>
          </div>
          <form className="board-create-form" onSubmit={handleCreateBoard}>
            <label className="field">
              <span>New board name</span>
              <input
                type="text"
                value={newBoardName}
                onChange={(event) => setNewBoardName(event.target.value)}
                placeholder="e.g. Website launch"
                maxLength={80}
                required
              />
            </label>
            <button className="button button-primary button-small" type="submit" disabled={boardBusy}>
              Create board
            </button>
          </form>

          <div className="board-list">
            {loadingBoards && <p className="muted">Loading boards…</p>}
            {!loadingBoards && boards.length === 0 && (
              <p className="muted">No boards yet. Create one above.</p>
            )}
            {boards.map((board) => (
              <button
                key={board.id}
                type="button"
                className={`board-item${board.id === selectedBoardId ? ' active' : ''}`}
                aria-pressed={board.id === selectedBoardId}
                onClick={() => {
                  setSelectedBoardId(board.id);
                  setEditingBoard(false);
                }}
              >
                <span className="board-item-name">{board.name}</span>
                <span className="board-item-count">{board.taskCount}</span>
              </button>
            ))}
          </div>
        </aside>

        <main className="board-panel">
          {error && (
            <p className="form-error global-error" role="alert">
              {error}
            </p>
          )}

          {loadingBoards ? (
            <p className="muted">Loading boards…</p>
          ) : !selectedBoard ? (
            <section className="empty-panel">
              <p className="eyebrow">TaskDeck</p>
              <h2>Create your first board</h2>
              <p>Use the form on the left to start a board. Then add tasks and move them forward.</p>
            </section>
          ) : (
            <>
              <div className="board-header">
                <div className="board-title-block">
                  <p className="eyebrow">Board</p>
                  {editingBoard ? (
                    <form className="board-rename-form" onSubmit={handleRenameBoard}>
                      <label className="field">
                        <span>Board name</span>
                        <input
                          type="text"
                          value={boardNameDraft}
                          onChange={(event) => setBoardNameDraft(event.target.value)}
                          maxLength={80}
                          required
                        />
                      </label>
                      <div className="inline-actions">
                        <button className="button button-primary button-small" type="submit" disabled={boardBusy}>
                          Save board
                        </button>
                        <button
                          className="button button-ghost button-small"
                          type="button"
                          onClick={() => setEditingBoard(false)}
                          disabled={boardBusy}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <h2>{selectedBoard.name}</h2>
                      <p className="board-description">
                        {selectedBoard.description || 'No description.'}
                      </p>
                    </>
                  )}
                </div>
                {!editingBoard && (
                  <div className="board-actions">
                    {confirmingBoardDelete ? (
                      <>
                        <button
                          className="button button-danger button-small"
                          type="button"
                          onClick={() => void handleDeleteBoard()}
                          disabled={boardBusy}
                        >
                          Confirm delete board
                        </button>
                        <button
                          className="button button-ghost button-small"
                          type="button"
                          onClick={() => setConfirmingBoardDelete(false)}
                          disabled={boardBusy}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="button button-ghost button-small"
                          type="button"
                          onClick={startRenameBoard}
                          disabled={boardBusy}
                        >
                          Rename board
                        </button>
                        <button
                          className="button button-danger button-small"
                          type="button"
                          onClick={() => setConfirmingBoardDelete(true)}
                          disabled={boardBusy}
                        >
                          Delete board
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="summary-row" aria-label="Task summary">
                <span className="summary-chip">Todo <strong>{totals.todo}</strong></span>
                <span className="summary-chip">Doing <strong>{totals.doing}</strong></span>
                <span className="summary-chip">Done <strong>{totals.done}</strong></span>
              </div>

              <TaskComposer onCreate={handleCreateTask} />

              <div className="filters">
                <label className="field field-grow">
                  <span>Search tasks</span>
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Title, notes or assignee"
                  />
                </label>
                <label className="field">
                  <span>Filter by priority</span>
                  <select
                    value={priorityFilter}
                    onChange={(event) => setPriorityFilter(event.target.value)}
                  >
                    <option value="all">All priorities</option>
                    {PRIORITIES.map((value) => (
                      <option key={value} value={value}>
                        {value[0].toUpperCase() + value.slice(1)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {loadingTasks ? (
                <p className="muted" role="status">
                  Loading tasks…
                </p>
              ) : (
                <>
                <div className="board-columns">
                  {STATUS_COLUMNS.map((column) => {
                    const columnTasks = visibleTasks.filter((task) => task.status === column.id);
                    return (
                      <section
                        key={column.id}
                        className="column"
                        aria-label={`${column.label} tasks`}
                      >
                        <div className="column-head">
                          <h3>{column.label}</h3>
                          <span className="count-pill">{columnTasks.length}</span>
                        </div>
                        <div className="column-body">
                          {columnTasks.length === 0 ? (
                            <p className="muted column-empty">Nothing here yet.</p>
                          ) : (
                            columnTasks.map((task) => (
                              <TaskCard
                                key={task.id}
                                task={task}
                                onUpdate={handleUpdateTask}
                                onDelete={handleDeleteTask}
                              />
                            ))
                          )}
                        </div>
                      </section>
                    );
                  })}
                </div>
                {hasMoreTasks && (
                  <div className="load-more">
                    <button
                      className="button button-ghost button-small"
                      type="button"
                      onClick={() => void handleLoadMoreTasks()}
                      disabled={loadingMore}
                    >
                      {loadingMore ? 'Loading more…' : 'Load more tasks'}
                    </button>
                  </div>
                )}
                </>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
