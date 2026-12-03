// 認証・ユーザーのAPI(docs/design/API設計.md 1., 3.1, 3.2, 3.2b)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, newEnv, client } from './helpers.mjs';

const T0 = 1_764_547_200_000;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const { app, setClock } = await loadApp();
let ctx;
let api;
let clock;
let n = 0;

beforeEach(() => {
  ctx = newEnv();
  clock = T0;
  setClock(() => clock);
  // 環境(DB)はテストごとに新しい。IPも変えて、レート制限の確認以外には影響しないようにする
  api = client(app, ctx.env, { ip: `198.51.100.${++n}` });
});

const reg = (nickname = 'たろう', pin = '123456', extra = {}) => api.post('/auth/register', { json: { nickname, pin, ...extra } });
const login = (nickname, pin) => api.post('/auth/login', { json: { nickname, pin } });

test('登録するとトークンとユーザーが返り、そのトークンで /me が読める', async () => {
  const r = await reg();
  assert.equal(r.status, 201);
  assert.equal(r.data.user.nickname, 'たろう');
  assert.equal(r.data.user.iconUrl, null);
  assert.equal(r.data.user.mustChangePin, false);
  assert.ok(r.data.token.length >= 40);
  assert.equal(r.headers.get('X-Server-Time'), String(T0));
  const me = await api.get('/me', { token: r.data.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.id, r.data.user.id);
});

test('PINは保存されない(ハッシュだけ。トークンもハッシュだけ)', async () => {
  const r = await reg();
  const u = ctx.raw.prepare('SELECT pin_hash FROM users').get();
  assert.ok(u.pin_hash.startsWith('pbkdf2$'));
  assert.ok(!u.pin_hash.includes('123456'));
  const t = ctx.raw.prepare('SELECT token_hash FROM auth_tokens').get();
  assert.notEqual(t.token_hash, r.data.token);
});

test('ニックネームは、全角半角・大小・空白の違いを同一視して一意', async () => {
  assert.equal((await reg('Taro')).status, 201);
  for (const name of ['taro', 'ＴＡＲＯ', '  Taro ']) {
    const r = await reg(name);
    assert.equal(r.status, 409, name);
    assert.equal(r.data.error.code, 'NICKNAME_TAKEN');
  }
  assert.equal((await api.get('/auth/nickname-available?nickname=TARO')).data.available, false);
  assert.equal((await api.get('/auth/nickname-available?nickname=jiro')).data.available, true);
});

test('入力の検証: ニックネーム(空・21文字)・PIN(6桁の数字以外)・アイコン(大きすぎ・形式違い)', async () => {
  for (const json of [
    { nickname: '', pin: '123456' },
    { nickname: 'あ'.repeat(21), pin: '123456' },
    { nickname: 'a', pin: '12345' },
    { nickname: 'a', pin: '12345a' },
    { nickname: 'a', pin: '123456', icon: 'data:text/html;base64,AAAA' },
    { nickname: 'a', pin: '123456', icon: `data:image/png;base64,${'A'.repeat(70_000)}` },
  ]) {
    const r = await api.post('/auth/register', { json });
    assert.equal(r.status, 400, JSON.stringify(json).slice(0, 60));
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
  }
  assert.equal((await reg('あ'.repeat(20))).status, 201);
});

test('アイコンつきで登録でき、画像として取得できる(トークンなし)', async () => {
  const r = await reg('えもじ', '123456', { icon: `data:image/png;base64,${PNG}` });
  assert.equal(r.status, 201);
  assert.match(r.data.user.iconUrl, /^\/api\/v1\/users\/%E3%81%88.*\/icon\?v=\d+$/);
  const img = await api.get(r.data.user.iconUrl.replace('/api/v1', ''));
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('Content-Type'), 'image/png');
  assert.equal((await api.get('/users/nobody/icon')).status, 404);
});

test('ログイン: 成功すると別のトークンが返る。ニックネームの違い(全角半角・大小)は同一視', async () => {
  const r = await reg('Taro');
  const l = await login('ｔａｒｏ', '123456');
  assert.equal(l.status, 200);
  assert.equal(l.data.pinChangeRequired, false);
  assert.equal(l.data.user.id, r.data.user.id);
  assert.notEqual(l.data.token, r.data.token);
});

test('PINが違う場合と、存在しないニックネームは、同じ 401 INVALID_CREDENTIALS', async () => {
  await reg();
  const a = await login('たろう', '000000');
  const b = await login('いない人', '000000');
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.data.error.code, 'INVALID_CREDENTIALS');
  assert.equal(a.data.error.message, b.data.error.message);
});

test('5回連続で失敗すると15分ロック。ロック中は正しいPINでも 429 LOGIN_LOCKED(Retry-Afterつき)', async () => {
  await reg();
  for (let i = 1; i <= 4; i++) {
    const r = await login('たろう', '000000');
    assert.equal(r.status, 401);
    assert.equal(r.data.error.details.remaining, 5 - i);
  }
  const fifth = await login('たろう', '000000');
  assert.equal(fifth.status, 429);
  assert.equal(fifth.data.error.code, 'LOGIN_LOCKED');
  assert.equal(fifth.data.error.details.lockedUntil, T0 + 15 * 60_000);
  assert.equal(fifth.headers.get('Retry-After'), '900');
  assert.equal((await api.get('/auth/lock?nickname=たろう')).data.lockedUntil, T0 + 15 * 60_000);

  clock = T0 + 60_000;
  const still = await login('たろう', '123456');
  assert.equal(still.status, 429);
  assert.equal(still.headers.get('Retry-After'), '840');

  clock = T0 + 15 * 60_000 + 1;
  assert.equal((await api.get('/auth/lock?nickname=たろう')).data.lockedUntil, null);
  assert.equal((await login('たろう', '123456')).status, 200);
});

test('存在しないニックネームも、同じようにロックされる。/auth/lock では、存在の有無を区別できない', async () => {
  let last;
  for (let i = 0; i < 5; i++) last = await login('ゆうれい', '000000');
  assert.equal(last.status, 429);
  assert.equal(last.data.error.code, 'LOGIN_LOCKED');
  await reg();
  assert.equal((await api.get('/auth/lock?nickname=たろう')).data.lockedUntil, null);
  assert.equal((await api.get('/auth/lock?nickname=いない')).data.lockedUntil, null);
});

test('成功するとロックのカウントはリセットされる', async () => {
  await reg();
  for (let i = 0; i < 4; i++) await login('たろう', '000000');
  assert.equal((await login('たろう', '123456')).status, 200);
  const r = await login('たろう', '000000');
  assert.equal(r.data.error.details.remaining, 4);
});

test('トークンなし・間違い・期限切れは 401 UNAUTHORIZED', async () => {
  const r = await reg();
  assert.equal((await api.get('/me')).status, 401);
  assert.equal((await api.get('/me', { token: 'nope' })).status, 401);
  clock = T0 + 91 * 86_400_000;
  const expired = await api.get('/me', { token: r.data.token });
  assert.equal(expired.status, 401);
  assert.equal(expired.data.error.code, 'UNAUTHORIZED');
});

test('有効期限は最終利用から90日(1日以上たってから使うと延びる)', async () => {
  const r = await reg();
  clock = T0 + 80 * 86_400_000;
  assert.equal((await api.get('/me', { token: r.data.token })).status, 200);
  clock = T0 + 160 * 86_400_000; // 登録から160日、最終利用から80日
  assert.equal((await api.get('/me', { token: r.data.token })).status, 200);
});

test('ログアウトするとそのトークンは使えない(ほかの端末のトークンは残る)', async () => {
  const a = await reg();
  const b = await login('たろう', '123456');
  assert.equal((await api.post('/auth/logout', { token: a.data.token })).status, 204);
  assert.equal((await api.get('/me', { token: a.data.token })).status, 401);
  assert.equal((await api.get('/me', { token: b.data.token })).status, 200);
});

test('PINの変更: 現在のPINが違うとロックのカウントに入る。成功すると他の端末は失効し、この端末は残る', async () => {
  const a = await reg();
  const b = await login('たろう', '123456');
  const bad = await api.put('/me/pin', { token: a.data.token, json: { currentPin: '000000', newPin: '654321' } });
  assert.equal(bad.status, 401);
  assert.equal(bad.data.error.details.remaining, 4);
  const weak = await api.put('/me/pin', { token: a.data.token, json: { currentPin: '123456', newPin: '12' } });
  assert.equal(weak.status, 400);
  const ok = await api.put('/me/pin', { token: a.data.token, json: { currentPin: '123456', newPin: '654321' } });
  assert.equal(ok.status, 204);
  assert.equal((await api.get('/me', { token: a.data.token })).status, 200);
  assert.equal((await api.get('/me', { token: b.data.token })).status, 401);
  assert.equal((await login('たろう', '123456')).status, 401);
  assert.equal((await login('たろう', '654321')).status, 200);
});

test('PINの変更の失敗も5回でロックする', async () => {
  const a = await reg();
  let last;
  for (let i = 0; i < 5; i++) last = await api.put('/me/pin', { token: a.data.token, json: { currentPin: '000000', newPin: '654321' } });
  assert.equal(last.status, 429);
  assert.equal(last.data.error.code, 'LOGIN_LOCKED');
});

test('仮のPINのトークンは、PIN変更・自分の情報・ログアウト以外が 403 PIN_CHANGE_REQUIRED', async () => {
  await reg();
  ctx.raw.prepare('UPDATE users SET pin_must_change = 1').run();
  const l = await login('たろう', '123456');
  assert.equal(l.data.pinChangeRequired, true);
  assert.equal(l.data.user.mustChangePin, true);
  const t = l.data.token;
  const blocked = await api.patch('/me', { token: t, json: { nickname: 'x' } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.error.code, 'PIN_CHANGE_REQUIRED');
  assert.equal((await api.get('/me', { token: t })).data.user.mustChangePin, true);
  assert.equal((await api.put('/me/pin', { token: t, json: { currentPin: '123456', newPin: '654321' } })).status, 204);
  assert.equal((await api.get('/me', { token: t })).data.user.mustChangePin, false);
});

test('ニックネームの変更(重複は 409。自分の名前の大小だけの変更はできる)', async () => {
  const a = await reg('Taro');
  await reg('jiro');
  assert.equal((await api.patch('/me', { token: a.data.token, json: { nickname: 'JIRO' } })).status, 409);
  const ok = await api.patch('/me', { token: a.data.token, json: { nickname: 'TARO' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.nickname, 'TARO');
  assert.equal((await login('taro', '123456')).status, 200);
});

test('アイコンの変更と削除', async () => {
  const a = await reg();
  const set = await api.put('/me/icon', { token: a.data.token, json: { icon: `data:image/png;base64,${PNG}` } });
  assert.equal(set.status, 200);
  assert.ok(set.data.user.iconUrl);
  const del = await api.put('/me/icon', { token: a.data.token, json: { icon: null } });
  assert.equal(del.data.user.iconUrl, null);
});

test('アカウント削除: 配下のデータもトークンも消え、同じニックネームをまた使える', async () => {
  const a = await reg();
  ctx.raw.prepare(`INSERT INTO categories (id, user_id, name, created_at) VALUES ('c1', ?, '読書', 1)`).run(a.data.user.id);
  assert.equal((await api.del('/me', { token: a.data.token })).status, 204);
  assert.equal(ctx.raw.prepare('SELECT COUNT(*) AS n FROM categories').get().n, 0);
  assert.equal((await api.get('/me', { token: a.data.token })).status, 401);
  assert.equal((await reg()).status, 201);
});

test('レート制限: 認証系は1IPあたり10回/分で 429 RATE_LIMITED。次の分には戻る', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await api.get('/auth/lock?nickname=x');
  assert.equal(last.status, 429);
  assert.equal(last.data.error.code, 'RATE_LIMITED');
  assert.ok(Number(last.headers.get('Retry-After')) >= 1);
  clock = T0 + 60_000;
  assert.equal((await api.get('/auth/lock?nickname=x')).status, 200);
});

test('レート制限: ほかは1ユーザーあたり120回/分', async () => {
  const a = await reg();
  let res;
  for (let i = 0; i < 120; i++) res = await api.get('/me', { token: a.data.token });
  assert.equal(res.status, 200);
  res = await api.get('/me', { token: a.data.token });
  assert.equal(res.status, 429);
});

test('未実装のAPIは 501、存在しないパスは 404 の JSON', async () => {
  assert.equal((await api.post('/analysis', { json: {} })).status, 501);
  const nf = await api.get('/nothing');
  assert.equal(nf.status, 404);
  assert.equal(nf.data.error.code, 'NOT_FOUND');
});
