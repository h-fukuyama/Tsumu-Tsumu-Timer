import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { StatBar, StatsResult, StatsUnit, TaskView } from '../../data/types';
import {
  Bento,
  Card,
  Duration,
  IconChevron,
  StatusBadge,
  WEEKDAYS,
  formatDuration,
  formatHM,
  formatMD,
  formatMDW,
  type ChartBar,
} from '../../ui';
import './records.css';

/**
 * 記録(S08)とカテゴリ詳細(S09)で共有する部品と計算。
 * 集計そのものは Repository(getStats / getTrend)が返す。ここでは、画面に出す形に並べ替えるだけ。
 */

export const VIEW_OPTIONS: readonly { value: StatsUnit; label: string }[] = [
  { value: 'day', label: '日' },
  { value: 'week', label: '週' },
  { value: 'month', label: '月' },
];

/** 表示は分単位(秒は四捨五入して、分にそろえる) */
export const roundMin = (sec: number): number => Math.round(sec / 60) * 60;
/** 「8時間40分」 */
export const hmText = (sec: number): string => formatHM(roundMin(sec));

/** 絞り込み(categoryId が null なら全カテゴリ)に合わせた、棒1本の秒 */
export const secOf = (b: StatBar, categoryId: string | null): number => (categoryId ? (b.secByCategory[categoryId] ?? 0) : b.sec);

export interface PeriodInfo {
  /** 太字のラベル(なければ省く) */
  label?: string;
  range: string;
  /** グラフの題(絞り込み前) */
  title: string;
  prevLabel: string;
  nextLabel: string;
}

/** 期間の見出しと、矢印の読み上げ */
export function periodInfo(s: StatsResult): PeriodInfo {
  if (s.unit === 'day') {
    return {
      label: s.offset === 0 ? '今日' : s.offset === -1 ? '昨日' : undefined,
      range: formatMDW(s.startDay),
      title: '時間帯別',
      prevLabel: '前の日',
      nextLabel: '次の日',
    };
  }
  const range = `${formatMD(s.startDay)}〜${formatMD(s.endDay)}`;
  if (s.unit === 'week') {
    return {
      label: s.offset === 0 ? '今週' : s.offset === -1 ? '先週' : undefined,
      range,
      title: '日別',
      prevLabel: '前の週',
      nextLabel: '次の週',
    };
  }
  return {
    label: s.offset === 0 ? '直近30日' : '30日間',
    range,
    title: '日別(30日間)',
    prevLabel: '前の30日',
    nextLabel: '次の30日',
  };
}

/** グラフの棒(分)。読み上げと読み出しの見出し、横軸の目盛りも付ける */
export function chartBars(s: StatsResult, categoryId: string | null): ChartBar[] {
  const n = s.bars.length;
  return s.bars.map((b, i) => ({
    minutes: Math.round(secOf(b, categoryId) / 60),
    text: s.unit === 'day' ? `${b.hour ?? i}時台` : formatMDW(b.day),
    xLabel:
      s.unit === 'day'
        ? i % 6 === 0
          ? `${i}時`
          : ''
        : s.unit === 'week'
          ? (WEEKDAYS[b.weekday] ?? '')
          : (n - 1 - i) % 7 === 0
            ? formatMD(b.day)
            : '',
    today: b.isToday,
  }));
}

export interface PeriodTrend {
  avgSec: number | null;
  peakLabel: string;
  peakText: string;
  totalLabel: string;
  totalSec: number;
  sub: string;
}

/** 表示中の期間(と絞り込み)の傾向 */
export function periodTrend(s: StatsResult, categoryId: string | null): PeriodTrend {
  const secs = s.bars.map((b) => secOf(b, categoryId));
  const total = secs.reduce((a, b) => a + b, 0);
  const sessions = categoryId
    ? (s.sessionCountByCategory[categoryId] ?? 0)
    : Object.values(s.sessionCountByCategory).reduce((a, b) => a + b, 0);

  let peakText = '—';
  let best = 0;
  let peakLabel: string;
  if (s.unit === 'day') {
    peakLabel = '最も多い時間帯';
    secs.forEach((v, i) => {
      if (v > best) {
        best = v;
        peakText = `${s.bars[i]?.hour ?? i}時台`;
      }
    });
  } else {
    peakLabel = '最も多い曜日';
    const sum = new Array<number>(7).fill(0);
    const cnt = new Array<number>(7).fill(0);
    s.bars.forEach((b, i) => {
      sum[b.weekday] = (sum[b.weekday] ?? 0) + (secs[i] ?? 0);
      cnt[b.weekday] = (cnt[b.weekday] ?? 0) + 1;
    });
    for (const w of [1, 2, 3, 4, 5, 6, 0]) {
      const a = (sum[w] ?? 0) / (cnt[w] || 1);
      if (a > best) {
        best = a;
        peakText = `${WEEKDAYS[w]}曜日`;
      }
    }
  }

  const totalLabel =
    s.unit === 'day'
      ? s.offset === 0
        ? '今日の合計'
        : 'この日の合計'
      : s.unit === 'week'
        ? s.offset === 0
          ? '今週の合計'
          : s.offset === -1
            ? '先週の合計'
            : 'この週の合計'
        : 'この30日の合計';

  return {
    avgSec: sessions > 0 ? total / sessions : null,
    peakLabel,
    peakText,
    totalLabel,
    totalSec: total,
    sub: s.unit === 'day' ? `${sessions}回` : `1日あたり ${hmText(total / s.bars.length)}`,
  };
}

/** 傾向の3枚(1回の平均・最も多い曜日・合計) */
export function TrendCards({
  avgSec,
  peakLabel,
  peak,
  totalLabel,
  totalSec,
  sub,
  subMuted,
}: {
  avgSec: number | null;
  peakLabel: string;
  peak: ReactNode;
  totalLabel: string;
  totalSec: number;
  sub: string;
  subMuted?: boolean;
}) {
  return (
    <Bento>
      <Card>
        <div className="label">1回の平均</div>
        <div className="rec-tv">{avgSec === null ? <span className="num">—</span> : <Duration sec={roundMin(avgSec)} />}</div>
      </Card>
      <Card>
        <div className="label">{peakLabel}</div>
        <div className="rec-tv">{peak}</div>
      </Card>
      <Card tint className="span-2">
        <div className="cluster between rec-total-row">
          <div>
            <div className="label rec-total-label">{totalLabel}</div>
            <div className="rec-tv">
              <Duration sec={roundMin(totalSec)} />
            </div>
          </div>
          <div className={`rec-tv-sub${subMuted ? ' muted' : ''}`}>{sub}</div>
        </div>
      </Card>
    </Bento>
  );
}

/** タスクの一覧(行全体がタスク詳細へのリンク)。records=「カテゴリ / タスク名」+ 状態、category=タスク名 + 状態・回数 */
export function TaskList({ tasks, variant }: { tasks: TaskView[]; variant: 'records' | 'category' }) {
  return (
    <Card className="rec-tasks">
      <ul className="list">
        {tasks.map((t) => (
          <li key={t.id}>
            <Link className={`rec-trow rec-trow--${variant}`} to={`/records/task/${t.id}`}>
              <div className="grow">
                {variant === 'records' ? (
                  <>
                    <div className="rec-tname ellipsis">
                      <span className="muted">{t.categoryName} / </span>
                      <b>{t.title}</b>
                    </div>
                    <StatusBadge kind={t.status} />
                  </>
                ) : (
                  <>
                    <div className="rec-tname ellipsis">{t.title}</div>
                    <div className="rec-tmeta">
                      <StatusBadge kind={t.status} />
                      <span className="small muted">{t.sessionCount}回</span>
                    </div>
                  </>
                )}
              </div>
              <span className="rec-ttime num">{formatDuration(t.totalSec)}</span>
              <IconChevron className="rec-go" />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
