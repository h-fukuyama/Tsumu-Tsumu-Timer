import {
  checkOccurredAt,
  elapsedSec,
  endSession,
  InvalidTransitionError,
  isValidAdjustedSec,
  lastEventTime,
  openPause,
  pauseSession,
  resumeAsNewSession,
  resumeSession,
  trimSecForTaskAdjust,
  jstDay,
  type Session,
} from '@study-timer/core';
import type { Context, Hono } from 'hono';
import { charLen, clean, normKey, requireAuth } from './auth';
import { now } from './clock';
import type { AppEnv } from './env';
import { ApiError } from './errors';
import { bad, checkId, readJson } from './http';
import { loadSessions, loadTasks, refreshTaskStmt, sessionJson, taskJson, taskView, toCore, type PauseRow, type SessRow } from './views';

type App = Hono<AppEnv>;
type Ctx = Context<AppEnv>;

const CATEGORY_NAME_MAX = 20;
const TASK_TITLE_MAX = 50;
const MEMO_MAX = 2000;
const DUP_MSG = '同じ名前のタスクがあります。別の名前にしてください';

const uuid = (prefix: string) => `${prefix}_${crypto.randomUUID()}`;
const invalidState = (message: string, details: Record<string, unknown> = {}) => new ApiError(409, 'INVALID_STATE', message, details);
const notFound = (what: string) => new ApiError(404, 'NOT_FOUND', `${what}が見つかりません`);
const isUnique = (e: unknown) => String(e).includes('UNIQUE');

/** 操作の時刻。受信時刻より60秒を超えて未来なら拒否する */
function parseAt(body: Record<string, unknown>): number {
  const at = body.occurredAt;
  if (typeof at !== 'number' || !Number.isInteger(at)) throw bad('occurredAt(操作の時刻)が必要です', { field: 'occurredAt' });
  if (checkOccurredAt({ occurredAt: at, receivedAt: now() }) === 'future') {
    throw new ApiError(400, 'INVALID_TIME', '操作の時刻が、未来になっています');
  }
  return at;
}
/** 同じ回の直前の操作より前なら拒否する */
function assertAfterLast(at: number, session: Session): void {
  if (at < lastEventTime(session)) throw new ApiError(400, 'INVALID_TIME', '操作の時刻が、直前の操作より前になっています');
}
function transition<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof InvalidTransitionError) throw invalidState(e.message);
    throw e;
  }
}

/**
 * 同じ opId での再送は、最初の結果をそのまま返す(冪等。API設計 共通仕様)。
 * 失敗は記録しない(直してから、もう一度送れる)。
 */
async function idem(c: Ctx, body: Record<string, unknown>, run: () => Promise<{ status: 200 | 201; body: unknown }>): Promise<Response> {
  const db = c.env.DB;
  const userId = c.var.user.id;
  const opId = body.opId === undefined ? null : checkId(body.opId, 'opId');
  if (opId) {
    const hit = await db
      .prepare(`SELECT result FROM processed_ops WHERE op_id = ? AND user_id = ?`)
      .bind(opId, userId)
      .first<{ result: string }>();
    if (hit) {
      const saved = JSON.parse(hit.result) as { status: 200 | 201; body: unknown };
      return c.json(saved.body as never, saved.status);
    }
  }
  const out = await run();
  if (opId) {
    await db
      .prepare(`INSERT OR IGNORE INTO processed_ops (op_id, user_id, result, created_at) VALUES (?, ?, ?, ?)`)
      .bind(opId, userId, JSON.stringify(out), now())
      .run();
  }
  return c.json(out.body as never, out.status);
}

async function loadOwned(db: D1Database, userId: string, sessionId: string): Promise<{ row: SessRow; core: Session }> {
  const row = await db.prepare(`SELECT * FROM sessions WHERE id = ? AND user_id = ?`).bind(sessionId, userId).first<SessRow>();
  if (!row) throw notFound('回');
  const ps = await db.prepare(`SELECT * FROM pauses WHERE session_id = ?`).bind(sessionId).all<PauseRow>();
  return { row, core: toCore(row, ps.results) };
}

/** 回とタスクの、いまの状態(start / pause / resume の応答) */
async function stateBody(db: D1Database, userId: string, sessionId: string) {
  const { row, core } = await loadOwned(db, userId, sessionId);
  const t = await taskView(db, userId, row.task_id);
  if (!t) throw notFound('タスク');
  return { task: t.json, session: sessionJson(row, core) };
}

async function hasRunning(db: D1Database, userId: string, exceptSessionId?: string): Promise<boolean> {
  const r = await db
    .prepare(`SELECT id FROM sessions WHERE user_id = ? AND state = 'running' AND id <> ?`)
    .bind(userId, exceptSessionId ?? '')
    .first();
  return !!r;
}
const RUNNING_MSG = '計測中の回があります';

function checkTitle(raw: unknown): string {
  const title = clean(typeof raw === 'string' ? raw : '');
  if (!title) throw bad('タスクの詳細を入力してください', { field: 'title' });
  if (charLen(title) > TASK_TITLE_MAX) throw bad(`詳細は${TASK_TITLE_MAX}文字までです`, { field: 'title' });
  return title;
}
function checkCategoryName(raw: unknown): string {
  const name = clean(typeof raw === 'string' ? raw : '');
  if (!name) throw bad('カテゴリ名を入力してください', { field: 'name' });
  if (charLen(name) > CATEGORY_NAME_MAX) throw bad(`カテゴリ名は${CATEGORY_NAME_MAX}文字までです`, { field: 'name' });
  return name;
}

type CatRow = { id: string; name: string; color: string | null; sort_order: number };
const catJson = (c: CatRow) => ({ id: c.id, name: c.name, color: c.color, sortOrder: c.sort_order });

export function registerTimerRoutes(app: App): void {
  // ================= カテゴリ =================
  app.get('/categories', requireAuth, async (c) => {
    const r = await c.env.DB.prepare(`SELECT id, name, color, sort_order FROM categories WHERE user_id = ? ORDER BY sort_order, created_at, rowid`)
      .bind(c.var.user.id)
      .all<CatRow>();
    return c.json({ categories: r.results.map(catJson) });
  });

  /** 同名(全角半角・大小・空白の違いを除く)があれば、それを返す(200)。なければ作る(201) */
  app.post('/categories', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const db = c.env.DB;
    const userId = c.var.user.id;
    const name = checkCategoryName(body.name);
    const all = await db.prepare(`SELECT id, name, color, sort_order FROM categories WHERE user_id = ?`).bind(userId).all<CatRow>();
    const found = all.results.find((x) => normKey(x.name) === normKey(name));
    if (found) return c.json({ category: catJson(found) }, 200);
    const id = body.id === undefined ? uuid('c') : checkId(body.id, 'id');
    const sortOrder = all.results.reduce((m, x) => Math.max(m, x.sort_order), 0) + 1;
    try {
      await db
        .prepare(`INSERT INTO categories (id, user_id, name, color, sort_order, created_at) VALUES (?, ?, ?, NULL, ?, ?)`)
        .bind(id, userId, name, sortOrder, now())
        .run();
    } catch (e) {
      if (!isUnique(e)) throw e;
      const again = await db.prepare(`SELECT id, name, color, sort_order FROM categories WHERE id = ? AND user_id = ?`).bind(id, userId).first<CatRow>();
      if (again) return c.json({ category: catJson(again) }, 200); // 同じIDの再送
      throw bad('そのカテゴリ名は、すでにあります');
    }
    return c.json({ category: catJson({ id, name, color: null, sort_order: sortOrder }) }, 201);
  });

  app.patch('/categories/:id', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const db = c.env.DB;
    const userId = c.var.user.id;
    const id = c.req.param('id');
    const cur = await db.prepare(`SELECT id, name, color, sort_order FROM categories WHERE id = ? AND user_id = ?`).bind(id, userId).first<CatRow>();
    if (!cur) throw notFound('カテゴリ');
    let { name, color, sort_order: sortOrder } = cur;
    if (body.name !== undefined) {
      name = checkCategoryName(body.name);
      const others = await db.prepare(`SELECT name FROM categories WHERE user_id = ? AND id <> ?`).bind(userId, id).all<{ name: string }>();
      if (others.results.some((x) => normKey(x.name) === normKey(name))) throw bad('そのカテゴリ名は、すでにあります');
    }
    if (body.color !== undefined) {
      if (body.color !== null && (typeof body.color !== 'string' || body.color.length > 20)) throw bad('色が正しくありません');
      color = body.color;
    }
    if (body.sortOrder !== undefined) {
      if (typeof body.sortOrder !== 'number' || !Number.isInteger(body.sortOrder)) throw bad('並び順が正しくありません');
      sortOrder = body.sortOrder;
    }
    await db.prepare(`UPDATE categories SET name = ?, color = ?, sort_order = ? WHERE id = ?`).bind(name, color, sortOrder, id).run();
    return c.json({ category: catJson({ id, name, color, sort_order: sortOrder }) });
  });

  /** 配下のタスク・回も消える(外部キーの CASCADE) */
  app.delete('/categories/:id', requireAuth, async (c) => {
    const r = await c.env.DB.prepare(`DELETE FROM categories WHERE id = ? AND user_id = ?`).bind(c.req.param('id'), c.var.user.id).run();
    if (!r.meta.changes) throw notFound('カテゴリ');
    return c.body(null, 204);
  });

  // ================= タスク =================
  app.get('/tasks', requireAuth, async (c) => {
    const db = c.env.DB;
    const userId = c.var.user.id;
    const phase = c.req.query('phase');
    if (phase !== undefined && phase !== 'in_progress' && phase !== 'completed') throw bad('phase が正しくありません');
    const tasks = await loadTasks(db, userId, { categoryId: c.req.query('categoryId'), status: phase });
    const sessions = await loadSessions(db, userId);
    const at = now();
    const list = tasks.map((t) => taskJson(t, sessions.get(t.id) ?? [], at));
    // 中断中の回があるタスクが先頭、あとは最後の動きの新しい順
    list.sort((a, b) => Number(!!b.pausedSession) - Number(!!a.pausedSession) || b.lastAt - a.lastAt);
    return c.json({ tasks: list });
  });

  app.get('/tasks/:id', requireAuth, async (c) => {
    const t = await taskView(c.env.DB, c.var.user.id, c.req.param('id'));
    if (!t) throw notFound('タスク');
    const at = now();
    const sessions = [...t.sessions].sort((a, b) => b.row.seq - a.row.seq).map((x) => sessionJson(x.row, x.core, at));
    return c.json({ task: t.json, sessions });
  });

  app.patch('/tasks/:id', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const db = c.env.DB;
    const userId = c.var.user.id;
    const t = await taskView(db, userId, c.req.param('id'));
    if (!t) throw notFound('タスク');
    const title = checkTitle(body.title);
    const same = await db
      .prepare(`SELECT title FROM tasks WHERE user_id = ? AND category_id = ? AND id <> ?`)
      .bind(userId, t.row.category_id, t.row.id)
      .all<{ title: string }>();
    if (same.results.some((x) => normKey(x.title) === normKey(title))) throw new ApiError(409, 'DUPLICATE_TITLE', DUP_MSG);
    await db.prepare(`UPDATE tasks SET title = ?, updated_at = ? WHERE id = ?`).bind(title, now(), t.row.id).run();
    return c.json({ task: (await taskView(db, userId, t.row.id))?.json });
  });

  app.delete('/tasks/:id', requireAuth, async (c) => {
    const r = await c.env.DB.prepare(`DELETE FROM tasks WHERE id = ? AND user_id = ?`).bind(c.req.param('id'), c.var.user.id).run();
    if (!r.meta.changes) throw notFound('タスク');
    return c.body(null, 204);
  });

  // ================= 計測 =================
  /** 計測中(最大1件)と、中断中(複数)。アプリ起動時・ホームで読む */
  app.get('/sessions/active', requireAuth, async (c) => {
    const db = c.env.DB;
    const userId = c.var.user.id;
    const at = now();
    const byTask = await loadSessions(db, userId);
    const tasks = new Map((await loadTasks(db, userId)).map((t) => [t.id, t]));
    const items = [...byTask.values()]
      .flat()
      .filter((x) => x.row.state !== 'ended')
      .map((x) => {
        const t = tasks.get(x.row.task_id);
        return {
          session: sessionJson(x.row, x.core, at),
          task: t ? { id: t.id, title: t.title, categoryId: t.category_id, categoryName: t.category_name } : null,
          pausedAt: openPause(x.core)?.pausedAt ?? 0,
        };
      })
      .filter((x) => x.task);
    const running = items.find((x) => x.session.state === 'running') ?? null;
    const paused = items.filter((x) => x.session.state === 'paused').sort((a, b) => b.pausedAt - a.pausedAt);
    const strip = ({ session, task }: (typeof items)[number]) => ({ session, task });
    return c.json({ running: running ? strip(running) : null, paused: paused.map(strip) });
  });

  /** 新規(title + categoryId)または、途中のタスクの新しい回(taskId) */
  app.post('/sessions/start', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const db = c.env.DB;
    const userId = c.var.user.id;
    return idem(c, body, async () => {
      const at = parseAt(body);
      const sessionId = body.sessionId === undefined ? uuid('s') : checkId(body.sessionId, 'sessionId');
      // 同じ sessionId の再送は、いまの状態を返す
      const dup = await db.prepare(`SELECT id FROM sessions WHERE id = ? AND user_id = ?`).bind(sessionId, userId).first();
      if (dup) return { status: 200, body: await stateBody(db, userId, sessionId) };

      const isNew = body.title !== undefined;
      let taskId: string;
      let seq = 1;
      const stmts: D1PreparedStatement[] = [];
      if (isNew) {
        const title = checkTitle(body.title);
        const cat = await db
          .prepare(`SELECT id FROM categories WHERE id = ? AND user_id = ?`)
          .bind(typeof body.categoryId === 'string' ? body.categoryId : '', userId)
          .first();
        if (!cat) throw bad('カテゴリを選んでください', { field: 'categoryId' });
        const same = await db.prepare(`SELECT title FROM tasks WHERE user_id = ? AND category_id = ?`).bind(userId, body.categoryId).all<{ title: string }>();
        if (same.results.some((x) => normKey(x.title) === normKey(title))) throw new ApiError(409, 'DUPLICATE_TITLE', DUP_MSG);
        if (await hasRunning(db, userId)) throw new ApiError(409, 'SESSION_ALREADY_RUNNING', RUNNING_MSG);
        taskId = body.taskId === undefined ? uuid('t') : checkId(body.taskId, 'taskId');
        stmts.push(
          db
            .prepare(
              `INSERT INTO tasks (id, user_id, category_id, title, status, trim_sec, total_sec, session_count, pause_count, started_at, completed_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, 'in_progress', 0, 0, 1, 0, ?, NULL, ?, ?)`,
            )
            .bind(taskId, userId, body.categoryId, title, at, now(), now()),
        );
      } else {
        taskId = checkId(body.taskId, 'taskId');
        const t = await taskView(db, userId, taskId);
        if (!t) throw notFound('タスク');
        if (t.row.status === 'completed') throw new ApiError(409, 'TASK_COMPLETED', '完了したタスクは再開できません');
        if (await hasRunning(db, userId)) throw new ApiError(409, 'SESSION_ALREADY_RUNNING', RUNNING_MSG);
        const paused = t.sessions.find((x) => x.row.state === 'paused');
        if (paused) throw invalidState('中断中の回があります。続きから再開してください', { pausedSessionId: paused.row.id });
        seq = t.sessions.reduce((m, x) => Math.max(m, x.row.seq), 0) + 1;
      }
      stmts.push(
        db
          .prepare(
            `INSERT INTO sessions (id, task_id, user_id, seq, state, started_at, pause_count, start_day, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'running', ?, 0, ?, ?, ?)`,
          )
          .bind(sessionId, taskId, userId, seq, at, jstDay(at), now(), now()),
      );
      if (!isNew) stmts.push(refreshTaskStmt(db, taskId, now()));
      try {
        await db.batch(stmts);
      } catch (e) {
        if (!isUnique(e)) throw e;
        if (await hasRunning(db, userId)) throw new ApiError(409, 'SESSION_ALREADY_RUNNING', RUNNING_MSG);
        throw isNew ? new ApiError(409, 'DUPLICATE_TITLE', DUP_MSG) : invalidState('この回は、すでにあります');
      }
      return { status: 201, body: await stateBody(db, userId, sessionId) };
    });
  });

  app.post('/sessions/:id/pause', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const db = c.env.DB;
    const userId = c.var.user.id;
    return idem(c, body, async () => {
      const at = parseAt(body);
      const { row, core } = await loadOwned(db, userId, c.req.param('id'));
      const pauseId = body.pauseId === undefined ? uuid('p') : checkId(body.pauseId, 'pauseId');
      if (core.pauses.some((p) => p.id === pauseId)) return { status: 200, body: await stateBody(db, userId, row.id) }; // 再送
      assertAfterLast(at, core);
      transition(() => pauseSession(core, at, pauseId));
      await db.batch([
        db.prepare(`INSERT INTO pauses (id, session_id, paused_at, resumed_at) VALUES (?, ?, ?, NULL)`).bind(pauseId, row.id, at),
        db.prepare(`UPDATE sessions SET state = 'paused', pause_count = pause_count + 1, updated_at = ? WHERE id = ?`).bind(now(), row.id),
      ]);
      return { status: 200, body: await stateBody(db, userId, row.id) };
    });
  });

  app.post('/sessions/:id/resume', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const db = c.env.DB;
    const userId = c.var.user.id;
    return idem(c, body, async () => {
      const at = parseAt(body);
      const mode = body.mode ?? 'continue';
      if (mode !== 'continue' && mode !== 'new') throw bad('mode は continue か new です', { field: 'mode' });
      const { row, core } = await loadOwned(db, userId, c.req.param('id'));
      if (row.state !== 'paused') throw invalidState('中断中ではないため、再開できません');
      if (await hasRunning(db, userId, row.id)) throw new ApiError(409, 'SESSION_ALREADY_RUNNING', RUNNING_MSG);
      assertAfterLast(at, core);
      if (mode === 'continue') {
        transition(() => resumeSession(core, at));
        await db.batch([
          db.prepare(`UPDATE pauses SET resumed_at = ? WHERE session_id = ? AND resumed_at IS NULL`).bind(at, row.id),
          db.prepare(`UPDATE sessions SET state = 'running', updated_at = ? WHERE id = ?`).bind(now(), row.id),
        ]);
        return { status: 200, body: await stateBody(db, userId, row.id) };
      }
      // 新しい回: 直前の回は、中断した時刻で終わる(中断は数える)
      const newId = body.newSessionId === undefined ? uuid('s') : checkId(body.newSessionId, 'newSessionId');
      const t = await taskView(db, userId, row.task_id);
      if (!t) throw notFound('タスク');
      if (t.row.status === 'completed') throw new ApiError(409, 'TASK_COMPLETED', '完了したタスクは再開できません');
      const { ended } = transition(() => resumeAsNewSession(core, at, newId));
      const measured = elapsedSec(ended, 0);
      const seq = t.sessions.reduce((m, x) => Math.max(m, x.row.seq), 0) + 1;
      await db.batch([
        db
          .prepare(`UPDATE sessions SET state = 'ended', ended_at = ?, end_kind = 'split', measured_sec = ?, adjusted_sec = ?, updated_at = ? WHERE id = ?`)
          .bind(ended.endedAt, measured, measured, now(), row.id),
        db
          .prepare(
            `INSERT INTO sessions (id, task_id, user_id, seq, state, started_at, pause_count, start_day, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'running', ?, 0, ?, ?, ?)`,
          )
          .bind(newId, row.task_id, userId, seq, at, jstDay(at), now(), now()),
        refreshTaskStmt(db, row.task_id, now()),
      ]);
      return { status: 200, body: await stateBody(db, userId, newId) };
    });
  });

  /** 「今回はここまで」の確定。回の終了と、タスクの完了(または途中)を、同時に保存する */
  app.post('/sessions/:id/end', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const db = c.env.DB;
    const userId = c.var.user.id;
    return idem(c, body, async () => {
      const at = parseAt(body);
      const action = body.taskAction;
      if (action !== 'complete' && action !== 'hold') throw bad('taskAction は complete か hold です', { field: 'taskAction' });
      const { row, core } = await loadOwned(db, userId, c.req.param('id'));
      if (row.state === 'ended') throw invalidState('すでに終了しています');
      assertAfterLast(at, core);
      const ended = transition(() => endSession(core, at));
      const measured = elapsedSec(ended, 0);
      const adjusted = body.adjustedSec === undefined ? measured : (body.adjustedSec as number);
      if (typeof adjusted !== 'number' || !isValidAdjustedSec(measured, adjusted)) {
        throw new ApiError(422, 'TRIM_EXCEEDS_MEASURED', '元の計測時間より長くはできません');
      }
      const t = await taskView(db, userId, row.task_id);
      if (!t) throw notFound('タスク');
      const othersSum = t.sessions.filter((x) => x.row.id !== row.id).reduce((s, x) => s + (x.row.adjusted_sec ?? x.row.measured_sec ?? 0), 0);
      const sessionSum = othersSum + adjusted;
      let trim = t.row.trim_sec;
      if (action === 'complete') {
        if (body.taskAdjustedSec === undefined) trim = 0;
        else {
          const tr = typeof body.taskAdjustedSec === 'number' ? trimSecForTaskAdjust(sessionSum, body.taskAdjustedSec) : null;
          if (tr === null) throw new ApiError(422, 'TRIM_EXCEEDS_MEASURED', '元の合計より長くはできません');
          trim = tr;
        }
      }
      const stmts = [
        db
          .prepare(`UPDATE sessions SET state = 'ended', ended_at = ?, end_kind = ?, measured_sec = ?, adjusted_sec = ?, updated_at = ? WHERE id = ?`)
          .bind(ended.endedAt, action === 'complete' ? 'task_completed' : 'task_held', measured, adjusted, now(), row.id),
      ];
      if (action === 'complete') {
        stmts.push(
          db
            .prepare(`UPDATE tasks SET status = 'completed', completed_at = ?, trim_sec = ?, updated_at = ? WHERE id = ?`)
            .bind(ended.endedAt, trim, now(), row.task_id),
        );
      }
      stmts.push(refreshTaskStmt(db, row.task_id, now()));
      await db.batch(stmts);

      const after = await stateBody(db, userId, row.id);
      return {
        status: 200,
        body: {
          ...after,
          finish: {
            measuredSec: measured,
            adjustedSec: adjusted,
            outcome: action === 'complete' ? 'done' : 'hold',
            taskTotalSec: after.task.totalSec,
            taskMeasuredTotalSec: sessionSum,
          },
        },
      };
    });
  });

  app.put('/sessions/:id/memo', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const memo = body.memo;
    if (typeof memo !== 'string') throw bad('memo が必要です', { field: 'memo' });
    if (charLen(memo) > MEMO_MAX) throw bad(`メモは${MEMO_MAX}文字までです`, { field: 'memo' });
    const r = await c.env.DB.prepare(`UPDATE sessions SET memo = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
      .bind(memo, now(), c.req.param('id'), c.var.user.id)
      .run();
    if (!r.meta.changes) throw notFound('回');
    return c.body(null, 204);
  });

  /** 終了済みの回を短くする(元の計測値以下。増やす API はない) */
  app.post('/sessions/:id/trim', requireAuth, async (c) => {
    const body = await readJson(c.req.raw);
    const db = c.env.DB;
    const userId = c.var.user.id;
    const { row } = await loadOwned(db, userId, c.req.param('id'));
    if (row.state !== 'ended') throw invalidState('終了していない回は、短くできません');
    const adjusted = body.adjustedSec;
    if (typeof adjusted !== 'number' || !Number.isInteger(adjusted) || adjusted < 0) throw bad('adjustedSec が正しくありません', { field: 'adjustedSec' });
    if (!isValidAdjustedSec(row.measured_sec ?? 0, adjusted)) throw new ApiError(422, 'TRIM_EXCEEDS_MEASURED', '元の計測時間より長くはできません');
    await db.batch([
      db.prepare(`UPDATE sessions SET adjusted_sec = ?, updated_at = ? WHERE id = ?`).bind(adjusted, now(), row.id),
      refreshTaskStmt(db, row.task_id, now()),
    ]);
    return c.json(await stateBody(db, userId, row.id));
  });

  app.delete('/sessions/:id', requireAuth, async (c) => {
    const db = c.env.DB;
    const { row } = await loadOwned(db, c.var.user.id, c.req.param('id'));
    if (row.state !== 'ended') throw invalidState('終了していない回は、削除できません');
    await db.batch([db.prepare(`DELETE FROM sessions WHERE id = ?`).bind(row.id), refreshTaskStmt(db, row.task_id, now())]);
    return c.body(null, 204);
  });
}
