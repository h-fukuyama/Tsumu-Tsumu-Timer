import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useRepoQuery } from '../../data/hooks';
import type { StatsUnit } from '../../data/types';
import { BackLink, BarChart, Button, Duration, Message, PeriodNav, Segmented, SectionTitle, formatHM, usePageTitle, weekdayName } from '../../ui';
import { VIEW_OPTIONS, TaskList, TrendCards, chartBars, periodInfo, roundMin, secOf } from './shared';

/**
 * カテゴリ詳細(画面設計 S09。PoC: 09-category.html)。
 * そのカテゴリだけの日・週・月のグラフ、傾向(直近30日)、タスクの一覧、分析への入口。
 * URL: /records/category/:categoryId
 */
export default function CategoryPage() {
  const { categoryId = '' } = useParams();
  const [view, setView] = useState<StatsUnit>('week');
  const [off, setOff] = useState(0);

  const { data: stats, loading } = useRepoQuery((r) => r.getStats(view, off), [view, off]);
  const { data: trend } = useRepoQuery((r) => r.getTrend(categoryId), [categoryId]);
  const { data: tasks } = useRepoQuery((r) => r.listTasks({ categoryId }), [categoryId]);

  const category = stats?.byCategory.find((c) => c.categoryId === categoryId);
  usePageTitle(category?.name ?? 'カテゴリ詳細');

  if (stats && !category) {
    return (
      <div className="page p-rec p-category" data-screen="category">
        <div className="stack rec-head">
          <BackLink to="/records" className="rec-back">
            記録
          </BackLink>
          <Message tone="muted">カテゴリが見つかりません</Message>
        </div>
      </div>
    );
  }

  const info = stats ? periodInfo(stats) : null;
  const periodSec = stats ? stats.bars.reduce((sum, b) => sum + secOf(b, categoryId), 0) : 0;

  return (
    <div className="page p-rec p-category" data-screen="category">
      <div className="stack rec-head">
        <BackLink to="/records" className="rec-back">
          記録
        </BackLink>
        <h1 className="h1 rec-h1">{category?.name ?? (loading ? '' : 'カテゴリ詳細')}</h1>
        <Segmented
          label="集計の単位"
          options={VIEW_OPTIONS}
          value={view}
          onChange={(v) => {
            if (v === view) return;
            setView(v);
            setOff(0);
          }}
        />
        {info && (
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

      {stats && info && (
        <>
          <section aria-label="合計時間">
            <div className="label">合計</div>
            <div className="rec-total num">
              <Duration sec={roundMin(periodSec)} />
            </div>
          </section>

          <BarChart title={info.title} bars={chartBars(stats, categoryId)} view={stats.unit} resetKey={`${stats.unit}|${stats.offset}`} />
        </>
      )}

      {trend && (
        <section className="stack" aria-label="傾向">
          <SectionTitle as="div">傾向</SectionTitle>
          <TrendCards
            avgSec={trend.avgSessionSec}
            peakLabel="最も多い曜日"
            peak={trend.peakWeekday === null ? <span className="num">—</span> : weekdayName(trend.peakWeekday)}
            totalLabel="この30日の合計"
            totalSec={trend.last30Sec}
            sub={`1日あたり ${formatHM(Math.round(trend.perDaySec / 60) * 60)}`}
            subMuted
          />
          <Button variant="ghost" block to={`/records/category/${categoryId}/analysis`}>
            分析コメントを見る
          </Button>
        </section>
      )}

      {tasks && tasks.length > 0 && (
        <section className="stack" aria-label={`${category?.name ?? ''}のタスク`}>
          <SectionTitle as="div">タスク</SectionTitle>
          <TaskList tasks={tasks} variant="category" />
        </section>
      )}
    </div>
  );
}
