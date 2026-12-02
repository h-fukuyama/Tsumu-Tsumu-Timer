import { describe, expect, it } from 'vitest';
import {
  InvalidTransitionError,
  elapsedSec,
  endSession,
  pauseCount,
  pauseSession,
  resumeAsNewSession,
  resumeSession,
  startSession,
  taskSummary,
} from '../src';

const M = 60_000;
const H = 60 * M;

describe('タイマー計測(要件定義書 5.4 の利用シナリオ)', () => {
  it('シナリオ1: 1回で読み切る。中断2回、合計4時間20分', () => {
    let s = startSession('s1', 0);
    s = pauseSession(s, 2 * H, 'p1'); // 2:00 で中断
    s = resumeSession(s, 2 * H + 15 * M); // 15分休んで再開(直前のセッションから)
    s = pauseSession(s, 3 * H + 45 * M, 'p2');
    s = resumeSession(s, 4 * H); // 15分休んで再開
    s = endSession(s, 4 * H + 50 * M);

    expect(elapsedSec(s, 999 * H)).toBe(4 * 3600 + 20 * 60); // 終了後は現在時刻に依存しない
    expect(pauseCount(s)).toBe(2);
    expect(s.state).toBe('ended');
  });

  it('シナリオ2: 2日に分けて読み切る。セッション2回、合計3時間30分、中断2回', () => {
    // 1日目: 中断1回(再開)、1:30 でセッションを終了
    let d1 = startSession('s1', 0);
    d1 = pauseSession(d1, 1 * H, 'p1');
    d1 = resumeSession(d1, 1 * H + 20 * M);
    d1 = endSession(d1, 1 * H + 50 * M);
    expect(elapsedSec(d1, 0)).toBe(90 * 60);

    // 2日目: 新しいセッション。中断1回(再開)、2:00 で終了
    let d2 = startSession('s2', 24 * H);
    d2 = pauseSession(d2, 25 * H, 'p2');
    d2 = resumeSession(d2, 25 * H + 10 * M);
    d2 = endSession(d2, 26 * H + 10 * M);
    expect(elapsedSec(d2, 0)).toBe(120 * 60);

    const summary = taskSummary([
      { adjustedSec: elapsedSec(d1, 0), pauseCount: pauseCount(d1) },
      { adjustedSec: elapsedSec(d2, 0), pauseCount: pauseCount(d2) },
    ]);
    expect(summary).toEqual({ sessionCount: 2, pauseCount: 2, totalSec: 3 * 3600 + 30 * 60 });
  });
});

describe('経過時間の計算(BR-03)', () => {
  it('計測中は現在時刻との差で計算する(アプリを閉じていても時間がずれない)', () => {
    const s = startSession('s', 1_000);
    expect(elapsedSec(s, 1_000 + 10 * M)).toBe(600);
  });

  it('中断中は時間が増えない', () => {
    let s = startSession('s', 0);
    s = pauseSession(s, 30 * M, 'p');
    expect(elapsedSec(s, 30 * M)).toBe(1800);
    expect(elapsedSec(s, 10 * H)).toBe(1800);
  });

  it('再開後は、中断していた時間を除いて進む', () => {
    let s = startSession('s', 0);
    s = pauseSession(s, 30 * M, 'p');
    s = resumeSession(s, 50 * M); // 20分中断
    expect(elapsedSec(s, 60 * M)).toBe(40 * 60); // 60分 − 20分
  });

  it('中断中にセッションを終了すると、中断を始めた時刻で終了する(中断の時間は含まない)', () => {
    let s = startSession('s', 0);
    s = pauseSession(s, 1 * H, 'p');
    s = endSession(s, 5 * H);
    expect(s.endedAt).toBe(1 * H);
    expect(elapsedSec(s, 99 * H)).toBe(3600);
    expect(pauseCount(s)).toBe(1); // 中断は1回と数える
  });
});

describe('再開時に新しいセッションで始める(REQ-005)', () => {
  it('直前のセッションは中断した時刻で終了し、新しいセッションが計測中で始まる', () => {
    let s = startSession('s1', 0);
    s = pauseSession(s, 1 * H, 'p1');
    const { ended, next } = resumeAsNewSession(s, 24 * H, 's2');

    expect(ended.state).toBe('ended');
    expect(elapsedSec(ended, 0)).toBe(3600);
    expect(pauseCount(ended)).toBe(1); // BR-12: 新しいセッションへ分けた場合も中断として数える
    expect(next.state).toBe('running');
    expect(next.startedAt).toBe(24 * H);
  });
});

describe('不正な操作', () => {
  it('中断中でないセッションは再開できない', () => {
    const s = startSession('s', 0);
    expect(() => resumeSession(s, 1)).toThrow(InvalidTransitionError);
  });

  it('計測中でないセッションは中断できない', () => {
    let s = startSession('s', 0);
    s = pauseSession(s, 10, 'p');
    expect(() => pauseSession(s, 20, 'p2')).toThrow(InvalidTransitionError);
  });

  it('終了済みのセッションは終了できない', () => {
    const s = endSession(startSession('s', 0), 10);
    expect(() => endSession(s, 20)).toThrow(InvalidTransitionError);
  });

  it('直前の操作より前の時刻では操作できない', () => {
    let s = startSession('s', 1000);
    s = pauseSession(s, 2000, 'p');
    expect(() => resumeSession(s, 1500)).toThrow(InvalidTransitionError);
  });
});
