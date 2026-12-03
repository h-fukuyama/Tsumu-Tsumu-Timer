import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { isRepoError } from '../../data/repository';
import { useRepo, useRepoQuery } from '../../data/hooks';
import type { FinishPreview, FinishResult } from '../../data/types';
import { BackLink, Button, Card, IconBack, Message, SectionTitle, Stamp, Stepper, TopBar, formatDuration, usePageTitle } from '../../ui';
import './FinishPage.css';

/**
 * 今回はここまで(画面設計 S06)→ タスクの完了(S07)→ 確定後。
 * 同じ画面の中で、4つの場面を切り替える。場面は、この画面の中の状態(URL は /finish?session=<回のID> のまま)。
 *   'one'  今回はここまで(今回の時間を短くできる。「完了にする」「途中のままにする」)
 *   'two'  タスクの完了(合計時間を短くできる。「完了を確定する」)
 *   'done' 完了を確定したあと(記録しました)
 *   'hold' 途中のままにしたあと(保存しました)
 * - 開くと beginFinish で、その時刻で今回の時間が止まる(確認中に時間が増えない)。
 *   確定する前に離れる(計測へ・ブラウザの戻る・タブ)と cancelFinish で取り消し、何も保存されない。
 * - 再読み込みすると、確定前なら最初から、確定後ならホームに戻る(二重に保存しない)。
 * - 短縮の規則(元の時間より長くできない)は、Stepper と repo.confirmFinish が守る。
 */
type Scene = 'one' | 'two' | 'done' | 'hold';

export default function FinishPage() {
  const [params] = useSearchParams();
  const sessionParam = params.get('session');
  // ?session= を省略したときは、計測中の回、なければ最後に中断した回
  const { data: active, loading } = useRepoQuery((r) => r.getActiveSession(sessionParam ?? undefined), [sessionParam], { enabled: !sessionParam });
  const sessionId = sessionParam ?? active?.id ?? null;

  if (sessionId) return <FinishFlow sessionId={sessionId} />;
  if (!sessionParam && loading) return <div className="page p-finish" data-screen="finish" aria-busy="true" />;
  return <Navigate to="/" replace />;
}

function FinishFlow({ sessionId }: { sessionId: string }) {
  const repo = useRepo();
  const navigate = useNavigate();
  const [preview, setPreview] = useState<FinishPreview | null>(null);
  const [scene, setScene] = useState<Scene>('one');
  const [dir, setDir] = useState<'fwd' | 'back' | null>(null);
  const [adjusted, setAdjusted] = useState<number | null>(null); // 今回の記録する時間。null=短縮していない
  const [taskTotal, setTaskTotal] = useState<number | null>(null); // 記録する合計時間。null=短縮していない
  const [result, setResult] = useState<FinishResult | null>(null);
  const [error, setError] = useState('');
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const confirmed = useRef(false);
  const busy = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // 開いたら、その時刻で時間を止める。確定前に離れたら、取り消す
  useEffect(() => {
    let cancelled = false;
    confirmed.current = false;
    repo.beginFinish(sessionId).then(
      (p) => {
        if (!cancelled) setPreview(p);
      },
      () => {
        // すでに終了している・見つからない: ホームへ
        if (!cancelled) navigateRef.current('/', { replace: true });
      },
    );
    return () => {
      cancelled = true;
      if (!confirmed.current) void repo.cancelFinish(sessionId).catch(() => undefined);
    };
  }, [repo, sessionId]);

  // 場面が変わったら、見出しにフォーカスして、先頭へ(最初の表示では動かさない)
  useEffect(() => {
    if (!dir) return;
    document.getElementById('screen')?.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, [scene, dir]);

  usePageTitle(scene === 'two' ? 'タスクの完了' : scene === 'done' ? '記録しました' : scene === 'hold' ? '保存しました' : '今回はここまで');

  if (!preview) return <div className="page p-finish" data-screen="finish" aria-busy="true" />;

  const where = `${preview.task.categoryName} / ${preview.task.title}`;
  const sessionSec = Math.min(adjusted ?? preview.measuredSec, preview.measuredSec);
  const totalMax = preview.previousSec + sessionSec;
  const totalSec = Math.min(taskTotal ?? totalMax, totalMax);
  const go = (next: Scene, d: 'fwd' | 'back') => {
    setError('');
    setDir(d);
    setScene(next);
  };

  /** 確定する。完了(done)は合計時間も渡す(短くしていなければ省略) */
  const confirm = async (outcome: 'hold' | 'done') => {
    if (busy.current) return;
    busy.current = true;
    setError('');
    try {
      const r = await repo.confirmFinish({
        sessionId,
        adjustedSec: sessionSec,
        outcome,
        taskTotalSec: outcome === 'done' && totalSec < totalMax ? totalSec : undefined,
      });
      confirmed.current = true;
      setResult(r);
      go(outcome, 'fwd');
    } catch (e) {
      setError(isRepoError(e) ? e.message : '保存できませんでした。もう一度お試しください');
    } finally {
      busy.current = false;
    }
  };

  const anim = dir ? ` in-${dir}` : '';
  const heading = (id: string, text: string) => (
    <h1 className="h1" id={id} tabIndex={-1} ref={headingRef}>
      {text}
    </h1>
  );

  return (
    <div className="page p-finish" data-screen="finish">
      {/* ===== S06 今回はここまで ===== */}
      {scene === 'one' && (
        <section className={`step${anim}`} key="one" aria-labelledby="t1">
          <TopBar side={<span aria-label="ステップ 1、全2">1 / 2</span>}>
            <BackLink to={`/timer?session=${encodeURIComponent(sessionId)}`}>計測へ</BackLink>
          </TopBar>

          <div className="head">
            {heading('t1', '今回はここまで')}
            <p className="small muted">
              {where} ・ {preview.no}回目
            </p>
          </div>

          <Card>
            <div className="pair">
              <div>
                <span className="label">今回の時間</span>
                <span className="num big">{formatDuration(preview.measuredSec)}</span>
              </div>
              <div>
                <span className="label">中断</span>
                <span className="num big">
                  {preview.pauseCount}
                  <small>回</small>
                </span>
              </div>
            </div>
            <p className="small muted foot">中断中の時間は含みません</p>
          </Card>

          <div className="stack">
            <SectionTitle as="div">記録する時間(短くできます)</SectionTitle>
            <Stepper
              valueSec={sessionSec}
              maxSec={preview.measuredSec}
              label="記録する時間"
              onChange={setAdjusted}
            />
          </div>

          <div className="stack">
            <SectionTitle as="div">このタスクをどうしますか?</SectionTitle>
            <div className="actions">
              <Button variant="primary" block onClick={() => go('two', 'fwd')}>
                完了にする
              </Button>
              <Button variant="ghost" block onClick={() => void confirm('hold')}>
                途中のままにする
              </Button>
            </div>
            {error && <Message>{error}</Message>}
          </div>
        </section>
      )}

      {/* ===== S07 タスクの完了 ===== */}
      {scene === 'two' && (
        <section className={`step${anim}`} key="two" aria-labelledby="t2">
          <TopBar side={<span aria-label="ステップ 2、全2">2 / 2</span>}>
            <button type="button" className="ui-back" onClick={() => go('one', 'back')}>
              <IconBack />
              戻る
            </button>
          </TopBar>

          <div className="head">
            {heading('t2', 'タスクの完了')}
            <p className="small muted">{where}</p>
          </div>

          <Card>
            <ul className="list rows">
              <li>
                <span className="grow muted">回数</span>
                <span className="num val">{preview.previousSessionCount + 1}回</span>
              </li>
              <li>
                <span className="grow muted">合計時間</span>
                <span>
                  <span className="num val lg">{formatDuration(totalMax)}</span>
                  {preview.previousSec > 0 && (
                    <small className="sub num">
                      前回 {formatDuration(preview.previousSec)} + 今回 {formatDuration(sessionSec)}
                    </small>
                  )}
                </span>
              </li>
              <li>
                <span className="grow muted">中断</span>
                <span className="num val">{preview.previousPauseCount + preview.pauseCount}回</span>
              </li>
            </ul>
          </Card>

          <div className="stack">
            <SectionTitle as="div">記録する合計時間(短くできます)</SectionTitle>
            <Stepper valueSec={totalSec} maxSec={totalMax} label="記録する合計時間" note="元の合計より長くはできません" onChange={setTaskTotal} />
          </div>

          <div className="spacer" />

          <div className="stack">
            <Button variant="primary" block onClick={() => void confirm('done')}>
              完了を確定する
            </Button>
            {error && <Message>{error}</Message>}
            <p className="note center">完了すると、続きは始められません</p>
          </div>
        </section>
      )}

      {/* ===== 確定後(完了) ===== */}
      {scene === 'done' && result && (
        <section className={`step${anim}`} key="done" aria-labelledby="t3">
          <div className="done-head">
            <div className="head">
              {heading('t3', '記録しました')}
              <p className="small muted">{where}</p>
            </div>
            <Stamp>完了</Stamp>
          </div>

          <Card>
            <ul className="list rows">
              <li>
                <span className="grow muted">回数</span>
                <span className="num val">{result.task.sessionCount}回</span>
              </li>
              <li>
                <span className="grow muted">合計時間</span>
                <span>
                  <span className="num val lg">{formatDuration(result.taskTotalSec)}</span>
                  {result.taskTotalSec < result.taskMeasuredTotalSec && <small className="sub num">計測 {formatDuration(result.taskMeasuredTotalSec)} から短縮</small>}
                </span>
              </li>
              <li>
                <span className="grow muted">中断</span>
                <span className="num val">{result.task.pauseCount}回</span>
              </li>
            </ul>
          </Card>

          <div className="spacer" />
          <Button variant="primary" block to="/">
            ホームへ
          </Button>
        </section>
      )}

      {/* ===== 確定後(途中のまま) ===== */}
      {scene === 'hold' && result && (
        <section className={`step${anim}`} key="hold" aria-labelledby="t4">
          <div className="head hold-head">
            {heading('t4', '保存しました')}
            <p className="small muted">
              {where} ・ {result.no}回目
            </p>
          </div>

          <Card>
            <ul className="list rows">
              <li>
                <span className="grow muted">今回の記録</span>
                <span className="num val lg">{formatDuration(result.adjustedSec)}</span>
              </li>
              <li>
                <span className="grow muted">タスク</span>
                <span className="val">途中</span>
              </li>
            </ul>
          </Card>
          <p className="small muted">続きは、ホームの「再開」から、次の回として始められます。</p>

          <div className="spacer" />
          <Button variant="ghost" block to="/">
            ホームへ
          </Button>
        </section>
      )}
    </div>
  );
}
