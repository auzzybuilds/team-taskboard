import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { runMigrations } from '../src/db';
import { DEFAULT_USER, TEST_PASSWORD, makeAgent } from './helpers';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('persistence and migrations', () => {
  it('keeps users, sessions and tasks after closing and reopening the database file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdeck-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'nested', 'taskboard.db');

    const first = createApp({ dbPath, logRequests: false, authRateLimit: { max: 1000, windowMs: 60_000 } });
    const firstAgent = makeAgent(first.app);
    const registered = await firstAgent.post('/api/auth/register').send(DEFAULT_USER);
    expect(registered.status).toBe(201);
    const boards = await firstAgent.get('/api/boards');
    const boardId = boards.body.boards[0].id as string;
    const createdTask = await firstAgent
      .post(`/api/boards/${boardId}/tasks`)
      .send({ title: 'Survive a restart', priority: 'high' });
    expect(createdTask.status).toBe(201);
    const taskId = createdTask.body.id as string;
    first.db.close();

    const second = createApp({ dbPath, logRequests: false, authRateLimit: { max: 1000, windowMs: 60_000 } });
    try {
      const secondAgent = makeAgent(second.app);
      const login = await secondAgent
        .post('/api/auth/login')
        .send({ email: DEFAULT_USER.email, password: TEST_PASSWORD });
      expect(login.status).toBe(200);
      const tasks = await secondAgent.get(`/api/boards/${boardId}/tasks`);
      expect(tasks.status).toBe(200);
      expect(tasks.body.tasks).toHaveLength(1);
      expect(tasks.body.tasks[0]).toMatchObject({
        id: taskId,
        title: 'Survive a restart',
        priority: 'high',
      });
      const secondRun = runMigrations(second.db);
      expect(secondRun).toEqual([]);
    } finally {
      second.db.close();
    }
  });

  it('tracks checksums and refuses to start if an applied migration changed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdeck-migrations-'));
    tempDirs.push(dir);
    const migration = path.join(dir, '001_test.sql');
    fs.writeFileSync(migration, 'CREATE TABLE widgets (id INTEGER PRIMARY KEY);\n');

    const db = new Database(':memory:');
    try {
      expect(runMigrations(db, dir)).toEqual(['001_test.sql']);
      expect(runMigrations(db, dir)).toEqual([]);

      fs.writeFileSync(migration, 'CREATE TABLE widgets (id INTEGER PRIMARY KEY, name TEXT);\n');
      expect(() => runMigrations(db, dir)).toThrow(/changed after it was applied/);
    } finally {
      db.close();
    }
  });
});
