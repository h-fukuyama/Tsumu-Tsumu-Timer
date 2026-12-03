import { useRef, useState, type ChangeEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { elapsedSec } from '@study-timer/core';
import { isRepoError } from '../../data/repository';
import { useNow, useRepo, useRepoQuery } from '../../data/hooks';
import type { ActiveSessionView } from '../../data/types';
import { Button, Field, IconPause, IconPlay, Sheet, StatusBadge, Ticks, formatClock, usePageTitle, useToast } from '../../ui';
import './TimerPage.css';

/**
 * 計測中 / 中断中(画面設計 S04)。
 * - 経過時間は、Repository の回(core の Session)と、いまの時刻との差で、毎回計算し直す(カウントアップしない)。
 * - 「中断」はシートで選ぶ(一時的に中断 / 今回はここまで)。「再開」は確認なしですぐ再開する。
 * - メモは常に表示し、入力のたびに保存する。数字を隠しても、計測は続く。
 * - 回(?session=)を省略すると、計測中の回、なければ最後に中断した回を開く。どちらもなければホームへ。
 */
export default function TimerPage() {
  const [params] = useSearchParams();
  const sessionParam = params.get('session') ?? undefined;
  const { data: view, loading, error } = useRepoQuery((r) => r.getActiveSession(sessionParam), [sessionParam]);
  usePageTitle(view?.state === 'paused' ? '中断中' : '計測中');

  if (view) return <TimerView key={view.id} view={view} />;
  // 回がない(終了済み・見つからない・計測中も中断中もない)ときは、ホームへ
  if (!loading && (view === null || error)) return <Navigate to="/" replace />;
  return <div className="page p-timer" data-screen="timer" aria-busy="true" />;
}

function TimerView({ view }: { view: ActiveSessionView }) {
  const repo = useRepo();
  const toast = useToast();
  const now = useNow();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [memo, setMemo] = useState(view.memo);
  const busy = useRef(false);

  const running = view.state === 'running';
  const state = view.state;
  const sec = elapsedSec(view.session, now);
  const [hh = '00', mm = '00', ss = '00'] = formatClock(sec).split(':');
  const where = `${view.categoryName} / ${view.taskTitle} ・ ${view.no}回目`;
  const finishTo = `/finish?session=${encodeURIComponent(view.id)}`;

  /** 操作を1つずつ実行する。失敗は、日本語のメッセージを通知で出す */
  const run = async (action: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await action();
    } catch (e) {
      toast(isRepoError(e) ? e.message : '操作できませんでした。もう一度お試しください');
    } finally {
      busy.current = false;
    }
  };

  const onToggle = () => {
    if (running) setSheetOpen(true);
    else void run(() => repo.resumeSession(view.id));
  };
  const onPause = () => {
    setSheetOpen(false);
    void run(() => repo.pauseSession(view.id));
  };
  const onMemo = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setMemo(e.target.value);
    // 入力のたびに保存する(再読み込みしても残る)
    void repo.setMemo(view.id, e.target.value).catch(() => undefined);
  };

  return (
    <div className="page p-timer" data-screen="timer" data-state={state} data-hidden={String(hidden)}>
      {/* 上部: カテゴリ / タスク名 と 状態 */}
      <header className="top">
        <div className="top-left">
          <Link className="back" to="/" aria-label="ホームへ戻る(計測は続きます)">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </Link>
          <h1 className="task">
            <span className="muted task-cat">{view.categoryName}</span>
            <span className="muted task-sep" aria-hidden="true">
              /
            </span>
            <b className="task-name">{view.taskTitle}</b>
            <span className="muted task-no">・{view.no}回目</span>
          </h1>
        </div>
        <StatusBadge kind={state}>
          <span className="swap swap--end" aria-hidden="true">
            <span data-for="running">計測中</span>
            <span data-for="paused">中断中</span>
          </span>
          <span className="sr-only" role="status">
            {running ? '計測中' : '中断中'}
          </span>
        </StatusBadge>
      </header>

      {/* 中央: 数字・目盛り・中断の回数 */}
      <section className="stage" aria-label="経過時間">
        <div className="readout">
          <div className="timer-xl" role="timer" aria-label="経過時間" aria-hidden={hidden || undefined}>
            <span>{hh}</span>
            <i>:</i>
            <span>{mm}</span>
            <i>:</i>
            <span>{ss}</span>
          </div>
          <div className="veil" aria-hidden="true">
            <span className="swap">
              <span data-for="running">計測中</span>
              <span data-for="paused">中断中</span>
            </span>
          </div>
        </div>

        <div className="gauge" aria-hidden="true">
          <Ticks />
          <div className="gauge-mark" />
        </div>

        <div className="meta">
          <span>中断 {view.pauseCount}回</span>
          <span className="sep" aria-hidden="true">
            ·
          </span>
          <button type="button" className="linkbtn" onClick={() => setHidden((h) => !h)}>
            {hidden ? '数字を表示' : '数字を隠す'}
          </button>
        </div>
      </section>

      {/* 下部: メモ・操作・一文 */}
      <div className="lower">
        <section className="memo">
          <Field multiline collapseError label="メモ" rows={3} maxLength={2000} placeholder="気づいたこと、ここまで進んだ範囲など" value={memo} onChange={onMemo} />
        </section>

        <div className="controls">
          <Button variant={running ? 'default' : 'primary'} size="round" className="toggle" aria-label={running ? '中断' : '再開'} onClick={onToggle}>
            <span className="swap" aria-hidden="true">
              <span data-for="running">
                <IconPause />
                中断
              </span>
              <span data-for="paused">
                <IconPlay />
                再開
              </span>
            </span>
          </Button>
          <Button variant="ghost" size="sm" to={finishTo}>
            今回はここまで
          </Button>
        </div>

        <p className="foot">
          <span className="swap swap--center" aria-hidden="true">
            <span data-for="running">画面を閉じても、時間は進みます。</span>
            <span data-for="paused">画面を閉じても、中断中のまま残ります。</span>
          </span>
          <span className="sr-only">{running ? '画面を閉じても、時間は進みます。' : '画面を閉じても、中断中のまま残ります。'}</span>
        </p>
      </div>

      {/* 中断のしかたを選ぶシート(中断を押したとき) */}
      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="中断します"
        description={<span className="p-timer-sheet-sub">{where}</span>}
      >
        <Button variant="primary" block className="p-timer-opt" data-autofocus onClick={onPause}>
          一時的に中断
          <small>{view.no}回目のまま、あとで続きから再開できます</small>
        </Button>
        <Button block className="p-timer-opt" to={finishTo}>
          今回はここまで
          <small>
            {view.no}回目を終えて記録します。続きは{view.no + 1}回目から
          </small>
        </Button>
        <Button variant="ghost" block onClick={() => setSheetOpen(false)}>
          キャンセル
        </Button>
      </Sheet>
    </div>
  );
}
