import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRepo, useRepoQuery } from '../../data/hooks';
import { TASK_TITLE_MAX, isRepoError } from '../../data/repository';
import type { ConflictReason, SyncConflict } from '../../data/types';
import { BackLink, Button, Card, Field, IconCheck, Sheet, StatusBadge, TopBar, formatDuration, formatMD, usePageTitle, useToast } from '../../ui';
import './SyncPage.css';

const REASON: Record<ConflictReason, string> = {
  other_device_running: '別の端末で計測中です',
  duplicate_task: '同じ名前のタスクがあります',
};

const LEAVE_MS = 240;
interface Leaving {
  c: SyncConflict;
  index: number;
}

const messageOf = (e: unknown) => (isRepoError(e) ? e.message : 'うまくいきませんでした');

/**
 * 同期できない記録(画面設計 S15)。
 * 競合の一覧 / 空(すべて解決)/ 未送信のみ、の3つの状態。端末内の記録は、解決するまで消さない。
 */
export default function SyncPage() {
  usePageTitle('同期できない記録');
  const repo = useRepo();
  const toast = useToast();
  const sync = useRepoQuery((r) => r.getSyncState(), []);
  const conflicts = sync.data?.conflicts;
  const pendingCount = sync.data?.pendingCount ?? 0;

  // 解決した記録は、240ms かけて薄くしてから消す(読み直しで消えた記録を、その間だけ残す)
  const [prev, setPrev] = useState(conflicts);
  const [leaving, setLeaving] = useState<Leaving[]>([]);
  if (conflicts !== prev) {
    if (conflicts && prev) {
      const gone = prev.flatMap((c, index) => (conflicts.some((n) => n.id === c.id) ? [] : [{ c, index }]));
      if (gone.length) setLeaving((l) => [...l, ...gone]);
    }
    setPrev(conflicts);
  }
  useEffect(() => {
    if (!leaving.length) return;
    const t = setTimeout(() => setLeaving([]), LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  const cards: { c: SyncConflict; leaving: boolean }[] = (conflicts ?? []).map((c) => ({ c, leaving: false }));
  for (const l of [...leaving].sort((a, b) => a.index - b.index)) cards.splice(Math.min(l.index, cards.length), 0, { c: l.c, leaving: true });

  const titleRef = useRef<HTMLHeadingElement>(null);

  // ---------- 別の名前で保存(シート) ----------
  const [target, setTarget] = useState<SyncConflict | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const selectOnFocus = useRef(false);

  const openRename = (c: SyncConflict) => {
    setTarget(c);
    setName(c.title);
    setError('');
    selectOnFocus.current = true;
    setOpen(true);
  };
  const submitRename = async (e: FormEvent) => {
    e.preventDefault();
    if (!target || busy) return;
    if (!name.trim()) {
      setError('名前を入力してください');
      return;
    }
    setBusy(true);
    try {
      await repo.renameConflict(target.id, name);
      setOpen(false);
      toast('保存しました');
      setTimeout(() => titleRef.current?.focus({ preventScroll: true }), LEAVE_MS + 20);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  // ---------- 後で確認する(押し直すと戻る) ----------
  const toggleLater = async (c: SyncConflict) => {
    try {
      await repo.deferConflict(c.id, !c.deferred);
    } catch (err) {
      toast(messageOf(err));
    }
  };

  const live = cards.filter((x) => !x.leaving);
  const active = live.filter((x) => !x.c.deferred).length;
  const showPending = live.length === 0 && pendingCount > 0 && leaving.length === 0;

  return (
    <div className="page p-sync" data-screen="sync">
      <TopBar>
        <BackLink to="/" />
      </TopBar>

      {sync.data && showPending && (
        // ===== 未送信のみ =====
        <section className="view" aria-labelledby="sync-t2">
          <div className="quiet">
            <span className="pulse" aria-hidden="true" />
            <h1 className="h1 num count" id="sync-t2" tabIndex={-1} ref={titleRef}>
              未送信 {pendingCount}件
            </h1>
            <p className="small muted">通信が戻ると自動で送ります</p>
          </div>
        </section>
      )}

      {sync.data && !showPending && (
        // ===== 競合の一覧 / 空の状態 =====
        <section className="view" aria-labelledby="sync-t1">
          <div className="head">
            <h1 className="h1" id="sync-t1" tabIndex={-1} ref={titleRef}>
              同期できない記録
            </h1>
            {live.length > 0 && <p className="small muted">端末内の記録は消えません</p>}
          </div>

          <div className="items">
            {cards.map(({ c, leaving: out }) => (
              <Card as="article" key={c.id} className={['item', out && 'is-leaving', c.deferred && 'is-later'].filter(Boolean).join(' ')}>
                <div className="item-top">
                  <h2 className="h2 ellipsis">
                    {c.categoryName} / {c.title}
                  </h2>
                  {c.deferred && <StatusBadge kind="hold">あとで</StatusBadge>}
                </div>
                <p className="small muted item-meta">
                  {formatMD(c.day)} の計測 ・ <span className="num">{formatDuration(c.durationSec)}</span>
                </p>
                <p className="small reason">
                  <span className="muted">理由</span>　{REASON[c.reason]}
                </p>
                <div className="actions">
                  <Button size="sm" disabled={out} onClick={() => openRename(c)}>
                    別の名前で保存<span className="sr-only">({c.title})</span>
                  </Button>
                  <Button size="sm" variant="ghost" disabled={out} aria-pressed={c.deferred} onClick={() => void toggleLater(c)}>
                    後で確認する<span className="sr-only">({c.title})</span>
                  </Button>
                </div>
              </Card>
            ))}
          </div>

          {active === 0 && (
            <div className={live.length === 0 ? 'empty is-alone' : 'empty'} role="status">
              <div className="empty-msg">
                <span className="empty-icon" aria-hidden="true">
                  <IconCheck />
                </span>
                <p className="h2">同期できない記録はありません</p>
              </div>
              <Button variant="primary" block to="/">
                ホームへ
              </Button>
            </div>
          )}
        </section>
      )}

      {/* 別の名前で保存 */}
      <Sheet open={open} onClose={() => setOpen(false)} title="別の名前で保存" onSubmit={(e) => void submitRename(e)}>
        <Field
          label="タスク名"
          name="name"
          value={name}
          maxLength={TASK_TITLE_MAX}
          autoComplete="off"
          error={error}
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
          onFocus={(ev) => {
            if (selectOnFocus.current) {
              selectOnFocus.current = false;
              ev.currentTarget.select();
            }
          }}
        />
        <Button type="submit" variant="primary" block disabled={busy}>
          保存する
        </Button>
        <Button variant="ghost" block onClick={() => setOpen(false)}>
          キャンセル
        </Button>
      </Sheet>
    </div>
  );
}
