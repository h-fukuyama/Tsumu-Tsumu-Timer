import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useRepoQuery } from '../../data/hooks';
import type { PublicProfile } from '../../data/types';
import { Avatar, Card, Chip, Duration, Field, IconBack, IconChevron, SectionTitle, StatusBadge, formatDuration, formatHM, usePageTitle, useToast } from '../../ui';
import './EveryonePage.css';

const same = (a: string, b: string) => a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase();

interface ListState {
  from?: 'list';
}

/**
 * みんな(画面設計 S11 一覧 / S12 他ユーザーの記録)。
 * /everyone が一覧、/everyone/:nickname が詳細。2つの面を重ねて置き、URL に合わせて240msでスライドさせる。
 * 詳細は閲覧専用(メモ・回ごとの時刻は、Repository が返さない。BR-07)。
 */
export default function EveryonePage() {
  usePageTitle('みんな');
  const { nickname } = useParams<{ nickname?: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const open = nickname !== undefined;

  const [q, setQ] = useState('');
  const users = useRepoQuery((r) => r.listUsers(q), [q]);

  // 詳細。ニックネームが変わるまで、直前の内容を保つ(閉じるスライドの間も中身が消えない)
  // 取得した結果に、取得したニックネームを添えて、別の人の結果とまちがえない
  const profileQuery = useRepoQuery(async (r) => ({ nickname: nickname ?? '', profile: await r.getPublicProfile(nickname ?? '') }), [nickname], { enabled: open });
  const fresh = open && profileQuery.data?.nickname === nickname;
  const fetched = fresh ? profileQuery.data?.profile : undefined;
  const [shownAny, setShown] = useState<PublicProfile | null>(null);
  // 開いている間は、そのニックネームの内容だけを出す(前の人の内容を一瞬でも見せない)
  const shown = shownAny && (!open || (nickname !== undefined && same(shownAny.user.nickname, nickname))) ? shownAny : null;
  useEffect(() => {
    if (fetched) setShown(fetched);
  }, [fetched]);
  // いない人のURLは、短く知らせて、一覧へ
  const toast = useToast();
  useEffect(() => {
    if (open && fresh && fetched === null) {
      toast('そのニックネームの人は、いません');
      navigate('/everyone', { replace: true });
    }
  }, [open, fresh, fetched, navigate, toast]);

  // URL を直接開いたときは、スライドさせず、すぐ詳細を出す(PoC の ?user=)
  const [instant, setInstant] = useState(open);
  const [grown, setGrown] = useState(false);
  const loaded = shown !== null;
  useEffect(() => {
    if (!instant || !loaded) return;
    setGrown(true);
    const raf = requestAnimationFrame(() => setInstant(false));
    return () => cancelAnimationFrame(raf);
  }, [instant, loaded]);

  // 棒は、詳細が開いてから伸ばす。閉じたら、スライドが終わるころに戻す
  useEffect(() => {
    if (instant) return;
    if (open && loaded) {
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setGrown(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    if (!open) {
      const t = setTimeout(() => setGrown(false), 260);
      return () => clearTimeout(t);
    }
  }, [open, loaded, instant]);

  const rootRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const lastOpened = useRef<string | null>(null);
  const wasOpen = useRef(open);

  // 開く: 先頭へスクロールして、戻るボタンへ。閉じる: 開いた行へ戻す
  useEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    if (open) {
      detailRef.current?.scrollTo({ top: 0 });
      backRef.current?.focus({ preventScroll: true });
    } else {
      const name = lastOpened.current;
      const row = name ? Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[data-user]') ?? []).find((el) => el.dataset.user === name) : null;
      row?.focus({ preventScroll: true });
    }
  }, [open]);

  // Esc で一覧へ
  const closeDetail = () => {
    const st = location.state as ListState | null;
    if (st?.from === 'list') navigate(-1);
    else navigate('/everyone', { replace: true });
  };
  const closeRef = useRef(closeDetail);
  closeRef.current = closeDetail;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const rows = users.data;
  const total = shown?.weekSec ?? 0;

  return (
    <div
      ref={rootRef}
      className={['page', 'p-everyone', open && 'is-detail', instant && 'no-anim'].filter(Boolean).join(' ')}
      data-screen="everyone"
      data-view={open ? 'detail' : 'list'}
    >
      {/* S11 みんな(検索) */}
      <section className="view view--list" aria-label="みんな" inert={open} aria-hidden={open || undefined}>
        <h1 className="h1">みんな</h1>
        <Field
          type="search"
          label="ニックネームで検索"
          labelHidden
          collapseError
          placeholder="ニックネームで検索"
          autoComplete="off"
          enterKeyHint="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div>
          <SectionTitle>ユーザー</SectionTitle>
          {rows && rows.length > 0 && (
            <ul className="list users">
              {rows.map((u) => (
                <li key={u.id}>
                  <Link
                    className="row"
                    to={`/everyone/${encodeURIComponent(u.nickname)}`}
                    state={{ from: 'list' } satisfies ListState}
                    data-user={u.nickname}
                    onClick={() => {
                      lastOpened.current = u.nickname;
                    }}
                  >
                    <Avatar name={u.nickname} src={u.iconUrl} />
                    <span className="grow">
                      <span className="row-name">
                        <span className="ellipsis">{u.nickname}</span>
                        {u.isSelf && <span className="label row-self">あなた</span>}
                      </span>
                      <span className="row-meta ellipsis">
                        今週 {formatHM(u.weekSec)}
                        {u.mainCategory ? `・${u.mainCategory}` : ''}
                      </span>
                    </span>
                    <IconChevron className="chev" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {rows && rows.length === 0 && <p className="empty">該当するニックネームはありません。</p>}
        </div>
      </section>

      {/* S12 他ユーザーの記録(閲覧専用) */}
      <section ref={detailRef} className="view view--detail" aria-label="ユーザーの記録" inert={!open} aria-hidden={!open || undefined}>
        <button ref={backRef} type="button" className="btn btn--ghost btn--sm back" onClick={closeDetail}>
          <IconBack />
          みんな
        </button>

        {shown && (
          <>
            <div className="profile">
              <Avatar name={shown.user.nickname} src={shown.user.iconUrl} size="lg" />
              <div className="profile-name">
                <h1 className="h1">{shown.user.nickname}</h1>
                <Chip>閲覧専用</Chip>
              </div>
            </div>

            <Card>
              <div className="label">今週の合計</div>
              <div className="num total">
                <Duration sec={total} />
              </div>
              <div className="cats">
                {shown.categories.map((c) => {
                  const pct = total ? Math.round((c.sec / total) * 100) : 0;
                  return (
                    <div className="cat" key={c.name}>
                      <div className="cat-head">
                        <span>{c.name}</span>
                        <span className="cat-time">
                          <Duration sec={c.sec} />
                        </span>
                      </div>
                      <div className="bar" aria-hidden="true">
                        <i style={{ width: grown ? `${pct}%` : 0 }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>

            <div>
              <SectionTitle>タスク</SectionTitle>
              <ul className="list">
                {shown.tasks.map((t) => (
                  <li key={`${t.categoryName}/${t.title}`}>
                    <div className="grow">
                      <div className="task-sub">
                        {t.categoryName}・{t.sessionCount}回
                      </div>
                      <div className="task-title ellipsis">{t.title}</div>
                    </div>
                    <div className="task-side">
                      <span className="num">{formatDuration(t.totalSec)}</span>
                      <StatusBadge kind={t.status} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <p className="foot-note">メモは本人だけが見られます。</p>
          </>
        )}
      </section>
    </div>
  );
}
