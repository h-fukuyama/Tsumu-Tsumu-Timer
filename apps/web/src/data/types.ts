import type { Session, SessionState } from '@study-timer/core';

/**
 * 画面で使う型。画面は、ここにある型だけでデータを扱う(Repository の返り値)。
 * 時刻はUNIXミリ秒(UTC)、日付のキーは日本時間(JST)の "YYYY-MM-DD"(集計日。要件定義 Q08)。
 * 計測の中核の型(Session など)は @study-timer/core のものをそのまま使う。
 */
export type { Session, SessionState };

export type ID = string;

/** タスクの状態。画面の言葉では、hold=「途中」、done=「完了」 */
export type TaskStatus = 'hold' | 'done';

export interface UserProfile {
  id: ID;
  nickname: string;
  /** 縮小した画像のデータURL。未設定なら null(頭文字のアバターを出す) */
  iconUrl: string | null;
  /** 仮のPINでログインした状態。true の間は /settings/pin?forced=1 から先へ進めない */
  mustChangePin: boolean;
}

export interface Category {
  id: ID;
  name: string;
}

/** タスク1件(一覧・確認画面・完了画面で使う集計つき) */
export interface TaskView {
  id: ID;
  categoryId: ID;
  categoryName: string;
  title: string;
  status: TaskStatus;
  /** 回の数(計測中・中断中の回を含む) */
  sessionCount: number;
  /** 中断回数の合計 */
  pauseCount: number;
  /** 合計時間(秒)。各回の短縮後の秒数の合計 − タスクの短縮秒数。計測中・中断中の回は、いまの経過を含む */
  totalSec: number;
  /** タスクの完了時に、合計から短縮した秒数(短縮していなければ 0)。各回の記録には按分しない */
  trimSec: number;
  /** 最終日(日本時間 "YYYY-MM-DD")。回がなければ null */
  lastDay: string | null;
  /** 中断中の回(あれば1つ。BR-13) */
  pausedSession: { id: ID; no: number; elapsedSec: number } | null;
  /** 計測中の回 */
  runningSession: { id: ID; no: number } | null;
  /** 次に始める回の番号(最大の回の番号 + 1) */
  nextNo: number;
}

/** 回ごとの記録(タスク詳細) */
export interface SessionView {
  id: ID;
  taskId: ID;
  /** n回目 */
  no: number;
  state: SessionState;
  startedAt: number;
  endedAt: number | null;
  /** 開始日(日本時間)。集計日 */
  day: string;
  /** 元の計測値(秒)。これより長くはできない(BR-04) */
  measuredSec: number;
  /** 記録されている時間(秒)。短縮していなければ measuredSec と同じ */
  adjustedSec: number;
  pauseCount: number;
  memo: string;
}

export interface TaskDetail {
  task: TaskView;
  /** 新しい回が先頭 */
  sessions: SessionView[];
}

/** 計測中・中断中の回(計測画面・ホーム) */
export interface ActiveSessionView {
  id: ID;
  taskId: ID;
  categoryId: ID;
  categoryName: string;
  taskTitle: string;
  /** n回目 */
  no: number;
  state: 'running' | 'paused';
  /**
   * core の Session。経過時間は elapsedSec(session, now) で画面が計算し直す(カウントアップしない)。
   * 画面の更新は useNow() で行う。
   */
  session: Session;
  pauseCount: number;
  memo: string;
  /** 取得した時点の経過(秒)。一覧の表示用 */
  elapsedSec: number;
}

/** 「今回はここまで」の確認画面(S06)に出す値 */
export interface FinishPreview {
  sessionId: ID;
  task: TaskView;
  no: number;
  /** 今回の時間(秒)。中断中の時間は含まない。「今回はここまで」を押した時刻で止まる */
  measuredSec: number;
  pauseCount: number;
  /** この回を除く、これまでの回の合計(秒。短縮後) */
  previousSec: number;
  /** この回を除く、これまでの回の数 */
  previousSessionCount: number;
  /** この回を除く、これまでの中断回数 */
  previousPauseCount: number;
  /** タスクの短縮秒数(完了で短縮したことがあれば) */
  trimSec: number;
}

export type FinishOutcome = 'hold' | 'done';

export interface ConfirmFinishInput {
  sessionId: ID;
  /** 記録する今回の時間(秒)。0 以上、measuredSec 以下(BR-11) */
  adjustedSec: number;
  /** hold=途中のままにする / done=完了にする */
  outcome: FinishOutcome;
  /** outcome が done のとき、記録するタスクの合計時間(秒)。省略すると短縮しない。合計以下(BR-11) */
  taskTotalSec?: number;
}

export interface FinishResult {
  task: TaskView;
  sessionId: ID;
  no: number;
  measuredSec: number;
  adjustedSec: number;
  outcome: FinishOutcome;
  /** タスクの合計時間(短縮後) */
  taskTotalSec: number;
  /** 短縮前(各回の記録の合計) */
  taskMeasuredTotalSec: number;
}

/** 集計の単位。day=時間帯別(24本)、week=直近7日(日別)、month=直近30日(日別) */
export type StatsUnit = 'day' | 'week' | 'month';

export interface StatBar {
  /** 0 始まりの位置(day は 0〜23 の時、week/month は古い順) */
  index: number;
  /** week/month: 日本時間の日付。day: その日の日付 */
  day: string;
  /** day のときだけ 0〜23(時台) */
  hour: number | null;
  /** 曜日(0=日〜6=土)。day のときも、その日の曜日 */
  weekday: number;
  /** 今日(day の場合は、今日の日であること)の棒か */
  isToday: boolean;
  /** 全カテゴリの合計(秒) */
  sec: number;
  /** カテゴリごとの秒(キーは categoryId)。絞り込みはこれを使う */
  secByCategory: Record<ID, number>;
}

export interface StatsResult {
  unit: StatsUnit;
  /** 0=いま、-1=ひとつ前の期間 … */
  offset: number;
  /** 期間の最初・最後の日(日本時間) */
  startDay: string;
  endDay: string;
  bars: StatBar[];
  /** 期間の合計(全カテゴリ。秒) */
  totalSec: number;
  /** カテゴリごとの合計(秒)。0 のカテゴリも含む */
  byCategory: { categoryId: ID; name: string; sec: number }[];
  /** 期間内の回の数(カテゴリごと。1回の平均の計算に使う) */
  sessionCountByCategory: Record<ID, number>;
}

/** カテゴリ詳細の「傾向」 */
export interface TrendView {
  categoryId: ID | null;
  /** この30日の合計(秒) */
  last30Sec: number;
  /** 1日あたり(秒。30日で割る) */
  perDaySec: number;
  /** 1回の平均(秒)。回がなければ null */
  avgSessionSec: number | null;
  /** 最も多い曜日(0=日〜6=土)。記録がなければ null */
  peakWeekday: number | null;
  /** 回の数 */
  sessionCount: number;
}

export interface AnalysisResult {
  title: string;
  body: string;
  /** 根拠の数字(秒) */
  facts: { weekdayAvgSec: number; weekendAvgSec: number; avgSessionSec: number };
}

export interface TodaySummary {
  /** 今日(日本時間) */
  day: string;
  totalSec: number;
}

/** みんな(S11)の一覧の1行 */
export interface PublicUserRow {
  id: ID;
  nickname: string;
  iconUrl: string | null;
  isSelf: boolean;
  /** 今週(直近7日)の合計(秒) */
  weekSec: number;
  /** 今週いちばん多いカテゴリ名。記録がなければ null */
  mainCategory: string | null;
}

/** 他ユーザーの記録(S12)。メモ・回ごとの時刻は含まない(BR-07) */
export interface PublicProfile {
  user: { id: ID; nickname: string; iconUrl: string | null; isSelf: boolean };
  weekSec: number;
  categories: { name: string; sec: number }[];
  tasks: { categoryName: string; title: string; status: TaskStatus; sessionCount: number; totalSec: number }[];
}

export type ConflictReason = 'other_device_running' | 'duplicate_task';

/** 同期できない記録(S15) */
export interface SyncConflict {
  id: ID;
  categoryName: string;
  title: string;
  /** 計測した日(日本時間) */
  day: string;
  durationSec: number;
  reason: ConflictReason;
  /** 「後で確認する」を押した */
  deferred: boolean;
}

export interface SyncState {
  /** 未送信の操作の数 */
  pendingCount: number;
  conflicts: SyncConflict[];
}

export interface UserSettings {
  /** 計測中に画面を消さない */
  keepScreenOn: boolean;
}

export interface ExportFile {
  filename: string;
  mime: string;
  content: string;
}
