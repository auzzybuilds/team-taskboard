# TaskDeck — full-stack task board

[![CI](https://github.com/verkstaddev/team-taskboard/actions/workflows/ci.yml/badge.svg)](https://github.com/verkstaddev/team-taskboard/actions/workflows/ci.yml)

TaskDeck is a small full-stack task board. Each user gets a private workspace with boards and tasks. Tasks have a status (Todo, Doing, Done), a priority, an assignee name, optional notes and a due date. The app has a React front end, an Express JSON API, cookie-based sessions and a SQLite database.

## What it does

- Register, sign in, stay signed in and log out. If a session expires while the app is open, the next API call sends the user back to the sign-in screen.
- Create, rename and delete boards. New accounts start with a "My tasks" board.
- Create, edit, move and delete tasks.
- Filter a board's tasks by status, search text or priority (`GET /api/boards/{id}/tasks` supports `status`, `priority` and `q`).
- Load large boards in pages: the API uses keyset cursor pagination (50 tasks by default, 100 maximum) and the UI has a "Load more tasks" button.
- Show task counts per board and per column.
- Store data in a real SQLite database on disk (WAL mode, foreign keys on).
- Run backend tests, frontend tests and builds in GitHub Actions.
- Build and run as one small Docker image, or run the server and Vite dev server locally.

## Screens and flow

1. **Auth screen** — sign in or create an account. Passwords need at least 10 characters.
2. **Workspace** — a sidebar lists boards and a create-board form. The main area shows the selected board, its task composer, search and priority filters, and three columns: Todo, Doing, Done.
3. **Task card** — shows title, priority badge, notes, assignee, due date and a status selector. Edit opens an inline form. Delete asks for inline confirmation before removing the task. Board deletion also asks for inline confirmation.

There is no drag-and-drop. Change status with the select on a task card.

## API

All responses are JSON except `204` responses. Errors use one shape:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Request validation failed.",
    "details": [{ "field": "title", "message": "Task title is required." }]
  },
  "requestId": "39d96f5b17fb4a8a"
}
```

| Method | Path | Auth | Result |
| --- | --- | --- | --- |
| `GET` | `/api/health` | No | `{ "status": "ok" }` after a database query |
| `POST` | `/api/auth/register` | No | Create account + starter board, set cookie (`201`) |
| `POST` | `/api/auth/login` | No | Verify password, set cookie |
| `POST` | `/api/auth/logout` | Cookie | Delete current session, clear cookie (`204`) |
| `GET` | `/api/auth/me` | Cookie | Current user |
| `GET` | `/api/boards` | Cookie | Own boards with task counts |
| `POST` | `/api/boards` | Cookie | Create board (`201`) |
| `GET` | `/api/boards/{id}` | Cookie | One own board with counts |
| `PATCH` | `/api/boards/{id}` | Cookie | Rename board or change description |
| `DELETE` | `/api/boards/{id}` | Cookie | Delete board and its tasks (`204`) |
| `GET` | `/api/boards/{id}/tasks?status=&priority=&q=&limit=&cursor=` | Cookie | Own tasks as `{ tasks, hasMore, nextCursor }`; optional status, priority and search filters; `limit` 1-100 (default 50) |
| `POST` | `/api/boards/{id}/tasks` | Cookie | Create task (`201`) |
| `PATCH` | `/api/tasks/{id}` | Cookie | Update task fields |
| `DELETE` | `/api/tasks/{id}` | Cookie | Delete task (`204`) |

Resources owned by another user return `404` so their existence is not leaked.

## Architecture in plain words

The repository is an npm workspace with two packages:

- `server/` — TypeScript + Express 5 API, `better-sqlite3` database access, Zod validation, scrypt password hashing, cookie sessions and tests with Vitest + Supertest.
- `web/` — React 19 + TypeScript single-page app built with Vite. Components are split into `AuthScreen`, `BoardWorkspace`, `TaskComposer`, `TaskCard` and a small `api` client. Tests use Vitest, jsdom and Testing Library.

In production, Express serves the built files from `web/dist` and the `/api` routes from the same origin. A non-API `GET` falls back to `index.html` so client-side navigation works. In development, Vite runs on port 5173 and proxies `/api` to Express on port 3000.

### Auth and sessions

- Passwords are hashed with Node's scrypt: 16-byte random salt, N=16384, r=8, p=1, 64-byte key, stored as `scrypt$N$r$p$salt$hash`. Verification uses `timingSafeEqual`.
- A login creates a random 32-byte token. The browser gets it in a `taskdeck_session` cookie with `HttpOnly`, `SameSite=Lax`, `Path=/` and a 7-day lifetime. The database stores only the SHA-256 hash of the token in `sessions`.
- `requireAuth` hashes the cookie value and joins the session row to the user. Logout deletes that session row, so the cookie stops working immediately.
- A wrong password and an unknown email return the same `401 invalid_credentials` response. Unknown emails still run a dummy scrypt verification.
- Register and login have a fixed-window per-IP rate limit (20 attempts per 15 minutes by default). `TRUST_PROXY=true` tells Express to trust exactly one reverse-proxy hop, so `req.ip` uses the rightmost `X-Forwarded-For` address and `req.protocol` uses `X-Forwarded-Proto`. The default is `false`, so a direct client cannot spoof its address with a header.
- Writes under `/api` check the `Origin` header when present. A cross-origin value returns `403 csrf_failed` unless it is in `ALLOWED_ORIGINS` or matches the request host. Origins and allowed values are normalized through the URL parser, so case and trailing slashes do not cause false matches. This works with the `SameSite=Lax` cookie.

### Database and migrations

`server/migrations/001_init.sql` creates `users`, `sessions`, `boards` and `tasks` with foreign keys, check constraints and indexes. On startup, `openDatabase` enables foreign keys and a 5-second busy timeout, turns on WAL for file databases, then runs pending `.sql` migrations. Each migration runs in a transaction and writes a SHA-256 checksum to `schema_migrations`. If an applied file changed, startup stops and asks for a new migration.

Deleting a user cascades to sessions and boards; deleting a board cascades to its tasks. Every board and task query joins or filters by `boards.owner_id`.

### HTTP behavior

- Every response gets an `X-Request-ID`. One JSON log line per request records timestamp, level, request ID, method, full path without query string, status, duration and IP. No bodies, cookies, passwords or tokens are logged.
- Security headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), geolocation=(), microphone=()`, a restrictive Content Security Policy and, when `COOKIE_SECURE=true`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- API responses send `Cache-Control: no-store`.
- JSON bodies are limited to 64 KB. Malformed JSON returns `400 invalid_json`; oversized bodies return `413 payload_too_large`; schema failures return `422 validation_error` with field names and messages.
- Unhandled errors return a generic `500 internal_error` and log the stack server-side.

## Run locally

Requires Node.js 22 or newer.

### Production-style local run (one server)

```bash
npm ci
npm run build
DATABASE_PATH=./data/taskboard.db COOKIE_SECURE=false PORT=3000 node server/dist/index.js
```

Open <http://localhost:3000>. The server creates the SQLite file and runs migrations on first start. The built front end is served by Express.

### Development (two servers)

Terminal 1:

```bash
npm run dev:server
```

Terminal 2:

```bash
npm run dev:web
```

Open <http://localhost:5173>. Vite proxies `/api` to `http://127.0.0.1:3000`.

### Docker Compose

```bash
docker compose up --build
```

Open <http://localhost:3000>. Data is stored in the `taskdeck_data` volume. For HTTPS deployments, set `COOKIE_SECURE=true` and `ALLOWED_ORIGINS=https://your-domain`.

### Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DATABASE_PATH` | `./data/taskboard.db` | SQLite file path |
| `WEB_DIST` | `../web/dist` relative to the server directory | Built front end directory |
| `COOKIE_SECURE` | `false` | Add the `Secure` flag to the session cookie and send HSTS |
| `TRUST_PROXY` | `false` | Trust one reverse-proxy hop for `req.ip` and `req.protocol` |
| `ALLOWED_ORIGINS` | empty | Comma-separated extra origins allowed for writes |
| `AUTH_RATE_LIMIT_MAX` | `20` | Register/login attempts per IP per window |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `900000` | Rate-limit window in milliseconds |
| `LOG_REQUESTS` | `true` | Set to `false` to turn off request log lines |

## Tests

```bash
npm run test -w server
npm run test -w web
npm run build
```

Local results on December 17, 2026 (Node 24.22.1, Linux x86_64):

| Suite | Command | Result |
| --- | --- | --- |
| Backend | `npm run test -w server` | **28 passed** in 3.29 s (4 test files) |
| Frontend | `npm run test -w web` | **14 passed** in 3.23 s (2 test files) |
| Build | `npm run build` | Server TypeScript build passed; Vite built 22 modules in 177 ms |

Built front-end files: `index.html` 0.61 kB, CSS 11.30 kB (3.19 kB gzip), JS 237.29 kB (72.84 kB gzip).

Backend tests use a fresh in-memory SQLite database per test and cover:

- Registration, scrypt hash format, hashed session tokens, starter board, duplicate email `409`.
- Validation errors, cross-origin write rejection, same-origin and allow-listed origins.
- Login success and identical failure responses, session expiry cleanup, logout isolation, Secure cookie option.
- Auth rate limit with `429` and `Retry-After`; bounds the limiter map under 10,000+ distinct keys; ignores `X-Forwarded-For` by default and uses the rightmost hop and HTTPS origin when `TRUST_PROXY=true`.
- Board CRUD, task counts, task CRUD, status/priority/text filters including escaped `%`, input validation, empty query values treated as omitted, cursor pagination across pages, invalid cursor rejection, and `limit` bounds.
- Cross-user isolation on boards and tasks, cascade delete.
- Health, error envelopes, malformed and oversized JSON, malformed percent-encoding in a path, request logging full path without query string, security headers.
- File persistence across close/reopen, idempotent migrations and checksum mismatch refusal.

Frontend tests cover:

- Sign-in screen, switching to registration, registration submit and opening the board.
- Login error display from the API client.
- Creating a task, moving it to Done, editing a task and deleting a task.
- Search and priority filtering, loading the next task page, delete confirmations for tasks and boards, creating a board, logging out, clearing the previous board's tasks when a board switch fails to load, and returning to sign-in when the session expires with a `401` during loading or a board refresh.
- API client JSON headers, credentials, error mapping and `204` handling.

The front end is tested in jsdom with a mocked API client. No browser end-to-end suite runs in CI.

### End-to-end smoke test on the built server

I ran `node server/dist/index.js` with a real SQLite file and sent real HTTP requests with `curl`:

- `GET /` returned `200` with `<title>TaskDeck — simple task board</title>`.
- `POST /api/auth/register` returned `201` and set the `taskdeck_session` cookie.
- `GET /api/boards` returned the starter "My tasks" board.
- `POST /api/boards/{id}/tasks` returned `201` for a high-priority task.
- `PATCH /api/tasks/{id}` moved it to `done`; the board then reported `taskCount: 1, counts: { todo: 0, doing: 0, done: 1 }`.
- `POST /api/auth/logout` returned `204`; the next `GET /api/auth/me` returned `401 unauthorized`.

GitHub Actions runs both test suites, the build, `docker compose config --quiet`, `docker build`, and a container smoke test on every push. The smoke test starts the built image, checks `/api/health`, loads the HTML shell, registers a user through the real cookie flow and reads the starter board.

## Benchmark

`scripts/benchmark.mjs` is a dependency-free Node script that uses `fetch` against a running production-style server. It registers one benchmark user, runs health, task create, task list (page of 50), and task update scenarios, then checks that the board task count matches the number of created tasks.

```bash
npm run build
DATABASE_PATH=./data/taskboard.db LOG_REQUESTS=false AUTH_RATE_LIMIT_MAX=1000 node server/dist/index.js &
npm run bench -- --base-url http://127.0.0.1:3000 --concurrency 20 --tasks 1000 --lists 2000 --updates 1000 --health 2000
```

Measured on December 17, 2026 (Node 24.22.1, Linux amd64, 2 vCPU shared VM, loopback HTTP, SQLite WAL, request logging off). All scenarios reported **0 failures** and the board held all 1,000 created tasks.

| Scenario | Requests | Concurrency | Throughput | p50 | p95 | p99 | Max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `GET /api/health` | 2,000 | 20 | 2,050.6 req/s | 7.77 ms | 22.32 ms | 55.83 ms | 65.17 ms |
| `POST /api/boards/{id}/tasks` (create) | 1,000 | 20 | 1,023.7 req/s | 17.50 ms | 33.85 ms | 47.03 ms | 52.52 ms |
| `GET /api/boards/{id}/tasks?limit=50` (1,000 tasks on board) | 2,000 | 20 | 846.8 req/s | 20.86 ms | 44.12 ms | 61.28 ms | 126.38 ms |
| `PATCH /api/tasks/{id}` (status change) | 1,000 | 20 | 1,980.8 req/s | 8.84 ms | 18.60 ms | 22.95 ms | 24.34 ms |

The client and server shared the same two-core VM, so client CPU competes with server CPU. These are loopback baseline numbers, not a capacity claim.

## Design choices

- **Server-side sessions, not JWT in localStorage.** The cookie is HttpOnly, so page scripts cannot read the token. Deleting a session row revokes it immediately.
- **SQLite, not a separate database server.** One file is enough for a small personal/team board, with no extra service to run. `better-sqlite3` transactions keep registration, starter-board creation and session creation atomic.
- **Strict validation.** Request schemas reject unknown fields. Updates require at least one field. Query parameters are validated too.
- **Explicit ownership checks.** Every private route requires a session and filters by owner. Another user's board or task returns `404`.
- **Bounded queries.** Boards use indexed owner lookups. Tasks are filtered by `board_id` and ordered by `(created_at DESC, id DESC)` using an index, with keyset pagination (`limit` 1-100, default 50). Search escapes `%`, `_` and `\` before using SQL `LIKE`.
- **Small dependencies.** Express, Zod, better-sqlite3, React and Vite. No ORM, no UI component library, no CSS framework.
- **UI state races are guarded.** Board refresh responses are sequenced so an older response cannot overwrite a newer one. Board actions are disabled while a request is in flight. Delete buttons ask for inline confirmation.

## Limits

- **No live URL.** The available deployment accounts and tools did not allow creating a new public service for this repository. Run it locally with Docker Compose or Node. GitHub Actions builds the Docker image but does not push or deploy it.
- **Docker was not run in the authoring workspace.** There was no Docker daemon available. The built server and front end were tested directly with Node; CI builds the image and runs the container smoke test.
- **Boards are private to one account.** There is no board sharing, team membership, invites, roles, mentions or comments. The assignee field is free text, not a linked user.
- **Single process, single SQLite file.** There is no horizontal scaling or shared session store. Running multiple app replicas against one SQLite file is not a supported deployment shape here.
- **Pagination and filtering are API-driven.** `GET /api/boards/{id}/tasks` returns at most 100 tasks per page (default 50) with a keyset cursor. The UI loads 50 at a time, shows "Load more tasks" when `hasMore` is true, and sends search text (after a 250 ms pause) and priority to the API so filters cover more than the loaded page. The summary chips count the loaded pages only; the sidebar task count comes from the server. Tasks are still loaded into memory once fetched, so this is not a virtualized table for very large boards.
- **Rate limits cover only register/login and are per process in memory.** They reset on restart, and there is no general API rate limit for other routes. The key is `req.ip`; set `TRUST_PROXY=true` behind one reverse proxy or all clients share the proxy bucket. The limiter map is capped at 10,000 buckets and evicts the oldest bucket when a new IP arrives at the cap, so an old bucket can be dropped under heavy distinct-IP traffic.
- **Origin check allows requests with no `Origin` header, and `COOKIE_SECURE` defaults to `false` locally.** Requests without `Origin` keep curl and other non-browser clients working; browsers send `Origin` on cross-site writes, and `SameSite=Lax` is the first line of defense. Set `COOKIE_SECURE=true` and `ALLOWED_ORIGINS` for an HTTPS deployment.
- **No browser automation or visual check in this workspace.** Frontend behavior was tested in jsdom with a mocked API; the built page was checked with `curl` and the container smoke test, but no real browser clicked through it here.
- **No account recovery.** There is no email verification, password reset, email change, account deletion, OAuth/SSO or multi-factor auth. Sessions last 7 days with no refresh rotation.
- **No real-time updates.** Two browsers do not sync live. There is no drag-and-drop ordering, task position, attachments, activity history, notifications, recurring tasks or undo.
- **Delete has no undo.** Deleting a task or board asks for inline confirmation first, but there is no soft delete or restore.
- **No search index.** Task search uses SQL `LIKE` over title, notes and assignee for one board.
- **Local test versions.** Verification ran on Node 24.22.1 and npm 11.19.1; CI targets Node 22. The lockfile pins exact dependency versions.

## License

MIT. See [LICENSE](LICENSE).
