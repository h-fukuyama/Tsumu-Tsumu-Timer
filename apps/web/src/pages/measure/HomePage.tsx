import { useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isRepoError } from '../../data/repository';
import { useNow, useRepo, useRepoQuery } from '../../data/hooks';
import {
  Bento,
  Button,
  Card,
  Duration,
  IconChevron,
  IconPlus,
  IconRestart,
  Message,
  SectionTitle,
  StatusBadge,
  Ticks,
  formatDateJa,
  formatDuration,
  usePageTitle,
  useToast,
} from '../../ui';
import './HomePage.css';

/** 読み込み時の、上から順に少し遅れて現れる動きの順番(--i) */
const rise = (i: number): CSSProperties => ({ '--i': i }) as CSSProperties;

/**
 * 計測ホーム(画面設計 S01)。今日の合計、「新規」「再開」の入口、「中断中」の一覧、「途中のタスク」の一覧。
 * - 計測中の回があるときは、上部のバナーから計測へ戻れる。「新規」「再開」「中断中の再開」は押せない(BR-08)。
 * - 「中断中」の再開は、確認を経ずに同じ回の続きから(S04)。「今回はここまで」は S06 へ。
 * - 「途中のタスク」の行は、そのタスクの再開の確認(S05。/resume?task=)へ。
 */
export default function HomePage() {
  usePageTitle('計測ホーム');
  const repo = useRepo();
  const navigate = useNavigate();
  const toast = useToast();
  const now = useNow(30_000);
  const [busy, setBusy] = useState(false);

  const { data: running } = useRepoQuery((r) => r.getRunningSession(), []);
  const { data: today } = useRepoQuery((r) => r.getToday(), [], { refreshMs: running ? 5_000 : 30_000 });
  const { data: paused } = useRepoQuery((r) => r.listPausedSessions(), []);
  const { data: tasks } = useRepoQuery((r) => r.listTasks({ status: 'hold' }), []);
  const { data: allTasks } = useRepoQuery((r) => r.listTasks(), []);
  const { data: sync } = useRepoQuery((r) => r.getSyncState(), []);

  // 途中のタスク = 回は終えて、タスクはまだ続くもの(中断中・計測中の回があるタスクは、それぞれの場所に出す)
  const holdTasks = (tasks ?? []).filter((t) => !t.pausedSession && !t.runningSession);
  const blocked = !!running;
  // 空の状態 = 記録がまったくない(タスクが1件もない)。読み込みが終わるまでは出さない
  const empty = !!allTasks && allTasks.length === 0 && !running && !(paused && paused.length > 0);

  const guard = (e: { preventDefault: () => void }) => {
    if (!blocked) return;
    e.preventDefault();
    toast('計測中の回があります');
  };

  const resumePaused = async (sessionId: string) => {
    if (busy) return;
    if (blocked) {
      toast('計測中の回があります');
      return;
    }
    setBusy(true);
    try {
      const s = await repo.resumeSession(sessionId);
      navigate(`/timer?session=${encodeURIComponent(s.id)}`);
    } catch (e) {
      toast(isRepoError(e) ? e.message : '再開できませんでした');
      setBusy(false);
    }
  };

  return (
    <div className="page p-home" data-screen="home">
      <h1 className="sr-only">計測ホーム</h1>

      {running && (
        <Link className="card banner rise" style={rise(0)} to={`/timer?session=${encodeURIComponent(running.id)}`}>
          <StatusBadge kind="running" />
          <span className="grow ellipsis h2">
            {running.categoryName} / {running.taskTitle}
          </span>
          <span className="small muted">
            <span className="num">{running.no}</span>回目
          </span>
          <IconChevron />
        </Link>
      )}

      {/* 今日の合計 */}
      <section className="today rise" style={rise(running ? 1 : 0)} aria-label="今日の合計">
        <div className="today-head">
          <span className="date">{formatDateJa(now)}</span>
          {sync && sync.pendingCount > 0 && (
            <Link className="pending small muted" to="/sync" aria-label={`未送信 ${sync.pendingCount}件`}>
              <span aria-hidden="true">⟳</span> 未送信 <span className="num">{sync.pendingCount}</span>
            </Link>
          )}
        </div>
        <span className="small muted">今日の合計</span>
        <p className="today-total" aria-busy={!today}>
          {today ? <Duration sec={today.totalSec} /> : <span aria-hidden="true">&nbsp;</span>}
        </p>
        <Ticks />
      </section>

      {/* 入口: 新規(主操作)と再開 */}
      <Bento className="bento--home">
        <Card
          as={Link}
          to="/start"
          className={`tile tile--primary rise${blocked ? ' is-disabled' : ''}`}
          style={rise(running ? 2 : 1)}
          aria-disabled={blocked || undefined}
          onClick={guard}
        >
          <span className="tile-icon" aria-hidden="true">
            <IconPlus />
          </span>
          <span>
            <span className="tile-name">新規</span>
            <br />
            <span className="tile-desc">新しく始める</span>
          </span>
        </Card>
        <Card
          as={Link}
          to="/resume"
          tint
          className={`tile tile--tint rise${blocked ? ' is-disabled' : ''}`}
          style={rise(running ? 3 : 2)}
          aria-disabled={blocked || undefined}
          onClick={guard}
        >
          <span className="tile-icon" aria-hidden="true">
            <IconRestart />
          </span>
          <span>
            <span className="tile-name">再開</span>
            <br />
            <span className="tile-desc">続きから</span>
          </span>
        </Card>
      </Bento>

      {empty && <Message tone="muted">まだ記録がありません。<span className="nb">『新規』</span>から計測を<span className="nb">始めましょう</span></Message>}

      {/* 中断中(いまの回が一時的に止まっている) */}
      {paused && paused.length > 0 && (
        <section className="section rise" style={rise(running ? 4 : 3)} aria-labelledby="paused-title">
          <SectionTitle id="paused-title">中断中</SectionTitle>
          <ul className="list">
            {paused.map((s) => (
              <li key={s.id}>
                <div className="grow stack" style={{ gap: 2 }}>
                  <StatusBadge kind="paused" />
                  <span className="h2 ellipsis">
                    {s.categoryName} / {s.taskTitle}
                  </span>
                  <span className="small muted">
                    {s.no}回目 ・ <span className="num paused-time">{formatDuration(s.elapsedSec)}</span> <span className="nb">で中断</span>
                  </span>
                </div>
                <div className="row-actions">
                  <Button
                    size="sm"
                    className="btn--primary-quiet"
                    disabled={busy}
                    aria-disabled={blocked || undefined}
                    aria-label={`${s.categoryName} / ${s.taskTitle} ${s.no}回目を再開`}
                    onClick={() => void resumePaused(s.id)}
                  >
                    再開
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    to={`/finish?session=${encodeURIComponent(s.id)}`}
                    aria-label={`${s.categoryName} / ${s.taskTitle} ${s.no}回目を今回はここまで`}
                  >
                    今回はここまで
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 途中のタスク(回は終えて、タスクはまだ続く) */}
      {holdTasks.length > 0 && (
        <section className="section rise" style={rise(running ? 5 : 4)} aria-labelledby="hold-title">
          <SectionTitle id="hold-title">途中のタスク</SectionTitle>
          <ul className="list">
            {holdTasks.map((t) => (
              <li className="hold" key={t.id}>
                <Link className="hold-link" to={`/resume?task=${encodeURIComponent(t.id)}`}>
                  <span className="grow stack" style={{ gap: 2 }}>
                    <span className="h2 ellipsis">
                      {t.categoryName} / {t.title}
                    </span>
                    <span className="small muted">
                      合計 <span className="num">{formatDuration(t.totalSec)}</span> ・ {t.sessionCount}回
                    </span>
                  </span>
                  <IconChevron />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
