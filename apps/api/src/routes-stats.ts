import {
  activeIntervals,
  computeStats,
  computeTrend,
  elapsedSec,
  JST_OFFSET_MS,
  jstDay,
  todaySec,
  weekTotals,
  type StatRec,
  type StatsUnit,
} from '@study-timer/core';
import type { Hono } from 'hono';
import { clean, normKey, requireAuth } from './auth';
import { now } from './clock';
import type { AppEnv } from './env';
import { ApiError } from './errors';
import { bad } from './http';
import { loadSessions, loadTasks, taskJson } from './views';

type App = Hono<AppEnv>;
type CatRow = { id: string; name: string };
type UserRow = { id: string; nickname: string; icon: string | null; visibility: 'public' | 'private'; updated_at: number };

const iconUrlOf = (u: UserRow): string | null => (u.icon ? `/api/v1/users/${encodeURIComponent(u.nickname)}/icon?v=${u.updated_at}` : null);

async function loadCategories(db: D1Database, userId: string): Promise<CatRow[]> {
  const r = await db
    .prepare(`SELECT id, name FROM categories WHERE user_id = ? ORDER BY sort_order, created_at, rowid`)
    .bind(userId)
    .all<CatRow>();
  return r.results;
}

/** 集計の元になる、回ごとの記録 */
async function loadRecs(db: D1Database, userId: string, at: number): Promise<StatRec[]> {
  const [tasks, byTask] = await Promise.all([loadTasks(db, userId), loadSessions(db, userId)]);
  const catOf = new Map(tasks.map((t) => [t.id, t.category_id]));
  const out: StatRec[] = [];
  for (const [taskId, list] of byTask) {
    const categoryId = catOf.get(taskId);
    if (!categoryId) continue;
    for (const { row, core } of list) {
      out.push({
        startedAt: row.started_at,
        day: jstDay(row.started_at),
        categoryId,
        sec: row.state === 'ended' ? (row.adjusted_sec ?? row.measured_sec ?? 0) : elapsedSec(core, at),
        intervals: activeIntervals(core, at),
      });
    }
  }
  return out;
}

async function findUser(db: D1Database, nickname: string): Promise<UserRow | null> {
  return db
    .prepare(`SELECT id, nickname, icon, visibility, updated_at FROM users WHERE nickname_key = ?`)
    .bind(normKey(clean(nickname)))
    .first<UserRow>();
}

const fmtStart = (ms: number) => new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ');
const csvEsc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

export function registerStatsRoutes(app: App): void {
  // ================= 集計(自分) =================
  /** 今日の合計 */
  app.get('/stats/summary', requireAuth, async (c) => {
    const at = now();
    const recs = await loadRecs(c.env.DB, c.var.user.id, at);
    return c.json({ day: jstDay(at), totalSec: todaySec(recs, at) });
  });

  /** 日(時間帯別)・週・月(日別)のグラフ。offset: 0=いま、-1=ひとつ前 */
  app.get('/stats/trend', requireAuth, async (c) => {
    const unit = c.req.query('unit');
    if (unit !== 'day' && unit !== 'week' && unit !== 'month') throw bad('unit は day・week・month のどれかです', { field: 'unit' });
    const offset = Number(c.req.query('offset') ?? 0);
    if (!Number.isInteger(offset) || offset > 0 || offset < -1000) throw bad('offset が正しくありません', { field: 'offset' });
    const at = now();
    const [recs, cats] = await Promise.all([loadRecs(c.env.DB, c.var.user.id, at), loadCategories(c.env.DB, c.var.user.id)]);
    return c.json(computeStats(recs, cats, unit as StatsUnit, offset, at));
  });

  /** 傾向(直近30日。categoryId を省略すると全カテゴリ) */
  app.get('/stats/insights', requireAuth, async (c) => {
    const categoryId = c.req.query('categoryId') || null;
    const at = now();
    const [recs, cats] = await Promise.all([loadRecs(c.env.DB, c.var.user.id, at), loadCategories(c.env.DB, c.var.user.id)]);
    if (categoryId && !cats.some((x) => x.id === categoryId)) throw new ApiError(404, 'NOT_FOUND', 'カテゴリが見つかりません');
    return c.json(computeTrend(recs, categoryId, at));
  });

  // ================= みんな =================
  /** ユーザー一覧(自分が先頭、あとは五十音順)。q はニックネームの部分一致 */
  app.get('/users', requireAuth, async (c) => {
    const db = c.env.DB;
    const self = c.var.user.id;
    const q = normKey(c.req.query('q') ?? '');
    const all = await db
      .prepare(`SELECT id, nickname, icon, visibility, updated_at FROM users WHERE visibility = 'public' OR id = ?`)
      .bind(self)
      .all<UserRow>();
    const at = now();
    const rows = await Promise.all(
      all.results
        .filter((u) => !q || normKey(u.nickname).includes(q))
        .map(async (u) => {
          const [recs, cats] = await Promise.all([loadRecs(db, u.id, at), loadCategories(db, u.id)]);
          const w = weekTotals(recs, cats, at);
          const main = [...w.byCategory].sort((a, b) => b.sec - a.sec).find((x) => x.sec > 0)?.name ?? null;
          return { id: u.id, nickname: u.nickname, iconUrl: iconUrlOf(u), isSelf: u.id === self, weekSec: w.total, mainCategory: main };
        }),
    );
    rows.sort((a, b) => (a.isSelf ? -1 : b.isSelf ? 1 : a.nickname.localeCompare(b.nickname, 'ja')));
    return c.json({ users: rows });
  });

  /** 他のユーザーの、直近7日のカテゴリ別の合計。メモ・回ごとの時刻は返さない(BR-07) */
  app.get('/users/:nickname/summary', requireAuth, async (c) => {
    const db = c.env.DB;
    const u = await findUser(db, decodeURIComponent(c.req.param('nickname')));
    if (!u) throw new ApiError(404, 'NOT_FOUND', 'そのニックネームの人は、いません');
    if (u.visibility !== 'public' && u.id !== c.var.user.id) throw new ApiError(403, 'FORBIDDEN', 'この人の記録は、見られません');
    const at = now();
    const [recs, cats] = await Promise.all([loadRecs(db, u.id, at), loadCategories(db, u.id)]);
    const w = weekTotals(recs, cats, at);
    return c.json({
      user: { id: u.id, nickname: u.nickname, iconUrl: iconUrlOf(u), isSelf: u.id === c.var.user.id },
      weekSec: w.total,
      categories: w.byCategory,
    });
  });

  app.get('/users/:nickname/tasks', requireAuth, async (c) => {
    const db = c.env.DB;
    const u = await findUser(db, decodeURIComponent(c.req.param('nickname')));
    if (!u) throw new ApiError(404, 'NOT_FOUND', 'そのニックネームの人は、いません');
    if (u.visibility !== 'public' && u.id !== c.var.user.id) throw new ApiError(403, 'FORBIDDEN', 'この人の記録は、見られません');
    const at = now();
    const [tasks, byTask] = await Promise.all([loadTasks(db, u.id), loadSessions(db, u.id)]);
    const list = tasks.map((t) => taskJson(t, byTask.get(t.id) ?? [], at)).sort((a, b) => b.lastAt - a.lastAt);
    return c.json({
      tasks: list.map((t) => ({ categoryName: t.categoryName, title: t.title, phase: t.phase, sessionCount: t.sessionCount, totalSec: t.totalSec })),
    });
  });

  // ================= 書き出し =================
  /** 自分の全データ(CSV / JSON)。メモも含む */
  app.get('/export', requireAuth, async (c) => {
    const format = c.req.query('format') ?? 'json';
    if (format !== 'csv' && format !== 'json') throw bad('format は csv か json です', { field: 'format' });
    const db = c.env.DB;
    const at = now();
    const [tasks, byTask] = await Promise.all([loadTasks(db, c.var.user.id), loadSessions(db, c.var.user.id)]);
    const rows = tasks.flatMap((t) =>
      (byTask.get(t.id) ?? []).map(({ row, core }) => {
        const measured = row.state === 'ended' ? (row.measured_sec ?? 0) : elapsedSec(core, at);
        return {
          category: t.category_name,
          task: t.title,
          status: t.status === 'completed' ? '完了' : '途中',
          no: row.seq,
          startedAt: fmtStart(row.started_at),
          measuredSec: measured,
          recordedSec: row.state === 'ended' ? (row.adjusted_sec ?? measured) : measured,
          pauseCount: row.pause_count,
          memo: row.memo ?? '',
        };
      }),
    );
    const stamp = jstDay(at).replace(/-/g, '');
    if (format === 'json') {
      const body = JSON.stringify({ exportedAt: new Date(at).toISOString(), nickname: c.var.user.nickname, records: rows }, null, 2);
      return c.body(body, 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="tsumu-records-${stamp}.json"`,
      });
    }
    const head = ['カテゴリ', 'タスク', '状態', '回', '開始(日本時間)', '計測(秒)', '記録(秒)', '中断回数', 'メモ'];
    const lines = rows.map((r) =>
      [r.category, r.task, r.status, r.no, r.startedAt, r.measuredSec, r.recordedSec, r.pauseCount, r.memo].map(csvEsc).join(','),
    );
    return c.body(`﻿${[head.map(csvEsc).join(','), ...lines].join('\r\n')}`, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="tsumu-records-${stamp}.csv"`,
    });
  });
}
