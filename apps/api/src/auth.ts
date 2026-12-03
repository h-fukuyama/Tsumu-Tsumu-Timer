import type { Context, MiddlewareHandler } from 'hono';
import { now } from './clock';
import { sha256Hex } from './crypto';
import type { AppEnv } from './env';
import { ApiError } from './errors';

const DAY = 86_400_000;
const TOKEN_TTL = 90 * DAY;

/** 全角半角・大文字小文字・空白の違いを除いた形(ニックネームの同一判定) */
export function normKey(s: string): string {
  return s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}
/** 前後の空白を除き、連続する空白を1つにする */
export function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}
export const charLen = (s: string): number => Array.from(s).length;

/**
 * レート制限(1分の固定窓)。超えたら 429 RATE_LIMITED。
 * D1 に数える(KV などを増やさない)。1リクエスト1回の書き込みで、利用者が少ない間は十分。
 */
export async function rateLimit(db: D1Database, key: string, limit: number): Promise<void> {
  const at = now();
  const window = Math.floor(at / 60_000);
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN window = excluded.window THEN count + 1 ELSE 1 END,
         window = excluded.window
       RETURNING count`,
    )
    .bind(key, window)
    .first<{ count: number }>();
  if ((row?.count ?? 0) > limit) {
    const retry = Math.max(1, Math.ceil(((window + 1) * 60_000 - at) / 1000));
    throw new ApiError(429, 'RATE_LIMITED', '操作が多すぎます。少し待ってからお試しください', { retryAfterSec: retry });
  }
}

export function clientIp(c: Context<AppEnv>): string {
  return c.req.header('CF-Connecting-IP') ?? c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ?? 'local';
}

/** 認証系(登録・ログインなど): 1IPあたり10回/分 */
export const authRateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  await rateLimit(c.env.DB, `auth:${clientIp(c)}`, 10);
  await next();
};

/** 仮のPINのままでも使えるAPI(PINの変更、自分の情報の取得、ログアウト) */
const ALLOWED_WHILE_PIN_CHANGE = new Set(['PUT /me/pin', 'GET /me', 'POST /auth/logout']);

/** Bearer トークンを確かめ、ユーザーを c.var.user に入れる。1ユーザーあたり120回/分 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const header = c.req.header('Authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/.exec(header);
  if (!m) throw new ApiError(401, 'UNAUTHORIZED', 'ログインしてください');
  const tokenHash = await sha256Hex(m[1] as string);
  const at = now();
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.nickname, u.icon, u.pin_must_change AS mustChange, u.updated_at AS updatedAt, t.last_used_at AS lastUsed
       FROM auth_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.expires_at > ?`,
  )
    .bind(tokenHash, at)
    .first<{ id: string; nickname: string; icon: string | null; mustChange: number; updatedAt: number; lastUsed: number }>();
  if (!row) throw new ApiError(401, 'UNAUTHORIZED', 'ログインの有効期限が切れました。もう一度ログインしてください');

  await rateLimit(c.env.DB, `user:${row.id}`, 120);

  // 有効期限は最終利用から90日。毎回は書かず、1日以上たったときだけ延ばす
  if (at - row.lastUsed > DAY) {
    await c.env.DB.prepare(`UPDATE auth_tokens SET last_used_at = ?, expires_at = ? WHERE token_hash = ?`)
      .bind(at, at + TOKEN_TTL, tokenHash)
      .run();
  }

  const path = new URL(c.req.url).pathname.replace(/^\/api\/v1/, '');
  if (row.mustChange && !ALLOWED_WHILE_PIN_CHANGE.has(`${c.req.method} ${path}`)) {
    throw new ApiError(403, 'PIN_CHANGE_REQUIRED', 'PINを変更してください');
  }

  c.set('user', {
    id: row.id,
    nickname: row.nickname,
    icon: row.icon,
    mustChangePin: row.mustChange === 1,
    updatedAt: row.updatedAt,
    tokenHash,
  });
  await next();
};

export async function issueToken(db: D1Database, userId: string, token: string): Promise<void> {
  const at = now();
  await db
    .prepare(`INSERT INTO auth_tokens (token_hash, user_id, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?)`)
    .bind(await sha256Hex(token), userId, at, at, at + TOKEN_TTL)
    .run();
}
