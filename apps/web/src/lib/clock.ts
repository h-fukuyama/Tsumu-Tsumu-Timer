import { clockOffset, correctedTime } from '@study-timer/core';

/**
 * 端末の時計とサーバーの時計の差。通信できるたびに更新して保存する。
 * オフライン中の操作時刻の補正に使う(docs/design/API設計.md 1. 共通仕様)。
 */
const KEY = 'study-timer/clock-offset';

let offsetMs = 0;
try {
  offsetMs = Number(localStorage.getItem(KEY) ?? 0) || 0;
} catch {
  // 保存できない環境(プライベートブラウズなど)では、差は0として扱う
}

/** サーバー時刻(X-Server-Time)を受け取ったときに呼ぶ */
export function recordServerTime(serverMs: number): void {
  offsetMs = clockOffset(serverMs, Date.now());
  try {
    localStorage.setItem(KEY, String(offsetMs));
  } catch {
    // 保存できなくても動作は続ける
  }
}

/** サーバー時計に合わせた現在時刻。操作の時刻(occurredAt)にはこれを使う */
export function nowCorrected(): number {
  return correctedTime(Date.now(), offsetMs);
}
