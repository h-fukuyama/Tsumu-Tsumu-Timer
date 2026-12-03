import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useRepo, useRepoQuery } from '../../data/hooks';
import { isRepoError } from '../../data/repository';
import type { AnalysisResult } from '../../data/types';
import { BackLink, Button, Card, Duration, Message, formatDuration, jstDay, usePageTitle } from '../../ui';
import './records.css';

type View = { k: 'loading' } | { k: 'result'; result: AnalysisResult } | { k: 'limit' } | { k: 'error' };

// 同じ日・同じカテゴリの結果は、画面を出入りしても使い回す(開くたびに、1日の上限を消費しないため)。
// 「もう一度分析する」を押したときだけ、新しく取り直す。
const cache = new Map<string, AnalysisResult>();
// 取得中の呼び出し(開発時の二重の実行で、2回数えないため)
const inflight = new Map<string, Promise<AnalysisResult>>();

/** 本文の数字を等幅にする(「直近30日」は、そのまま) */
function renderBody(text: string): ReactNode {
  return text.split(/((?<![近\d])\d+)/).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="num">
        {part}
      </span>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

/** 根拠の数字。1時間未満は「25分」、それ以上は「1:40:00」(PoC どおり) */
function Fact({ sec }: { sec: number }) {
  return (
    <span className="ana-fact num">
      {sec < 3600 ? <Duration sec={Math.round(sec / 60) * 60} /> : formatDuration(Math.round(sec / 60) * 60)}
    </span>
  );
}

/**
 * 分析(画面設計 S14。PoC: 13-analysis.html)。
 * 開くと、そのカテゴリの直近30日の集計から、コメントを出す(いまはモックの固定文)。
 * 状態: 読み込み中 / 結果 / 1日の上限 / 失敗。AI に渡すのは集計データだけ(メモは使わない)。
 * URL: /records/category/:categoryId/analysis
 */
export default function AnalysisPage() {
  usePageTitle('分析');
  const { categoryId = '' } = useParams();
  const repo = useRepo();
  const { data: categories } = useRepoQuery((r) => r.listCategories(), []);
  const category = categories?.find((c) => c.id === categoryId);

  const [view, setView] = useState<View>({ k: 'loading' });
  const seq = useRef(0);

  const run = useCallback(
    (force: boolean) => {
      const id = ++seq.current;
      const key = `${jstDay(repo.now())}|${categoryId}`;
      const hit = force ? undefined : cache.get(key);
      if (hit) {
        setView({ k: 'result', result: hit });
        return;
      }
      setView({ k: 'loading' });
      let p = force ? undefined : inflight.get(key);
      if (!p) {
        const call = repo.getAnalysis(categoryId);
        p = call;
        inflight.set(key, call);
        const clear = () => {
          if (inflight.get(key) === call) inflight.delete(key);
        };
        call.then(clear, clear);
      }
      p.then(
        (result) => {
          cache.set(key, result);
          if (seq.current === id) setView({ k: 'result', result });
        },
        (e: unknown) => {
          if (seq.current === id) setView(isRepoError(e) && e.code === 'limit' ? { k: 'limit' } : { k: 'error' });
        },
      );
    },
    [repo, categoryId],
  );

  useEffect(() => {
    run(false);
    return () => {
      seq.current++;
    };
  }, [run]);

  // 存在しないカテゴリは、カテゴリ詳細と同じ「見つかりません」にする
  if (categories && !category) {
    return (
      <div className="page p-rec p-analysis" data-screen="analysis">
        <div className="stack rec-head">
          <BackLink to="/records" className="rec-back">
            記録
          </BackLink>
          <Message tone="muted">カテゴリが見つかりません</Message>
        </div>
      </div>
    );
  }

  const busy = view.k === 'loading';
  const scope = category ? `${category.name} ・ 直近30日` : '直近30日';

  return (
    <div className="page p-rec p-analysis" data-screen="analysis">
      <header className="ana-top">
        <BackLink to={`/records/category/${categoryId}`} className="ana-back" aria-label="カテゴリ詳細へ戻る">
          {null}
        </BackLink>
        <div>
          <h1 className="h1">分析</h1>
          <p className="ana-scope muted">{scope}</p>
        </div>
      </header>

      <Card as="section" className="ana" aria-live="polite" aria-busy={busy}>
        {view.k === 'result' && (
          <div className="ana-view" key="result">
            <h2 className="h2 ana-title">{view.result.title}</h2>
            <p className="ana-body">{renderBody(view.result.body)}</p>
          </div>
        )}
        {view.k === 'loading' && (
          <div className="ana-view ana-quiet" key="loading">
            <div className="ana-dots" aria-hidden="true">
              <i style={{ ['--d' as string]: 0 }} />
              <i style={{ ['--d' as string]: 1 }} />
              <i style={{ ['--d' as string]: 2 }} />
            </div>
            <p className="muted">分析しています</p>
          </div>
        )}
        {view.k === 'limit' && (
          <div className="ana-view ana-quiet" key="limit">
            <p>
              今日の分析は、ここまでです。
              <br />
              明日、もう一度お試しください。
            </p>
          </div>
        )}
        {view.k === 'error' && (
          <div className="ana-view ana-quiet" key="error">
            <p>
              分析できませんでした。
              <br />
              しばらくしてからお試しください。
            </p>
          </div>
        )}
      </Card>

      {view.k === 'result' && (
        <ul className="ana-facts" aria-label="根拠の数字">
          <li>
            <span className="label">平日の平均</span>
            <Fact sec={view.result.facts.weekdayAvgSec} />
          </li>
          <li>
            <span className="label">土日の平均</span>
            <Fact sec={view.result.facts.weekendAvgSec} />
          </li>
          <li>
            <span className="label">1回の平均</span>
            <Fact sec={view.result.facts.avgSessionSec} />
          </li>
        </ul>
      )}

      <Button variant="ghost" block disabled={view.k === 'loading' || view.k === 'limit'} onClick={() => run(true)}>
        {view.k === 'error' ? 'もう一度' : 'もう一度分析する'}
      </Button>

      <p className="ana-note muted">集計データのみを使っています。メモは使いません。</p>
    </div>
  );
}
