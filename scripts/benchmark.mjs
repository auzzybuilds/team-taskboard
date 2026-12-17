#!/usr/bin/env node
// Loopback API benchmark for TaskDeck. Uses only Node built-ins and fetch.
// Run against a production-style server:
//   npm run build && node server/dist/index.js &
//   node scripts/benchmark.mjs --base-url http://127.0.0.1:3000

import { performance } from 'node:perf_hooks';

function parseArgs() {
  const args = {
    baseUrl: 'http://127.0.0.1:3000',
    concurrency: 20,
    tasks: 1000,
    lists: 2000,
    updates: 1000,
    health: 2000,
  };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--base-url') args.baseUrl = value;
    else if (key === '--concurrency') args.concurrency = Number(value);
    else if (key === '--tasks') args.tasks = Number(value);
    else if (key === '--lists') args.lists = Number(value);
    else if (key === '--updates') args.updates = Number(value);
    else if (key === '--health') args.health = Number(value);
    else throw new Error(`Unknown argument: ${key}`);
  }
  return args;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(sorted.length - 1, rank - 1)];
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

async function runScenario(name, total, concurrency, call) {
  let nextIndex = 0;
  const latencies = [];
  const errors = [];
  const started = performance.now();

  async function worker() {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= total) return;
      const begin = performance.now();
      try {
        const result = await call(index);
        latencies.push(performance.now() - begin);
        if (result !== 200 && result !== 201) {
          errors.push(`status ${result}`);
        }
      } catch (error) {
        latencies.push(performance.now() - begin);
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
  const elapsedMs = performance.now() - started;
  latencies.sort((a, b) => a - b);
  return {
    scenario: name,
    requests: total,
    concurrency,
    failures: errors.length,
    firstError: errors[0] ?? null,
    elapsedSeconds: round(elapsedMs / 1000, 3),
    requestsPerSecond: round(total / (elapsedMs / 1000), 1),
    p50Ms: round(percentile(latencies, 50), 2),
    p95Ms: round(percentile(latencies, 95), 2),
    p99Ms: round(percentile(latencies, 99), 2),
    maxMs: round(latencies[latencies.length - 1] ?? 0, 2),
  };
}

async function main() {
  const args = parseArgs();
  const baseUrl = args.baseUrl.replace(/\/$/, '');
  const email = `bench-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@example.com`;
  let cookie = '';

  async function request(path, init = {}) {
    const headers = { ...(init.headers ?? {}) };
    if (cookie) headers.Cookie = cookie;
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(`${baseUrl}${path}`, { ...init, headers });
  }

  const register = await request('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'Benchmark User', email, password: 'benchmark-password-123' }),
  });
  if (register.status !== 201) {
    throw new Error(`register failed: ${register.status} ${await register.text()}`);
  }
  const setCookies =
    typeof register.headers.getSetCookie === 'function'
      ? register.headers.getSetCookie()
      : [register.headers.get('set-cookie') ?? ''];
  cookie = setCookies.map((value) => value.split(';')[0]).filter(Boolean).join('; ');

  const boardsResponse = await request('/api/boards');
  if (boardsResponse.status !== 200) {
    throw new Error(`list boards failed: ${boardsResponse.status}`);
  }
  const boards = await boardsResponse.json();
  const boardId = boards.boards[0].id;
  const createdTaskIds = [];

  const scenarios = [];

  scenarios.push(
    await runScenario('health', args.health, args.concurrency, async () => {
      const response = await request('/api/health');
      await response.arrayBuffer();
      return response.status;
    }),
  );

  scenarios.push(
    await runScenario('create_task', args.tasks, args.concurrency, async (index) => {
      const response = await request(`/api/boards/${boardId}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: `Benchmark task ${index}`,
          notes: 'Measured task creation for the local API benchmark run.',
          priority: index % 3 === 0 ? 'high' : index % 3 === 1 ? 'medium' : 'low',
          assignee: index % 2 === 0 ? 'Avery' : 'Sam',
        }),
      });
      const body = await response.json();
      if (response.status === 201 && body?.id) createdTaskIds.push(body.id);
      return response.status;
    }),
  );

  scenarios.push(
    await runScenario('list_tasks_page_50', args.lists, args.concurrency, async () => {
      const response = await request(`/api/boards/${boardId}/tasks?limit=50`);
      await response.json();
      return response.status;
    }),
  );

  scenarios.push(
    await runScenario('update_task_status', args.updates, args.concurrency, async (index) => {
      const taskId = createdTaskIds[index % createdTaskIds.length];
      const response = await request(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: ['todo', 'doing', 'done'][index % 3] }),
      });
      await response.json();
      return response.status;
    }),
  );

  const boardResponse = await request(`/api/boards/${boardId}`);
  const board = await boardResponse.json();
  const verification = {
    createdTasks: createdTaskIds.length,
    boardTaskCount: board.taskCount,
    tasksMatch: createdTaskIds.length === args.tasks && board.taskCount === args.tasks,
  };

  const report = {
    baseUrl,
    node: process.version,
    settings: {
      concurrency: args.concurrency,
      createTasks: args.tasks,
      listRequests: args.lists,
      updateRequests: args.updates,
      healthRequests: args.health,
    },
    scenarios,
    verification,
  };
  console.log(JSON.stringify(report, null, 2));
  const failed = scenarios.some((scenario) => scenario.failures > 0);
  if (failed || !verification.tasksMatch) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
