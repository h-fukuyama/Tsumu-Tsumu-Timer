/** 日本時間(JST)の UTC からの差 */
export const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 操作時刻が、受信時刻よりこの時間を超えて未来のときは拒否する(API設計 共通仕様) */
export const MAX_FUTURE_MS = 60_000;

/** ミリ秒の時刻を、日本時間の日付(YYYY-MM-DD)にする。集計日(開始日)に使う(Q08) */
export function jstDay(ms: number): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 端末の時計とサーバーの時計の差(サーバー − 端末)。通信できるたびに更新して保存する */
export function clockOffset(serverMs: number, clientMs: number): number {
  return serverMs - clientMs;
}

/** 端末の時刻を、サーバー時計に合わせて補正する(オフライン中の操作の時刻にも使う) */
export function correctedTime(clientMs: number, offsetMs: number): number {
  return clientMs + offsetMs;
}

export type OccurredAtCheck = 'ok' | 'future' | 'before_previous';

/**
 * 操作時刻の検証(サーバー側)。
 * - 受信時刻より60秒を超えて未来なら 'future'
 * - 同じセッションの直前の操作より前なら 'before_previous'
 */
export function checkOccurredAt(params: {
  occurredAt: number;
  receivedAt: number;
  previousAt?: number;
}): OccurredAtCheck {
  const { occurredAt, receivedAt, previousAt } = params;
  if (occurredAt > receivedAt + MAX_FUTURE_MS) return 'future';
  if (previousAt !== undefined && occurredAt < previousAt) return 'before_previous';
  return 'ok';
}

/** 秒数を HH:MM:SS にする(REQ-003)。100時間以上は桁が増える */
export function formatHMS(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}
