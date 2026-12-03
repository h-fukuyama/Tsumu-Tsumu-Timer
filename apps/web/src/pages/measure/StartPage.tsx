import { useId, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { CATEGORY_NAME_MAX, TASK_TITLE_MAX, isRepoError } from '../../data/repository';
import { useRepo, useRepoQuery } from '../../data/hooks';
import { BackLink, Button, Chip, Field, Message, SectionTitle, TopBar, usePageTitle } from '../../ui';
import './StartPage.css';

const rise = (i: number): CSSProperties => ({ '--i': i }) as CSSProperties;

/** 同名の判定(全角半角・大文字小文字・空白の違いを除く。Repository と同じ) */
function norm(s: string): string {
  return s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** 日本語入力の変換中の Enter(確定のための Enter)かどうか */
function isComposing(e: KeyboardEvent): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

const DUPLICATE_MESSAGE = '同じ名前のタスクがあります。別の名前にしてください';

/**
 * 新規(画面設計 S02)。カテゴリを選ぶ(追加の入力欄は常に表示)、詳細(50文字まで)を入れて「開始」。
 * 同じカテゴリに同じ詳細のタスクがあるときは、完了・途中のどちらでも開始できない(BR-10)。
 * 開始すると、1回目を計測中で始めて、計測(/timer)へ進む。
 */
export default function StartPage() {
  usePageTitle('新規');
  const repo = useRepo();
  const navigate = useNavigate();
  const titleId = useId();

  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [addName, setAddName] = useState('');
  const [addError, setAddError] = useState('');
  const [startError, setStartError] = useState('');
  const [busy, setBusy] = useState(false);

  const { data: categories } = useRepoQuery((r) => r.listCategories(), []);
  const { data: allTasks } = useRepoQuery((r) => r.listTasks({ categoryId: categoryId ?? undefined }), [categoryId], {
    enabled: categoryId !== null,
  });
  // 読み直している間は、直前のカテゴリのタスクが残るので、選んだカテゴリのものだけにする
  const tasks = categoryId ? (allTasks ?? []).filter((t) => t.categoryId === categoryId) : [];

  const found = categoryId && title.trim() ? tasks.find((t) => norm(t.title) === norm(title)) : undefined;
  const titleError = found ? DUPLICATE_MESSAGE : '';
  const canStart = !!categoryId && !!norm(title) && !found && !busy;

  const onTitleChange = (value: string) => {
    setTitle(value);
    setStartError('');
  };

  const selectCategory = (id: string) => {
    setCategoryId(id);
    setStartError('');
  };

  /** カテゴリの追加。同名があれば、それが選ばれる(Repository が既存を返す) */
  const addCategory = async () => {
    const name = addName.replace(/\s+/g, ' ').trim();
    if (!name) return;
    try {
      const c = await repo.addCategory(name);
      setAddName('');
      setAddError('');
      selectCategory(c.id);
    } catch (e) {
      setAddError(isRepoError(e) ? e.message : '追加できませんでした');
    }
  };

  const start = async () => {
    if (!canStart || !categoryId) return;
    setBusy(true);
    try {
      const s = await repo.startTask({ categoryId, title: title.trim() });
      // 戻るで入力済みの画面に戻らないよう、この画面は履歴から置き換える
      navigate(`/timer?session=${encodeURIComponent(s.id)}`, { replace: true });
    } catch (e) {
      setStartError(isRepoError(e) ? e.message : '開始できませんでした');
      setBusy(false);
    }
  };

  return (
    <div className="page p-start" data-screen="start">
      <TopBar>
        <BackLink to="/" />
      </TopBar>

      <h1 className="h1 rise" style={rise(0)}>
        新規
      </h1>

      <div className="form">
        {/* カテゴリ(必須) */}
        <section className="group rise" style={rise(1)} aria-labelledby="cat-title">
          <SectionTitle id="cat-title">カテゴリ(必須)</SectionTitle>
          <div className="picks">
            {(categories ?? []).map((c) => (
              <Chip key={c.id} className="pick" pressed={c.id === categoryId} onClick={() => selectCategory(c.id)}>
                {c.name}
              </Chip>
            ))}
          </div>
          <div className="add-row">
            <div className="grow">
              <Field
                label="新しいカテゴリ名"
                labelHidden
                collapseError
                placeholder="新しいカテゴリ名"
                maxLength={CATEGORY_NAME_MAX}
                autoComplete="off"
                value={addName}
                error={addError}
                onChange={(e) => {
                  setAddName(e.target.value);
                  setAddError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isComposing(e)) {
                    e.preventDefault();
                    void addCategory();
                  }
                }}
              />
            </div>
            <Button disabled={!addName.trim()} onClick={() => void addCategory()}>
              追加
            </Button>
          </div>
        </section>

        {/* 詳細(必須) */}
        <section className="group rise" style={rise(2)} aria-labelledby="title-label">
          <SectionTitle id="title-label">
            <label htmlFor={titleId}>詳細(必須)</label>
          </SectionTitle>
          <Field
            id={titleId}
            collapseError
            placeholder="本のタイトル・科目名"
            maxLength={TASK_TITLE_MAX}
            autoComplete="off"
            value={title}
            error={titleError}
            onChange={(e) => onTitleChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isComposing(e)) {
                e.preventDefault();
                void start();
              }
            }}
          />
          {tasks.length > 0 && (
            <div className="suggest">
              <span className="label">これまでの詳細</span>
              <ul className="list suggest-list">
                {tasks.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onTitleChange(t.title);
                        document.getElementById(titleId)?.focus();
                      }}
                    >
                      <span className="st-title ellipsis">{t.title}</span>
                      <span className="st-state">{t.status === 'done' ? '完了' : '途中'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      <div className="spacer" />

      {startError && <Message>{startError}</Message>}
      <Button variant="primary" block className="rise" style={rise(3)} disabled={!canStart} onClick={() => void start()}>
        開始
      </Button>
    </div>
  );
}
