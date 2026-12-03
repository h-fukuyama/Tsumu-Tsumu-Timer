import {
  elapsedSec,
  endSession,
  isValidAdjustedSec,
  jstDay,
  JST_OFFSET_MS,
  lastEventTime,
  openPause,
  pauseSession,
  resumeAsNewSession,
  resumeSession,
  startSession,
  taskSummary,
  trimSecForTaskAdjust,
  InvalidTransitionError,
  type Session,
} from '@study-timer/core';
import {
  CATEGORY_NAME_MAX,
  NICKNAME_MAX,
  PIN_LENGTH,
  RepoError,
  TASK_TITLE_MAX,
  type ListTasksQuery,
  type Repository,
  type ResumeMode,
  type StartTaskInput,
} from './repository';
import {
  buildSeed,
  STORE_KEY,
  STORE_VERSION,
  type SeedOptions,
  type StoredDoc,
  type StoredSession,
  type StoredTask,
  type StoredUser,
} from './seed';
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
  StatBar,
  StatsResult,
  StatsUnit,
  SyncState,
  TaskDetail,
  TaskView,
  TodaySummary,
  TrendView,
  UserProfile,
  UserSettings,
} from './types';

/**
 * 端末内のモック実装(localStorage の tsumu:v1 に保存する)。
 * - タイマーの状態遷移と経過時間の計算は @study-timer/core の関数を使う(自前で足し算しない)。
 * - 時刻は options.now(既定は Date.now)で取得する。テストでは Playwright の clock で止められる。
 * - 業務ルール: BR-08(計測中は1つ)、BR-10(同名タスク不可)、BR-11(短縮のみ)、BR-12(中断回数)、
 *   BR-13(別タスクの中断中は残る。タスクごとに中断中は1つ)、BR-14(詳細50文字)、BR-15(中断の選択は画面側)。
 * - 変更のたびに保存して、購読者へ知らせる。ほかのタブ・テストが localStorage を書き換えた場合は、次の呼び出しで読み直す。
 */

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const LOCK_MS = 15 * MIN;
const MAX_FAILS = 5;
const ANALYSIS_DAILY_LIMIT = 5;

export interface LocalRepositoryOptions {
  /** 保存先(既定は localStorage。使えないときは、メモリだけで動く) */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** 現在時刻(UNIXミリ秒) */
  now?: () => number;
  key?: string;
  /** true なら、保存済みのデータを捨てて、サンプルから始める(?reset=1) */
  reset?: boolean;
  seed?: SeedOptions;
  /** 分析(モック)の待ち時間(ミリ秒) */
  analysisDelayMs?: number;
}

export interface LocalRepository extends Repository {
  /** 保存済みのデータを捨てて、サンプルから始め直す */
  reset(seed?: SeedOptions): void;
}

function defaultStorage(): LocalRepositoryOptions['storage'] {
  try {
    const s = globalThis.localStorage;
    // 使えるか試す(プライベートブラウズなどでは例外になる)
    s.getItem(STORE_KEY);
    return s;
  } catch {
    return null;
  }
}

function memoryStorage(): NonNullable<LocalRepositoryOptions['storage']> {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

function uid(prefix: string): string {
  const c = globalThis.crypto;
  const r = typeof c?.randomUUID === 'function' ? c.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${r}`;
}

/** 全角半角・大文字小文字・空白の違いを除いた形(同名の判定) */
function norm(s: string): string {
  return s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}
function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}
const len = (s: string) => Array.from(s).length;

function jstStartOfDay(ms: number): number {
  return Math.floor((ms + JST_OFFSET_MS) / DAY) * DAY - JST_OFFSET_MS;
}
function weekdayOf(dayKey: string): number {
  return new Date(`${dayKey}T00:00:00Z`).getUTCDay();
}

/** 活動していた区間(中断中を除く) */
function activeIntervals(session: Session, at: number): [number, number][] {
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

interface Rec {
  startedAt: number;
  day: string;
  categoryId: ID;
  sec: number;
  intervals: [number, number][];
}

export function createLocalRepository(options: LocalRepositoryOptions = {}): LocalRepository {
  const now = options.now ?? (() => Date.now());
  const key = options.key ?? STORE_KEY;
  const storage = options.storage === undefined ? (defaultStorage() ?? memoryStorage()) : (options.storage ?? memoryStorage());
  const analysisDelayMs = options.analysisDelayMs ?? 800;

  let doc: StoredDoc;
  let lastRaw: string | null = null;
  const listeners = new Set<() => void>();

  // ---------- 保存 ----------
  function parse(raw: string | null): StoredDoc | null {
    if (!raw) return null;
    try {
      const d = JSON.parse(raw) as StoredDoc;
      return d && d.v === STORE_VERSION && Array.isArray(d.users) ? d : null;
    } catch {
      return null;
    }
  }
  function write(d: StoredDoc): void {
    const raw = JSON.stringify(d);
    try {
      storage?.setItem(key, raw);
    } catch {
      // 保存できなくても、画面上の動作は続ける(メモリ上のデータは更新される)
    }
    lastRaw = raw;
  }
  function init(seed: SeedOptions | undefined, forceReset: boolean): void {
    let raw: string | null = null;
    try {
      raw = storage?.getItem(key) ?? null;
    } catch {
      raw = null;
    }
    const existing = forceReset ? null : parse(raw);
    if (existing) {
      doc = existing;
      lastRaw = raw;
    } else {
      doc = buildSeed(now(), seed);
      write(doc);
    }
  }
  /** 呼び出しのたびに、保存先の変更(別タブ・テスト)を取り込む */
  function sync(): void {
    let raw: string | null = null;
    try {
      raw = storage?.getItem(key) ?? null;
    } catch {
      return;
    }
    if (raw === lastRaw) return;
    const d = parse(raw);
    if (d) {
      doc = d;
      lastRaw = raw;
    } else if (raw === null) {
      // 保存先が空になった(?reset=1 の別タブなど)ときは、サンプルから始める
      doc = buildSeed(now(), undefined);
      write(doc);
    }
  }
  function notify(): void {
    for (const l of [...listeners]) l();
  }
  function mutate<T>(fn: () => T): T {
    sync();
    const result = fn();
    write(doc);
    notify();
    return result;
  }
  init(options.seed, !!options.reset);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (e) => {
      if (e.key === key || e.key === null) {
        sync();
        notify();
      }
    });
  }

  // ---------- 取得の共通部品 ----------
  function me(): StoredUser {
    sync();
    const u = doc.users.find((x) => x.id === doc.currentUserId);
    if (!u) throw new RepoError('unauthenticated', 'ログインしてください');
    return u;
  }
  const profileOf = (u: StoredUser): UserProfile => ({
    id: u.id,
    nickname: u.nickname,
    iconUrl: u.iconUrl,
    mustChangePin: u.mustChangePin,
  });
  const categoryName = (id: ID) => doc.categories.find((c) => c.id === id)?.name ?? '';
  const mySessions = (u: StoredUser) => doc.sessions.filter((s) => s.userId === u.id);
  const myTasks = (u: StoredUser) => doc.tasks.filter((t) => t.userId === u.id);

  const recordedSec = (s: StoredSession, at: number) => s.adjustedSec ?? elapsedSec(s.session, at);
  const measuredSecOf = (s: StoredSession, at: number) => elapsedSec(s.session, at);
  function lastActivity(s: StoredSession, at: number): number {
    const se = s.session;
    if (se.state === 'ended') return se.endedAt ?? se.startedAt;
    if (se.state === 'paused') return openPause(se)?.pausedAt ?? at;
    return at;
  }
  const clampAt = (session: Session) => Math.max(now(), lastEventTime(session));

  function taskView(t: StoredTask, at: number): TaskView {
    const ss = doc.sessions.filter((s) => s.taskId === t.id);
    const summary = taskSummary(
      ss.map((s) => ({ adjustedSec: recordedSec(s, at), pauseCount: s.session.pauses.length })),
      t.trimSec,
    );
    const paused = ss.find((s) => s.session.state === 'paused');
    const running = ss.find((s) => s.session.state === 'running');
    const last = ss.reduce((m, s) => Math.max(m, lastActivity(s, at)), 0);
    return {
      id: t.id,
      categoryId: t.categoryId,
      categoryName: categoryName(t.categoryId),
      title: t.title,
      status: t.status,
      sessionCount: summary.sessionCount,
      pauseCount: summary.pauseCount,
      totalSec: summary.totalSec,
      trimSec: t.trimSec,
      lastDay: ss.length ? jstDay(last) : null,
      pausedSession: paused ? { id: paused.id, no: paused.no, elapsedSec: elapsedSec(paused.session, at) } : null,
      runningSession: running ? { id: running.id, no: running.no } : null,
      nextNo: ss.reduce((m, s) => Math.max(m, s.no), 0) + 1,
    };
  }
  function sessionView(s: StoredSession, at: number): SessionView {
    const measured = measuredSecOf(s, at);
    return {
      id: s.id,
      taskId: s.taskId,
      no: s.no,
      state: s.session.state,
      startedAt: s.session.startedAt,
      endedAt: s.session.endedAt,
      day: jstDay(s.session.startedAt),
      measuredSec: measured,
      adjustedSec: s.session.state === 'ended' ? (s.adjustedSec ?? measured) : measured,
      pauseCount: s.session.pauses.length,
      memo: s.session.memo,
    };
  }
  function activeView(s: StoredSession, at: number): ActiveSessionView {
    const t = doc.tasks.find((x) => x.id === s.taskId);
    if (!t || s.session.state === 'ended') throw new RepoError('not_found', '回が見つかりません');
    return {
      id: s.id,
      taskId: t.id,
      categoryId: t.categoryId,
      categoryName: categoryName(t.categoryId),
      taskTitle: t.title,
      no: s.no,
      state: s.session.state,
      session: s.session,
      pauseCount: s.session.pauses.length,
      memo: s.session.memo,
      elapsedSec: elapsedSec(s.session, at),
    };
  }
  function findSession(u: StoredUser, id: ID): StoredSession {
    const s = doc.sessions.find((x) => x.id === id && x.userId === u.id);
    if (!s) throw new RepoError('not_found', '回が見つかりません');
    return s;
  }
  function findTask(u: StoredUser, id: ID): StoredTask {
    const t = doc.tasks.find((x) => x.id === id && x.userId === u.id);
    if (!t) throw new RepoError('not_found', 'タスクが見つかりません');
    return t;
  }
  function runningSessionOf(u: StoredUser): StoredSession | undefined {
    return mySessions(u).find((s) => s.session.state === 'running');
  }
  function assertCanStart(u: StoredUser): void {
    if (runningSessionOf(u)) throw new RepoError('active_session_exists', '計測中の回があります');
  }
  const dupMessage = '同じ名前のタスクがあります。別の名前にしてください';
  function checkTitle(raw: string): string {
    const title = clean(raw);
    if (!title) throw new RepoError('validation', 'タスクの詳細を入力してください');
    if (len(title) > TASK_TITLE_MAX) throw new RepoError('validation', `詳細は${TASK_TITLE_MAX}文字までです`);
    return title;
  }
  function hasTaskNamed(u: StoredUser, categoryId: ID, title: string): boolean {
    return myTasks(u).some((t) => t.categoryId === categoryId && norm(t.title) === norm(title));
  }
  function checkPinFormat(pin: string): void {
    if (!new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin)) throw new RepoError('validation', `PINは${PIN_LENGTH}桁の数字で入力してください`);
  }
  function checkNickname(raw: string): string {
    const nick = clean(raw);
    if (!nick) throw new RepoError('validation', 'ニックネームを入力してください');
    if (len(nick) > NICKNAME_MAX) throw new RepoError('validation', `ニックネームは${NICKNAME_MAX}文字までです`);
    return nick;
  }
  const nickTaken = (nick: string, exceptId?: ID) =>
    doc.users.some((u) => u.id !== exceptId && norm(u.nickname) === norm(nick));

  // ---------- 集計の共通部品 ----------
  function records(u: StoredUser, at: number): Rec[] {
    const out: Rec[] = [];
    const catOf = new Map(doc.tasks.map((t) => [t.id, t.categoryId]));
    for (const s of mySessions(u)) {
      const categoryId = catOf.get(s.taskId);
      if (!categoryId) continue;
      const measured = measuredSecOf(s, at);
      const sec = s.session.state === 'ended' ? (s.adjustedSec ?? measured) : measured;
      out.push({
        startedAt: s.session.startedAt,
        day: jstDay(s.session.startedAt),
        categoryId,
        sec,
        intervals: activeIntervals(s.session, at),
      });
    }
    for (const a of doc.archive) {
      if (a.userId !== u.id) continue;
      out.push({
        startedAt: a.startedAt,
        day: jstDay(a.startedAt),
        categoryId: a.categoryId,
        sec: a.sec,
        intervals: [[a.startedAt, a.startedAt + a.sec * 1000]],
      });
    }
    return out;
  }
  /** 時間帯別(24個)の秒。回の活動区間に、記録秒を比例配分する */
  function hourlySec(r: Rec): number[] {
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
  const dayKeyAt = (todayStart: number, k: number) => jstDay(todayStart + k * DAY + 12 * HOUR);

  function computeStats(u: StoredUser, unit: StatsUnit, offsetIn: number): StatsResult {
    const at = now();
    const offset = Math.min(0, Math.trunc(offsetIn));
    const todayStart = jstStartOfDay(at);
    const today = jstDay(at);
    const recs = records(u, at);
    const cats = doc.categories.filter((c) => c.userId === u.id);
    const bars: StatBar[] = [];
    const countBy: Record<ID, number> = {};
    let startDay: string;
    let endDay: string;

    if (unit === 'day') {
      const day = dayKeyAt(todayStart, offset);
      startDay = endDay = day;
      const sums: Record<ID, number>[] = Array.from({ length: 24 }, () => ({}));
      for (const r of recs) {
        if (r.day !== day) continue;
        countBy[r.categoryId] = (countBy[r.categoryId] ?? 0) + 1;
        hourlySec(r).forEach((sec, h) => {
          if (!sec) return;
          const m = sums[h] as Record<ID, number>;
          m[r.categoryId] = (m[r.categoryId] ?? 0) + sec;
        });
      }
      for (let h = 0; h < 24; h++) {
        const m = sums[h] as Record<ID, number>;
        const secByCategory: Record<ID, number> = {};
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
        const secByCategory: Record<ID, number> = {};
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
    const totalBy: Record<ID, number> = {};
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

  /** 直近7日の合計(みんな) */
  function weekSecs(u: StoredUser, at: number): { total: number; byCategory: { name: string; sec: number }[] } {
    const todayStart = jstStartOfDay(at);
    const from = jstDay(todayStart - 6 * DAY + 12 * HOUR);
    const to = jstDay(at);
    const recs = records(u, at).filter((r) => r.day >= from && r.day <= to);
    const cats = doc.categories.filter((c) => c.userId === u.id);
    const byCategory = cats.map((c) => ({
      name: c.name,
      sec: recs.filter((r) => r.categoryId === c.id).reduce((s, r) => s + r.sec, 0),
    }));
    return { total: byCategory.reduce((s, c) => s + c.sec, 0), byCategory };
  }

  const fmtDur = (sec: number) => {
    const m = Math.round(sec / 60);
    const h = Math.floor(m / 60);
    const mm = m % 60;
    return h === 0 ? `${mm}分` : mm === 0 ? `${h}時間` : `${h}時間${mm}分`;
  };

  // ---------- Repository ----------
  const repo: LocalRepository = {
    now,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    reset(seed) {
      doc = buildSeed(now(), seed);
      write(doc);
      notify();
    },

    // ----- 認証 -----
    async currentUser() {
      sync();
      const u = doc.users.find((x) => x.id === doc.currentUserId);
      return u ? profileOf(u) : null;
    },
    async isNicknameAvailable(nickname) {
      sync();
      const nick = clean(nickname);
      return !!nick && !nickTaken(nick);
    },
    async register({ nickname, pin, iconUrl }) {
      return mutate(() => {
        const nick = checkNickname(nickname);
        checkPinFormat(pin);
        if (nickTaken(nick)) throw new RepoError('nickname_taken', 'このニックネームは使われています');
        const user: StoredUser = {
          id: uid('u'),
          nickname: nick,
          pin,
          iconUrl: iconUrl ?? null,
          mustChangePin: false,
          keepScreenOn: false,
        };
        doc.users.push(user);
        doc.currentUserId = user.id;
        return profileOf(user);
      });
    },
    async getLoginLock(nickname) {
      const fails = doc.loginFails[norm(nickname)];
      return fails && fails.lockedUntil > now() ? fails.lockedUntil : null;
    },
    async login(nickname, pin) {
      return mutate(() => {
        const nick = norm(nickname);
        const fails = doc.loginFails[nick] ?? { count: 0, lockedUntil: 0 };
        const at = now();
        const lockedMsg = '何度も失敗したため、15分後にもう一度お試しください';
        if (fails.lockedUntil > at) throw new RepoError('locked', lockedMsg, { lockedUntil: fails.lockedUntil });
        if (fails.lockedUntil && fails.lockedUntil <= at) {
          fails.count = 0;
          fails.lockedUntil = 0;
        }
        const user = doc.users.find((u) => norm(u.nickname) === nick);
        if (!nick || !user || user.pin !== pin) {
          fails.count += 1;
          if (fails.count >= MAX_FAILS) {
            fails.lockedUntil = at + LOCK_MS;
            doc.loginFails[nick] = fails;
            // 状態(失敗の記録)は残して、ロックを知らせる
            write(doc);
            throw new RepoError('locked', lockedMsg, { lockedUntil: fails.lockedUntil });
          }
          doc.loginFails[nick] = fails;
          write(doc);
          throw new RepoError('invalid_credentials', 'ニックネームまたはPINが違います', { remaining: MAX_FAILS - fails.count });
        }
        delete doc.loginFails[nick];
        doc.currentUserId = user.id;
        return profileOf(user);
      });
    },
    async logout() {
      mutate(() => {
        doc.currentUserId = null;
      });
    },
    async changePin(currentPin, newPin) {
      return mutate(() => {
        const u = me();
        checkPinFormat(newPin);
        const nick = norm(u.nickname);
        const fails = doc.loginFails[nick] ?? { count: 0, lockedUntil: 0 };
        const at = now();
        if (fails.lockedUntil > at) {
          throw new RepoError('locked', '何度も失敗したため、15分後にもう一度お試しください', { lockedUntil: fails.lockedUntil });
        }
        if (u.pin !== currentPin) {
          fails.count += 1;
          if (fails.count >= MAX_FAILS) fails.lockedUntil = at + LOCK_MS;
          doc.loginFails[nick] = fails;
          write(doc);
          if (fails.lockedUntil > at) {
            throw new RepoError('locked', '何度も失敗したため、15分後にもう一度お試しください', { lockedUntil: fails.lockedUntil });
          }
          throw new RepoError('invalid_credentials', '現在のPINが違います', { remaining: MAX_FAILS - fails.count });
        }
        delete doc.loginFails[nick];
        u.pin = newPin;
        u.mustChangePin = false;
        return profileOf(u);
      });
    },
    async updateProfile(patch) {
      return mutate(() => {
        const u = me();
        if (patch.nickname !== undefined) {
          const nick = checkNickname(patch.nickname);
          if (nickTaken(nick, u.id)) throw new RepoError('nickname_taken', 'このニックネームは使われています');
          u.nickname = nick;
        }
        if (patch.iconUrl !== undefined) u.iconUrl = patch.iconUrl;
        return profileOf(u);
      });
    },
    async deleteAccount(confirmNickname) {
      mutate(() => {
        const u = me();
        if (norm(confirmNickname) !== norm(u.nickname)) throw new RepoError('validation', 'ニックネームが一致しません');
        doc.users = doc.users.filter((x) => x.id !== u.id);
        doc.categories = doc.categories.filter((x) => x.userId !== u.id);
        doc.tasks = doc.tasks.filter((x) => x.userId !== u.id);
        doc.sessions = doc.sessions.filter((x) => x.userId !== u.id);
        doc.archive = doc.archive.filter((x) => x.userId !== u.id);
        doc.conflicts = doc.conflicts.filter((x) => x.userId !== u.id);
        doc.publicProfiles = doc.publicProfiles.filter((x) => x.userId !== u.id);
        doc.currentUserId = null;
      });
    },
    async getSettings(): Promise<UserSettings> {
      const u = me();
      return { keepScreenOn: u.keepScreenOn };
    },
    async updateSettings(patch) {
      return mutate(() => {
        const u = me();
        if (patch.keepScreenOn !== undefined) u.keepScreenOn = patch.keepScreenOn;
        return { keepScreenOn: u.keepScreenOn };
      });
    },
    async exportData(format): Promise<ExportFile> {
      const u = me();
      const at = now();
      const stamp = jstDay(at).replace(/-/g, '');
      const fmtStart = (ms: number) => new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ');
      interface Row {
        category: string;
        task: string;
        status: string;
        no: number | string;
        startedAt: string;
        measuredSec: number;
        recordedSec: number;
        pauseCount: number;
        memo: string;
      }
      const rows: Row[] = myTasks(u).flatMap((t) =>
        doc.sessions
          .filter((s) => s.taskId === t.id)
          .sort((a, b) => a.no - b.no)
          .map((s) => ({
            category: categoryName(t.categoryId),
            task: t.title,
            status: t.status === 'done' ? '完了' : '途中',
            no: s.no,
            startedAt: fmtStart(s.session.startedAt),
            measuredSec: measuredSecOf(s, at),
            recordedSec: recordedSec(s, at),
            pauseCount: s.session.pauses.length,
            memo: s.session.memo,
          })),
      );
      // 過去の記録(集計に入っているもの。タスクは持たない)も、書き出しに含める。画面の合計と、ファイルの合計をそろえる
      for (const a of doc.archive
        .filter((x) => x.userId === u.id)
        .sort((x, y) => x.startedAt - y.startedAt)) {
        rows.push({
          category: categoryName(a.categoryId),
          task: '',
          status: '',
          no: '',
          startedAt: fmtStart(a.startedAt),
          measuredSec: a.sec,
          recordedSec: a.sec,
          pauseCount: 0,
          memo: '',
        });
      }
      if (format === 'json') {
        return {
          filename: `tsumu-records-${stamp}.json`,
          mime: 'application/json',
          content: JSON.stringify({ exportedAt: new Date(at).toISOString(), nickname: u.nickname, records: rows }, null, 2),
        };
      }
      const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
      const head = ['カテゴリ', 'タスク', '状態', '回', '開始(日本時間)', '計測(秒)', '記録(秒)', '中断回数', 'メモ'];
      const lines = rows.map((r) =>
        [r.category, r.task, r.status, r.no, r.startedAt, r.measuredSec, r.recordedSec, r.pauseCount, r.memo].map(esc).join(','),
      );
      return {
        filename: `tsumu-records-${stamp}.csv`,
        mime: 'text/csv;charset=utf-8',
        content: `﻿${[head.map(esc).join(','), ...lines].join('\r\n')}`,
      };
    },

    // ----- カテゴリ・タスク -----
    async listCategories(): Promise<Category[]> {
      const u = me();
      return doc.categories.filter((c) => c.userId === u.id).map((c) => ({ id: c.id, name: c.name }));
    },
    async addCategory(nameIn) {
      return mutate(() => {
        const u = me();
        const name = clean(nameIn);
        if (!name) throw new RepoError('validation', 'カテゴリ名を入力してください');
        if (len(name) > CATEGORY_NAME_MAX) throw new RepoError('validation', `カテゴリ名は${CATEGORY_NAME_MAX}文字までです`);
        const found = doc.categories.find((c) => c.userId === u.id && norm(c.name) === norm(name));
        if (found) return { id: found.id, name: found.name };
        const c = { id: uid('c'), userId: u.id, name };
        doc.categories.push(c);
        return { id: c.id, name: c.name };
      });
    },
    async listTasks(query: ListTasksQuery = {}) {
      const u = me();
      const at = now();
      const list = myTasks(u)
        .filter((t) => (!query.status || t.status === query.status) && (!query.categoryId || t.categoryId === query.categoryId))
        .map((t) => ({ t, v: taskView(t, at) }));
      const lastOf = (id: ID) =>
        doc.sessions.filter((s) => s.taskId === id).reduce((m, s) => Math.max(m, lastActivity(s, at)), 0);
      list.sort((a, b) => {
        const pa = a.v.pausedSession ? 1 : 0;
        const pb = b.v.pausedSession ? 1 : 0;
        if (pa !== pb) return pb - pa;
        return lastOf(b.t.id) - lastOf(a.t.id);
      });
      return list.map((x) => x.v);
    },
    async getTask(taskId): Promise<TaskDetail> {
      const u = me();
      const t = findTask(u, taskId);
      const at = now();
      const sessions = doc.sessions
        .filter((s) => s.taskId === t.id)
        .sort((a, b) => b.no - a.no)
        .map((s) => sessionView(s, at));
      return { task: taskView(t, at), sessions };
    },
    async deleteTask(taskId) {
      mutate(() => {
        const u = me();
        const t = findTask(u, taskId);
        doc.tasks = doc.tasks.filter((x) => x.id !== t.id);
        doc.sessions = doc.sessions.filter((x) => x.taskId !== t.id);
      });
    },

    // ----- 計測 -----
    async startTask(input: StartTaskInput) {
      return mutate(() => {
        const u = me();
        const title = checkTitle(input.title);
        const cat = doc.categories.find((c) => c.id === input.categoryId && c.userId === u.id);
        if (!cat) throw new RepoError('validation', 'カテゴリを選んでください');
        if (hasTaskNamed(u, cat.id, title)) throw new RepoError('duplicate_task', dupMessage);
        assertCanStart(u);
        const at = now();
        const t: StoredTask = {
          id: uid('t'),
          userId: u.id,
          categoryId: cat.id,
          title,
          status: 'hold',
          trimSec: 0,
          createdAt: at,
          completedAt: null,
        };
        const sid = uid('s');
        const s: StoredSession = { id: sid, userId: u.id, taskId: t.id, no: 1, session: startSession(sid, at), adjustedSec: null, finishAt: null };
        doc.tasks.push(t);
        doc.sessions.push(s);
        return activeView(s, at);
      });
    },
    async resumeTask(taskId, mode: ResumeMode) {
      return mutate(() => {
        const u = me();
        const t = findTask(u, taskId);
        if (t.status === 'done') throw new RepoError('task_done', '完了したタスクは再開できません');
        assertCanStart(u);
        const ss = doc.sessions.filter((s) => s.taskId === t.id);
        const paused = ss.find((s) => s.session.state === 'paused');
        try {
          if (mode === 'continue') {
            if (!paused) throw new RepoError('invalid_state', '中断中の回がありません');
            paused.session = resumeSession(paused.session, clampAt(paused.session));
            paused.finishAt = null;
            return activeView(paused, now());
          }
          const nextNo = ss.reduce((m, s) => Math.max(m, s.no), 0) + 1;
          const newId = uid('s');
          const at = now();
          if (paused) {
            const r = resumeAsNewSession(paused.session, Math.max(at, lastEventTime(paused.session)), newId);
            paused.session = r.ended;
            paused.adjustedSec = elapsedSec(r.ended, 0);
            paused.finishAt = null;
            const s: StoredSession = { id: newId, userId: u.id, taskId: t.id, no: nextNo, session: r.next, adjustedSec: null, finishAt: null };
            doc.sessions.push(s);
            return activeView(s, at);
          }
          const s: StoredSession = { id: newId, userId: u.id, taskId: t.id, no: nextNo, session: startSession(newId, at), adjustedSec: null, finishAt: null };
          doc.sessions.push(s);
          return activeView(s, at);
        } catch (e) {
          if (e instanceof InvalidTransitionError) throw new RepoError('invalid_state', e.message);
          throw e;
        }
      });
    },
    async getRunningSession() {
      const u = me();
      const s = runningSessionOf(u);
      return s ? activeView(s, now()) : null;
    },
    async listPausedSessions() {
      const u = me();
      const at = now();
      return mySessions(u)
        .filter((s) => s.session.state === 'paused')
        .sort((a, b) => lastActivity(b, at) - lastActivity(a, at))
        .map((s) => activeView(s, at));
    },
    async getActiveSession(sessionId) {
      const u = me();
      const at = now();
      if (sessionId) {
        const s = mySessions(u).find((x) => x.id === sessionId);
        return s && s.session.state !== 'ended' ? activeView(s, at) : null;
      }
      const running = runningSessionOf(u);
      if (running) return activeView(running, at);
      const paused = mySessions(u)
        .filter((s) => s.session.state === 'paused')
        .sort((a, b) => lastActivity(b, at) - lastActivity(a, at))[0];
      return paused ? activeView(paused, at) : null;
    },
    async pauseSession(sessionId) {
      return mutate(() => {
        const u = me();
        const s = findSession(u, sessionId);
        try {
          s.session = pauseSession(s.session, clampAt(s.session), uid('p'));
        } catch (e) {
          if (e instanceof InvalidTransitionError) throw new RepoError('invalid_state', e.message);
          throw e;
        }
        s.finishAt = null;
        return activeView(s, now());
      });
    },
    async resumeSession(sessionId) {
      return mutate(() => {
        const u = me();
        const s = findSession(u, sessionId);
        if (s.session.state !== 'paused') throw new RepoError('invalid_state', '中断中ではないため、再開できません');
        const running = runningSessionOf(u);
        if (running && running.id !== s.id) throw new RepoError('active_session_exists', '計測中の回があります');
        try {
          s.session = resumeSession(s.session, clampAt(s.session));
        } catch (e) {
          if (e instanceof InvalidTransitionError) throw new RepoError('invalid_state', e.message);
          throw e;
        }
        s.finishAt = null;
        return activeView(s, now());
      });
    },
    async setMemo(sessionId, memo) {
      mutate(() => {
        const u = me();
        const s = findSession(u, sessionId);
        s.session = { ...s.session, memo: memo.slice(0, 2000) };
      });
    },

    // ----- 今回はここまで -----
    async beginFinish(sessionId): Promise<FinishPreview> {
      return mutate(() => {
        const u = me();
        const s = findSession(u, sessionId);
        if (s.session.state === 'ended') throw new RepoError('invalid_state', 'すでに終了しています');
        const t = findTask(u, s.taskId);
        const at = clampAt(s.session);
        s.finishAt = at;
        const others = doc.sessions.filter((x) => x.taskId === t.id && x.id !== s.id);
        return {
          sessionId: s.id,
          task: taskView(t, at),
          no: s.no,
          measuredSec: elapsedSec(s.session, at),
          pauseCount: s.session.pauses.length,
          previousSec: others.reduce((sum, x) => sum + recordedSec(x, at), 0),
          previousSessionCount: others.length,
          previousPauseCount: others.reduce((sum, x) => sum + x.session.pauses.length, 0),
          trimSec: t.trimSec,
        };
      });
    },
    async cancelFinish(sessionId) {
      mutate(() => {
        const u = me();
        const s = doc.sessions.find((x) => x.id === sessionId && x.userId === u.id);
        if (s) s.finishAt = null;
      });
    },
    async confirmFinish(input: ConfirmFinishInput): Promise<FinishResult> {
      return mutate(() => {
        const u = me();
        const s = findSession(u, input.sessionId);
        if (s.session.state === 'ended') throw new RepoError('invalid_state', 'すでに終了しています');
        const t = findTask(u, s.taskId);
        const at = Math.max(s.finishAt ?? now(), lastEventTime(s.session));
        let ended: Session;
        try {
          ended = endSession(s.session, at);
        } catch (e) {
          if (e instanceof InvalidTransitionError) throw new RepoError('invalid_state', e.message);
          throw e;
        }
        const measured = elapsedSec(ended, 0);
        if (!isValidAdjustedSec(measured, input.adjustedSec)) {
          throw new RepoError('exceeds_measured', '元の計測時間より長くはできません');
        }
        const others = doc.sessions.filter((x) => x.taskId === t.id && x.id !== s.id);
        const sessionSum = others.reduce((sum, x) => sum + recordedSec(x, at), 0) + input.adjustedSec;
        let trim = t.trimSec;
        if (input.outcome === 'done') {
          if (input.taskTotalSec === undefined) trim = 0;
          else {
            const tr = trimSecForTaskAdjust(sessionSum, input.taskTotalSec);
            if (tr === null) throw new RepoError('exceeds_measured', '元の合計より長くはできません');
            trim = tr;
          }
        }
        s.session = ended;
        s.adjustedSec = input.adjustedSec;
        s.finishAt = null;
        if (input.outcome === 'done') {
          t.status = 'done';
          t.completedAt = at;
          t.trimSec = trim;
        }
        const view = taskView(t, now());
        return {
          task: view,
          sessionId: s.id,
          no: s.no,
          measuredSec: measured,
          adjustedSec: input.adjustedSec,
          outcome: input.outcome,
          taskTotalSec: view.totalSec,
          taskMeasuredTotalSec: sessionSum,
        };
      });
    },

    // ----- 記録の編集 -----
    async shortenSession(sessionId, adjustedSec) {
      return mutate(() => {
        const u = me();
        const s = findSession(u, sessionId);
        if (s.session.state !== 'ended') throw new RepoError('invalid_state', '終了していない回は、短くできません');
        const measured = measuredSecOf(s, now());
        if (!isValidAdjustedSec(measured, adjustedSec)) throw new RepoError('exceeds_measured', '元の計測時間より長くはできません');
        s.adjustedSec = adjustedSec;
        return sessionView(s, now());
      });
    },
    async deleteSession(sessionId) {
      mutate(() => {
        const u = me();
        const s = findSession(u, sessionId);
        if (s.session.state !== 'ended') throw new RepoError('invalid_state', '終了していない回は、削除できません');
        doc.sessions = doc.sessions.filter((x) => x.id !== s.id);
      });
    },

    // ----- 集計 -----
    async getToday(): Promise<TodaySummary> {
      const u = me();
      const at = now();
      const day = jstDay(at);
      const totalSec = records(u, at)
        .filter((r) => r.day === day)
        .reduce((sum, r) => sum + r.sec, 0);
      return { day, totalSec };
    },
    async getStats(unit, offset = 0) {
      return computeStats(me(), unit, offset);
    },
    async getTrend(categoryId = null): Promise<TrendView> {
      const u = me();
      const at = now();
      const todayStart = jstStartOfDay(at);
      const from = dayKeyAt(todayStart, -29);
      const to = jstDay(at);
      const recs = records(u, at).filter((r) => r.day >= from && r.day <= to && (!categoryId || r.categoryId === categoryId));
      const total = recs.reduce((s, r) => s + r.sec, 0);
      // 曜日ごとの1日あたり(30日のうち、その曜日の日数で割る)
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
        perDaySec: Math.floor(total / 30 / 60) * 60, // 画面は分まで(PoC は切り捨て: 35時間15分 → 1日あたり 1時間10分)
        avgSessionSec: recs.length ? Math.floor(total / recs.length) : null,
        peakWeekday: peak,
        sessionCount: recs.length,
      };
    },
    async getAnalysis(categoryId): Promise<AnalysisResult> {
      const u = me();
      const cat = doc.categories.find((c) => c.id === categoryId && c.userId === u.id);
      if (!cat) throw new RepoError('not_found', 'カテゴリが見つかりません');
      const day = jstDay(now());
      mutate(() => {
        if (doc.analysisUse.day !== day) doc.analysisUse = { day, count: 0 };
        if (doc.analysisUse.count >= ANALYSIS_DAILY_LIMIT) {
          throw new RepoError('limit', '今日の分析は、ここまでです。明日、もう一度お試しください。');
        }
        doc.analysisUse.count += 1;
      });
      await new Promise((r) => setTimeout(r, analysisDelayMs));
      const at = now();
      const todayStart = jstStartOfDay(at);
      const recs = records(u, at).filter(
        (r) => r.categoryId === categoryId && r.day >= dayKeyAt(todayStart, -29) && r.day <= jstDay(at),
      );
      let weekdaySec = 0;
      let weekendSec = 0;
      let weekdayDays = 0;
      let weekendDays = 0;
      for (let k = -29; k <= 0; k++) {
        const wd = weekdayOf(dayKeyAt(todayStart, k));
        if (wd === 0 || wd === 6) weekendDays++;
        else weekdayDays++;
      }
      for (const r of recs) {
        const wd = weekdayOf(r.day);
        if (wd === 0 || wd === 6) weekendSec += r.sec;
        else weekdaySec += r.sec;
      }
      const weekdayAvg = Math.floor(weekdaySec / (weekdayDays || 1));
      const weekendAvg = Math.floor(weekendSec / (weekendDays || 1));
      const total = weekdaySec + weekendSec;
      const avgSession = recs.length ? Math.floor(total / recs.length) : 0;
      const name = cat.name;
      // 見出しは、数字から選ぶ(差が2割に満たなければ「同じくらい」)
      const lean: 'weekend' | 'weekday' | 'even' =
        weekendAvg >= weekdayAvg * 1.2 ? 'weekend' : weekdayAvg >= weekendAvg * 1.2 ? 'weekday' : 'even';
      const averages = `平日は1日あたり平均${fmtDur(weekdayAvg)}、土日は1日あたり平均${fmtDur(weekendAvg)}です。`;
      return {
        title:
          lean === 'weekend'
            ? `週末に集まる${name}時間`
            : lean === 'weekday'
              ? `平日に集まる${name}時間`
              : `平日も週末も、同じくらいの${name}時間`,
        body:
          lean === 'even'
            ? `直近30日は、平日と土日で${name}の時間に大きな差はありません。${averages}`
            : `直近30日は、${lean === 'weekend' ? '週末' : '平日'}に${name}の時間が集まっています。${averages}`,
        facts: { weekdayAvgSec: weekdayAvg, weekendAvgSec: weekendAvg, avgSessionSec: avgSession },
      };
    },

    // ----- みんな -----
    async listUsers(query = ''): Promise<PublicUserRow[]> {
      const u = me();
      const at = now();
      const q = norm(query);
      const rows: PublicUserRow[] = doc.users
        .filter((x) => !q || norm(x.nickname).includes(q))
        .map((x) => {
          const pub = doc.publicProfiles.find((p) => p.userId === x.id);
          let weekSec: number;
          let main: string | null;
          if (pub) {
            const entries = Object.entries(pub.weekMinByCategory);
            weekSec = entries.reduce((s, [, m]) => s + m * 60, 0);
            main = entries.sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
          } else {
            const w = weekSecs(x, at);
            weekSec = w.total;
            main = [...w.byCategory].sort((a, b) => b.sec - a.sec).find((c) => c.sec > 0)?.name ?? null;
          }
          return { id: x.id, nickname: x.nickname, iconUrl: x.iconUrl, isSelf: x.id === u.id, weekSec, mainCategory: main };
        });
      rows.sort((a, b) => (a.isSelf ? -1 : b.isSelf ? 1 : a.nickname.localeCompare(b.nickname, 'ja')));
      return rows;
    },
    async getPublicProfile(nickname): Promise<PublicProfile | null> {
      const self = me();
      const at = now();
      const x = doc.users.find((v) => norm(v.nickname) === norm(nickname));
      if (!x) return null;
      const user = { id: x.id, nickname: x.nickname, iconUrl: x.iconUrl, isSelf: x.id === self.id };
      const pub = doc.publicProfiles.find((p) => p.userId === x.id);
      if (pub) {
        const categories = Object.entries(pub.weekMinByCategory).map(([name, m]) => ({ name, sec: m * 60 }));
        return {
          user,
          weekSec: categories.reduce((s, c) => s + c.sec, 0),
          categories,
          tasks: pub.tasks.map((t) => ({ ...t })),
        };
      }
      const w = weekSecs(x, at);
      return {
        user,
        weekSec: w.total,
        categories: w.byCategory,
        tasks: myTasks(x).map((t) => {
          const v = taskView(t, at);
          return { categoryName: v.categoryName, title: v.title, status: v.status, sessionCount: v.sessionCount, totalSec: v.totalSec };
        }),
      };
    },

    // ----- 同期 -----
    async getSyncState(): Promise<SyncState> {
      const u = me();
      return {
        pendingCount: doc.pendingCount,
        conflicts: doc.conflicts
          .filter((c) => c.userId === u.id)
          .map((c) => ({
            id: c.id,
            categoryName: c.categoryName,
            title: c.title,
            day: jstDay(c.startedAt),
            durationSec: c.durationSec,
            reason: c.reason,
            deferred: c.deferred,
          })),
      };
    },
    async deferConflict(conflictId, deferred) {
      mutate(() => {
        const u = me();
        const c = doc.conflicts.find((x) => x.id === conflictId && x.userId === u.id);
        if (!c) throw new RepoError('not_found', '見つかりません');
        c.deferred = deferred;
      });
    },
    async renameConflict(conflictId, titleIn) {
      mutate(() => {
        const u = me();
        const c = doc.conflicts.find((x) => x.id === conflictId && x.userId === u.id);
        if (!c) throw new RepoError('not_found', '見つかりません');
        const title = clean(titleIn);
        if (!title) throw new RepoError('validation', '名前を入力してください');
        if (len(title) > TASK_TITLE_MAX) throw new RepoError('validation', `名前は${TASK_TITLE_MAX}文字までです`);
        let cat = doc.categories.find((x) => x.userId === u.id && norm(x.name) === norm(c.categoryName));
        if (!cat) {
          cat = { id: uid('c'), userId: u.id, name: c.categoryName };
          doc.categories.push(cat);
        }
        if (hasTaskNamed(u, cat.id, title)) throw new RepoError('duplicate_task', '同じ名前のタスクがあります');
        const t: StoredTask = {
          id: uid('t'),
          userId: u.id,
          categoryId: cat.id,
          title,
          status: 'hold',
          trimSec: 0,
          createdAt: c.startedAt,
          completedAt: null,
        };
        const sid = uid('s');
        doc.tasks.push(t);
        doc.sessions.push({
          id: sid,
          userId: u.id,
          taskId: t.id,
          no: 1,
          session: { id: sid, state: 'ended', startedAt: c.startedAt, endedAt: c.startedAt + c.durationSec * 1000, pauses: [], memo: '' },
          adjustedSec: c.durationSec,
          finishAt: null,
        });
        doc.conflicts = doc.conflicts.filter((x) => x.id !== c.id);
      });
    },
  };
  return repo;
}
