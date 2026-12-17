import { useState, type FormEvent } from 'react';
import {
  PRIORITIES,
  type Task,
  type TaskInput,
  type TaskPriority,
  type TaskStatus,
} from './types';

interface TaskCardProps {
  task: Task;
  onUpdate: (taskId: string, input: TaskInput) => Promise<boolean>;
  onDelete: (taskId: string) => Promise<boolean>;
}

export default function TaskCard({ task, onUpdate, onDelete }: TaskCardProps) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [assignee, setAssignee] = useState(task.assignee);
  const [dueDate, setDueDate] = useState(task.dueDate ?? '');
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  function startEditing() {
    setTitle(task.title);
    setNotes(task.notes);
    setPriority(task.priority);
    setAssignee(task.assignee);
    setDueDate(task.dueDate ?? '');
    setEditing(true);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || busy) {
      return;
    }
    setBusy(true);
    const updated = await onUpdate(task.id, {
      title: title.trim(),
      notes: notes.trim(),
      priority,
      assignee: assignee.trim(),
      dueDate: dueDate || null,
    });
    if (updated) {
      setEditing(false);
    }
    setBusy(false);
  }

  async function handleStatusChange(status: TaskStatus) {
    setBusy(true);
    await onUpdate(task.id, { status });
    setBusy(false);
  }

  async function handleDelete() {
    setBusy(true);
    await onDelete(task.id);
    setBusy(false);
    setConfirmingDelete(false);
  }

  return (
    <article className="task-card" aria-label={task.title}>
      {editing ? (
        <form className="task-edit-form" onSubmit={handleSave} aria-label={`Edit ${task.title}`}>
          <label className="field">
            <span>Edit title</span>
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={140}
              required
            />
          </label>
          <label className="field">
            <span>Edit notes</span>
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={3}
              maxLength={2000}
            />
          </label>
          <div className="task-edit-row">
            <label className="field">
              <span>Edit priority</span>
              <select
                value={priority}
                onChange={(event) => setPriority(event.target.value as TaskPriority)}
              >
                {PRIORITIES.map((value) => (
                  <option key={value} value={value}>
                    {value[0].toUpperCase() + value.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Edit assignee</span>
              <input
                type="text"
                value={assignee}
                onChange={(event) => setAssignee(event.target.value)}
                maxLength={80}
              />
            </label>
          </div>
          <label className="field">
            <span>Edit due date</span>
            <input
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
            />
          </label>
          <div className="task-edit-actions">
            <button className="button button-primary button-small" type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button
              className="button button-ghost button-small"
              type="button"
              onClick={() => setEditing(false)}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="task-top">
            <h4>{task.title}</h4>
            <span className={`badge priority-${task.priority}`}>{task.priority}</span>
          </div>
          {task.notes && <p className="task-notes">{task.notes}</p>}
          {(task.assignee || task.dueDate) && (
            <dl className="task-meta">
              {task.assignee && (
                <div>
                  <dt>Owner</dt>
                  <dd>{task.assignee}</dd>
                </div>
              )}
              {task.dueDate && (
                <div>
                  <dt>Due</dt>
                  <dd>
                    <time dateTime={task.dueDate}>{task.dueDate}</time>
                  </dd>
                </div>
              )}
            </dl>
          )}
          <div className="task-actions">
            <label className="status-control">
              <span className="sr-only">Status for {task.title}</span>
              <select
                value={task.status}
                onChange={(event) => void handleStatusChange(event.target.value as TaskStatus)}
                disabled={busy}
              >
                <option value="todo">Todo</option>
                <option value="doing">Doing</option>
                <option value="done">Done</option>
              </select>
            </label>
            <div className="task-buttons">
              {confirmingDelete ? (
                <>
                  <button
                    className="link-button danger"
                    type="button"
                    onClick={() => void handleDelete()}
                    disabled={busy}
                  >
                    Confirm delete
                  </button>
                  <button
                    className="link-button"
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    disabled={busy}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="link-button"
                    type="button"
                    onClick={startEditing}
                    disabled={busy}
                  >
                    Edit
                  </button>
                  <button
                    className="link-button danger"
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={busy}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </article>
  );
}
