import { describe, expect, it } from 'vitest';
import {
  checkOccurredAt,
  clockOffset,
  correctedTime,
  formatHMS,
  isValidAdjustedSec,
  jstDay,
  taskSummary,
  trimSecForTaskAdjust,
} from '../src';

describe('短縮の検証(BR-04, BR-11)', () => {
  it('元の計測値以下の整数だけ許す', () => {
    expect(isValidAdjustedSec(3000, 3000)).toBe(true);
    expect(isValidAdjustedSec(3000, 0)).toBe(true);
    expect(isValidAdjustedSec(3000, 3001)).toBe(false);
    expect(isValidAdjustedSec(3000, -1)).toBe(false);
    expect(isValidAdjustedSec(3000, 10.5)).toBe(false);
  });

  it('タスク完了時の合計時間の短縮: 短縮秒数を求める。増やす指定は拒否', () => {
    expect(trimSecForTaskAdjust(12600, 12000)).toBe(600);
    expect(trimSecForTaskAdjust(12600, 12600)).toBe(0);
    expect(trimSecForTaskAdjust(12600, 13000)).toBeNull();
  });
});

describe('タスクの集計', () => {
  it('合計時間は、セッションの短縮後の合計からタスクの短縮秒数を引く(0未満にならない)', () => {
    const sessions = [
      { adjustedSec: 5400, pauseCount: 1 },
      { adjustedSec: 7200, pauseCount: 1 },
    ];
    expect(taskSummary(sessions, 600).totalSec).toBe(12000);
    expect(taskSummary(sessions, 999_999).totalSec).toBe(0);
  });
});

describe('時刻', () => {
  it('開始日は日本時間で数える(UTC 15:00 は翌日)', () => {
    expect(jstDay(Date.UTC(2026, 11, 1, 14, 59, 59))).toBe('2026-12-01');
    expect(jstDay(Date.UTC(2026, 11, 1, 15, 0, 0))).toBe('2026-12-02');
  });

  it('端末の時計のずれを補正する', () => {
    const offset = clockOffset(10_000, 4_000); // 端末が6秒遅れている
    expect(offset).toBe(6_000);
    expect(correctedTime(5_000, offset)).toBe(11_000);
  });

  it('操作時刻の検証: 未来すぎる・直前より前を拒否する', () => {
    expect(checkOccurredAt({ occurredAt: 1_000, receivedAt: 2_000 })).toBe('ok');
    expect(checkOccurredAt({ occurredAt: 2_000 + 60_000, receivedAt: 2_000 })).toBe('ok');
    expect(checkOccurredAt({ occurredAt: 2_000 + 60_001, receivedAt: 2_000 })).toBe('future');
    expect(checkOccurredAt({ occurredAt: 500, receivedAt: 2_000, previousAt: 1_000 })).toBe('before_previous');
  });

  it('HH:MM:SS の表示', () => {
    expect(formatHMS(0)).toBe('00:00:00');
    expect(formatHMS(15600)).toBe('04:20:00');
    expect(formatHMS(3661)).toBe('01:01:01');
    expect(formatHMS(100 * 3600)).toBe('100:00:00');
  });
});
