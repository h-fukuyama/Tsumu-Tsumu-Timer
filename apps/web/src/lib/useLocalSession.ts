import { useCallback, useEffect, useState } from 'react';
import {
  elapsedSec,
  endSession,
  pauseCount,
  pauseSession,
  resumeSession,
  startSession,
  type Session,
} from '@study-timer/core';
import { nowCorrected } from './clock';

/**
 * 端末内だけで動く計測の試作(サーバーとの同期は未実装)。
 * REQ-003: 経過時間は保存した時刻から計算し直す。アプリを閉じて開き直しても、時間がずれない。
 * 計測中のセッションは localStorage に保存して、再読み込み後に復元する。
 * TODO: IndexedDB への移行、未送信キューへの記録、サーバーとの同期(構成図 6.2)。
 */
const KEY = 'study-timer/active-session';

function load(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

function save(session: Session | null): void {
  try {
    if (session) localStorage.setItem(KEY, JSON.stringify(session));
    else localStorage.removeItem(KEY);
  } catch {
    // 保存できなくても、画面上の計測は続ける
  }
}

export interface FinishedSummary {
  seconds: number;
  pauses: number;
}

export function useLocalSession() {
  const [session, setSession] = useState<Session | null>(load);
  const [now, setNow] = useState(nowCorrected);
  const [finished, setFinished] = useState<FinishedSummary | null>(null);

  // 画面の更新だけを250msごとに行う。時間そのものは、ここでは加算しない
  useEffect(() => {
    if (!session || session.state !== 'running') return;
    const timer = setInterval(() => setNow(nowCorrected()), 250);
    return () => clearInterval(timer);
  }, [session]);

  // 画面に戻ったときに、すぐ現在の時刻から計算し直す
  useEffect(() => {
    const onVisible = () => setNow(nowCorrected());
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const update = useCallback((next: Session | null) => {
    save(next);
    setSession(next);
    setNow(nowCorrected());
  }, []);

  const start = useCallback(() => {
    setFinished(null);
    update(startSession(crypto.randomUUID(), nowCorrected()));
  }, [update]);

  const pause = useCallback(() => {
    if (session) update(pauseSession(session, nowCorrected(), crypto.randomUUID()));
  }, [session, update]);

  const resume = useCallback(() => {
    if (session) update(resumeSession(session, nowCorrected()));
  }, [session, update]);

  const end = useCallback(() => {
    if (!session) return;
    const ended = endSession(session, nowCorrected());
    setFinished({ seconds: elapsedSec(ended, 0), pauses: pauseCount(ended) });
    update(null);
  }, [session, update]);

  return {
    session,
    seconds: session ? elapsedSec(session, now) : 0,
    pauses: session ? pauseCount(session) : 0,
    finished,
    start,
    pause,
    resume,
    end,
  };
}
