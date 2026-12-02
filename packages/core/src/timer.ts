import type { Pause, Session } from './types';

/** 状態に合わない操作をしたときに投げる */
export class InvalidTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTransitionError';
  }
}

/** 再開していない中断(あれば1件だけ) */
export function openPause(session: Session): Pause | undefined {
  return session.pauses.find((p) => p.resumedAt === null);
}

/** セッション内で最後に起きた操作の時刻。新しい操作は、これより前にできない */
export function lastEventTime(session: Session): number {
  let last = session.startedAt;
  for (const p of session.pauses) {
    last = Math.max(last, p.pausedAt, p.resumedAt ?? 0);
  }
  return last;
}

/**
 * 計測の基準となる時刻。
 * - 計測中: 現在時刻
 * - 中断中: 中断を始めた時刻(中断中は時間が増えない)
 * - 終了済み: 終了時刻
 */
function referenceTime(session: Session, now: number): number {
  if (session.state === 'ended') return session.endedAt ?? now;
  if (session.state === 'paused') return openPause(session)?.pausedAt ?? now;
  return now;
}

/**
 * 経過時間(ミリ秒)。
 * BR-03: 経過時間 = (基準時刻 − 開始時刻) − 中断していた時間の合計。
 * 画面の更新のたびに、保存された時刻から計算し直す(カウントアップはしない)。
 */
export function elapsedMs(session: Session, now: number): number {
  const ref = referenceTime(session, now);
  let excluded = 0;
  for (const p of session.pauses) {
    if (p.resumedAt === null) continue; // 再開していない中断は、基準時刻が中断開始なので差し引かない
    const from = Math.max(p.pausedAt, session.startedAt);
    const to = Math.min(p.resumedAt, ref);
    if (to > from) excluded += to - from;
  }
  return Math.max(0, ref - session.startedAt - excluded);
}

/** 経過時間(秒、切り捨て) */
export function elapsedSec(session: Session, now: number): number {
  return Math.floor(elapsedMs(session, now) / 1000);
}

/** 中断回数(BR-12: 「中断」を押した回数。セッションの終了は数えない) */
export function pauseCount(session: Session): number {
  return session.pauses.length;
}

/** 新しいセッションを計測中で始める */
export function startSession(id: string, at: number): Session {
  return { id, state: 'running', startedAt: at, endedAt: null, pauses: [], memo: '' };
}

function assertNotBeforeLast(session: Session, at: number): void {
  if (at < lastEventTime(session)) {
    throw new InvalidTransitionError('操作の時刻が、直前の操作より前になっています');
  }
}

/** 中断する(計測中 → 中断中) */
export function pauseSession(session: Session, at: number, pauseId: string): Session {
  if (session.state !== 'running') throw new InvalidTransitionError('計測中ではないため、中断できません');
  assertNotBeforeLast(session, at);
  return {
    ...session,
    state: 'paused',
    pauses: [...session.pauses, { id: pauseId, pausedAt: at, resumedAt: null }],
  };
}

/** 直前のセッションから再開する(中断中 → 計測中) */
export function resumeSession(session: Session, at: number): Session {
  const open = openPause(session);
  if (session.state !== 'paused' || !open) throw new InvalidTransitionError('中断中ではないため、再開できません');
  assertNotBeforeLast(session, at);
  return {
    ...session,
    state: 'running',
    pauses: session.pauses.map((p) => (p === open ? { ...p, resumedAt: at } : p)),
  };
}

/**
 * セッションを終了する(計測中/中断中 → 終了済み)。
 * 中断中に終了した場合、終了時刻は「中断を始めた時刻」になり、中断していた時間は含まれない。
 */
export function endSession(session: Session, at: number): Session {
  if (session.state === 'ended') throw new InvalidTransitionError('すでに終了しています');
  if (session.state === 'paused') {
    const open = openPause(session);
    return { ...session, state: 'ended', endedAt: open ? open.pausedAt : at };
  }
  assertNotBeforeLast(session, at);
  return { ...session, state: 'ended', endedAt: at };
}

/**
 * 中断中のセッションを「新しいセッション」で再開する(REQ-005)。
 * 直前のセッションは、中断を始めた時刻で終了し、新しいセッションが計測中で始まる。
 */
export function resumeAsNewSession(
  session: Session,
  at: number,
  newSessionId: string,
): { ended: Session; next: Session } {
  if (session.state !== 'paused') throw new InvalidTransitionError('中断中ではないため、再開できません');
  assertNotBeforeLast(session, at);
  return { ended: endSession(session, at), next: startSession(newSessionId, at) };
}
