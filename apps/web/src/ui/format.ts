import { formatHMS, JST_OFFSET_MS, jstDay } from '@study-timer/core';

/**
 * 時間・日付の書式。集計日と表示は、すべて日本時間(JST)。
 * 数字+単位をスタイルつきで出したいときは、<Duration> を使う。
 */

export { jstDay };

/** 計測中の表示 HH:MM:SS(core の formatHMS。例 01:23:45) */
export const formatClock = formatHMS;

/** 一覧・確認画面の時間 H:MM:SS(例 1:05:00、12:05:00) */
export function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** 分に切り捨てて、時と分に分ける */
export function splitHM(totalSec: number): { h: number; m: number } {
  const min = Math.max(0, Math.floor(totalSec / 60));
  return { h: Math.floor(min / 60), m: min % 60 };
}

/** 「2時間15分」「45分」「3時間」(分に切り捨て。0 は「0分」) */
export function formatHM(totalSec: number): string {
  const { h, m } = splitHM(totalSec);
  if (h === 0) return `${m}分`;
  if (m === 0) return `${h}時間`;
  return `${h}時間${m}分`;
}

/** グラフの軸の目盛り(分): 「30分」「2時間」 */
export function formatAxisMin(min: number): string {
  return min < 60 ? `${min}分` : `${min / 60}時間`;
}

export const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

/** 0〜6 → 「日曜日」 */
export function weekdayName(i: number): string {
  return `${WEEKDAYS[((i % 7) + 7) % 7]}曜日`;
}

export interface JstParts {
  year: number;
  month: number;
  day: number;
  /** 0=日〜6=土 */
  weekday: number;
  hour: number;
  minute: number;
}

/** UNIXミリ秒を、日本時間の年月日・曜日・時刻に分ける */
export function jstParts(ms: number): JstParts {
  const d = new Date(ms + JST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

function partsOfDay(dayKey: string): { month: number; day: number; weekday: number } {
  const d = new Date(`${dayKey}T00:00:00Z`);
  return { month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

/** 日付のキー(YYYY-MM-DD)→「12/6」 */
export function formatMD(dayKey: string): string {
  const p = partsOfDay(dayKey);
  return `${p.month}/${p.day}`;
}

/** 日付のキー →「12/6(日)」 */
export function formatMDW(dayKey: string): string {
  const p = partsOfDay(dayKey);
  return `${p.month}/${p.day}(${WEEKDAYS[p.weekday]})`;
}

/** UNIXミリ秒 →「12月6日(日)」(ホームの見出し) */
export function formatDateJa(ms: number): string {
  const p = jstParts(ms);
  return `${p.month}月${p.day}日(${WEEKDAYS[p.weekday]})`;
}

/** アバターの頭文字 */
export function initialOf(name: string): string {
  return Array.from(name.trim())[0] ?? '';
}
