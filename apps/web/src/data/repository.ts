import type {
  ActiveSessionView,
  AnalysisResult,
  Category,
  ConfirmFinishInput,
  ExportFile,
  FinishPreview,
  FinishResult,
  ID,
  PublicProfile,
  PublicUserRow,
  SessionView,
  StatsResult,
  StatsUnit,
  SyncState,
  TaskDetail,
  TaskStatus,
  TaskView,
  TodaySummary,
  TrendView,
  UserProfile,
  UserSettings,
} from './types';

/**
 * 画面とデータの境界(継ぎ目)。
 * 画面は、この Repository だけを通してデータを読み書きする(useRepo() で受け取る)。
 * いまは localRepository.ts(端末内のモック)が実装している。API結合のときは、同じインターフェースを
 * apiRepository.ts で実装して、RepoProvider の既定を差し替える。画面側は変えない。
 *
 * 約束ごと
 * - すべて非同期(Promise)。
 * - ルール違反や入力の誤りは RepoError を投げる。error.message は、そのまま画面に出せる日本語(画面設計 5.)。
 *   分岐が必要なときは error.code を見る。
 * - 変更があると subscribe() の購読者に知らせる(useRepoQuery が、読み直して画面を更新する)。
 * - 時刻は now()(UNIXミリ秒)。テストで時計を差し替えられるようにするため、画面も Date.now() を直接使わず now() / useNow() を使う。
 */

export type RepoErrorCode =
  | 'invalid_credentials' // ニックネームまたはPINが違います
  | 'locked' // 何度も失敗したため、15分後にもう一度お試しください
  | 'unauthenticated' // ログインしていない
  | 'nickname_taken' // このニックネームは使われています
  | 'validation' // 入力の誤り(空、長すぎる、形式が違う など)
  | 'duplicate_task' // 同じ名前のタスクがあります。別の名前にしてください(BR-10)
  | 'active_session_exists' // 計測中の回があります(BR-08)
  | 'task_done' // 完了したタスクは再開できない(BR-10)
  | 'not_found'
  | 'invalid_state' // 状態に合わない操作(例: 中断中ではないのに再開)
  | 'exceeds_measured' // 元の計測時間より長くはできません(BR-04, BR-11)
  | 'limit' // 1日の上限(分析)
  | 'offline' // この機能は通信が必要です(通信できなかった)
  | 'rate_limited' // 操作が多すぎる(少し待つ)
  | 'server'; // サーバーのエラー、未実装

export class RepoError extends Error {
  constructor(
    public readonly code: RepoErrorCode,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'RepoError';
  }
}

export function isRepoError(e: unknown): e is RepoError {
  return e instanceof RepoError;
}

export const PIN_LENGTH = 6;
export const TASK_TITLE_MAX = 50;
export const CATEGORY_NAME_MAX = 20;
export const NICKNAME_MAX = 20;

export interface StartTaskInput {
  categoryId: ID;
  /** 詳細(タスク名)。1〜50文字 */
  title: string;
}

export type ResumeMode = 'continue' | 'new';

export interface ListTasksQuery {
  status?: TaskStatus;
  categoryId?: ID;
}

export interface Repository {
  /** 現在時刻(UNIXミリ秒)。注入された時計を返す */
  now(): number;
  /** 変更の購読。返り値で解除する */
  subscribe(listener: () => void): () => void;

  // ---------- 認証(S00, S13, S16) ----------
  /** ログイン中の利用者。未ログインなら null */
  currentUser(): Promise<UserProfile | null>;
  /** ニックネームが使えるか(登録の1ステップ目で確認する) */
  isNicknameAvailable(nickname: string): Promise<boolean>;
  /**
   * 登録してログインする。PINは6桁の数字。
   * @throws RepoError nickname_taken | validation
   */
  register(input: { nickname: string; pin: string; iconUrl?: string | null }): Promise<UserProfile>;
  /**
   * ログインする。デモ利用者(たろう)のPINは 123456。5回連続で失敗すると15分ロックされる。
   * @throws RepoError invalid_credentials | locked
   */
  login(nickname: string, pin: string): Promise<UserProfile>;
  /**
   * そのニックネームが、いまロック中か(再読み込みのあとでも、PINを入れる前にロックを見せるため)。
   * ロック中なら、解除される時刻(ミリ秒)。ロック中でない(または、存在しないニックネーム)なら null。
   * 存在しないニックネームと、ロック中でないニックネームを区別できない値だけを返す(利用者の有無を明かさない)。
   */
  getLoginLock(nickname: string): Promise<number | null>;
  logout(): Promise<void>;
  /**
   * PINを変更する。変更後、mustChangePin は false になる。
   * @throws RepoError invalid_credentials(現在のPINが違う) | locked | validation
   */
  changePin(currentPin: string, newPin: string): Promise<UserProfile>;
  /** ニックネーム・アイコンの変更。@throws RepoError nickname_taken | validation */
  updateProfile(patch: { nickname?: string; iconUrl?: string | null }): Promise<UserProfile>;
  /** アカウントの削除。確認のためニックネームを渡す。@throws RepoError validation(一致しない) */
  deleteAccount(confirmNickname: string): Promise<void>;
  getSettings(): Promise<UserSettings>;
  updateSettings(patch: Partial<UserSettings>): Promise<UserSettings>;
  /** データの書き出し(CSV / JSON)。画面側で Blob にしてダウンロードする */
  exportData(format: 'csv' | 'json'): Promise<ExportFile>;

  // ---------- カテゴリ・タスク(S02, S03, S05, S08〜S10) ----------
  listCategories(): Promise<Category[]>;
  /** カテゴリを追加する。同名(全角半角・大小の違いを除く)があれば、それを返す。名前は1〜20文字。@throws RepoError validation */
  addCategory(name: string): Promise<Category>;
  /** タスクの一覧。中断中の回があるタスクが先頭、あとは最終日の新しい順 */
  listTasks(query?: ListTasksQuery): Promise<TaskView[]>;
  /** タスク1件(詳細と、回ごとの記録)。@throws RepoError not_found */
  getTask(taskId: ID): Promise<TaskDetail>;
  /** タスクと、すべての回の記録を削除する。計測中・中断中の回があっても削除する(画面で確認する)。 */
  deleteTask(taskId: ID): Promise<void>;

  // ---------- 計測(S01, S02, S04, S05) ----------
  /**
   * 新規に始める。タスクを作り、1回目を計測中で始める。
   * @throws RepoError validation(詳細が空・51文字以上) | duplicate_task(BR-10) | active_session_exists(BR-08)
   */
  startTask(input: StartTaskInput): Promise<ActiveSessionView>;
  /**
   * 途中のタスクを再開する(S05)。
   * - continue: 中断中の回を、中断したところから再開する(同じ回の続き)。中断中の回がなければ invalid_state。
   * - new: 新しい回を始める。中断中の回があれば、その回は中断した時点で終了する(BR-12: 中断は数える)。
   * @throws RepoError task_done | active_session_exists | invalid_state | not_found
   */
  resumeTask(taskId: ID, mode: ResumeMode): Promise<ActiveSessionView>;
  /** 計測中の回(なければ null) */
  getRunningSession(): Promise<ActiveSessionView | null>;
  /** 中断中の回の一覧(ホームの「中断中」。タスクごとに最大1つ。新しく中断した順) */
  listPausedSessions(): Promise<ActiveSessionView[]>;
  /**
   * 計測画面で開く回。sessionId があればその回(計測中・中断中)、
   * なければ計測中の回、それもなければ最後に中断した回。なければ null。
   */
  getActiveSession(sessionId?: ID): Promise<ActiveSessionView | null>;
  /** 一時的に中断する(計測中 → 中断中。中断回数+1) */
  pauseSession(sessionId: ID): Promise<ActiveSessionView>;
  /**
   * 同じ回の続きから再開する(中断中 → 計測中。S04・ホームの「再開」)。
   * @throws RepoError active_session_exists(別の回が計測中) | invalid_state
   */
  resumeSession(sessionId: ID): Promise<ActiveSessionView>;
  /** メモを保存する(回ごとに1件。計測中・終了後どちらでも) */
  setMemo(sessionId: ID, memo: string): Promise<void>;

  // ---------- 今回はここまで(S06, S07) ----------
  /**
   * 「今回はここまで」の確認を始める。この時刻で今回の時間が止まる(確認中に時間が増えない)。
   * まだ回は終了しない。確定前に戻れば何も保存されない(cancelFinish)。画面を開き直すたびに呼んでよい。
   */
  beginFinish(sessionId: ID): Promise<FinishPreview>;
  /** 「計測へ」で戻るとき。止めていた時刻を捨てて、計測を続ける */
  cancelFinish(sessionId: ID): Promise<void>;
  /**
   * 確定する。回の終了(+ 完了にするなら、タスクの完了)を、同時に保存する。
   * 中断中の回は、中断を始めた時刻で終了する。
   * @throws RepoError exceeds_measured(元の時間より長い) | invalid_state | not_found
   */
  confirmFinish(input: ConfirmFinishInput): Promise<FinishResult>;

  // ---------- 記録の編集(S10) ----------
  /** 終了済みの回を短くする(元の計測値以下。BR-04)。@throws RepoError exceeds_measured | invalid_state | offline */
  shortenSession(sessionId: ID, adjustedSec: number): Promise<SessionView>;
  /** 終了済みの回を削除する */
  deleteSession(sessionId: ID): Promise<void>;

  // ---------- 集計(S01, S08, S09) ----------
  getToday(): Promise<TodaySummary>;
  /** 日・週・月のグラフ(offset: 0=いま、-1=ひとつ前の期間) */
  getStats(unit: StatsUnit, offset?: number): Promise<StatsResult>;
  /** 傾向(カテゴリを省略すると全カテゴリ) */
  getTrend(categoryId?: ID | null): Promise<TrendView>;
  /**
   * 分析コメント(S14。いまはモック。集計データだけを使う)。
   * @throws RepoError limit(1日の上限) | offline
   */
  getAnalysis(categoryId: ID): Promise<AnalysisResult>;

  // ---------- みんな(S11, S12) ----------
  /** ユーザー一覧(自分が先頭、あとは五十音順)。query はニックネームの部分一致 */
  listUsers(query?: string): Promise<PublicUserRow[]>;
  /** 他ユーザーの記録。いなければ null */
  getPublicProfile(nickname: string): Promise<PublicProfile | null>;

  // ---------- 同期(S15) ----------
  getSyncState(): Promise<SyncState>;
  /** 「後で確認する」の切替(押し直すと戻る) */
  deferConflict(conflictId: ID, deferred: boolean): Promise<void>;
  /** 「別の名前で保存」。同名なら duplicate_task。成功するとその競合は一覧から消える */
  renameConflict(conflictId: ID, title: string): Promise<void>;
}
