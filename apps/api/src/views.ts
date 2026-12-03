import { elapsedSec, jstDay, openPause, taskSummary, type Pause, type Session } from '@study-timer/core';
import { now } from './clock';

/** DB の行 */
export type TaskRow = {
  id: string;
  user_id: string;
  category_id: string;
  category_name: string;
  title: string;
  status: 'in_progress' | 'completed';
  trim_sec: number;
};
export type SessRow = {
  id: string;
  task_id: string;
  user_id: string;
  seq: number;
  state: 'running' | 'paused' | 'ended';
  started_at: number;
  ended_at: number | null;
  measured_sec: number | null;
  adjusted_sec: number | null;
  pause_count: number;
  memo: string | null;
};
export type PauseRow = { id: string; session_id: string; paused_at: number; resumed_at: number | null };

const TASK_SQL = `SELECT t.id, t.user_id, t.category_id, c.name AS category_name, t.title, t.status, t.trim_sec
                    FROM tasks t JOIN categories c ON c.id = t.category_id`;

/** DB の行から、core の Session を作る */
export function toCore(s: SessRow, pauses: PauseRow[]): Session {
  const ps: Pause[] = pauses
    .filter((p) => p.session_id === s.id)
    .sort((a, b) => a.paused_at - b.paused_at)
    .map((p) => ({ id: p.id, pausedAt: p.paused_at, resumedAt: p.resumed_at }));
  return { id: s.id, state: s.state, startedAt: s.started_at, endedAt: s.ended_at, pauses: ps, memo: s.memo ?? '' };
}

/** 終了済みなら記録された値、そうでなければ、いまの経過(秒) */
const measuredOf = (s: SessRow, core: Session, at: number): number => (s.state === 'ended' ? (s.measured_sec ?? 0) : elapsedSec(core, at));
const recordedOf = (s: SessRow, core: Session, at: number): number =>
  s.state === 'ended' ? (s.adjusted_sec ?? s.measured_sec ?? 0) : elapsedSec(core, at);

function lastActivity(s: SessRow, core: Session, at: number): number {
  if (s.state === 'ended') return s.ended_at ?? s.started_at;
  if (s.state === 'paused') return openPause(core)?.pausedAt ?? at;
  return at;
}

export function sessionJson(s: SessRow, core: Session, at = now()) {
  const measured = measuredOf(s, core, at);
  return {
    id: s.id,
    taskId: s.task_id,
    no: s.seq,
    state: s.state,
    startedAt: s.started_at,
    endedAt: s.ended_at,
    day: jstDay(s.started_at),
    measuredSec: measured,
    adjustedSec: s.state === 'ended' ? (s.adjusted_sec ?? measured) : measured,
    pauseCount: core.pauses.length,
    memo: s.memo ?? '',
    pauses: core.pauses.map((p) => ({ id: p.id, pausedAt: p.pausedAt, resumedAt: p.resumedAt })),
    elapsedSec: elapsedSec(core, at),
  };
}

export function taskJson(t: TaskRow, sessions: { row: SessRow; core: Session }[], at = now()) {
  const summary = taskSummary(
    sessions.map(({ row, core }) => ({ adjustedSec: recordedOf(row, core, at), pauseCount: core.pauses.length })),
    t.trim_sec,
  );
  const paused = sessions.find((x) => x.row.state === 'paused');
  const running = sessions.find((x) => x.row.state === 'running');
  const last = sessions.reduce((m, x) => Math.max(m, lastActivity(x.row, x.core, at)), 0);
  return {
    id: t.id,
    categoryId: t.category_id,
    categoryName: t.category_name,
    title: t.title,
    phase: t.status,
    sessionCount: summary.sessionCount,
    pauseCount: summary.pauseCount,
    totalSec: summary.totalSec,
    trimSec: t.trim_sec,
    lastDay: sessions.length ? jstDay(last) : null,
    pausedSession: paused ? { id: paused.row.id, no: paused.row.seq, elapsedSec: elapsedSec(paused.core, at) } : null,
    runningSession: running ? { id: running.row.id, no: running.row.seq } : null,
    nextNo: sessions.reduce((m, x) => Math.max(m, x.row.seq), 0) + 1,
    /** 一覧の並べ替え用(最後の動き)。画面では使わない */
    lastAt: last,
  };
}

/** ユーザーの回(と、開いている回の中断)をまとめて読む。規模が小さいうちは、全件を読んで、メモリで組み立てる */
export async function loadSessions(db: D1Database, userId: string): Promise<Map<string, { row: SessRow; core: Session }[]>> {
  const [ss, ps] = await Promise.all([
    db.prepare(`SELECT * FROM sessions WHERE user_id = ? ORDER BY seq`).bind(userId).all<SessRow>(),
    db
      .prepare(`SELECT p.* FROM pauses p JOIN sessions s ON s.id = p.session_id WHERE s.user_id = ?`)
      .bind(userId)
      .all<PauseRow>(),
  ]);
  const byTask = new Map<string, { row: SessRow; core: Session }[]>();
  for (const row of ss.results) {
    const list = byTask.get(row.task_id) ?? [];
    list.push({ row, core: toCore(row, ps.results) });
    byTask.set(row.task_id, list);
  }
  return byTask;
}

export async function loadTasks(
  db: D1Database,
  userId: string,
  filter: { id?: string; categoryId?: string; status?: string } = {},
): Promise<TaskRow[]> {
  const where = ['t.user_id = ?'];
  const args: unknown[] = [userId];
  if (filter.id) (where.push('t.id = ?'), args.push(filter.id));
  if (filter.categoryId) (where.push('t.category_id = ?'), args.push(filter.categoryId));
  if (filter.status) (where.push('t.status = ?'), args.push(filter.status));
  const r = await db.prepare(`${TASK_SQL} WHERE ${where.join(' AND ')}`).bind(...args).all<TaskRow>();
  return r.results;
}

/** タスク1件のビュー。なければ null */
export async function taskView(db: D1Database, userId: string, taskId: string) {
  const [t] = await loadTasks(db, userId, { id: taskId });
  if (!t) return null;
  const sessions = (await loadSessions(db, userId)).get(t.id) ?? [];
  return { row: t, sessions, json: taskJson(t, sessions) };
}

/** タスクの集計の列(total_sec など)を、回の記録から計算し直す。バッチの中に入れる */
export function refreshTaskStmt(db: D1Database, taskId: string, at: number) {
  return db
    .prepare(
      `UPDATE tasks SET
         session_count = (SELECT COUNT(*) FROM sessions WHERE task_id = tasks.id),
         pause_count   = (SELECT COALESCE(SUM(pause_count), 0) FROM sessions WHERE task_id = tasks.id),
         total_sec     = MAX(0, (SELECT COALESCE(SUM(adjusted_sec), 0) FROM sessions WHERE task_id = tasks.id AND state = 'ended') - trim_sec),
         updated_at    = ?
       WHERE id = ?`,
    )
    .bind(at, taskId);
}
