import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, useRepo, useRepoQuery } from '../../data/hooks';
import { NICKNAME_MAX, isRepoError } from '../../data/repository';
import { Avatar, Button, Dialog, Field, IconChevron, Sheet, SectionTitle, Switch, usePageTitle, useToast } from '../../ui';
import './SettingsPage.css';

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const ICON_PX = 128;

/** 選んだ画像を、中央の正方形で切り出して縮小し、データURLにする(WebP。使えない端末では PNG) */
async function toIconDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image'));
      el.src = objectUrl;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) throw new Error('image');
    const canvas = document.createElement('canvas');
    canvas.width = ICON_PX;
    canvas.height = ICON_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, ICON_PX, ICON_PX);
    return canvas.toDataURL('image/webp', 0.86);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const messageOf = (e: unknown) => (isRepoError(e) ? e.message : 'うまくいきませんでした');

/** 設定(画面設計 S13)。 */
export default function SettingsPage() {
  usePageTitle('設定');
  const repo = useRepo();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const nick = user?.nickname ?? '';

  const swLabelId = useId();
  const swNoteId = useId();
  const howPanelId = useId();

  // ---------- アイコンの変更(端末の画像を選ぶ) ----------
  const fileRef = useRef<HTMLInputElement>(null);
  const onIconFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const f = input.files?.[0];
    input.value = '';
    if (!f || !f.type.startsWith('image/')) return;
    try {
      const iconUrl = await toIconDataUrl(f);
      await repo.updateProfile({ iconUrl });
      toast('変更しました');
    } catch (err) {
      toast(messageOf(err));
    }
  };

  // ---------- ニックネームの変更(シート) ----------
  const users = useRepoQuery((r) => r.listUsers(), []);
  const [nickOpen, setNickOpen] = useState(false);
  const [nickValue, setNickValue] = useState('');
  const [nickError, setNickError] = useState('');
  const [nickBusy, setNickBusy] = useState(false);
  const selectOnFocus = useRef(false);
  const takenBy = (v: string) => !!v && (users.data ?? []).some((u) => !u.isSelf && norm(u.nickname) === norm(v));
  const nickTaken = takenBy(nickValue);
  const nickShownError = nickTaken ? 'このニックネームは使われています' : nickError;
  const nickInvalid = !nickValue.trim() || nickValue.trim() === nick || nickTaken || nickBusy;
  const openNick = () => {
    setNickValue(nick);
    setNickError('');
    selectOnFocus.current = true;
    setNickOpen(true);
  };
  const submitNick = async (e: FormEvent) => {
    e.preventDefault();
    if (nickInvalid) return;
    setNickBusy(true);
    try {
      await repo.updateProfile({ nickname: nickValue });
      setNickOpen(false);
      toast('変更しました');
    } catch (err) {
      setNickError(messageOf(err));
    } finally {
      setNickBusy(false);
    }
  };

  // ---------- 計測中に画面を消さない ----------
  const settings = useRepoQuery((r) => r.getSettings(), []);
  const [keepOverride, setKeepOverride] = useState<boolean | null>(null);
  const keepOn = keepOverride ?? settings.data?.keepScreenOn ?? false;
  // 保存した値が読み直されるまで、押した値を見せる(ちらつかない)
  useEffect(() => {
    if (keepOverride !== null && settings.data?.keepScreenOn === keepOverride) setKeepOverride(null);
  }, [keepOverride, settings.data]);
  const setKeep = async (next: boolean) => {
    setKeepOverride(next);
    try {
      await repo.updateSettings({ keepScreenOn: next });
    } catch (err) {
      setKeepOverride(null);
      toast(messageOf(err));
    }
  };
  // 行のどこを押しても切り替わる(スイッチ自身の押下は、スイッチが処理する)
  const onSwitchRow = (e: MouseEvent<HTMLLIElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    void setKeep(!keepOn);
  };

  // ---------- 書き出し ----------
  const exportAs = async (format: 'csv' | 'json') => {
    try {
      const file = await repo.exportData(format);
      const url = URL.createObjectURL(new Blob([file.content], { type: file.mime }));
      const a = document.createElement('a');
      a.href = url;
      a.download = file.filename;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('書き出しました');
    } catch (err) {
      toast(messageOf(err));
    }
  };

  // ---------- ホーム画面への追加方法(行が展開) ----------
  const [howOpen, setHowOpen] = useState(false);

  // ---------- ログアウト ----------
  const logout = async () => {
    try {
      await repo.logout();
      navigate('/login', { replace: true });
    } catch (err) {
      toast(messageOf(err));
    }
  };

  // ---------- アカウントの削除(ダイアログ) ----------
  const [delOpen, setDelOpen] = useState(false);
  const [delValue, setDelValue] = useState('');
  const [delBusy, setDelBusy] = useState(false);
  const delMatches = !!nick && norm(delValue) === norm(nick);
  const submitDelete = async (e: FormEvent) => {
    e.preventDefault();
    if (!delMatches || delBusy) return;
    setDelBusy(true);
    try {
      await repo.deleteAccount(delValue);
      setDelOpen(false);
      navigate('/login', { replace: true });
    } catch (err) {
      toast(messageOf(err));
    } finally {
      setDelBusy(false);
    }
  };

  return (
    <div className="page p-settings" data-screen="settings">
      <h1 className="h1">設定</h1>

      {/* 上部: アバターとニックネーム */}
      <div className="profile">
        <Avatar name={nick} src={user?.iconUrl} size="lg" />
        <p className="h1 ellipsis">{nick}</p>
      </div>

      {/* アカウント */}
      <section className="group" aria-labelledby="g-account">
        <SectionTitle id="g-account">アカウント</SectionTitle>
        <ul className="list set">
          <li>
            <span className="row-name">アイコン</span>
            <Avatar name={nick} src={user?.iconUrl} size="sm" />
            <Button variant="ghost" size="sm" aria-label="アイコンを変更" onClick={() => fileRef.current?.click()}>
              変更
            </Button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={onIconFile} />
          </li>
          <li>
            <span className="row-name">ニックネーム</span>
            <span className="row-val ellipsis">{nick}</span>
            <Button variant="ghost" size="sm" aria-label="ニックネームを変更" onClick={openNick}>
              変更
            </Button>
          </li>
          <li>
            <span className="row-name">PIN</span>
            <span className="row-val num row-val--pin" aria-hidden="true">
              ●●●●●●
            </span>
            <span className="sr-only">6桁の数字</span>
            <Button variant="ghost" size="sm" to="/settings/pin" aria-label="PINを変更">
              変更
            </Button>
          </li>
        </ul>
      </section>

      {/* 計測 */}
      <section className="group" aria-labelledby="g-timer">
        <SectionTitle id="g-timer">計測</SectionTitle>
        <ul className="list set">
          <li className="row--switch" onClick={onSwitchRow}>
            <span className="row-name">
              <span id={swLabelId}>計測中に画面を消さない</span>
              <span className="row-note" id={swNoteId}>
                iOS 18.4以降
              </span>
            </span>
            <Switch checked={keepOn} onChange={(next) => void setKeep(next)} labelledBy={swLabelId} describedBy={swNoteId} />
          </li>
        </ul>
      </section>

      {/* データ */}
      <section className="group" aria-labelledby="g-data">
        <SectionTitle id="g-data">データ</SectionTitle>
        <ul className="list set">
          <li>
            <span className="row-name">書き出し</span>
            <div className="pair">
              <Button variant="ghost" size="sm" onClick={() => void exportAs('csv')}>
                CSV
              </Button>
              <Button variant="ghost" size="sm" onClick={() => void exportAs('json')}>
                JSON
              </Button>
            </div>
          </li>
        </ul>
      </section>

      {/* 使い方 */}
      <section className="group" aria-labelledby="g-howto">
        <SectionTitle id="g-howto">使い方</SectionTitle>
        <ul className="list set">
          <li className="expand">
            <button type="button" className="toggle" aria-expanded={howOpen} aria-controls={howPanelId} onClick={() => setHowOpen((v) => !v)}>
              <span className="row-name">ホーム画面への追加方法</span>
              <IconChevron />
            </button>
            <div className={howOpen ? 'collapse is-open' : 'collapse'} id={howPanelId}>
              <div>
                <ol className="steps">
                  <li>Safariの共有ボタンを押す</li>
                  <li>「ホーム画面に追加」を選ぶ</li>
                  <li>追加したアイコンから開く</li>
                </ol>
              </div>
            </div>
          </li>
        </ul>
      </section>

      {/* ログアウト */}
      <ul className="list set">
        <li className="link">
          <button type="button" className="row-link" onClick={() => void logout()}>
            <span className="row-name">ログアウト</span>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M15 8l4 4-4 4M19 12H9" />
            </svg>
          </button>
        </li>
      </ul>

      {/* アカウントを削除 */}
      <div className="danger-zone">
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            setDelValue('');
            setDelOpen(true);
          }}
        >
          アカウントを削除
        </Button>
      </div>

      {/* ニックネームの変更(シート) */}
      <Sheet open={nickOpen} onClose={() => setNickOpen(false)} title="ニックネームを変更" onSubmit={(e) => void submitNick(e)}>
        <Field
          label="新しいニックネーム"
          value={nickValue}
          maxLength={NICKNAME_MAX}
          autoComplete="off"
          error={nickShownError}
          onChange={(e) => {
            setNickValue(e.target.value);
            setNickError('');
          }}
          onFocus={(e) => {
            if (selectOnFocus.current) {
              selectOnFocus.current = false;
              e.currentTarget.select();
            }
          }}
        />
        <Button type="submit" variant="primary" block disabled={nickInvalid}>
          変更する
        </Button>
        <Button variant="ghost" block onClick={() => setNickOpen(false)}>
          キャンセル
        </Button>
      </Sheet>

      {/* アカウントの削除(ダイアログ) */}
      <Dialog
        open={delOpen}
        onClose={() => setDelOpen(false)}
        title="アカウントを削除しますか?"
        description={<span className="p-settings-layer__text">すべての記録が復元できなくなります。確認のため、ニックネームを入力してください。</span>}
        onSubmit={(e) => void submitDelete(e)}
      >
        <Field
          label="ニックネーム"
          labelHidden
          collapseError
          placeholder="ニックネーム"
          autoComplete="off"
          value={delValue}
          onChange={(e) => setDelValue(e.target.value)}
        />
        <div className="cluster p-settings-layer__actions">
          <Button variant="ghost" onClick={() => setDelOpen(false)}>
            やめる
          </Button>
          <Button type="submit" variant="danger" disabled={!delMatches || delBusy}>
            削除する
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
