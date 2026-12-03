import { JST_OFFSET_MS, jstDay } from './time';
import { openPause } from './timer';
import type { Session } from './types';

/**
 * 集計(日・週・月のグラフ、傾向、直近7日)。サーバーが使う。
 * 画面のモック(apps/web の localRepository)にも同じ計算がある。数字を変えるときは、両方をそろえる。
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;

/** 集計の元になる、1回分の記録 */
export interface StatRec {
  startedAt: number;
  /** 開始日(日本時間 YYYY-MM-DD) */
  day: string;
  categoryId: string;
  /** 記録されている秒(短縮後。計測中・中断中は、いまの経過) */
  sec: number;
  /** 活動していた区間(中断中を除く) */
  intervals: [number, number][];
}

export type StatsUnit = 'day' | 'week' | 'month';

export interface StatBar {
  index: number;
  day: string;
  hour: number | null;
  weekday: number;
  isToday: boolean;
  sec: number;
  secByCategory: Record<string, number>;
}

export interface StatsResult {
  unit: StatsUnit;
  offset: number;
  startDay: string;
  endDay: string;
  bars: StatBar[];
  totalSec: number;
  byCategory: { categoryId: string; name: string; sec: number }[];
  sessionCountByCategory: Record<string, number>;
}

export interface TrendView {
  categoryId: string | null;
  last30Sec: number;
  perDaySec: number;
  avgSessionSec: number | null;
  peakWeekday: number | null;
  sessionCount: number;
}

/** 活動していた区間(中断中を除く) */
export function activeIntervals(session: Session, at: number): [number, number][] {
  const ref = session.state === 'ended' ? (session.endedAt ?? at) : session.state === 'paused' ? (openPause(session)?.pausedAt ?? at) : at;
  const segs: [number, number][] = [];
  let cur = session.startedAt;
  for (const p of session.pauses) {
    if (p.pausedAt > cur) segs.push([cur, p.pausedAt]);
    cur = p.resumedAt ?? Number.POSITIVE_INFINITY;
  }
  if (Number.isFinite(cur) && ref > cur) segs.push([cur, ref]);
  return segs;
}

export function jstStartOfDay(ms: number): number {
  return Math.floor((ms + JST_OFFSET_MS) / DAY) * DAY - JST_OFFSET_MS;
}
export function weekdayOf(dayKey: string): number {
  return new Date(`${dayKey}T00:00:00Z`).getUTCDay();
}
const dayKeyAt = (todayStart: number, k: number): string => jstDay(todayStart + k * DAY + 12 * HOUR);

/** 時間帯別(24個)の秒。回の活動区間に、記録秒を比例配分する */
function hourlySec(r: StatRec): number[] {
  const out = new Array<number>(24).fill(0);
  const dayStart = jstStartOfDay(r.startedAt);
  let total = 0;
  const parts: { h: number; ms: number }[] = [];
  for (const [from, to] of r.intervals) {
    let t = from;
    while (t < to) {
      const h = Math.min(23, Math.max(0, Math.floor((t - dayStart) / HOUR)));
      const next = h >= 23 ? to : Math.min(to, dayStart + (h + 1) * HOUR);
      parts.push({ h, ms: next - t });
      total += next - t;
      t = next;
    }
  }
  if (!total) return out;
  for (const p of parts) out[p.h] = (out[p.h] ?? 0) + (r.sec * p.ms) / total;
  return out;
}

/** 今日の合計(秒) */
export function todaySec(recs: StatRec[], at: number): number {
  const day = jstDay(at);
  return recs.filter((r) => r.day === day).reduce((s, r) => s + r.sec, 0);
}

export function computeStats(
  recs: StatRec[],
  cats: { id: string; name: string }[],
  unit: StatsUnit,
  offsetIn: number,
  at: number,
): StatsResult {
  const offset = Math.min(0, Math.trunc(offsetIn));
  const todayStart = jstStartOfDay(at);
  const today = jstDay(at);
  const bars: StatBar[] = [];
  const countBy: Record<string, number> = {};
  let startDay: string;
  let endDay: string;

  if (unit === 'day') {
    const day = dayKeyAt(todayStart, offset);
    startDay = endDay = day;
    const sums: Record<string, number>[] = Array.from({ length: 24 }, () => ({}));
    for (const r of recs) {
      if (r.day !== day) continue;
      countBy[r.categoryId] = (countBy[r.categoryId] ?? 0) + 1;
      hourlySec(r).forEach((sec, h) => {
        if (!sec) return;
        const m = sums[h] as Record<string, number>;
        m[r.categoryId] = (m[r.categoryId] ?? 0) + sec;
      });
    }
    for (let h = 0; h < 24; h++) {
      const m = sums[h] as Record<string, number>;
      const secByCategory: Record<string, number> = {};
      let sec = 0;
      for (const [c, v] of Object.entries(m)) {
        secByCategory[c] = Math.round(v);
        sec += Math.round(v);
      }
      bars.push({ index: h, day, hour: h, weekday: weekdayOf(day), isToday: day === today, sec, secByCategory });
    }
  } else {
    const n = unit === 'week' ? 7 : 30;
    const end = n * offset;
    const start = end - n + 1;
    startDay = dayKeyAt(todayStart, start);
    endDay = dayKeyAt(todayStart, end);
    for (let i = 0; i < n; i++) {
      const day = dayKeyAt(todayStart, start + i);
      const secByCategory: Record<string, number> = {};
      let sec = 0;
      for (const r of recs) {
        if (r.day !== day) continue;
        secByCategory[r.categoryId] = (secByCategory[r.categoryId] ?? 0) + r.sec;
        sec += r.sec;
        countBy[r.categoryId] = (countBy[r.categoryId] ?? 0) + 1;
      }
      bars.push({ index: i, day, hour: null, weekday: weekdayOf(day), isToday: day === today, sec, secByCategory });
    }
  }
  const totalBy: Record<string, number> = {};
  for (const b of bars) for (const [c, v] of Object.entries(b.secByCategory)) totalBy[c] = (totalBy[c] ?? 0) + v;
  return {
    unit,
    offset,
    startDay,
    endDay,
    bars,
    totalSec: bars.reduce((s, b) => s + b.sec, 0),
    byCategory: cats.map((c) => ({ categoryId: c.id, name: c.name, sec: totalBy[c.id] ?? 0 })),
    sessionCountByCategory: countBy,
  };
}

/** 傾向(直近30日。カテゴリを省略すると全カテゴリ) */
export function computeTrend(recsAll: StatRec[], categoryId: string | null, at: number): TrendView {
  const todayStart = jstStartOfDay(at);
  const from = dayKeyAt(todayStart, -29);
  const to = jstDay(at);
  const recs = recsAll.filter((r) => r.day >= from && r.day <= to && (!categoryId || r.categoryId === categoryId));
  const total = recs.reduce((s, r) => s + r.sec, 0);
  const sumBy = new Array<number>(7).fill(0);
  const daysBy = new Array<number>(7).fill(0);
  for (let k = -29; k <= 0; k++) {
    const wd = weekdayOf(dayKeyAt(todayStart, k));
    daysBy[wd] = (daysBy[wd] ?? 0) + 1;
  }
  for (const r of recs) {
    const wd = weekdayOf(r.day);
    sumBy[wd] = (sumBy[wd] ?? 0) + r.sec;
  }
  let peak: number | null = null;
  let best = 0;
  for (const w of [1, 2, 3, 4, 5, 6, 0]) {
    const avg = (sumBy[w] ?? 0) / (daysBy[w] || 1);
    if (avg > best) {
      best = avg;
      peak = w;
    }
  }
  return {
    categoryId,
    last30Sec: total,
    perDaySec: Math.floor(total / 30 / 60) * 60,
    avgSessionSec: recs.length ? Math.floor(total / recs.length) : null,
    peakWeekday: peak,
    sessionCount: recs.length,
  };
}

/** 直近7日の合計(みんな) */
export function weekTotals(
  recsAll: StatRec[],
  cats: { id: string; name: string }[],
  at: number,
): { total: number; byCategory: { name: string; sec: number }[] } {
  const from = jstDay(jstStartOfDay(at) - 6 * DAY + 12 * HOUR);
  const to = jstDay(at);
  const recs = recsAll.filter((r) => r.day >= from && r.day <= to);
  const byCategory = cats.map((c) => ({ name: c.name, sec: recs.filter((r) => r.categoryId === c.id).reduce((s, r) => s + r.sec, 0) }));
  return { total: byCategory.reduce((s, c) => s + c.sec, 0), byCategory };
}
