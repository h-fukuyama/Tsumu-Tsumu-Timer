import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useRepo, useRepoQuery } from '../../data/hooks';
import { isRepoError } from '../../data/repository';
import type { SessionView } from '../../data/types';
import { BackLink, Button, Card, Dialog, Message, Sheet, SectionTitle, Stepper, StatusBadge, TopBar, formatDuration, formatMDW, useToast, usePageTitle } from '../../ui';
import './records.css';

type Confirm = { kind: 'session'; session: SessionView } | { kind: 'task' };

const errorText = (e: unknown): string => (isRepoError(e) ? e.message : '保存できませんでした');

/**
 * タスク詳細(画面設計 S10。PoC: 10-task.html)。
 * タスクの概要と、回ごとの記録(新しい順)。終了した回は、時間を短くする(元の計測値まで)・削除ができる。
 * 時間を増やす操作はどこにもない。タスクの削除は、すべての回の記録も消える。
 * URL: /records/task/:taskId
 */
export default function TaskDetailPage() {
  usePageTitle('タスク詳細');
  const { taskId = '' } = useParams();
  const repo = useRepo();
  const navigate = useNavigate();
  const toast = useToast();

  // 計測中・中断中の回があるときは、時間を読み直す
  const [live, setLive] = useState(false);
  const { data, error } = useRepoQuery((r) => r.getTask(taskId), [taskId], { refreshMs: live ? 5000 : undefined });
  useEffect(() => {
    setLive(!!data?.sessions.some((s) => s.state !== 'ended'));
  }, [data]);

  // 時間を短くするシート
  const [editing, setEditing] = useState<SessionView | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState(0);
  // 削除の確認
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  // 回を削除したあと、見出しにフォーカスを移す(消えた行からフォーカスが失われないように)
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusTitle = useRef(false);
  useEffect(() => {
    if (focusTitle.current && data) {
      focusTitle.current = false;
      titleRef.current?.focus({ preventScroll: true });
    }
  }, [data]);

  if (!data) {
    return (
      <div className="page p-rec p-task" data-screen="task">
        <TopBar>
          <BackLink to="/records">戻る</BackLink>
        </TopBar>
        {error ? <Message tone="muted">{errorText(error)}</Message> : null}
      </div>
    );
  }

  const { task, sessions } = data;

  const openSheet = (s: SessionView) => {
    setEditing(s);
    setDraft(s.adjustedSec);
    setSheetOpen(true);
  };
  const apply = async () => {
    if (!editing) return;
    try {
      await repo.shortenSession(editing.id, draft);
      setSheetOpen(false);
      toast('記録しました');
    } catch (e) {
      toast(errorText(e));
    }
  };
  const ask = (c: Confirm) => {
    setConfirm(c);
    setDialogOpen(true);
  };
  const confirmed = async () => {
    const c = confirm;
    setDialogOpen(false);
    if (!c) return;
    try {
      if (c.kind === 'session') {
        focusTitle.current = true;
        await repo.deleteSession(c.session.id);
        toast('削除しました');
      } else {
        await repo.deleteTask(task.id);
        toast('削除しました');
        navigate(`/records/category/${task.categoryId}`, { replace: true });
      }
    } catch (e) {
      focusTitle.current = false;
      toast(errorText(e));
    }
  };

  const sessionLabel = editing ? `${editing.no}回目 ${formatMDW(editing.day)}` : undefined;

  return (
    <div className="page p-rec p-task" data-screen="task">
      <TopBar>
        <BackLink to={`/records/category/${task.categoryId}`}>戻る</BackLink>
      </TopBar>

      <div className="tk-head">
        <h1 className="h1 tk-title">{task.title}</h1>
        <p className="tk-meta small muted">
          <span>{task.categoryName}</span>
          <StatusBadge kind={task.status} />
        </p>
      </div>

      <Card as="section" aria-label="概要">
        <span className="label">合計</span>
        <span className="num tk-total">{formatDuration(task.totalSec)}</span>
        {task.trimSec > 0 ? (
          <span className="num small muted tk-trim" data-testid="trim-row">
            完了時の短縮 −{formatDuration(task.trimSec)}
          </span>
        ) : null}
        <div className="tk-pair">
          <div>
            <span className="label">回数</span>
            <span className="num tk-val">
              <span>{task.sessionCount}</span>
              <small>回</small>
            </span>
          </div>
          <div>
            <span className="label">中断</span>
            <span className="num tk-val">
              <span>{task.pauseCount}</span>
              <small>回</small>
            </span>
          </div>
        </div>
      </Card>

      <section className="tk-section" aria-labelledby="tk-sessions-title">
        <h2 className="section-title" id="tk-sessions-title" tabIndex={-1} ref={titleRef}>
          回ごとの記録
        </h2>
        <ul className="list tk-sessions">
          {sessions.map((s) => {
            const ended = s.state === 'ended';
            return (
              <li key={s.id}>
                <div className="tk-s-head">
                  <div className="tk-s-no">
                    <span className="label">
                      <span className="num">{s.no}</span>回目
                    </span>
                    <span className="h2">{formatMDW(s.day)}</span>
                  </div>
                  <div className="tk-s-time">
                    <span className="num">{formatDuration(ended ? s.adjustedSec : s.measuredSec)}</span>
                    {ended && s.adjustedSec < s.measuredSec ? <small className="num">計測 {formatDuration(s.measuredSec)}</small> : null}
                  </div>
                </div>
                <div className="tk-s-sub">
                  <p className="small muted">中断{s.pauseCount}回</p>
                  {!ended ? <StatusBadge kind={s.state === 'running' ? 'running' : 'paused'} /> : null}
                </div>
                {s.memo ? (
                  <div className="tk-memo-wrap">
                    <span className="label">メモ</span>
                    <p className="tk-memo">{s.memo}</p>
                  </div>
                ) : null}
                {ended ? (
                  <div className="tk-actions">
                    <Button size="sm" variant="ghost" aria-label={`${s.no}回目の時間を短くする`} onClick={() => openSheet(s)}>
                      時間を短くする
                    </Button>
                    <Button size="sm" variant="danger" aria-label={`${s.no}回目を削除`} onClick={() => ask({ kind: 'session', session: s })}>
                      削除
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {sessions.length === 0 ? (
          <p className="tk-empty">記録はありません</p>
        ) : null}
      </section>

      <button type="button" className="tk-delete" onClick={() => ask({ kind: 'task' })}>
        タスクを削除
      </button>

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="時間を短くする"
        description={sessionLabel}
        onSubmit={(e) => {
          e.preventDefault();
          if (editing && draft !== editing.adjustedSec) void apply();
        }}
      >
        <div className="stack">
          <SectionTitle as="div">現在の計測値</SectionTitle>
          {editing ? <Stepper valueSec={draft} maxSec={editing.measuredSec} onChange={setDraft} label="記録する時間" /> : null}
        </div>
        <div className="stack">
          <Button type="submit" variant="primary" block disabled={!editing || draft === editing.adjustedSec}>
            変更する
          </Button>
          <Button variant="ghost" block onClick={() => setSheetOpen(false)}>
            キャンセル
          </Button>
        </div>
      </Sheet>

      <Dialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={confirm?.kind === 'task' ? 'このタスクと、すべての回の記録を削除しますか?' : 'この回の記録を削除しますか?'}
        description="削除すると元に戻せません。"
      >
        <div className="stack">
          <Button variant="danger" block onClick={() => void confirmed()}>
            削除する
          </Button>
          <Button variant="ghost" block data-autofocus onClick={() => setDialogOpen(false)}>
            やめる
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
