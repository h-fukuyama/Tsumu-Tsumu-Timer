/**
 * 計測の中核となる型。画面(web)とサーバー(api)の両方で使う。
 * 仕様: docs/requirements/自己研鑽タイマー_要件定義.md 5.2、docs/design/DB設計.md
 *
 * 時刻はすべてUNIXミリ秒(UTC)。
 */

/** セッションの状態。計測中 / 中断中 / 終了済み */
export type SessionState = 'running' | 'paused' | 'ended';

/** 中断(一時停止)1回分。resumedAt が null の間は中断中(または中断のまま終了した) */
export interface Pause {
  id: string;
  pausedAt: number;
  resumedAt: number | null;
}

/** 1回のまとまった計測 */
export interface Session {
  id: string;
  state: SessionState;
  startedAt: number;
  /** 終了済みのときのみ値を持つ。中断中に終了した場合は、中断を始めた時刻になる */
  endedAt: number | null;
  pauses: Pause[];
  memo: string;
}

/** 終了後のセッションの集計用の値 */
export interface SessionResult {
  /** 短縮後の秒数(元の計測値以下) */
  adjustedSec: number;
  /** 中断回数 */
  pauseCount: number;
}

/** タスクの集計値 */
export interface TaskSummary {
  sessionCount: number;
  pauseCount: number;
  totalSec: number;
}
