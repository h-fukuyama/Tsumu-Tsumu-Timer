// カテゴリ・タスク・計測のAPI(docs/design/API設計.md 3.3〜3.6, 3.10)
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, newEnv, client } from './helpers.mjs';

const T0 = 1_764_547_200_000; // 2025-12-01 09:00 JST
const MIN = 60_000;
const { app, setClock } = await loadApp();
let ctx;
let api;
let clock;
let token;
let n = 0;
let seq = 0;
const id = (p) => `${p}-${++seq}`;

beforeEach(async () => {
  ctx = newEnv();
  clock = T0;
  setClock(() => clock);
  api = client(app, ctx.env, { ip: `192.0.2.${++n}` });
  const r = await api.post('/auth/register', { json: { nickname: 'たろう', pin: '123456' } });
  token = r.data.token;
});

const post = (path, json) => api.post(path, { token, json });
const get = (path) => api.get(path, { token });
const cat = async (name = '読書') => (await post('/categories', { name })).data.category;
/** 新規に始める。clock を進めてから呼ぶ */
const start = async (categoryId, title = '吾輩は猫である', extra = {}) =>
  post('/sessions/start', { occurredAt: clock, categoryId, title, ...extra });
const at = (min) => T0 + min * MIN;
/** その時刻まで時計を進めて、操作の時刻として返す(サーバーは、未来(60秒超)の操作を拒否するため) */
const t = (min) => {
  clock = Math.max(clock, at(min));
  return at(min);
};

test('カテゴリ: 作成・一覧・同名(全角半角・大小)は既存を返す・名前の検証・名称変更・削除', async () => {
  const a = await post('/categories', { name: 'English' });
  assert.equal(a.status, 201);
  const b = await post('/categories', { name: 'ＥＮＧＬＩＳＨ' });
  assert.equal(b.status, 200);
  assert.equal(b.data.category.id, a.data.category.id);
  await post('/categories', { name: '読書' });
  const list = (await get('/categories')).data.categories;
  assert.deepEqual(list.map((c) => c.name), ['English', '読書']);
  assert.equal((await post('/categories', { name: '' })).status, 400);
  assert.equal((await post('/categories', { name: 'あ'.repeat(21) })).status, 400);
  const ren = await api.patch(`/categories/${a.data.category.id}`, { token, json: { name: '英語' } });
  assert.equal(ren.data.category.name, '英語');
  assert.equal((await api.patch(`/categories/${a.data.category.id}`, { token, json: { name: '読書' } })).status, 400);
  assert.equal((await api.del(`/categories/${a.data.category.id}`, { token })).status, 204);
  assert.equal((await get('/categories')).data.categories.length, 1);
  assert.equal((await api.del('/categories/nope', { token })).status, 404);
});

test('カテゴリは、他のユーザーには見えない・触れない', async () => {
  const c = await cat();
  const other = await api.post('/auth/register', { json: { nickname: 'じろう', pin: '123456' } });
  assert.deepEqual((await api.get('/categories', { token: other.data.token })).data.categories, []);
  assert.equal((await api.del(`/categories/${c.id}`, { token: other.data.token })).status, 404);
  const s = await api.post('/sessions/start', { token: other.data.token, json: { occurredAt: clock, categoryId: c.id, title: 'x' } });
  assert.equal(s.status, 400);
});

test('新規に始める: タスクと1回目ができ、計測中になる。経過は保存した時刻から計算される', async () => {
  const c = await cat();
  const r = await start(c.id);
  assert.equal(r.status, 201);
  assert.equal(r.data.task.title, '吾輩は猫である');
  assert.equal(r.data.task.phase, 'in_progress');
  assert.equal(r.data.task.categoryName, '読書');
  assert.equal(r.data.session.no, 1);
  assert.equal(r.data.session.state, 'running');
  assert.equal(r.data.session.startedAt, T0);
  clock = at(30);
  const a = (await get('/sessions/active')).data;
  assert.equal(a.running.session.elapsedSec, 30 * 60);
  assert.equal(a.running.task.title, '吾輩は猫である');
  assert.deepEqual(a.paused, []);
});

test('開始の検証: 詳細の長さ・カテゴリ・同名(完了済みを含む。全角半角の違いも同一視)・計測中は1つ', async () => {
  const c = await cat();
  assert.equal((await start(c.id, '')).status, 400);
  assert.equal((await start(c.id, 'あ'.repeat(51))).status, 400);
  assert.equal((await start('nope', 'x')).status, 400);
  assert.equal((await start(c.id, 'あ'.repeat(50))).status, 201);
  const dup = await start(c.id, 'Ｂｏｏｋ');
  assert.equal(dup.status, 409); // 計測中がある
  assert.equal(dup.data.error.code, 'SESSION_ALREADY_RUNNING');
  // 終えてから、同名で作る
  const s = (await get('/sessions/active')).data.running.session;
  await post(`/sessions/${s.id}/end`, { occurredAt: t(1), taskAction: 'hold' });
  const a = await start(c.id, 'Book');
  assert.equal(a.status, 201);
  const e = await post(`/sessions/${a.data.session.id}/end`, { occurredAt: t(2), taskAction: 'complete' });
  assert.equal(e.data.task.phase, 'completed');
  const again = await start(c.id, 'ｂｏｏｋ');
  assert.equal(again.status, 409);
  assert.equal(again.data.error.code, 'DUPLICATE_TITLE');
});

test('中断→再開(続き): 中断中は時間が増えず、中断の時間は含まれない。中断回数が数えられる', async () => {
  const c = await cat();
  const s = (await start(c.id)).data.session;
  const p = await post(`/sessions/${s.id}/pause`, { occurredAt: t(10) });
  assert.equal(p.status, 200);
  assert.equal(p.data.session.state, 'paused');
  assert.equal(p.data.session.pauseCount, 1);
  clock = at(60);
  const act = (await get('/sessions/active')).data;
  assert.equal(act.running, null);
  assert.equal(act.paused[0].session.elapsedSec, 10 * 60); // 中断中は増えない
  assert.equal(act.paused[0].session.id, s.id);
  const r = await post(`/sessions/${s.id}/resume`, { occurredAt: t(70), mode: 'continue' });
  assert.equal(r.data.session.state, 'running');
  clock = at(80);
  const el = (await get('/sessions/active')).data.running.session.elapsedSec;
  assert.equal(el, 20 * 60); // 10分 + 10分(中断の60分は含まない)
  assert.equal((await get(`/tasks/${r.data.task.id}`)).data.task.pauseCount, 1);
});

test('中断中のタスクがあっても、別のタスクは始められる(BR-13)。同じタスクの新しい回は、続きの再開を促す', async () => {
  const c = await cat();
  const a = await start(c.id, 'A');
  await post(`/sessions/${a.data.session.id}/pause`, { occurredAt: t(5) });
  clock = at(6);
  const b = await start(c.id, 'B');
  assert.equal(b.status, 201);
  const blocked = await post('/sessions/start', { occurredAt: clock, taskId: a.data.task.id });
  assert.equal(blocked.status, 409); // B が計測中
  await post(`/sessions/${b.data.session.id}/pause`, { occurredAt: t(7) });
  const again = await post('/sessions/start', { occurredAt: t(8), taskId: a.data.task.id });
  assert.equal(again.status, 409);
  assert.equal(again.data.error.code, 'INVALID_STATE');
  assert.equal(again.data.error.details.pausedSessionId, a.data.session.id);
  const list = (await get('/sessions/active')).data.paused;
  assert.equal(list.length, 2);
  assert.equal(list[0].task.title, 'B'); // 新しく中断した順
  // 計測中があるときは、中断中の回を続きから再開できない
  await post(`/sessions/${b.data.session.id}/resume`, { occurredAt: t(9), mode: 'continue' });
  const conflict = await post(`/sessions/${a.data.session.id}/resume`, { occurredAt: t(9), mode: 'continue' });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, 'SESSION_ALREADY_RUNNING');
});

test('再開(新しい回): 直前の回は、中断した時刻で終わる。中断は数える。途中のタスクは新しい回を始められる', async () => {
  const c = await cat();
  const a = await start(c.id);
  await post(`/sessions/${a.data.session.id}/pause`, { occurredAt: t(10) });
  const r = await post(`/sessions/${a.data.session.id}/resume`, { occurredAt: t(100), mode: 'new', newSessionId: 'new-1' });
  assert.equal(r.status, 200);
  assert.equal(r.data.session.id, 'new-1');
  assert.equal(r.data.session.no, 2);
  const detail = (await get(`/tasks/${a.data.task.id}`)).data;
  assert.equal(detail.task.sessionCount, 2);
  assert.equal(detail.task.pauseCount, 1);
  const first = detail.sessions.find((s) => s.no === 1);
  assert.equal(first.state, 'ended');
  assert.equal(first.endedAt, at(10));
  assert.equal(first.measuredSec, 600);
  assert.equal(first.adjustedSec, 600);
  // 終えて、続けて新しい回を始める(中断中がない)
  await post('/sessions/new-1/end', { occurredAt: t(110), taskAction: 'hold' });
  const third = await post('/sessions/start', { occurredAt: t(120), taskId: a.data.task.id });
  assert.equal(third.status, 201);
  assert.equal(third.data.session.no, 3);
});

test('今回はここまで: 短縮・完了時の合計の短縮(タスクの合計だけ減る)・中断中の終了は中断した時刻', async () => {
  const c = await cat();
  const a = await start(c.id);
  const e1 = await post(`/sessions/${a.data.session.id}/end`, { occurredAt: t(60), adjustedSec: 3000, taskAction: 'hold' });
  assert.equal(e1.data.finish.measuredSec, 3600);
  assert.equal(e1.data.finish.adjustedSec, 3000);
  assert.equal(e1.data.task.totalSec, 3000);
  assert.equal(e1.data.task.phase, 'in_progress');
  // 2回目: 中断中のまま終える(終了時刻は中断した時刻)
  clock = at(70);
  const s2 = (await post('/sessions/start', { occurredAt: clock, taskId: a.data.task.id })).data.session;
  await post(`/sessions/${s2.id}/pause`, { occurredAt: t(80) });
  const e2 = await post(`/sessions/${s2.id}/end`, { occurredAt: t(300), taskAction: 'complete', taskAdjustedSec: 3000 });
  assert.equal(e2.data.session.endedAt, at(80));
  assert.equal(e2.data.finish.measuredSec, 600);
  assert.equal(e2.data.finish.taskMeasuredTotalSec, 3600); // 3000 + 600
  assert.equal(e2.data.finish.taskTotalSec, 3000);
  assert.equal(e2.data.task.trimSec, 600);
  assert.equal(e2.data.task.phase, 'completed');
  // 各回の記録は、そのまま(タスクの合計だけが減る)
  const d = (await get(`/tasks/${a.data.task.id}`)).data;
  assert.deepEqual(d.sessions.map((s) => s.adjustedSec), [600, 3000]);
  assert.equal(d.task.totalSec, 3000);
  // 完了したタスクは再開できない
  const re = await post('/sessions/start', { occurredAt: t(400), taskId: a.data.task.id });
  assert.equal(re.data.error.code, 'TASK_COMPLETED');
});

test('短縮は元の計測値以下(422)。タスクの短縮も、回の合計以下', async () => {
  const c = await cat();
  const a = await start(c.id);
  const over = await post(`/sessions/${a.data.session.id}/end`, { occurredAt: t(10), adjustedSec: 601, taskAction: 'hold' });
  assert.equal(over.status, 422);
  assert.equal(over.data.error.code, 'TRIM_EXCEEDS_MEASURED');
  const neg = await post(`/sessions/${a.data.session.id}/end`, { occurredAt: t(10), adjustedSec: -1, taskAction: 'hold' });
  assert.equal(neg.status, 422);
  const overTask = await post(`/sessions/${a.data.session.id}/end`, { occurredAt: t(10), taskAction: 'complete', taskAdjustedSec: 601 });
  assert.equal(overTask.status, 422);
  // 失敗しても、回は終わっていない
  assert.equal((await get('/sessions/active')).data.running.session.id, a.data.session.id);
  assert.equal((await post(`/sessions/${a.data.session.id}/end`, { occurredAt: t(10), taskAction: 'x' })).status, 400);
});

test('確定後の短縮(trim)と削除。タスクの合計が再計算される。終了していない回は不可', async () => {
  const c = await cat();
  const a = await start(c.id);
  assert.equal((await post(`/sessions/${a.data.session.id}/trim`, { adjustedSec: 1 })).status, 409);
  assert.equal((await api.del(`/sessions/${a.data.session.id}`, { token })).status, 409);
  await post(`/sessions/${a.data.session.id}/end`, { occurredAt: t(60), taskAction: 'hold' });
  const tr = await post(`/sessions/${a.data.session.id}/trim`, { adjustedSec: 1800 });
  assert.equal(tr.data.session.adjustedSec, 1800);
  assert.equal(tr.data.session.measuredSec, 3600);
  assert.equal(tr.data.task.totalSec, 1800);
  assert.equal((await post(`/sessions/${a.data.session.id}/trim`, { adjustedSec: 3601 })).data.error.code, 'TRIM_EXCEEDS_MEASURED');
  assert.equal((await api.del(`/sessions/${a.data.session.id}`, { token })).status, 204);
  const d = (await get(`/tasks/${a.data.task.id}`)).data;
  assert.equal(d.task.totalSec, 0);
  assert.equal(d.sessions.length, 0);
  assert.equal(ctx.raw.prepare('SELECT total_sec AS t, session_count AS n FROM tasks').get().t, 0);
});

test('メモ: 保存できる(計測中も終了後も)。2000文字まで', async () => {
  const c = await cat();
  const a = await start(c.id);
  const sid = a.data.session.id;
  assert.equal((await api.put(`/sessions/${sid}/memo`, { token, json: { memo: '第3章まで' } })).status, 204);
  assert.equal((await get('/sessions/active')).data.running.session.memo, '第3章まで');
  assert.equal((await api.put(`/sessions/${sid}/memo`, { token, json: { memo: 'あ'.repeat(2001) } })).status, 400);
  await post(`/sessions/${sid}/end`, { occurredAt: t(5), taskAction: 'hold' });
  await api.put(`/sessions/${sid}/memo`, { token, json: { memo: '直した' } });
  assert.equal((await get(`/tasks/${a.data.task.id}`)).data.sessions[0].memo, '直した');
  assert.equal((await api.put('/sessions/nope/memo', { token, json: { memo: 'x' } })).status, 404);
});

test('操作時刻: 未来(60秒超)と、直前の操作より前は 400 INVALID_TIME。60秒以内の未来は許す', async () => {
  const c = await cat();
  assert.equal((await start(c.id, 'x', { occurredAt: clock + 61_000 })).data.error.code, 'INVALID_TIME');
  const a = await start(c.id, 'y', { occurredAt: clock + 30_000 });
  assert.equal(a.status, 201);
  const early = await post(`/sessions/${a.data.session.id}/pause`, { occurredAt: clock });
  assert.equal(early.status, 400);
  assert.equal(early.data.error.code, 'INVALID_TIME');
  assert.equal((await post(`/sessions/${a.data.session.id}/pause`, {})).status, 400);
});

test('状態に合わない操作は 409 INVALID_STATE(中断中に中断、計測中に再開、終了済みに終了)', async () => {
  const c = await cat();
  const a = await start(c.id);
  const sid = a.data.session.id;
  assert.equal((await post(`/sessions/${sid}/resume`, { occurredAt: t(1), mode: 'continue' })).data.error.code, 'INVALID_STATE');
  await post(`/sessions/${sid}/pause`, { occurredAt: t(2) });
  assert.equal((await post(`/sessions/${sid}/pause`, { occurredAt: t(3) })).data.error.code, 'INVALID_STATE');
  await post(`/sessions/${sid}/end`, { occurredAt: t(4), taskAction: 'hold' });
  assert.equal((await post(`/sessions/${sid}/end`, { occurredAt: t(5), taskAction: 'hold' })).data.error.code, 'INVALID_STATE');
  assert.equal((await post('/sessions/nope/pause', { occurredAt: t(5) })).status, 404);
});

test('冪等: 同じ sessionId・pauseId・opId の再送は、重複せず同じ結果を返す', async () => {
  const c = await cat();
  const first = await start(c.id, 'A', { sessionId: 'sess-1' });
  const again = await start(c.id, 'A', { sessionId: 'sess-1' });
  assert.equal(first.status, 201);
  assert.equal(again.status, 200);
  assert.equal(again.data.session.id, 'sess-1');
  assert.equal(ctx.raw.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, 1);

  await post('/sessions/sess-1/pause', { occurredAt: t(5), pauseId: 'p-1' });
  const p2 = await post('/sessions/sess-1/pause', { occurredAt: t(5), pauseId: 'p-1' });
  assert.equal(p2.status, 200);
  assert.equal(ctx.raw.prepare('SELECT COUNT(*) AS n FROM pauses').get().n, 1);

  const r1 = await post('/sessions/sess-1/resume', { occurredAt: t(6), mode: 'continue', opId: 'op-1' });
  const r2 = await post('/sessions/sess-1/resume', { occurredAt: t(6), mode: 'continue', opId: 'op-1' });
  assert.equal(r1.status, 200);
  assert.deepEqual(r2.data, r1.data);
  const e1 = await post('/sessions/sess-1/end', { occurredAt: t(10), taskAction: 'complete', opId: 'op-2' });
  const e2 = await post('/sessions/sess-1/end', { occurredAt: t(10), taskAction: 'complete', opId: 'op-2' });
  assert.equal(e2.status, 200);
  assert.deepEqual(e2.data, e1.data);
});

test('タスク一覧: 中断中が先頭・最後の動きの新しい順。カテゴリと phase で絞れる。他人のタスクは見えない', async () => {
  const c1 = await cat('読書');
  const c2 = await cat('英語');
  const a = await start(c1.id, 'A');
  await post(`/sessions/${a.data.session.id}/end`, { occurredAt: t(10), taskAction: 'hold' });
  clock = at(20);
  const b = await start(c2.id, 'B');
  await post(`/sessions/${b.data.session.id}/end`, { occurredAt: t(30), taskAction: 'complete' });
  clock = at(40);
  const c = await start(c1.id, 'C');
  await post(`/sessions/${c.data.session.id}/pause`, { occurredAt: t(50) });
  clock = at(60);
  const all = (await get('/tasks')).data.tasks;
  assert.deepEqual(all.map((t) => t.title), ['C', 'B', 'A']); // 中断中が先頭、あとは新しい順
  assert.deepEqual((await get(`/tasks?categoryId=${c2.id}`)).data.tasks.map((t) => t.title), ['B']);
  assert.deepEqual((await get('/tasks?phase=completed')).data.tasks.map((t) => t.title), ['B']);
  assert.equal(all[0].pausedSession.id, c.data.session.id);
  assert.equal((await get('/tasks?phase=x')).status, 400);
  const other = await api.post('/auth/register', { json: { nickname: 'じろう', pin: '123456' } });
  assert.deepEqual((await api.get('/tasks', { token: other.data.token })).data.tasks, []);
  assert.equal((await api.get(`/tasks/${a.data.task.id}`, { token: other.data.token })).status, 404);
});

test('タスクの名前変更(重複は 409)と削除(回も消える)', async () => {
  const c = await cat();
  const a = await start(c.id, 'A');
  await post(`/sessions/${a.data.session.id}/end`, { occurredAt: t(5), taskAction: 'hold' });
  const b = await start(c.id, 'B');
  assert.equal((await api.patch(`/tasks/${b.data.task.id}`, { token, json: { title: 'ａ' } })).data.error.code, 'DUPLICATE_TITLE');
  assert.equal((await api.patch(`/tasks/${b.data.task.id}`, { token, json: { title: 'B2' } })).data.task.title, 'B2');
  // 計測中のタスクも削除できる(画面で確認する)
  assert.equal((await api.del(`/tasks/${b.data.task.id}`, { token })).status, 204);
  assert.equal(ctx.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
  assert.equal((await get('/sessions/active')).data.running, null);
  assert.equal((await api.del(`/tasks/${b.data.task.id}`, { token })).status, 404);
});

test('開始日(start_day)は日本時間。日をまたぐ回は、開始した日', async () => {
  const c = await cat();
  clock = Date.UTC(2025, 11, 1, 14, 30); // 23:30 JST
  const a = await start(c.id);
  await post(`/sessions/${a.data.session.id}/end`, { occurredAt: clock + 2 * 3_600_000, taskAction: 'hold' });
  assert.equal(ctx.raw.prepare('SELECT start_day FROM sessions').get().start_day, '2025-12-01');
  assert.equal((await get(`/tasks/${a.data.task.id}`)).data.sessions[0].day, '2025-12-01');
});
