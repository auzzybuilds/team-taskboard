# TaskDeck — full-stack task board

[![CI](https://github.com/auzzybuilds/team-taskboard/actions/workflows/ci.yml/badge.svg)](https://github.com/auzzybuilds/team-taskboard/actions/workflows/ci.yml)

TaskDeck is a small full-stack task board. Each user gets a private workspace with boards and tasks. Tasks have a status (Todo, Doing, Done), a priority, an assignee name, optional notes and a due date. The app has a React front end, an Express JSON API, cookie-based sessions and a SQLite database.

## What it does

- Register, sign in, stay signed in and log out. If a session expires while the app is open, the next API call sends the user back to the sign-in screen.
- Create, rename and delete boards. New accounts start with a "My tasks" board.
- Create, edit, move and delete tasks.
- Filter a board's tasks by status, search text or priority.
- Show task counts per board and per column.
- Store data in a real SQLite database on disk (WAL mode, foreign keys on).
- Run backend tests, frontend tests and builds in GitHub Actions.
- Build and run as one small Docker image, or run the server and Vite dev server locally.

## Screens and flow

1. **Auth screen** — sign in or create an account. Passwords need at least 10 characters.
2. **Workspace** — a sidebar lists boards and a create-board form. The main area shows the selected board, its task composer, search and priority filters, and three columns: Todo, Doing, Done.
3. **Task card** — shows title, priority badge, notes, assignee, due date and a status selector. Edit opens an inline form. Delete removes the task immediately.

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
| `GET` | `/api/boards/{id}/tasks?status=&q=` | Cookie | Own tasks, optional status/search filter |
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
- Register and login have a fixed-window per-IP rate limit (20 attempts per 15 minutes by default).
- Writes under `/api` check the `Origin` header when present. A cross-origin value returns `403 csrf_failed` unless it is in `ALLOWED_ORIGINS` or matches the request host. Origins and allowed values are normalized through the URL parser, so case and trailing slashes do not cause false matches. This works with the `SameSite=Lax` cookie.

### Database and migrations

`server/migrations/001_init.sql` creates `users`, `sessions`, `boards` and `tasks` with foreign keys, check constraints and indexes. On startup, `openDatabase` enables foreign keys and a 5-second busy timeout, turns on WAL for file databases, then runs pending `.sql` migrations. Each migration runs in a transaction and writes a SHA-256 checksum to `schema_migrations`. If an applied file changed, startup stops and asks for a new migration.

Deleting a user cascades to sessions and boards; deleting a board cascades to its tasks. Every board and task query joins or filters by `boards.owner_id`.

### HTTP behavior

- Every response gets an `X-Request-ID`. One JSON log line per request records timestamp, level, request ID, method, full path without query string, status, duration and IP. No bodies, cookies, passwords or tokens are logged.
- Security headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and a restrictive Content Security Policy.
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
| `COOKIE_SECURE` | `false` | Add the `Secure` flag to the session cookie |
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
| Backend | `npm run test -w server` | **24 passed** in 3.13 s (4 test files) |
| Frontend | `npm run test -w web` | **12 passed** in 3.19 s (2 test files) |
| Build | `npm run build` | Server TypeScript build passed; Vite built 22 modules in 179 ms |

Built front-end files: `index.html` 0.61 kB, CSS 11.23 kB (3.18 kB gzip), JS 235.05 kB (72.27 kB gzip).

Backend tests use a fresh in-memory SQLite database per test and cover:

- Registration, scrypt hash format, hashed session tokens, starter board, duplicate email `409`.
- Validation errors, cross-origin write rejection, same-origin and allow-listed origins.
- Login success and identical failure responses, session expiry cleanup, logout isolation, Secure cookie option.
- Auth rate limit with `429` and `Retry-After`; bounds the limiter map under 10,000+ distinct keys.
- Board CRUD, task counts, task CRUD, status and text filters including escaped `%`, input validation, and empty `status=`/`q=` query values treated as omitted.
- Cross-user isolation on boards and tasks, cascade delete.
- Health, error envelopes, malformed and oversized JSON, malformed percent-encoding in a path, request logging full path without query string, security headers.
- File persistence across close/reopen, idempotent migrations and checksum mismatch refusal.

Frontend tests cover:

- Sign-in screen, switching to registration, registration submit and opening the board.
- Login error display from the API client.
- Creating a task, moving it to Done, editing a task and deleting a task.
- Search and priority filtering, creating a board, logging out, clearing the previous board's tasks when a board switch fails to load, and returning to sign-in when the session expires with a `401` during loading or a board refresh.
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

GitHub Actions runs both test suites, the build, `docker compose config --quiet` and `docker build` on every push.

## Design choices

- **Server-side sessions, not JWT in localStorage.** The cookie is HttpOnly, so page scripts cannot read the token. Deleting a session row revokes it immediately.
- **SQLite, not a separate database server.** One file is enough for a small personal/team board, with no extra service to run. `better-sqlite3` transactions keep registration, starter-board creation and session creation atomic.
- **Strict validation.** Request schemas reject unknown fields. Updates require at least one field. Query parameters are validated too.
- **Explicit ownership checks.** Every private route requires a session and filters by owner. Another user's board or task returns `404`.
- **Bounded queries.** Boards use indexed owner lookups. Tasks are filtered by `board_id` using an index. Search escapes `%`, `_` and `\` before using SQL `LIKE`.
- **Small dependencies.** Express, Zod, better-sqlite3, React and Vite. No ORM, no UI component library, no CSS framework.
- **Docker runs as the non-root `node` user** and stores the database in a volume.

## Limits

- **No live URL.** The available deployment accounts and tools did not allow creating a new public service for this repository. Run it locally with Docker Compose or Node. GitHub Actions builds the Docker image but does not push or deploy it.
- **Docker was not run in the authoring workspace.** There was no Docker daemon available. The built server and front end were tested directly with Node; the Dockerfile build is checked in CI.
- **Boards are private to one account.** There is no board sharing, team membership, invites, roles, mentions or comments. The assignee field is free text, not a linked user.
- **Single process, single SQLite file.** There is no horizontal scaling or shared session store. Running multiple app replicas against one SQLite file is not a supported deployment shape here.
- **Task lists are not paginated.** `GET /api/boards/{id}/tasks` returns all matching tasks for a board. The UI loads them into memory and filters client-side. This fits small boards, not tens of thousands of tasks.
- **Rate limits cover only register/login and are per process in memory.** They reset on restart, and there is no general API rate limit for other routes. The key is `req.ip`; behind a reverse proxy, Express trust-proxy settings must be configured or all clients may share one bucket. The limiter map is capped at 10,000 buckets and evicts the oldest bucket when a new IP arrives at the cap, so an old bucket can be dropped under heavy distinct-IP traffic.
- **Origin check allows requests with no `Origin` header, and `COOKIE_SECURE` defaults to `false` locally.** Requests without `Origin` keep curl and other non-browser clients working; browsers send `Origin` on cross-site writes, and `SameSite=Lax` is the first line of defense. Set `COOKIE_SECURE=true` and `ALLOWED_ORIGINS` for an HTTPS deployment.
- **No browser automation or visual check in this workspace.** Frontend behavior was tested in jsdom with a mocked API; the built page was checked with `curl`, but no real browser clicked through it here.
- **No account recovery.** There is no email verification, password reset, email change, account deletion, OAuth/SSO or multi-factor auth. Sessions last 7 days with no refresh rotation.
- **No real-time updates.** Two browsers do not sync live. There is no drag-and-drop ordering, task position, attachments, activity history, notifications, recurring tasks or undo.
- **Delete is immediate.** Deleting a board or task has no confirmation dialog or soft delete.
- **No search index.** Task search uses SQL `LIKE` over title, notes and assignee for one board.
- **Local test versions.** Verification ran on Node 24.22.1 and npm 11.19.1; CI targets Node 22. The lockfile pins exact dependency versions.

## License

MIT. See [LICENSE](LICENSE).
