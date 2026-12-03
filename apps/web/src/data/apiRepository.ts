import { ApiRequestError, api, apiText, getToken, setToken } from '../lib/api';
import { nowCorrected } from '../lib/clock';
import { elapsedSec, lastEventTime, type Session } from '@study-timer/core';
import {
  NICKNAME_MAX,
  RepoError,
  type ListTasksQuery,
  type RepoErrorCode,
  type Repository,
  type ResumeMode,
  type StartTaskInput,
} from './repository';
import type {
  ActiveSessionView,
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
  TaskDetail,
  TaskStatus,
  TaskView,
  TodaySummary,
  TrendView,
  UserProfile,
  UserSettings,
} from './types';

/**
 * API につなぐ実装(docs/design/API設計.md)。localRepository と同じ Repository を満たす。
 * 画面は変えない。RepoProvider で `VITE_REPO=api` のとき、この実装が使われる。
 *
 * 進み具合(docs/design/Web実装メモ.md 3.3):
 *   済み: 認証・アカウント、カテゴリ・タスク、計測(開始・中断・再開・今回はここまで・メモ・短縮・削除)
 *   集計・みんな・書き出しも済み。
 *   未実装: 分析(Q09 が未決)・同期(呼ぶと RepoError('server') を投げる)
 */

/** API のエラーコード → 画面が見る RepoErrorCode */
const CODE_MAP: Record<string, RepoErrorCode> = {
  VALIDATION_ERROR: 'validation',
  INVALID_TIME: 'invalid_state',
  UNAUTHORIZED: 'unauthenticated',
  INVALID_CREDENTIALS: 'invalid_credentials',
  FORBIDDEN: 'invalid_state',
  PIN_CHANGE_REQUIRED: 'invalid_state',
  NOT_FOUND: 'not_found',
  NICKNAME_TAKEN: 'nickname_taken',
  DUPLICATE_TITLE: 'duplicate_task',
  SESSION_ALREADY_RUNNING: 'active_session_exists',
  INVALID_STATE: 'invalid_state',
  TASK_COMPLETED: 'task_done',
  TRIM_EXCEEDS_MEASURED: 'exceeds_measured',
  RATE_LIMITED: 'rate_limited',
  LOGIN_LOCKED: 'locked',
};

/** 通信の失敗・APIのエラーを、RepoError にそろえる */
export function toRepoError(e: unknown): RepoError {
  if (e instanceof RepoError) return e;
  if (e instanceof ApiRequestError) {
    return new RepoError(CODE_MAP[e.code] ?? 'server', e.message, e.details);
  }
  // fetch が例外になるのは、通信できないとき
  return new RepoError('offline', 'つながりませんでした。通信の状態を確かめて、もう一度お試しください');
}

const SETTINGS_KEY = 'study-timer/settings';

function readSettings(): UserSettings {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<UserSettings>;
    return { keepScreenOn: v.keepScreenOn === true };
  } catch {
    return { keepScreenOn: false };
  }
}

// ---------- API の応答の形(apps/api/src/views.ts) ----------
interface ApiSession {
  id: string;
  taskId: string;
  no: number;
  state: 'running' | 'paused' | 'ended';
  startedAt: number;
  endedAt: number | null;
  day: string;
  measuredSec: number;
  adjustedSec: number;
  pauseCount: number;
  memo: string;
  pauses: { id: string; pausedAt: number; resumedAt: number | null }[];
  elapsedSec: number;
}
type ApiTask = Omit<TaskView, 'status'> & { phase: 'in_progress' | 'completed'; lastAt: number };
type ApiTaskRef = { id: string; title: string; categoryId: string; categoryName: string };
interface ApiActiveItem {
  session: ApiSession;
  task: ApiTaskRef;
}

const toTask = ({ phase, lastAt: _lastAt, ...rest }: ApiTask): TaskView => ({ ...rest, status: phase === 'completed' ? 'done' : 'hold' });
const toCore = (s: ApiSession): Session => ({ id: s.id, state: s.state, startedAt: s.startedAt, endedAt: s.endedAt, pauses: s.pauses, memo: s.memo });
const toSessionView = (s: ApiSession): SessionView => ({
  id: s.id,
  taskId: s.taskId,
  no: s.no,
  state: s.state,
  startedAt: s.startedAt,
  endedAt: s.endedAt,
  day: s.day,
  measuredSec: s.measuredSec,
  adjustedSec: s.adjustedSec,
  pauseCount: s.pauseCount,
  memo: s.memo,
});
function toActive(session: ApiSession, task: ApiTaskRef): ActiveSessionView {
  if (session.state === 'ended') throw new RepoError('not_found', '回が見つかりません');
  return {
    id: session.id,
    taskId: task.id,
    categoryId: task.categoryId,
    categoryName: task.categoryName,
    taskTitle: task.title,
    no: session.no,
    state: session.state,
    session: toCore(session),
    pauseCount: session.pauseCount,
    memo: session.memo,
    elapsedSec: session.elapsedSec,
  };
}
const newId = (): string => crypto.randomUUID();

interface MeResponse {
  user: UserProfile;
}
interface LoginResponse {
  token: string;
  user: UserProfile;
}

export function createApiRepository(): Repository {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  /** ログイン中の利用者の控え。undefined は「まだ確かめていない」 */
  let me: UserProfile | null | undefined;

  /** API を呼ぶ。トークンが無効になっていたら、ログアウトの状態にする */
  async function call<T>(path: string, init: Parameters<typeof api>[1] = {}): Promise<T> {
    try {
      return await api<T>(path, init);
    } catch (e) {
      const err = toRepoError(e);
      if (err.code === 'unauthenticated' && getToken()) {
        setToken(null);
        me = null;
        notify();
      }
      throw err;
    }
  }

  function requireMe(): UserProfile {
    if (!me) throw new RepoError('unauthenticated', 'ログインしてください');
    return me;
  }

  // ---------- 計測の控え ----------
  /** 回の最後の状態(操作の時刻を、直前の操作より前にしないために使う) */
  const known = new Map<ID, { taskId: ID; session: Session }>();
  /** 「今回はここまで」を押した時刻(確認中は、この時刻で時間が止まる) */
  const finishAt = new Map<ID, number>();

  const remember = (a: ActiveSessionView): ActiveSessionView => {
    known.set(a.id, { taskId: a.taskId, session: a.session });
    return a;
  };
  /** 操作の時刻。サーバー時計に合わせた現在時刻。直前の操作より前にはしない */
  const opTime = (sessionId?: ID): number => {
    const prev = sessionId ? known.get(sessionId)?.session : undefined;
    return Math.max(nowCorrected(), prev ? lastEventTime(prev) : 0);
  };

  async function fetchActive(): Promise<{ running: ApiActiveItem | null; paused: ApiActiveItem[] }> {
    const r = await call<{ running: ApiActiveItem | null; paused: ApiActiveItem[] }>('/sessions/active');
    for (const x of [...(r.running ? [r.running] : []), ...r.paused]) remember(toActive(x.session, x.task));
    return r;
  }
  async function fetchTask(taskId: ID): Promise<{ task: TaskView; sessions: ApiSession[] }> {
    const r = await call<{ task: ApiTask; sessions: ApiSession[] }>(`/tasks/${encodeURIComponent(taskId)}`);
    return { task: toTask(r.task), sessions: r.sessions };
  }
  type StateResponse = { task: ApiTask; session: ApiSession };
  const sessionPath = (id: ID, action: string) => `/sessions/${encodeURIComponent(id)}/${action}`;
  /** 開始・中断・再開の応答 → 計測画面の値 */
  const activeOf = (r: StateResponse): ActiveSessionView => remember(toActive(r.session, r.task));

  const notYet = (name: string) => async (): Promise<never> => {
    throw new RepoError('server', `「${name}」は、まだAPIにつながっていません`);
  };

  const impl = {
    now: () => nowCorrected(),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    // ---------- 認証 ----------
    async currentUser() {
      if (me !== undefined) return me;
      if (!getToken()) return (me = null);
      try {
        const r = await call<MeResponse>('/me');
        me = r.user;
      } catch (e) {
        // トークンが無効なら、ログアウトの状態になっている(call が処理済み)。通信の失敗は、そのまま伝える
        if (toRepoError(e).code !== 'unauthenticated') throw e;
        me = null;
      }
      return me;
    },
    async isNicknameAvailable(nickname: string) {
      try {
        const r = await call<{ available: boolean }>(`/auth/nickname-available?nickname=${encodeURIComponent(nickname)}`);
        return r.available;
      } catch (e) {
        if (toRepoError(e).code === 'validation') return false;
        throw e;
      }
    },
    async register(input: { nickname: string; pin: string; iconUrl?: string | null }) {
      const r = await call<LoginResponse>('/auth/register', {
        method: 'POST',
        json: { nickname: input.nickname, pin: input.pin, icon: input.iconUrl ?? null },
      });
      setToken(r.token);
      me = r.user;
      notify();
      return r.user;
    },
    async login(nickname: string, pin: string) {
      const r = await call<LoginResponse>('/auth/login', { method: 'POST', json: { nickname, pin } });
      setToken(r.token);
      me = r.user;
      notify();
      return r.user;
    },
    async getLoginLock(nickname: string) {
      if (!nickname.trim() || nickname.length > NICKNAME_MAX * 2) return null;
      const r = await call<{ lockedUntil: number | null }>(`/auth/lock?nickname=${encodeURIComponent(nickname)}`);
      return r.lockedUntil;
    },
    async logout() {
      try {
        if (getToken()) await call('/auth/logout', { method: 'POST' });
      } catch {
        // 通信できなくても、この端末のログイン状態は消す
      }
      setToken(null);
      me = null;
      notify();
    },
    async changePin(currentPin: string, newPin: string) {
      requireMe();
      await call('/me/pin', { method: 'PUT', json: { currentPin, newPin } });
      const r = await call<MeResponse>('/me');
      me = r.user;
      notify();
      return r.user;
    },
    async updateProfile(patch: { nickname?: string; iconUrl?: string | null }) {
      let user = requireMe();
      if (patch.nickname !== undefined) {
        user = (await call<MeResponse>('/me', { method: 'PATCH', json: { nickname: patch.nickname } })).user;
      }
      // アイコンは、新しく選んだ画像(データURL)か、削除(null)のときだけ送る。サーバーのURLが渡されたら、変更なし
      if (patch.iconUrl === null || (typeof patch.iconUrl === 'string' && patch.iconUrl.startsWith('data:'))) {
        user = (await call<MeResponse>('/me/icon', { method: 'PUT', json: { icon: patch.iconUrl } })).user;
      }
      me = user;
      notify();
      return user;
    },
    async deleteAccount(confirmNickname: string) {
      const u = requireMe();
      if (confirmNickname.normalize('NFKC').trim().toLowerCase() !== u.nickname.normalize('NFKC').trim().toLowerCase()) {
        throw new RepoError('validation', 'ニックネームが一致しません');
      }
      await call('/me', { method: 'DELETE' });
      setToken(null);
      me = null;
      notify();
    },
    // ---------- カテゴリ・タスク ----------
    async listCategories(): Promise<Category[]> {
      const r = await call<{ categories: { id: string; name: string }[] }>('/categories');
      return r.categories.map((c) => ({ id: c.id, name: c.name }));
    },
    async addCategory(name: string): Promise<Category> {
      const r = await call<{ category: { id: string; name: string } }>('/categories', { method: 'POST', json: { name } });
      notify();
      return { id: r.category.id, name: r.category.name };
    },
    async listTasks(query: ListTasksQuery = {}): Promise<TaskView[]> {
      const q = new URLSearchParams();
      if (query.categoryId) q.set('categoryId', query.categoryId);
      if (query.status) q.set('phase', query.status === 'done' ? 'completed' : 'in_progress');
      const r = await call<{ tasks: ApiTask[] }>(`/tasks${q.size ? `?${q}` : ''}`);
      return r.tasks.map(toTask);
    },
    async getTask(taskId: ID): Promise<TaskDetail> {
      const r = await fetchTask(taskId);
      return { task: r.task, sessions: r.sessions.map(toSessionView) };
    },
    async deleteTask(taskId: ID) {
      await call(`/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
      notify();
    },

    // ---------- 計測 ----------
    async startTask(input: StartTaskInput) {
      const r = await call<StateResponse>('/sessions/start', {
        method: 'POST',
        json: { occurredAt: nowCorrected(), sessionId: newId(), taskId: newId(), categoryId: input.categoryId, title: input.title },
      });
      notify();
      return activeOf(r);
    },
    async resumeTask(taskId: ID, mode: ResumeMode) {
      const { task } = await fetchTask(taskId);
      const paused = task.pausedSession;
      let r: StateResponse;
      if (mode === 'continue') {
        if (!paused) throw new RepoError('invalid_state', '中断中の回がありません');
        r = await call<StateResponse>(sessionPath(paused.id, 'resume'), {
          method: 'POST',
          json: { occurredAt: opTime(paused.id), mode: 'continue' },
        });
      } else if (paused) {
        r = await call<StateResponse>(sessionPath(paused.id, 'resume'), {
          method: 'POST',
          json: { occurredAt: opTime(paused.id), mode: 'new', newSessionId: newId() },
        });
      } else {
        r = await call<StateResponse>('/sessions/start', { method: 'POST', json: { occurredAt: nowCorrected(), sessionId: newId(), taskId } });
      }
      notify();
      return activeOf(r);
    },
    async getRunningSession() {
      const { running } = await fetchActive();
      return running ? toActive(running.session, running.task) : null;
    },
    async listPausedSessions() {
      const { paused } = await fetchActive();
      return paused.map((x) => toActive(x.session, x.task));
    },
    async getActiveSession(sessionId?: ID) {
      const { running, paused } = await fetchActive();
      const all = [...(running ? [running] : []), ...paused];
      const hit = sessionId ? all.find((x) => x.session.id === sessionId) : all[0];
      return hit ? toActive(hit.session, hit.task) : null;
    },
    async pauseSession(sessionId: ID) {
      const r = await call<StateResponse>(sessionPath(sessionId, 'pause'), {
        method: 'POST',
        json: { occurredAt: opTime(sessionId), pauseId: newId() },
      });
      finishAt.delete(sessionId);
      notify();
      return activeOf(r);
    },
    async resumeSession(sessionId: ID) {
      const r = await call<StateResponse>(sessionPath(sessionId, 'resume'), {
        method: 'POST',
        json: { occurredAt: opTime(sessionId), mode: 'continue' },
      });
      finishAt.delete(sessionId);
      notify();
      return activeOf(r);
    },
    async setMemo(sessionId: ID, memo: string) {
      await call(sessionPath(sessionId, 'memo'), { method: 'PUT', json: { memo: memo.slice(0, 2000) } });
      notify();
    },

    // ---------- 今回はここまで ----------
    // 確認中に時間が増えないよう、押した時刻をこの端末で持つ。確定のときに、その時刻でサーバーに送る
    async beginFinish(sessionId: ID): Promise<FinishPreview> {
      let taskId = known.get(sessionId)?.taskId;
      if (!taskId) {
        await fetchActive();
        taskId = known.get(sessionId)?.taskId;
      }
      if (!taskId) throw new RepoError('not_found', '回が見つかりません');
      const { task, sessions } = await fetchTask(taskId);
      const cur = sessions.find((s) => s.id === sessionId);
      if (!cur) throw new RepoError('not_found', '回が見つかりません');
      if (cur.state === 'ended') throw new RepoError('invalid_state', 'すでに終了しています');
      const core = toCore(cur);
      known.set(sessionId, { taskId, session: core });
      const at = Math.max(nowCorrected(), lastEventTime(core));
      finishAt.set(sessionId, at);
      const others = sessions.filter((s) => s.id !== sessionId);
      return {
        sessionId,
        task,
        no: cur.no,
        measuredSec: elapsedSec(core, at),
        pauseCount: cur.pauseCount,
        previousSec: others.reduce((sum, s) => sum + s.adjustedSec, 0),
        previousSessionCount: others.length,
        previousPauseCount: others.reduce((sum, s) => sum + s.pauseCount, 0),
        trimSec: task.trimSec,
      };
    },
    async cancelFinish(sessionId: ID) {
      finishAt.delete(sessionId);
    },
    async confirmFinish(input: ConfirmFinishInput): Promise<FinishResult> {
      const prev = known.get(input.sessionId)?.session;
      const at = Math.max(finishAt.get(input.sessionId) ?? nowCorrected(), prev ? lastEventTime(prev) : 0);
      const r = await call<
        StateResponse & {
          finish: { measuredSec: number; adjustedSec: number; outcome: 'hold' | 'done'; taskTotalSec: number; taskMeasuredTotalSec: number };
        }
      >(sessionPath(input.sessionId, 'end'), {
        method: 'POST',
        json: {
          occurredAt: at,
          adjustedSec: input.adjustedSec,
          taskAction: input.outcome === 'done' ? 'complete' : 'hold',
          ...(input.outcome === 'done' && input.taskTotalSec !== undefined ? { taskAdjustedSec: input.taskTotalSec } : {}),
        },
      });
      finishAt.delete(input.sessionId);
      known.delete(input.sessionId);
      notify();
      return {
        task: toTask(r.task),
        sessionId: input.sessionId,
        no: r.session.no,
        measuredSec: r.finish.measuredSec,
        adjustedSec: r.finish.adjustedSec,
        outcome: r.finish.outcome,
        taskTotalSec: r.finish.taskTotalSec,
        taskMeasuredTotalSec: r.finish.taskMeasuredTotalSec,
      };
    },

    // ---------- 記録の編集 ----------
    async shortenSession(sessionId: ID, adjustedSec: number) {
      const r = await call<{ session: ApiSession }>(sessionPath(sessionId, 'trim'), { method: 'POST', json: { adjustedSec } });
      notify();
      return toSessionView(r.session);
    },
    async deleteSession(sessionId: ID) {
      await call(`/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
      notify();
    },

    // ---------- 集計 ----------
    async getToday(): Promise<TodaySummary> {
      return call<TodaySummary>('/stats/summary');
    },
    async getStats(unit: StatsUnit, offset = 0): Promise<StatsResult> {
      return call<StatsResult>(`/stats/trend?unit=${unit}&offset=${Math.min(0, Math.trunc(offset))}`);
    },
    async getTrend(categoryId: ID | null = null): Promise<TrendView> {
      return call<TrendView>(`/stats/insights${categoryId ? `?categoryId=${encodeURIComponent(categoryId)}` : ''}`);
    },

    // ---------- みんな ----------
    async listUsers(query = ''): Promise<PublicUserRow[]> {
      const r = await call<{ users: PublicUserRow[] }>(`/users${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`);
      return r.users;
    },
    async getPublicProfile(nickname: string): Promise<PublicProfile | null> {
      const path = `/users/${encodeURIComponent(nickname)}`;
      try {
        const [sum, tasks] = await Promise.all([
          call<Omit<PublicProfile, 'tasks'>>(`${path}/summary`),
          call<{ tasks: { categoryName: string; title: string; phase: 'in_progress' | 'completed'; sessionCount: number; totalSec: number }[] }>(
            `${path}/tasks`,
          ),
        ]);
        return {
          ...sum,
          tasks: tasks.tasks.map(({ phase, ...t }) => ({ ...t, status: (phase === 'completed' ? 'done' : 'hold') as TaskStatus })),
        };
      } catch (e) {
        if (toRepoError(e).code === 'not_found') return null;
        throw e;
      }
    },

    // ---------- 書き出し ----------
    async exportData(format: 'csv' | 'json'): Promise<ExportFile> {
      try {
        const r = await apiText(`/export?format=${format}`);
        const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        return { filename: r.filename ?? `tsumu-records-${stamp}.${format}`, mime: r.mime, content: format === 'csv' ? `﻿${r.text}` : r.text };
      } catch (e) {
        throw toRepoError(e);
      }
    },

    // 設定は、端末ごと(画面を消さない設定は、端末による)。サーバーには置かない
    async getSettings() {
      return readSettings();
    },
    async updateSettings(patch: Partial<UserSettings>) {
      const next = { ...readSettings(), ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // 保存できない環境では、次回は元に戻る
      }
      notify();
      return next;
    },
  };

  // 未実装のメソッドは、呼ばれたときに分かるエラーにする(順次、上の impl に移す)
  const pending = [
    'getAnalysis',
    'listUsers', 'getPublicProfile', 'getSyncState', 'deferConflict', 'renameConflict',
  ] as const;
  const stubs = Object.fromEntries(pending.map((n) => [n, notYet(n)]));

  return { ...stubs, ...impl } as unknown as Repository;
}
