import type { SessionResult, TaskSummary } from './types';

/**
 * 確定前の短縮(BR-04, BR-11)。
 * 短縮後の値は 0 以上かつ元の値以下の整数のみ。
 */
export function isValidAdjustedSec(measuredSec: number, adjustedSec: number): boolean {
  return Number.isInteger(adjustedSec) && adjustedSec >= 0 && adjustedSec <= measuredSec;
}

/**
 * タスクの集計(DB設計 5. 計算ルール)。
 * 合計時間 = max(0, 各セッションの短縮後の秒数の合計 − タスクの短縮秒数)
 * 中断回数 = 各セッションの中断回数の合計
 */
export function taskSummary(sessions: SessionResult[], trimSec = 0): TaskSummary {
  const adjustedSum = sessions.reduce((sum, s) => sum + s.adjustedSec, 0);
  return {
    sessionCount: sessions.length,
    pauseCount: sessions.reduce((sum, s) => sum + s.pauseCount, 0),
    totalSec: Math.max(0, adjustedSum - trimSec),
  };
}

/**
 * タスクの完了確定時に、合計時間を短縮したときの「短縮秒数」を求める(REQ-021)。
 * 指定した合計時間が、セッション合計を超える・負の値のときは null(不正)。
 */
export function trimSecForTaskAdjust(sessionAdjustedSum: number, taskAdjustedSec: number): number | null {
  if (!isValidAdjustedSec(sessionAdjustedSum, taskAdjustedSec)) return null;
  return sessionAdjustedSum - taskAdjustedSec;
}
