import { Hono } from 'hono';
import type { AppEnv } from './env';
import { now } from './clock';
import { ApiError } from './errors';
import { registerRoutes } from './routes';

const app = new Hono<AppEnv>().basePath('/api/v1');

// すべての応答にサーバー時刻を付ける。端末は「サーバー時刻 − 端末時刻」の差を保存し、
// オフライン中の操作時刻の補正に使う(docs/design/API設計.md 1. 共通仕様)
app.use('*', async (c, next) => {
  await next();
  c.header('X-Server-Time', String(now()));
});

app.onError((err, c) => {
  if (err instanceof ApiError) {
    const retry = err.details.retryAfterSec;
    if (typeof retry === 'number') c.header('Retry-After', String(retry));
    return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
  }
  console.error(err);
  return c.json({ error: { code: 'INTERNAL', message: 'サーバーでエラーが発生しました', details: {} } }, 500);
});

app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: '見つかりません', details: {} } }, 404));

registerRoutes(app);

export default app;
