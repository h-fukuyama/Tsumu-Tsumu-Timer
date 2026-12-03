import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { isRepoError, type ResumeMode } from '../../data/repository';
import { useRepo, useRepoQuery } from '../../data/hooks';
import type { TaskView } from '../../data/types';
import { BackLink, Button, Card, IconChevron, Message, StatusBadge, TopBar, formatDuration, formatMD, usePageTitle } from '../../ui';
import './ResumePage.css';

type Dir = 'fwd' | 'back' | null;

/**
 * 再開(画面設計 S03 / S05)。
 * - 一覧(/resume): 途中のタスク。押すと、すぐに確認(/resume?task=<taskId>)へ。
 * - 確認(/resume?task=<taskId>): 中断中の回があれば「中断したところから再開」と「新しい回を始める」、なければ「新しい回を始める」だけ。
 *   押すと、すぐ計測(/timer)へ。別の「決定」ボタンは置かない。
 * 画面の状態は URL に持つので、戻る・再読み込みでも破綻しない。
 */
export default function ResumePage() {
  const [params] = useSearchParams();
  const taskId = params.get('task');

  // ステップの切替の向き(一覧→確認は進む、確認→一覧は戻る)。最初の表示では動かさない
  const [shown, setShown] = useState<{ taskId: string | null; dir: Dir }>({ taskId, dir: null });
  if (shown.taskId !== taskId) setShown({ taskId, dir: taskId ? 'fwd' : 'back' });

  const { data: tasks, loading } = useRepoQuery((r) => r.listTasks({ status: 'hold' }), []);
  // 計測中の回があるタスクは「途中」ではない(いま計測している)
  const holdTasks = (tasks ?? []).filter((t) => !t.runningSession);

  if (taskId) {
    if (loading || !tasks) return <div className="page p-resume" data-screen="resume" />;
    const task = tasks.find((t) => t.id === taskId);
    // 完了した・なくなったタスクの確認は開けない(BR-10)。一覧へ
    if (!task) return <Navigate to="/resume" replace />;
    return <ConfirmStep key={task.id} task={task} dir={shown.dir} />;
  }
  return <ListStep key="list" tasks={holdTasks} loading={loading} dir={shown.dir} />;
}

/** ステップの切替のあと、見出しにフォーカスして(読み上げのため)、先頭へ戻す */
function useStepFocus(dir: Dir) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!dir) return;
    ref.current?.focus({ preventScroll: true });
    document.getElementById('screen')?.scrollTo({ top: 0 });
  }, [dir]);
  return ref;
}

const stepClass = (dir: Dir) => `step${dir ? ` in-${dir}` : ''}`;

/* ---------- 1. 途中のタスクを選ぶ ---------- */
function ListStep({ tasks, loading, dir }: { tasks: TaskView[]; loading: boolean; dir: Dir }) {
  usePageTitle('再開');
  const navigate = useNavigate();
  const h1 = useStepFocus(dir);

  return (
    <div className="page p-resume" data-screen="resume">
      <section className={stepClass(dir)} aria-labelledby="resume-title">
        <TopBar>
          <BackLink to="/" />
        </TopBar>
        <h1 className="h1" id="resume-title" tabIndex={-1} ref={h1}>
          再開
        </h1>
        <div className="choices">
          {tasks.map((t) => (
            <button
              key={t.id}
              type="button"
              className="choice"
              onClick={() => navigate(`/resume?task=${encodeURIComponent(t.id)}`)}
            >
              <span className="body">
                <span className="h2 ellipsis">
                  {t.categoryName} / {t.title}
                </span>
                <span className="small muted">
                  合計 <span className="num">{formatDuration(t.totalSec)}</span> ・ {t.sessionCount}回 ・ 最終{' '}
                  <span className="num">{t.lastDay ? formatMD(t.lastDay) : '-'}</span>
                </span>
                {t.pausedSession && <StatusBadge kind="paused" />}
              </span>
              <IconChevron />
            </button>
          ))}
        </div>
        {!loading && tasks.length === 0 && <p className="note">途中のタスクはありません</p>}
      </section>
    </div>
  );
}

/* ---------- 2. 確認(どう始めるか) ---------- */
function ConfirmStep({ task, dir }: { task: TaskView; dir: Dir }) {
  usePageTitle('再開');
  const repo = useRepo();
  const navigate = useNavigate();
  const h1 = useStepFocus(dir);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const paused = task.pausedSession;

  const go = async (mode: ResumeMode) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const s = await repo.resumeTask(task.id, mode);
      // 戻るで、この確認(もう選べない状態)に戻らないよう置き換える
      navigate(`/timer?session=${encodeURIComponent(s.id)}`, { replace: true });
    } catch (e) {
      setError(isRepoError(e) ? e.message : '開始できませんでした');
      setBusy(false);
    }
  };

  return (
    <div className="page p-resume" data-screen="resume">
      <section className={stepClass(dir)} aria-labelledby="resume-title">
        <TopBar>
          <BackLink to="/resume" />
        </TopBar>

        <div className="head">
          <span className="label">{task.categoryName}</span>
          <h1 className="h1" id="resume-title" tabIndex={-1} ref={h1}>
            {task.title}
          </h1>
          {paused && <StatusBadge kind="paused">{paused.no}回目が中断中</StatusBadge>}
        </div>

        <Card>
          <ul className="list rows">
            <li>
              <span className="grow muted">合計時間</span>
              <span className="num val lg">{formatDuration(task.totalSec)}</span>
            </li>
            <li>
              <span className="grow muted">回数</span>
              <span className="num val">{task.sessionCount}回</span>
            </li>
            <li>
              <span className="grow muted">最終</span>
              <span className="num val">{task.lastDay ? formatMD(task.lastDay) : '-'}</span>
            </li>
          </ul>
        </Card>

        <div className="options">
          {paused && (
            <Button variant="primary" block className="opt" disabled={busy} onClick={() => void go('continue')}>
              中断したところから再開
              <small>
                {paused.no}回目を <span className="num">{formatDuration(paused.elapsedSec)}</span> から再開します
              </small>
            </Button>
          )}
          <Button variant={paused ? 'default' : 'primary'} block className="opt" disabled={busy} onClick={() => void go('new')}>
            新しい回を始める
            <small>
              {task.nextNo}回目を <span className="num">0:00:00</span> から開始します
            </small>
          </Button>
          {error && <Message>{error}</Message>}
        </div>
      </section>
    </div>
  );
}
