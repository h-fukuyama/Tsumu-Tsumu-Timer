import type { Hono } from 'hono';
import { authRateLimit, charLen, clean, issueToken, normKey, requireAuth } from './auth';
import { now } from './clock';
import { dummyVerify, hashPin, newToken, verifyPin } from './crypto';
import type { AppEnv } from './env';
import { ApiError } from './errors';
import { bad, readJson } from './http';

type App = Hono<AppEnv>;

const NICKNAME_MAX = 20;
const PIN_RE = /^\d{6}$/;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;
/** アイコンは、データURLの文字数で 50KB 相当(base64 は 4/3 倍)に制限する */
const ICON_MAX_CHARS = Math.ceil((50 * 1024 * 4) / 3) + 64;
const ICON_RE = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/;
const LOCKED_MSG = '何度も失敗したため、15分後にもう一度お試しください';

function checkNickname(raw: unknown): string {
  const nick = clean(typeof raw === 'string' ? raw : '');
  if (!nick) throw bad('ニックネームを入力してください', { field: 'nickname' });
  if (charLen(nick) > NICKNAME_MAX) throw bad(`ニックネームは${NICKNAME_MAX}文字までです`, { field: 'nickname' });
  return nick;
}
function checkPin(raw: unknown, field = 'pin'): string {
  if (typeof raw !== 'string' || !PIN_RE.test(raw)) throw bad('PINは6桁の数字で入力してください', { field });
  return raw;
}
function checkIcon(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || raw.length > ICON_MAX_CHARS || !ICON_RE.test(raw)) {
    throw bad('アイコンは、50KB以下の画像(WebP・JPEG・PNG)にしてください', { field: 'icon' });
  }
  return raw;
}

function userJson(u: { id: string; nickname: string; icon: string | null; updatedAt: number; mustChangePin: boolean }) {
  return {
    id: u.id,
    nickname: u.nickname,
    iconUrl: u.icon ? `/api/v1/users/${encodeURIComponent(u.nickname)}/icon?v=${u.updatedAt}` : null,
    mustChangePin: u.mustChangePin,
  };
}

// ---- ログインの失敗の記録(存在しないニックネームにも付ける) ----
type Attempt = { failed_count: number; locked_until: number | null };

async function getAttempt(db: D1Database, key: string): Promise<Attempt | null> {
  return db.prepare(`SELECT failed_count, locked_until FROM login_attempts WHERE nickname_key = ?`).bind(key).first<Attempt>();
}
function lockedError(until: number): ApiError {
  return new ApiError(429, 'LOGIN_LOCKED', LOCKED_MSG, {
    lockedUntil: until,
    retryAfterSec: Math.max(1, Math.ceil((until - now()) / 1000)),
  });
}
/** ロック中なら 429 を投げる。ロックの期限が過ぎていれば、記録を消す */
async function assertNotLocked(db: D1Database, key: string): Promise<void> {
  const a = await getAttempt(db, key);
  if (!a?.locked_until) return;
  if (a.locked_until > now()) throw lockedError(a.locked_until);
  await db.prepare(`DELETE FROM login_attempts WHERE nickname_key = ?`).bind(key).run();
}
/** 失敗を1回数える。5回目でロックして、LOGIN_LOCKED を投げる。そうでなければ INVALID_CREDENTIALS */
async function recordFailure(db: D1Database, key: string, message: string): Promise<never> {
  const at = now();
  const row = await db
    .prepare(
      `INSERT INTO login_attempts (nickname_key, failed_count, locked_until, updated_at) VALUES (?, 1, NULL, ?)
       ON CONFLICT(nickname_key) DO UPDATE SET failed_count = failed_count + 1, updated_at = excluded.updated_at
       RETURNING failed_count`,
    )
    .bind(key, at)
    .first<{ failed_count: number }>();
  const count = row?.failed_count ?? 1;
  if (count >= MAX_FAILS) {
    const until = at + LOCK_MS;
    await db.prepare(`UPDATE login_attempts SET locked_until = ? WHERE nickname_key = ?`).bind(until, key).run();
    throw lockedError(until);
  }
  throw new ApiError(401, 'INVALID_CREDENTIALS', message, { remaining: MAX_FAILS - count });
}
const clearAttempt = (db: D1Database, key: string) =>
  db.prepare(`DELETE FROM login_attempts WHERE nickname_key = ?`).bind(key).run();

type UserRow = { id: string; nickname: string; icon: string | null; pin_hash: string; pin_must_change: number; updated_at: number };

export function registerAuthRoutes(app: App): void {
  // ---- 認証(トークンなし。1IPあたり10回/分) ----
  app.post('/auth/register', authRateLimit, async (c) => {
    const body = await readJson(c.req.raw);
    const nickname = checkNickname(body.nickname);
    const pin = checkPin(body.pin);
    const icon = checkIcon(body.icon);
    const key = normKey(nickname);
    const db = c.env.DB;

    const taken = await db.prepare(`SELECT 1 AS x FROM users WHERE nickname_key = ?`).bind(key).first();
    if (taken) throw new ApiError(409, 'NICKNAME_TAKEN', 'このニックネームは使われています');

    const id = `u_${crypto.randomUUID()}`;
    const at = now();
    const pinHash = await hashPin(pin, c.env.PIN_PEPPER);
    try {
      await db
        .prepare(
          `INSERT INTO users (id, nickname, nickname_key, icon, pin_hash, pin_must_change, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
        )
        .bind(id, nickname, key, icon, pinHash, at, at)
        .run();
    } catch (e) {
      // 同時に同じニックネームが登録されたとき(一意制約)
      if (String(e).includes('UNIQUE')) throw new ApiError(409, 'NICKNAME_TAKEN', 'このニックネームは使われています');
      throw e;
    }
    const token = newToken();
    await issueToken(db, id, token);
    return c.json({ user: userJson({ id, nickname, icon, updatedAt: at, mustChangePin: false }), token }, 201);
  });

  app.post('/auth/login', authRateLimit, async (c) => {
    const body = await readJson(c.req.raw);
    const nickname = clean(typeof body.nickname === 'string' ? body.nickname : '');
    const pin = typeof body.pin === 'string' ? body.pin : '';
    const key = normKey(nickname);
    const db = c.env.DB;

    await assertNotLocked(db, key);
    const user = key
      ? await db
          .prepare(`SELECT id, nickname, icon, pin_hash, pin_must_change, updated_at FROM users WHERE nickname_key = ?`)
          .bind(key)
          .first<UserRow>()
      : null;
    let ok = false;
    if (user) ok = await verifyPin(pin, c.env.PIN_PEPPER, user.pin_hash);
    else await dummyVerify(pin, c.env.PIN_PEPPER);
    if (!user || !ok) await recordFailure(db, key, 'ニックネームまたはPINが違います');

    const u = user as UserRow;
    await clearAttempt(db, key);
    const token = newToken();
    await issueToken(db, u.id, token);
    const mustChangePin = u.pin_must_change === 1;
    return c.json({
      token,
      user: userJson({ id: u.id, nickname: u.nickname, icon: u.icon, updatedAt: u.updated_at, mustChangePin }),
      pinChangeRequired: mustChangePin,
    });
  });

  /** 画面のための追加(API設計 v0.6): ニックネームが使えるか。登録の1ステップ目で使う */
  app.get('/auth/nickname-available', authRateLimit, async (c) => {
    const nickname = checkNickname(c.req.query('nickname'));
    const row = await c.env.DB.prepare(`SELECT 1 AS x FROM users WHERE nickname_key = ?`).bind(normKey(nickname)).first();
    return c.json({ available: !row });
  });

  /**
   * 画面のための追加(API設計 v0.6): そのニックネームがロック中か。再読み込みのあとでも、PINを入れる前にロックを見せる。
   * 存在しないニックネームも、ロック中でないものも、同じ `null` を返す。
   */
  app.get('/auth/lock', authRateLimit, async (c) => {
    const key = normKey(clean(c.req.query('nickname') ?? ''));
    const a = key ? await getAttempt(c.env.DB, key) : null;
    const until = a?.locked_until && a.locked_until > now() ? a.locked_until : null;
    return c.json({ lockedUntil: until });
  });

  // ---- 以降はログインが必要 ----
  app.post('/auth/logout', requireAuth, async (c) => {
    await c.env.DB.prepare(`DELETE FROM auth_tokens WHERE token_hash = ?`).bind(c.var.user.tokenHash).run();
    return c.body(null, 204);
  });

  app.get('/me', requireAuth, (c) => c.json({ user: userJson(c.var.user) }));

  app.patch('/me', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const u = c.var.user;
    if (body.nickname === undefined) throw bad('変更する項目がありません');
    const nickname = checkNickname(body.nickname);
    const key = normKey(nickname);
    const taken = await c.env.DB.prepare(`SELECT id FROM users WHERE nickname_key = ? AND id <> ?`).bind(key, u.id).first();
    if (taken) throw new ApiError(409, 'NICKNAME_TAKEN', 'このニックネームは使われています');
    const at = now();
    try {
      await c.env.DB.prepare(`UPDATE users SET nickname = ?, nickname_key = ?, updated_at = ? WHERE id = ?`)
        .bind(nickname, key, at, u.id)
        .run();
    } catch (e) {
      if (String(e).includes('UNIQUE')) throw new ApiError(409, 'NICKNAME_TAKEN', 'このニックネームは使われています');
      throw e;
    }
    return c.json({ user: userJson({ ...u, nickname, updatedAt: at }) });
  });

  app.put('/me/icon', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const u = c.var.user;
    const icon = checkIcon(body.icon);
    const at = now();
    await c.env.DB.prepare(`UPDATE users SET icon = ?, updated_at = ? WHERE id = ?`).bind(icon, at, u.id).run();
    return c.json({ user: userJson({ ...u, icon, updatedAt: at }) });
  });

  app.put('/me/pin', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const u = c.var.user;
    const newPin = checkPin(body.newPin, 'newPin');
    const currentPin = typeof body.currentPin === 'string' ? body.currentPin : '';
    const db = c.env.DB;
    const key = normKey(u.nickname);

    await assertNotLocked(db, key);
    const row = await db.prepare(`SELECT pin_hash FROM users WHERE id = ?`).bind(u.id).first<{ pin_hash: string }>();
    if (!row || !(await verifyPin(currentPin, c.env.PIN_PEPPER, row.pin_hash))) {
      await recordFailure(db, key, '現在のPINが違います');
    }
    const pinHash = await hashPin(newPin, c.env.PIN_PEPPER);
    await db.batch([
      db.prepare(`UPDATE users SET pin_hash = ?, pin_must_change = 0, updated_at = ? WHERE id = ?`).bind(pinHash, now(), u.id),
      // 他の端末のトークンは失効する(この端末は維持)
      db.prepare(`DELETE FROM auth_tokens WHERE user_id = ? AND token_hash <> ?`).bind(u.id, u.tokenHash),
      db.prepare(`DELETE FROM login_attempts WHERE nickname_key = ?`).bind(key),
    ]);
    return c.body(null, 204);
  });

  app.delete('/me', requireAuth, async (c) => {
    // 外部キーの CASCADE で、カテゴリ・タスク・回・トークンも消える
    await c.env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(c.var.user.id).run();
    return c.body(null, 204);
  });

  // ---- アイコン(<img> から読むため、トークンなし。キャッシュ可) ----
  app.get('/users/:nickname/icon', async (c) => {
    const key = normKey(decodeURIComponent(c.req.param('nickname')));
    const row = await c.env.DB.prepare(`SELECT icon FROM users WHERE nickname_key = ?`).bind(key).first<{ icon: string | null }>();
    const m = row?.icon ? ICON_RE.exec(row.icon) : null;
    if (!m) throw new ApiError(404, 'NOT_FOUND', '見つかりません');
    const bin = atob(m[2] as string);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return c.body(bytes, 200, { 'Content-Type': m[1] as string, 'Cache-Control': 'public, max-age=3600' });
  });
}
