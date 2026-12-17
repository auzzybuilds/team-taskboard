import { useState, type FormEvent } from 'react';
import { PRIORITIES, type TaskInput, type TaskPriority } from './types';

interface TaskComposerProps {
  onCreate: (input: TaskInput) => Promise<boolean>;
  disabled?: boolean;
}

export default function TaskComposer({ onCreate, disabled = false }: TaskComposerProps) {
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [assignee, setAssignee] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || busy) {
      return;
    }
    setBusy(true);
    const created = await onCreate({
      title: title.trim(),
      priority,
      assignee: assignee.trim(),
      dueDate: dueDate || null,
    });
    if (created) {
      setTitle('');
      setPriority('medium');
      setAssignee('');
      setDueDate('');
    }
    setBusy(false);
  }

  return (
    <form className="task-composer" onSubmit={handleSubmit} aria-label="New task">
      <label className="field field-grow">
        <span>Task title</span>
        <input
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="What needs to get done?"
          maxLength={140}
          required
        />
      </label>
      <label className="field">
        <span>Priority</span>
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
        <span>Assignee</span>
        <input
          type="text"
          value={assignee}
          onChange={(event) => setAssignee(event.target.value)}
          placeholder="Optional"
          maxLength={80}
        />
      </label>
      <label className="field">
        <span>Due date</span>
        <input
          type="date"
          value={dueDate}
          onChange={(event) => setDueDate(event.target.value)}
        />
      </label>
      <button className="button button-primary" type="submit" disabled={busy || disabled}>
        {busy ? 'Adding…' : 'Add task'}
      </button>
    </form>
  );
}
