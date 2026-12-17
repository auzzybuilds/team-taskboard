import path from 'node:path';
import { createApp } from './app';
import { log } from './logger';

const port = Number(process.env.PORT ?? 3000);
const dbPath = process.env.DATABASE_PATH ?? path.resolve(process.cwd(), 'data', 'taskboard.db');
const webDist = process.env.WEB_DIST ?? path.resolve(__dirname, '..', '..', 'web', 'dist');
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

const { app, db } = createApp({
  dbPath,
  webDist,
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  trustProxy: process.env.TRUST_PROXY === 'true',
  allowedOrigins,
  logRequests: process.env.LOG_REQUESTS !== 'false',
  authRateLimit: {
    max: Number(process.env.AUTH_RATE_LIMIT_MAX ?? 20),
    windowMs: Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000),
  },
});

const server = app.listen(port, '0.0.0.0', () => {
  log('info', 'server_started', { port, dbPath, webDist });
});

function shutdown(signal: string): void {
  log('info', 'server_stopping', { signal });
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
