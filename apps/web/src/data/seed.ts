import { jstDay, JST_OFFSET_MS, type Session } from '@study-timer/core';
import type { ConflictReason, ID, TaskStatus } from './types';

/**
 * 端末内のモックが localStorage(キー tsumu:v1)に保存する形と、最初のサンプルデータ。
 * サンプルは design/poc/assets/README.md の「サンプルデータ」に合わせる(画面間で矛盾させない)。
 * 日付は、読み込んだ時刻を「今日」として、そこからの日数で決める(PoC は 2026-12-06(日) が今日)。
 * 今日が 2026-12-06 なら、PoC と同じ日付になる(テストでは時計を 2026-12-06 に固定する)。
 *
 * 固定のID(テストで URL を作るときに使える)
 *   利用者: u-taro(たろう。PIN 123456), u-hanako, u-kenji, u-midori
 *   カテゴリ: c-read(読書), c-study(勉強)
 *   タスク: t-wagahai(吾輩は猫である), t-botchan(坊っちゃん), t-sanshiro(三四郎), t-eigo(英語), t-takken(宅建)
 *   回: s-<タスク名>-<回の番号>(例: s-eigo-4 は、英語の4回目で中断中)
 *   同期の競合: x-takken, x-botchan
 */

export const STORE_KEY = 'tsumu:v1';
export const STORE_VERSION = 1;

export const DEMO_PIN = '123456';

export interface StoredUser {
  id: ID;
  nickname: string;
  /** モックなので平文。API結合のあとは、サーバー側で保管する(画面は PIN を保持しない) */
  pin: string;
  iconUrl: string | null;
  mustChangePin: boolean;
  keepScreenOn: boolean;
}

export interface StoredCategory {
  id: ID;
  userId: ID;
  name: string;
}

export interface StoredTask {
  id: ID;
  userId: ID;
  categoryId: ID;
  title: string;
  status: TaskStatus;
  /** 完了で合計を短縮したときの、短縮した秒数 */
  trimSec: number;
  createdAt: number;
  completedAt: number | null;
}

export interface StoredSession {
  id: ID;
  userId: ID;
  taskId: ID;
  /** n回目 */
  no: number;
  /** @study-timer/core の Session */
  session: Session;
  /** 終了済みの回の、記録する秒数(短縮後)。終了前は null */
  adjustedSec: number | null;
  /** 「今回はここまで」の確認を始めた時刻(確定するとこの時刻で終了する)。なければ null */
  finishAt: number | null;
}

/** 集計にだけ使う、過去の記録(グラフを埋めるサンプル。タスクとしては表示しない) */
export interface StoredArchive {
  id: ID;
  userId: ID;
  categoryId: ID;
  startedAt: number;
  sec: number;
}

export interface StoredPublicProfile {
  userId: ID;
  /** 今週のカテゴリ別の合計(分) */
  weekMinByCategory: Record<string, number>;
  tasks: { categoryName: string; title: string; status: TaskStatus; sessionCount: number; totalSec: number }[];
}

export interface StoredConflict {
  id: ID;
  userId: ID;
  categoryName: string;
  title: string;
  startedAt: number;
  durationSec: number;
  reason: ConflictReason;
  deferred: boolean;
}

export interface StoredDoc {
  v: typeof STORE_VERSION;
  currentUserId: ID | null;
  users: StoredUser[];
  categories: StoredCategory[];
  tasks: StoredTask[];
  sessions: StoredSession[];
  archive: StoredArchive[];
  publicProfiles: StoredPublicProfile[];
  conflicts: StoredConflict[];
  pendingCount: number;
  /** ログインの失敗回数(正規化したニックネームごと。5回でロック) */
  loginFails: Record<string, { count: number; lockedUntil: number }>;
  /** 分析(モック)の、今日の利用回数 */
  analysisUse: { day: string; count: number };
}

export interface SeedOptions {
  /** 最初からたろうでログインした状態にする(テスト用: ?reset=1&login=1) */
  login?: boolean;
  /** たろうを仮のPINでログインした状態にする(テスト用: ?reset=1&temppin=1。強制のPIN変更を確かめる) */
  tempPin?: boolean;
}

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** 日本時間の、その日の0時(UNIXミリ秒) */
function jstStartOfDay(ms: number): number {
  return Math.floor((ms + JST_OFFSET_MS) / DAY) * DAY - JST_OFFSET_MS;
}

/** 疑似乱数(同じ種からは同じ並び。PoC と同じ) */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const round5 = (x: number) => Math.round(x / 5) * 5;

/**
 * 終了済みの回。activeMin 分だけ計測して、pauses 回、5分ずつ中断した。
 * 計測値(元の時間)は activeMin 分ちょうどになる。
 */
function endedSession(id: ID, startedAt: number, activeMin: number, pauses: number, memo = ''): Session {
  const activeMs = activeMin * MIN;
  const list = [] as Session['pauses'];
  let offset = 0;
  for (let i = 1; i <= pauses; i++) {
    const pausedAt = startedAt + Math.floor((activeMs * i) / (pauses + 1)) + offset;
    list.push({ id: `${id}-p${i}`, pausedAt, resumedAt: pausedAt + 5 * MIN });
    offset += 5 * MIN;
  }
  return { id, state: 'ended', startedAt, endedAt: startedAt + activeMs + offset, pauses: list, memo };
}

export function buildSeed(now: number, options: SeedOptions = {}): StoredDoc {
  const todayStart = jstStartOfDay(now);
  /** 今日から offset 日前(負の数)の、h時m分 */
  const at = (offset: number, h: number, m = 0) => todayStart + offset * DAY + h * HOUR + m * MIN;

  const taro = 'u-taro';
  const cRead = 'c-read';
  const cStudy = 'c-study';

  const users: StoredUser[] = [
    {
      id: taro,
      nickname: 'たろう',
      pin: DEMO_PIN,
      iconUrl: null,
      mustChangePin: !!options.tempPin,
      keepScreenOn: false,
    },
    // 他のユーザー(みんな)。ログインはできない(PINは公開しない)
    ...['はなこ:u-hanako', 'けんじ:u-kenji', 'みどり:u-midori'].map((s) => {
      const [nickname, id] = s.split(':') as [string, string];
      return {
        id,
        nickname,
        pin: '000000',
        iconUrl: null,
        mustChangePin: false,
        keepScreenOn: false,
      };
    }),
  ];

  const categories: StoredCategory[] = [
    { id: cRead, userId: taro, name: '読書' },
    { id: cStudy, userId: taro, name: '勉強' },
  ];

  const task = (
    id: ID,
    categoryId: ID,
    title: string,
    status: TaskStatus,
    createdAt: number,
    completedAt: number | null = null,
  ): StoredTask => ({ id, userId: taro, categoryId, title, status, trimSec: 0, createdAt, completedAt });

  const sess = (taskId: ID, no: number, session: Session, adjustedSec: number | null): StoredSession => ({
    id: session.id,
    userId: taro,
    taskId,
    no,
    session,
    adjustedSec,
    finishAt: null,
  });
  const ended = (taskKey: string, no: number, startedAt: number, activeMin: number, pauses: number, memo = '') => {
    const s = endedSession(`s-${taskKey}-${no}`, startedAt, activeMin, pauses, memo);
    return sess(`t-${taskKey}`, no, s, activeMin * 60);
  };

  const botchan2 = ended('botchan', 2, at(-1, 20), 120, 1, '最後まで読了。結末は、あっさりしていた');
  const tasks: StoredTask[] = [
    task('t-wagahai', cRead, '吾輩は猫である', 'hold', at(-6, 22, 30)),
    task('t-botchan', cRead, '坊っちゃん', 'done', at(-2, 20), botchan2.session.endedAt),
    task('t-sanshiro', cRead, '三四郎', 'hold', at(-12, 20)),
    task('t-eigo', cStudy, '英語', 'hold', at(-15, 19)),
    task('t-takken', cStudy, '宅建', 'hold', at(-13, 10)),
  ];

  // 英語の4回目: 1:05:00 で中断中(いまから5分前に中断した)
  const eigoPausedAt = now - 5 * MIN;
  const eigo4: Session = {
    id: 's-eigo-4',
    state: 'paused',
    startedAt: eigoPausedAt - 65 * MIN,
    endedAt: null,
    pauses: [{ id: 's-eigo-4-p1', pausedAt: eigoPausedAt, resumedAt: null }],
    memo: '',
  };

  const sessions: StoredSession[] = [
    // 11/30(月)の夜に始めて、日付をまたいだ 12/1 に終えた(最終 12/1)。集計は開始日の 11/30 に入る(火曜は0分)
    ended('wagahai', 1, at(-6, 22, 30), 90, 1, '第3章まで'),
    ended('botchan', 1, at(-2, 20), 90, 1, '第三章まで。坊っちゃんの気性が面白い'),
    botchan2,
    ended('sanshiro', 1, at(-12, 20), 105, 0),
    ended('sanshiro', 2, at(-9, 20), 120, 1),
    ended('sanshiro', 3, at(-7, 20), 120, 1),
    ended('eigo', 1, at(-15, 19), 200, 1),
    ended('eigo', 2, at(-11, 19), 240, 1),
    ended('eigo', 3, at(-8, 19), 220, 1),
    sess('t-eigo', 4, eigo4, null),
    ended('takken', 1, at(-13, 10), 350, 1),
    // 11/29(日)の夜に始めて、日付をまたいだ 11/30 に終えた(最終 11/30)。集計は開始日の 11/29 に入る
    ended('takken', 2, at(-7, 23, 40), 30, 0),
  ];

  // ---------- 集計にだけ使う過去の記録(グラフを PoC に近づける) ----------
  // 日ごとの目標(分。[読書, 勉強])。直近7日は、日ごとの合計が README(月90・火0・水135・木80・金175・土215・日135=830分)、
  // 週の読書 8時間40分・勉強 5時間10分になるようにする。それ以前は疑似乱数(読書は、週末に多く平日に少なくする)。
  // 回の記録(下の sessions)が目標より多い日は、回の記録のまま。
  const KNOWN: Record<number, [number, number]> = {
    [-6]: [90, 0], // 月: 吾輩は猫である(夜に始めた)
    [-5]: [0, 0], // 火
    [-4]: [60, 75], // 水
    [-3]: [40, 40], // 木
    [-2]: [100, 75], // 金: 坊っちゃん1回目
    [-1]: [160, 55], // 土: 坊っちゃん2回目
    // 今日は、ホームの「今日の合計 2時間15分」(135分)になるように、英語の4回目(65分)を含めて足す
    [0]: [70, 65],
  };
  const sessionMin: Record<string, number> = {}; // `${d}:${categoryId}` -> 分
  const taskCategory = new Map(tasks.map((t) => [t.id, t.categoryId]));
  for (const s of sessions) {
    const d = Math.round((jstStartOfDay(s.session.startedAt) - todayStart) / DAY);
    const key = `${d}:${taskCategory.get(s.taskId)}`;
    const sec = s.adjustedSec ?? (s.session.pauses.length ? 65 * 60 : 0);
    sessionMin[key] = (sessionMin[key] ?? 0) + Math.floor(sec / 60);
  }
  const SLOTS: Record<string, number[]> = { [cRead]: [6, 7, 12, 20, 21], [cStudy]: [8, 13, 19, 22, 23] };
  // 読書は、土日に多く、平日に少ない(分析の「週末に集まる読書時間」の根拠になる)
  const READ_WEEKEND = 1.6;
  const READ_WEEKDAY = 0.77;
  const STUDY_SCALE = 0.35;
  const NUDGE_DAY = -22; // 30日の合計を PoC の 35時間15分にそろえる微調整
  const archive: StoredArchive[] = [];
  for (let d = -89; d <= 0; d++) {
    let target: [number, number];
    const known = KNOWN[d];
    if (known) target = known;
    else {
      const r = rng(Math.abs(d) * 9973 + 17);
      const off = r() < 0.18;
      const readMin = r() * 110;
      const studyMin = r() * 75;
      const wd = new Date(at(d, 12) + JST_OFFSET_MS).getUTCDay();
      const weekend = wd === 0 || wd === 6;
      target = off ? [0, 0] : [round5(readMin * (weekend ? READ_WEEKEND : READ_WEEKDAY)) + (d === NUDGE_DAY ? 5 : 0), round5(studyMin * STUDY_SCALE)];
    }
    [cRead, cStudy].forEach((cat, ci) => {
      const need = Math.max(0, (target[ci] ?? 0) - (sessionMin[`${d}:${cat}`] ?? 0));
      if (!need) return;
      const chunks = Math.max(1, Math.round(need / 35));
      const slots = SLOTS[cat] ?? [8];
      for (let i = 0; i < chunks; i++) {
        const min = Math.floor(need / chunks) + (i === 0 ? need % chunks : 0);
        const hour = slots[(i + Math.abs(d) * 3) % slots.length] ?? 8;
        let startedAt = at(d, hour);
        if (d === 0) startedAt = Math.min(startedAt, now - (min + 80) * MIN);
        archive.push({ id: `a-${d}-${ci}-${i}`, userId: taro, categoryId: cat, startedAt, sec: min * 60 });
      }
    });
  }

  const publicProfiles: StoredPublicProfile[] = [
    {
      userId: 'u-kenji',
      weekMinByCategory: { 読書: 60, 勉強: 130 },
      tasks: [
        { categoryName: '勉強', title: '基本情報', status: 'hold', sessionCount: 5, totalSec: 22500 },
        { categoryName: '読書', title: '走れメロス', status: 'done', sessionCount: 1, totalSec: 3000 },
      ],
    },
    {
      userId: 'u-hanako',
      weekMinByCategory: { 読書: 230, 勉強: 90 },
      tasks: [
        { categoryName: '読書', title: '銀河鉄道の夜', status: 'done', sessionCount: 3, totalSec: 15000 },
        { categoryName: '勉強', title: '簿記2級', status: 'hold', sessionCount: 6, totalSec: 66600 },
        { categoryName: '読書', title: '星の王子さま', status: 'hold', sessionCount: 1, totalSec: 4800 },
      ],
    },
    {
      userId: 'u-midori',
      weekMinByCategory: { 読書: 95, 勉強: 30 },
      tasks: [
        { categoryName: '読書', title: 'こころ', status: 'hold', sessionCount: 2, totalSec: 9600 },
        { categoryName: '勉強', title: 'FP3級', status: 'done', sessionCount: 3, totalSec: 14700 },
      ],
    },
  ];

  // 同期できない記録(14-sync.html)
  const conflicts: StoredConflict[] = [
    {
      id: 'x-takken',
      userId: taro,
      categoryName: '勉強',
      title: '宅建',
      startedAt: at(-3, 20),
      durationSec: 4800,
      reason: 'other_device_running',
      deferred: false,
    },
    {
      id: 'x-botchan',
      userId: taro,
      categoryName: '読書',
      title: '坊っちゃん',
      startedAt: at(-2, 12),
      durationSec: 2700,
      reason: 'duplicate_task',
      deferred: false,
    },
  ];

  return {
    v: STORE_VERSION,
    currentUserId: options.login || options.tempPin ? taro : null,
    users,
    categories,
    tasks,
    sessions,
    archive,
    publicProfiles,
    conflicts,
    pendingCount: 0,
    loginFails: {},
    analysisUse: { day: jstDay(now), count: 0 },
  };
}
