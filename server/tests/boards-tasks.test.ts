import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { expectError, makeAgent, makeApp, registerUser, type TestAgent } from './helpers';

let dbToClose: Database.Database | undefined;

afterEach(() => {
  dbToClose?.close();
  dbToClose = undefined;
});

function setup() {
  const { app, db } = makeApp();
  dbToClose = db;
  return { app, db, agent: makeAgent(app) };
}

async function getStarterBoard(agent: TestAgent): Promise<string> {
  const response = await agent.get('/api/boards');
  expect(response.status).toBe(200);
  expect(response.body.boards).toHaveLength(1);
  return response.body.boards[0].id as string;
}

describe('boards', () => {
  it('requires authentication for every board and task route', async () => {
    const { app } = setup();
    const anonymous = makeAgent(app);
    const calls = [
      await anonymous.get('/api/boards'),
      await anonymous.post('/api/boards').send({ name: 'Sprint' }),
      await anonymous.get('/api/boards/some-id'),
      await anonymous.patch('/api/boards/some-id').send({ name: 'Renamed' }),
      await anonymous.delete('/api/boards/some-id'),
      await anonymous.get('/api/boards/some-id/tasks'),
      await anonymous.post('/api/boards/some-id/tasks').send({ title: 'Task' }),
      await anonymous.patch('/api/tasks/some-id').send({ status: 'done' }),
      await anonymous.delete('/api/tasks/some-id'),
    ];
    for (const response of calls) {
      expectError(response, 401, 'unauthorized');
    }
  });

  it('creates, lists, reads, updates and deletes boards', async () => {
    const { agent } = setup();
    await registerUser(agent);
    const starterId = await getStarterBoard(agent);

    const created = await agent
      .post('/api/boards')
      .send({ name: '  Launch plan  ', description: 'Steps for release week' });
    expect(created.status).toBe(201);
    expect(created.headers.location).toBe(`/api/boards/${created.body.id}`);
    expect(created.body).toMatchObject({
      name: 'Launch plan',
      description: 'Steps for release week',
      taskCount: 0,
      counts: { todo: 0, doing: 0, done: 0 },
    });

    const list = await agent.get('/api/boards');
    expect(list.status).toBe(200);
    expect(list.body.boards.map((board: { name: string }) => board.name)).toEqual([
      'My tasks',
      'Launch plan',
    ]);

    const fetched = await agent.get(`/api/boards/${created.body.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.id).toBe(created.body.id);

    const patched = await agent
      .patch(`/api/boards/${created.body.id}`)
      .send({ name: 'Launch week', description: 'Updated' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ name: 'Launch week', description: 'Updated' });

    const emptyPatch = await agent.patch(`/api/boards/${created.body.id}`).send({});
    expectError(emptyPatch, 422, 'validation_error');

    const invalid = await agent.post('/api/boards').send({ name: '   ', extra: true });
    expectError(invalid, 422, 'validation_error');

    const deleted = await agent.delete(`/api/boards/${created.body.id}`);
    expect(deleted.status).toBe(204);
    const missing = await agent.get(`/api/boards/${created.body.id}`);
    expectError(missing, 404, 'board_not_found');
    const deleteAgain = await agent.delete(`/api/boards/${created.body.id}`);
    expectError(deleteAgain, 404, 'board_not_found');

    const starterStillThere = await agent.get(`/api/boards/${starterId}`);
    expect(starterStillThere.status).toBe(200);
  });
});

describe('tasks', () => {
  it('creates, filters, updates and deletes tasks and keeps board counts current', async () => {
    const { agent } = setup();
    await registerUser(agent);
    const boardId = await getStarterBoard(agent);

    const created = await agent.post(`/api/boards/${boardId}/tasks`).send({
      title: '  Write launch notes  ',
      notes: 'Include rollout steps',
      status: 'doing',
      priority: 'high',
      assignee: 'Alice',
      dueDate: '2027-01-15',
    });
    expect(created.status).toBe(201);
    expect(created.headers.location).toBe(`/api/tasks/${created.body.id}`);
    expect(created.body).toMatchObject({
      boardId,
      title: 'Write launch notes',
      notes: 'Include rollout steps',
      status: 'doing',
      priority: 'high',
      assignee: 'Alice',
      dueDate: '2027-01-15',
    });

    const second = await agent.post(`/api/boards/${boardId}/tasks`).send({
      title: 'Buy 100% cotton cloth',
      notes: 'For the demo table',
    });
    expect(second.status).toBe(201);
    expect(second.body).toMatchObject({
      status: 'todo',
      priority: 'medium',
      notes: 'For the demo table',
      assignee: '',
      dueDate: null,
    });

    const all = await agent.get(`/api/boards/${boardId}/tasks`);
    expect(all.status).toBe(200);
    expect(all.body.tasks).toHaveLength(2);

    const doingOnly = await agent.get(`/api/boards/${boardId}/tasks?status=doing`);
    expect(doingOnly.body.tasks.map((task: { id: string }) => task.id)).toEqual([created.body.id]);

    const searchTitle = await agent.get(`/api/boards/${boardId}/tasks?q=LAUNCH`);
    expect(searchTitle.body.tasks).toHaveLength(1);
    expect(searchTitle.body.tasks[0].id).toBe(created.body.id);

    const searchAssignee = await agent.get(`/api/boards/${boardId}/tasks?q=alice`);
    expect(searchAssignee.body.tasks).toHaveLength(1);

    const searchPercent = await agent.get(`/api/boards/${boardId}/tasks?q=${encodeURIComponent('%')}`);
    expect(searchPercent.body.tasks).toHaveLength(1);
    expect(searchPercent.body.tasks[0].title).toBe('Buy 100% cotton cloth');

    const boardWithTasks = await agent.get(`/api/boards/${boardId}`);
    expect(boardWithTasks.body.taskCount).toBe(2);
    expect(boardWithTasks.body.counts).toEqual({ todo: 1, doing: 1, done: 0 });

    const updated = await agent.patch(`/api/tasks/${created.body.id}`).send({
      title: 'Publish launch notes',
      status: 'done',
      priority: 'low',
      assignee: 'Bob',
      dueDate: null,
      notes: '',
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      title: 'Publish launch notes',
      status: 'done',
      priority: 'low',
      assignee: 'Bob',
      dueDate: null,
      notes: '',
    });

    const boardAfterUpdate = await agent.get(`/api/boards/${boardId}`);
    expect(boardAfterUpdate.body.counts).toEqual({ todo: 1, doing: 0, done: 1 });

    const deleted = await agent.delete(`/api/tasks/${created.body.id}`);
    expect(deleted.status).toBe(204);
    const deletedAgain = await agent.delete(`/api/tasks/${created.body.id}`);
    expectError(deletedAgain, 404, 'task_not_found');

    const boardAfterDelete = await agent.get(`/api/boards/${boardId}`);
    expect(boardAfterDelete.body.taskCount).toBe(1);
    expect(boardAfterDelete.body.counts).toEqual({ todo: 1, doing: 0, done: 0 });
  });

  it('validates task fields and rejects bad query strings', async () => {
    const { agent } = setup();
    await registerUser(agent);
    const boardId = await getStarterBoard(agent);

    const badCreatePayloads = [
      { title: '' },
      { title: 'x'.repeat(141) },
      { title: 'Task', status: 'blocked' },
      { title: 'Task', priority: 'urgent' },
      { title: 'Task', dueDate: '2026-02-30' },
      { title: 'Task', dueDate: '12/31/2026' },
      { title: 'Task', notes: 'n'.repeat(2001) },
      { title: 'Task', assignee: 'a'.repeat(81) },
      { title: 'Task', boardId: 'other' },
    ];
    for (const payload of badCreatePayloads) {
      const response = await agent.post(`/api/boards/${boardId}/tasks`).send(payload);
      expectError(response, 422, 'validation_error');
    }

    for (const payload of [{}, { status: 'nope' }, { title: null }, { status: 'done', extra: 1 }]) {
      const response = await agent.patch('/api/tasks/any-id').send(payload);
      expectError(response, 404, 'task_not_found');
    }

    const created = await agent.post(`/api/boards/${boardId}/tasks`).send({ title: 'Task' });
    for (const payload of [{}, { title: null }, { status: 'blocked' }, { dueDate: 'not-a-date' }, { extra: 1 }]) {
      const response = await agent.patch(`/api/tasks/${created.body.id}`).send(payload);
      expectError(response, 422, 'validation_error');
    }

    const badQuery = await agent.get(`/api/boards/${boardId}/tasks?status=blocked`);
    expectError(badQuery, 422, 'validation_error');
    const badQueryExtra = await agent.get(`/api/boards/${boardId}/tasks?owner=someone`);
    expectError(badQueryExtra, 422, 'validation_error');
  });

  it('paginates task lists with a stable cursor and combines filters', async () => {
    const { agent } = setup();
    await registerUser(agent);
    const boardId = await getStarterBoard(agent);

    const createdIds: string[] = [];
    for (let index = 0; index < 5; index++) {
      const response = await agent.post(`/api/boards/${boardId}/tasks`).send({
        title: `Task ${index}`,
        priority: index % 2 === 0 ? 'high' : 'low',
      });
      expect(response.status).toBe(201);
      createdIds.push(response.body.id as string);
    }

    const first = await agent.get(`/api/boards/${boardId}/tasks?limit=2`);
    expect(first.status).toBe(200);
    expect(first.body.tasks).toHaveLength(2);
    expect(first.body.hasMore).toBe(true);
    expect(first.body.nextCursor).toBeTypeOf('string');

    const seen = [...first.body.tasks.map((task: { id: string }) => task.id)];
    let cursor: string | null = first.body.nextCursor;
    let pages = 1;
    while (cursor) {
      const next = await agent.get(
        `/api/boards/${boardId}/tasks?limit=2&cursor=${encodeURIComponent(cursor)}`,
      );
      expect(next.status).toBe(200);
      pages++;
      seen.push(...next.body.tasks.map((task: { id: string }) => task.id));
      expect(next.body.hasMore).toBe(next.body.nextCursor !== null);
      cursor = next.body.nextCursor;
    }
    expect(pages).toBe(3);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(seen).toEqual([...createdIds].reverse());

    const high = await agent.get(`/api/boards/${boardId}/tasks?priority=high&limit=1`);
    expect(high.status).toBe(200);
    expect(high.body.tasks).toHaveLength(1);
    expect(high.body.tasks[0].priority).toBe('high');
    expect(high.body.hasMore).toBe(true);
    const highNext = await agent.get(
      `/api/boards/${boardId}/tasks?priority=high&limit=1&cursor=${encodeURIComponent(high.body.nextCursor)}`,
    );
    expect(highNext.status).toBe(200);
    expect(highNext.body.tasks).toHaveLength(1);
    expect(highNext.body.tasks[0].priority).toBe('high');
    expect(highNext.body.tasks[0].id).not.toBe(high.body.tasks[0].id);
    expect(high.body.tasks[0].id).not.toBe(highNext.body.tasks[0].id);

    const search = await agent.get(`/api/boards/${boardId}/tasks?q=Task+3`);
    expect(search.body.tasks.map((task: { title: string }) => task.title)).toEqual(['Task 3']);
    expect(search.body.hasMore).toBe(false);
    expect(search.body.nextCursor).toBeNull();

    for (const query of ['limit=0', 'limit=101', 'limit=abc', 'priority=urgent']) {
      const response = await agent.get(`/api/boards/${boardId}/tasks?${query}`);
      expectError(response, 422, 'validation_error');
    }
    for (const cursor of ['not-base64-json', 'e30', 'W10', 'WyJhIl0']) {
      const response = await agent.get(`/api/boards/${boardId}/tasks?cursor=${cursor}`);
      expectError(response, 400, 'invalid_cursor');
    }
  });

  it('keeps boards and tasks private to their owner', async () => {
    const { app, agent } = setup();
    await registerUser(agent);
    const boardId = await getStarterBoard(agent);
    const task = await agent.post(`/api/boards/${boardId}/tasks`).send({ title: 'Private task' });
    const taskId = task.body.id as string;

    const otherAgent = makeAgent(app);
    const registered = await registerUser(otherAgent, {
      name: 'Other Person',
      email: 'other@example.com',
    });
    expect(registered.response.status).toBe(201);
    const otherBoardId = await getStarterBoard(otherAgent);
    expect(otherBoardId).not.toBe(boardId);

    const forbidden = [
      await otherAgent.get(`/api/boards/${boardId}`),
      await otherAgent.patch(`/api/boards/${boardId}`).send({ name: 'Stolen' }),
      await otherAgent.delete(`/api/boards/${boardId}`),
      await otherAgent.get(`/api/boards/${boardId}/tasks`),
      await otherAgent.post(`/api/boards/${boardId}/tasks`).send({ title: 'Injected' }),
    ];
    for (const response of forbidden.slice(0, 3)) {
      expectError(response, 404, 'board_not_found');
    }
    for (const response of forbidden.slice(3)) {
      expectError(response, 404, 'board_not_found');
    }

    const taskForbidden = [
      await otherAgent.patch(`/api/tasks/${taskId}`).send({ status: 'done' }),
      await otherAgent.delete(`/api/tasks/${taskId}`),
    ];
    for (const response of taskForbidden) {
      expectError(response, 404, 'task_not_found');
    }

    const ownerTask = await agent.get(`/api/boards/${boardId}/tasks`);
    expect(ownerTask.body.tasks).toHaveLength(1);
    expect(ownerTask.body.tasks[0].status).toBe('todo');
  });

  it('cascades task deletion when a board is deleted', async () => {
    const { db, agent } = setup();
    await registerUser(agent);
    const board = await agent.post('/api/boards').send({ name: 'Temporary board' });
    const boardId = board.body.id as string;
    const task = await agent.post(`/api/boards/${boardId}/tasks`).send({ title: 'Temporary task' });
    const taskId = task.body.id as string;

    const deleted = await agent.delete(`/api/boards/${boardId}`);
    expect(deleted.status).toBe(204);
    const count = db.prepare('SELECT count(*) AS count FROM tasks WHERE board_id = ?').get(boardId) as {
      count: number;
    };
    expect(count.count).toBe(0);
    const patchDeleted = await agent.patch(`/api/tasks/${taskId}`).send({ status: 'done' });
    expectError(patchDeleted, 404, 'task_not_found');
  });
});
