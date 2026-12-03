// 集計・みんな・書き出しのAPI(docs/design/API設計.md 3.8, 3.9)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, newEnv, client } from './helpers.mjs';

const T0 = 1_764_547_200_000; // 2025-12-01 09:00 JST(月曜)
const MIN = 60_000;
const DAY = 86_400_000;
const { app, setClock } = await loadApp();
let ctx;
let api;
let clock;
let token;
let n = 0;

beforeEach(async () => {
  ctx = newEnv();
  clock = T0;
  setClock(() => clock);
  api = client(app, ctx.env, { ip: `192.0.2.${100 + ++n}` });
  token = (await api.post('/auth/register', { json: { nickname: 'たろう', pin: '123456' } })).data.token;
});

const as = (tk) => ({
  get: (p) => api.get(p, { token: tk }),
  post: (p, json) => api.post(p, { token: tk, json }),
});
const me = () => as(token);

/** 指定した時刻に始めて、分だけ後に終える(時計は、終わった時刻に進む) */
async function record(who, categoryId, title, startMs, minutes, extra = {}) {
  clock = Math.max(clock, startMs);
  const s = await who.post('/sessions/start', { occurredAt: startMs, categoryId, title });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  const end = startMs + minutes * MIN;
  clock = Math.max(clock, end);
  const e = await who.post(`/sessions/${s.data.session.id}/end`, { occurredAt: end, taskAction: 'hold', ...extra });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  return s.data;
}
const category = async (who, name) => (await who.post('/categories', { name })).data.category;

test('今日の合計(短縮後の記録)', async () => {
  const c = await category(me(), '読書');
  await record(me(), c.id, 'A', T0, 60, { adjustedSec: 3000 });
  const r = await me().get('/stats/summary');
  assert.deepEqual(r.data, { day: '2025-12-01', totalSec: 3000 });
});

test('日の時間帯別: 回の活動区間に、記録秒を比例配分する(中断は含めない)', async () => {
  const c = await category(me(), '読書');
  // 09:00-09:30 を計測、中断 09:30-10:30、再開 10:30-11:00 を計測 → 計 3600 秒。9時台に1800、10時台は0、11時は…
  clock = T0;
  const s = (await me().post('/sessions/start', { occurredAt: T0, categoryId: c.id, title: 'A' })).data.session;
  clock = T0 + 30 * MIN;
  await me().post(`/sessions/${s.id}/pause`, { occurredAt: clock });
  clock = T0 + 90 * MIN;
  await me().post(`/sessions/${s.id}/resume`, { occurredAt: clock, mode: 'continue' });
  clock = T0 + 120 * MIN;
  await me().post(`/sessions/${s.id}/end`, { occurredAt: clock, taskAction: 'hold' });
  const r = (await me().get('/stats/trend?unit=day&offset=0')).data;
  assert.equal(r.bars.length, 24);
  assert.equal(r.startDay, '2025-12-01');
  assert.equal(r.totalSec, 3600);
  assert.equal(r.bars[9].sec, 1800); // 09:00-09:30
  assert.equal(r.bars[10].sec, 1800); // 10:30-11:00(9:30-10:30 は中断中なので、含めない)
  assert.equal(r.bars[11].sec, 0);
  assert.equal(r.byCategory[0].sec, 3600);
  assert.equal(r.sessionCountByCategory[c.id], 1);
});

test('週・月: 日別のグラフ。今日は最後の棒。ひとつ前の期間(offset=-1)は別の日', async () => {
  const c = await category(me(), '読書');
  const e = await category(me(), '英語');
  await record(me(), c.id, 'A', T0, 60); // 今日 3600
  await record(me(), e.id, 'B', T0 + 10 * MIN + 60 * MIN, 30); // 今日 1800
  clock = T0 + 3 * DAY;
  await record(me(), c.id, 'C', T0 + 3 * DAY, 20); // 3日後(いま)に 1200
  const w = (await me().get('/stats/trend?unit=week')).data;
  assert.equal(w.bars.length, 7);
  assert.equal(w.endDay, '2025-12-04');
  assert.equal(w.startDay, '2025-11-28');
  assert.equal(w.bars[6].isToday, true);
  assert.equal(w.bars[6].sec, 1200);
  assert.equal(w.bars[3].day, '2025-12-01');
  assert.equal(w.bars[3].sec, 5400);
  assert.equal(w.totalSec, 6600);
  assert.equal(w.byCategory.find((x) => x.name === '読書').sec, 4800);
  assert.equal(w.sessionCountByCategory[c.id], 2);
  const prev = (await me().get('/stats/trend?unit=week&offset=-1')).data;
  assert.equal(prev.endDay, '2025-11-27');
  assert.equal(prev.totalSec, 0);
  const m = (await me().get('/stats/trend?unit=month')).data;
  assert.equal(m.bars.length, 30);
  assert.equal(m.totalSec, 6600);
});

test('傾向(直近30日): 合計・1日あたり・1回の平均・多い曜日。カテゴリで絞れる', async () => {
  const c = await category(me(), '読書');
  const e = await category(me(), '英語');
  await record(me(), c.id, 'A', T0, 60); // 月曜 3600
  await record(me(), e.id, 'B', T0 + 2 * 60 * MIN, 30); // 月曜 1800
  const all = (await me().get('/stats/insights')).data;
  assert.equal(all.last30Sec, 5400);
  assert.equal(all.sessionCount, 2);
  assert.equal(all.avgSessionSec, 2700);
  assert.equal(all.peakWeekday, 1); // 月曜
  assert.equal(all.perDaySec, 180); // 5400 / 30 = 180 秒(分まで切り捨て)
  const only = (await me().get(`/stats/insights?categoryId=${e.id}`)).data;
  assert.equal(only.last30Sec, 1800);
  assert.equal((await me().get('/stats/insights?categoryId=nope')).status, 404);
  const none = (await me().get('/stats/insights')).data;
  assert.ok(none.categoryId === null);
});

test('集計の入力の検証', async () => {
  assert.equal((await me().get('/stats/trend')).status, 400);
  assert.equal((await me().get('/stats/trend?unit=year')).status, 400);
  assert.equal((await me().get('/stats/trend?unit=week&offset=1')).status, 400);
  assert.equal((await me().get('/stats/trend?unit=week&offset=x')).status, 400);
  assert.equal((await api.get('/stats/summary')).status, 401);
});

test('他人の集計は混ざらない', async () => {
  const c = await category(me(), '読書');
  await record(me(), c.id, 'A', T0, 60);
  const other = as((await api.post('/auth/register', { json: { nickname: 'じろう', pin: '123456' } })).data.token);
  assert.equal((await other.get('/stats/summary')).data.totalSec, 0);
  assert.equal((await other.get('/stats/trend?unit=week')).data.totalSec, 0);
});

test('みんな: 一覧は自分が先頭、あとは五十音順。今週の合計と、いちばん多いカテゴリ。部分一致で探せる', async () => {
  const c = await category(me(), '読書');
  await record(me(), c.id, 'A', T0, 60);
  const reg = async (nick) => (await api.post('/auth/register', { json: { nickname: nick, pin: '123456' } })).data.token;
  const jiro = as(await reg('じろう'));
  const saburo = as(await reg('さぶろう'));
  const e = await category(jiro, '英語');
  await record(jiro, e.id, 'B', T0 + 2 * 60 * MIN, 30);
  const list = (await saburo.get('/users')).data.users;
  assert.deepEqual(list.map((u) => u.nickname), ['さぶろう', 'じろう', 'たろう']);
  assert.equal(list[0].isSelf, true);
  const jiroRow = list.find((u) => u.nickname === 'じろう');
  assert.equal(jiroRow.weekSec, 1800);
  assert.equal(jiroRow.mainCategory, '英語');
  assert.equal(list.find((u) => u.nickname === 'たろう').weekSec, 3600);
  assert.equal(list[0].mainCategory, null);
  assert.deepEqual((await saburo.get('/users?q=ろう')).data.users.length, 3);
  assert.deepEqual((await saburo.get(`/users?q=${encodeURIComponent('じ')}`)).data.users.map((u) => u.nickname), ['じろう']);
});

test('他人の記録(S12): カテゴリ別の今週の合計と、タスク一覧。メモ・時刻・内部IDは含まない', async () => {
  const c = await category(me(), '読書');
  const s = await record(me(), c.id, '吾輩は猫である', T0, 60);
  await me().post(`/sessions/${s.session.id}/end`, {}).catch(() => {});
  await api.put(`/sessions/${s.session.id}/memo`, { token, json: { memo: 'ひみつのメモ' } });
  const other = as((await api.post('/auth/register', { json: { nickname: 'じろう', pin: '123456' } })).data.token);
  const sum = (await other.get(`/users/${encodeURIComponent('たろう')}/summary`)).data;
  assert.equal(sum.user.nickname, 'たろう');
  assert.equal(sum.user.isSelf, false);
  assert.equal(sum.weekSec, 3600);
  assert.deepEqual(sum.categories, [{ name: '読書', sec: 3600 }]);
  const tasks = (await other.get(`/users/${encodeURIComponent('たろう')}/tasks`)).data.tasks;
  assert.deepEqual(tasks, [{ categoryName: '読書', title: '吾輩は猫である', phase: 'in_progress', sessionCount: 1, totalSec: 3600 }]);
  assert.ok(!JSON.stringify(sum).includes('ひみつ') && !JSON.stringify(tasks).includes('ひみつ'));
  assert.equal((await other.get(`/users/${encodeURIComponent('いない人')}/summary`)).status, 404);
  assert.equal((await other.get(`/users/${encodeURIComponent('ＴＡＲＯ')}/tasks`)).status, 404);
});

test('非公開のユーザーは、他人から見えない(403)。自分には見える', async () => {
  ctx.raw.prepare(`UPDATE users SET visibility = 'private' WHERE nickname = 'たろう'`).run();
  const other = as((await api.post('/auth/register', { json: { nickname: 'じろう', pin: '123456' } })).data.token);
  assert.equal((await other.get(`/users/${encodeURIComponent('たろう')}/summary`)).status, 403);
  assert.deepEqual((await other.get('/users')).data.users.map((u) => u.nickname), ['じろう']);
  assert.equal((await me().get(`/users/${encodeURIComponent('たろう')}/summary`)).status, 200);
  assert.equal((await me().get('/users')).data.users.length, 2);
});

test('書き出し(JSON): 全回の記録。メモも含む。短縮は記録(秒)に反映される', async () => {
  const c = await category(me(), '読書');
  const s = await record(me(), c.id, '吾輩は猫である', T0, 60, { adjustedSec: 3000 });
  await api.put(`/sessions/${s.session.id}/memo`, { token, json: { memo: '第3章まで' } });
  const r = await api.get('/export?format=json', { token });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('Content-Disposition'), /tsumu-records-20251201\.json/);
  assert.equal(r.data.nickname, 'たろう');
  assert.deepEqual(r.data.records, [
    {
      category: '読書',
      task: '吾輩は猫である',
      status: '途中',
      no: 1,
      startedAt: '2025-12-01 09:00:00',
      measuredSec: 3600,
      recordedSec: 3000,
      pauseCount: 0,
      memo: '第3章まで',
    },
  ]);
});

test('書き出し(CSV): BOMつき・見出し行・引用符のエスケープ。形式の誤りは 400。ログインが必要', async () => {
  const c = await category(me(), '読書');
  const s = await record(me(), c.id, '"引用"と,カンマ', T0, 10);
  await api.put(`/sessions/${s.session.id}/memo`, { token, json: { memo: '1行目' } });
  const r = await api.get('/export?format=csv', { token });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('Content-Type'), /text\/csv/);
  assert.ok(r.data.startsWith('"カテゴリ","タスク"')); // text() は BOM を取り除く。BOM は下で確かめる
  const raw = new Uint8Array(await (await app.request('/api/v1/export?format=csv', { headers: { Authorization: `Bearer ${token}`, 'CF-Connecting-IP': '192.0.2.250' } }, ctx.env)).arrayBuffer());
  assert.deepEqual([...raw.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.ok(r.data.includes('"""引用""と,カンマ"'));
  assert.equal(r.data.split('\r\n').length, 2);
  assert.equal((await api.get('/export?format=xml', { token })).status, 400);
  assert.equal((await api.get('/export')).status, 401);
});
