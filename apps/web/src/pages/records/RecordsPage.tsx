import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useRepoQuery } from '../../data/hooks';
import type { StatsUnit } from '../../data/types';
import { BarChart, Card, Chip, Duration, PeriodNav, Segmented, SectionTitle, usePageTitle } from '../../ui';
import { VIEW_OPTIONS, TaskList, TrendCards, chartBars, hmText, periodInfo, periodTrend, roundMin } from './shared';

/**
 * 記録(画面設計 S08。PoC: 04-records.html)。
 * 日・週・月のグラフ、期間の移動、カテゴリの絞り込み、傾向、タスクの一覧。
 * 集計は Repository の getStats が返す。表示中の期間・単位・絞り込みは、この画面の状態(再読み込みで週に戻る)。
 */
export default function RecordsPage() {
  usePageTitle('記録');
  const [view, setView] = useState<StatsUnit>('week');
  const [off, setOff] = useState(0);
  /** null=すべて */
  const [cat, setCat] = useState<string | null>(null);

  const { data: stats } = useRepoQuery((r) => r.getStats(view, off), [view, off]);
  const { data: tasks } = useRepoQuery((r) => r.listTasks(), []);

  // 記録(タスク)が1件もない: 画面設計 5. の空の案内だけを出す
  const empty = tasks !== undefined && tasks.length === 0;
  const info = stats ? periodInfo(stats) : null;
  const catName = stats && cat ? stats.byCategory.find((c) => c.categoryId === cat)?.name : undefined;
  // 絞り込みのカテゴリがなくなったら、すべてに戻す
  const catId = stats && cat && !catName ? null : cat;
  const trend = stats ? periodTrend(stats, catId) : null;
  // カテゴリごとにまとめる(カテゴリの並びは集計と同じ。同じカテゴリの中は、Repository の順)
  const rank = (id: string) => stats?.byCategory.findIndex((c) => c.categoryId === id) ?? 0;
  const shown = (tasks ?? []).filter((t) => !catId || t.categoryId === catId).sort((a, b) => rank(a.categoryId) - rank(b.categoryId));

  return (
    <div className="page p-rec p-records" data-screen="records">
      <div className="stack rec-head">
        <h1 className="h1">記録</h1>
        {!empty && (
          <Segmented
            variant="box"
            label="集計の単位"
            options={VIEW_OPTIONS}
            value={view}
            onChange={(v) => {
              if (v === view) return;
              setView(v);
              setOff(0);
            }}
          />
        )}
        {!empty && info && (
          <PeriodNav
            label={info.label}
            range={info.range}
            prevLabel={info.prevLabel}
            nextLabel={info.nextLabel}
            nextDisabled={off === 0}
            onPrev={() => setOff((o) => o - 1)}
            onNext={() => setOff((o) => Math.min(0, o + 1))}
          />
        )}
      </div>

      {empty && (
        <Card as="section" aria-label="記録なし">
          <p className="rec-empty">
            まだ記録がありません。
            <wbr />
            <span className="nobr">『新規』から計測を始めましょう</span>
          </p>
        </Card>
      )}

      {!empty && stats && info && trend && (
        <>
          <Card as="section" aria-label="合計時間">
            <div className="label">合計</div>
            <div className="rec-total num">
              <Duration sec={roundMin(stats.totalSec)} />
            </div>
            <div className="rec-ratio" aria-hidden="true">
              {stats.byCategory.map((c, i) => (
                <i key={c.categoryId} data-i={i} style={{ width: stats.totalSec ? `${(c.sec / stats.totalSec) * 100}%` : '0%' }} />
              ))}
            </div>
            <ul className="rec-legend">
              {stats.byCategory.map((c, i) => (
                <li key={c.categoryId}>
                  <Link className="rec-legend__link" to={`/records/category/${c.categoryId}`}>
                    <i className="rec-sw" data-i={i} aria-hidden="true" />
                    <span className="rec-legend__name ellipsis">{c.name}</span>
                  </Link>
                  <span className="num">{hmText(c.sec)}</span>
                </li>
              ))}
            </ul>
          </Card>

          <div className="stack">
            <div className="rec-chips" role="group" aria-label="分類の絞り込み">
              <Chip pressed={catId === null} onClick={() => setCat(null)}>
                すべて
              </Chip>
              {stats.byCategory.map((c) => (
                <Chip key={c.categoryId} pressed={catId === c.categoryId} onClick={() => setCat(c.categoryId)}>
                  {c.name}
                </Chip>
              ))}
            </div>
            <BarChart
              title={`${info.title}${catId && catName ? `(${catName})` : ''}`}
              bars={chartBars(stats, catId)}
              view={stats.unit}
              resetKey={`${stats.unit}|${stats.offset}`}
            />
          </div>

          <section className="stack" aria-label="傾向">
            <SectionTitle as="div">傾向</SectionTitle>
            <TrendCards
              avgSec={trend.avgSec}
              peakLabel={trend.peakLabel}
              peak={trend.peakText}
              totalLabel={trend.totalLabel}
              totalSec={trend.totalSec}
              sub={trend.sub}
            />
          </section>
        </>
      )}

      {tasks && shown.length > 0 && (
        <section className="stack" aria-label="タスク">
          <SectionTitle as="div">タスク</SectionTitle>
          <TaskList tasks={shown} variant="records" />
          <p className="note muted rec-note">タスクの時間は、これまでの累計です。</p>
        </section>
      )}
    </div>
  );
}
