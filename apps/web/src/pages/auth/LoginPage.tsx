import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Avatar, Button, Field, IconBack, IconLogo, PinPad, usePageTitle } from '../../ui';
import { useAuth, useNow, useRepo } from '../../data/hooks';
import { isRepoError, NICKNAME_MAX, PIN_LENGTH } from '../../data/repository';
import type { UserProfile } from '../../data/types';
import './auth.css';
import './LoginPage.css';

/**
 * 登録・ログイン(画面設計 S00)。
 * - /login(ログイン)と /login?tab=register(登録)。切替はURLに反映する(再読み込み・戻るでも同じ状態)。
 * - 登録は 3 ステップ(ニックネーム → PIN → 確認)+ 完了。途中の入力は、この画面の中だけで持つ(PINは保存しない)。
 * - ログイン済みで開いたら、ホームへ。
 */

type Tab = 'login' | 'register';
type Step = 'name' | 'pin' | 'confirm' | 'done';

const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'register', label: '登録' },
  { value: 'login', label: 'ログイン' },
];

const LOCK_MESSAGE = '何度も失敗したため、15分後にもう一度お試しください';
const LOCK_FALLBACK_MS = 15 * 60 * 1000;
const ICON_SIZE = 128;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 選んだ画像を、中央の正方形に切り取って 128px に縮小したデータURLにする(保存するのは小さい画像だけ) */
async function shrinkImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, ICON_SIZE, ICON_SIZE);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    bitmap.close();
  }
}

export default function LoginPage() {
  usePageTitle('登録・ログイン');
  const repo = useRepo();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'register' ? 'register' : 'login';
  const now = useNow(1000);

  // ログイン済みで開いたときだけ、ホームへ(登録の完了画面では、登録で入った状態でも留まる)
  const { user } = useAuth();
  const firstUser = useRef<UserProfile | null | undefined>(undefined);
  if (firstUser.current === undefined && user !== undefined) firstUser.current = user;

  // 最初の切替より前は、出現アニメーションを走らせない(ステップ: 動いたあとだけ / パネル: 切り替えたほうだけ)
  const [stepMoved, setStepMoved] = useState(false);
  const [tabMoved, setTabMoved] = useState<Tab | null>(null);
  const enter = stepMoved ? ' enter' : '';

  // ---------- ログイン ----------
  const [loginNick, setLoginNick] = useState('');
  const [loginMsg, setLoginMsg] = useState('');
  const [lockedUntil, setLockedUntil] = useState(0);
  const locked = lockedUntil > now;

  const lock = (until: unknown) => {
    setLoginMsg('');
    setLockedUntil(typeof until === 'number' ? until : repo.now() + LOCK_FALLBACK_MS);
  };

  const onLoginComplete = async (pin: string): Promise<boolean | void> => {
    if (loginNick.trim() === '') {
      setLoginMsg('ニックネームを入力してください');
      document.getElementById('loginNick')?.focus();
      return false;
    }
    try {
      await repo.login(loginNick, pin);
    } catch (e) {
      if (isRepoError(e) && e.code === 'locked') lock(e.details.lockedUntil);
      else setLoginMsg(isRepoError(e) ? e.message : 'ログインできませんでした');
      return false;
    }
    setLoginMsg('');
    await sleep(240);
    navigate('/', { replace: true });
  };

  // ---------- 登録 ----------
  const [step, setStep] = useState<Step>('name');
  const [regNick, setRegNick] = useState('');
  const [regNickMsg, setRegNickMsg] = useState('');
  const [checking, setChecking] = useState(false);
  const [firstPin, setFirstPin] = useState('');
  const [confirmMsg, setConfirmMsg] = useState('');
  const [iconUrl, setIconUrl] = useState('');
  const [iconError, setIconError] = useState('');
  const [created, setCreated] = useState<UserProfile | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLElement | null>(null);
  const setHeading = (el: HTMLElement | null) => {
    headingRef.current = el;
  };
  const moved = useRef(false);

  const goStep = (next: Step) => {
    moved.current = true;
    setStepMoved(true);
    setStep(next);
  };

  // ステップが変わったら、見出しにフォーカス(読み上げ・キーボード用)と、先頭へスクロール
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    document.getElementById('screen')?.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  const submitName = async () => {
    if (checking) return;
    const nick = regNick.trim();
    if (nick === '') {
      setRegNickMsg('ニックネームを入力してください');
      document.getElementById('regNick')?.focus();
      return;
    }
    setChecking(true);
    try {
      const available = await repo.isNicknameAvailable(nick);
      if (!available) {
        setRegNickMsg('このニックネームは使われています');
        document.getElementById('regNick')?.focus();
        return;
      }
    } catch (e) {
      setRegNickMsg(isRepoError(e) ? e.message : '確認できませんでした');
      return;
    } finally {
      setChecking(false);
    }
    setRegNickMsg('');
    goStep('pin');
  };

  const onFirstPin = (pin: string) => {
    setFirstPin(pin);
    setConfirmMsg('');
    goStep('confirm');
  };

  const onConfirmPin = async (pin: string): Promise<boolean | void> => {
    if (pin !== firstPin) {
      setConfirmMsg('PINが一致しません。もう一度入力してください');
      return false;
    }
    try {
      const profile = await repo.register({ nickname: regNick, pin, iconUrl: iconUrl || null });
      setCreated(profile);
      setFirstPin('');
      goStep('done');
    } catch (e) {
      if (isRepoError(e) && (e.code === 'nickname_taken' || (e.code === 'validation' && /ニックネーム/.test(e.message)))) {
        // 入力のあいだに、同じ名前が使われた など。名前の入力へ戻す
        setRegNickMsg(e.message);
        setFirstPin('');
        goStep('name');
        return;
      }
      setConfirmMsg(isRepoError(e) ? e.message : '登録できませんでした');
      return false;
    }
  };

  const onIconChange = async (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    try {
      setIconUrl(await shrinkImage(file));
      setIconError('');
    } catch {
      setIconError('この画像は使えません');
    }
  };

  // ---------- 登録 / ログインの切替 ----------
  const showTab = (next: Tab, focus: boolean) => {
    setTabMoved(next);
    setParams(next === 'register' ? { tab: 'register' } : {}, { replace: true });
    document.getElementById('screen')?.scrollTo({ top: 0 });
    if (focus) requestAnimationFrame(() => document.getElementById(next === 'register' ? 'tabRegister' : 'tabLogin')?.focus());
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    showTab(tab === 'login' ? 'register' : 'login', true);
  };

  if (firstUser.current === undefined) return null;
  if (firstUser.current) return <Navigate to="/" replace />;

  return (
    <div className="page p-auth p-login" data-screen="login">
      {/* アプリの印と名前 */}
      <header className="brand">
        <IconLogo className="logo" />
        <h1 className="h1">Tsumu Tsumu Timer</h1>
      </header>

      {/* 登録 / ログイン */}
      <div className="seg" role="tablist" aria-label="登録とログインの切り替え">
        {TABS.map((t) => {
          const on = t.value === tab;
          return (
            <button
              key={t.value}
              type="button"
              role="tab"
              id={t.value === 'register' ? 'tabRegister' : 'tabLogin'}
              className={`seg__btn${on ? ' is-active' : ''}`}
              aria-selected={on}
              aria-controls={on ? (t.value === 'register' ? 'panelRegister' : 'panelLogin') : undefined}
              tabIndex={on ? 0 : -1}
              onClick={() => showTab(t.value, false)}
              onKeyDown={onTabKey}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* ログイン(見えている側だけ描く。入力した内容は、この画面が持つので、切り替えても残る) */}
      {tab === 'login' && (
        <section className={`panel is-active${tabMoved === 'login' ? ' enter' : ''}`} id="panelLogin" role="tabpanel" aria-labelledby="tabLogin">
          <Field
            label="ニックネーム"
            collapseError
            id="loginNick"
            value={loginNick}
            onChange={(e) => setLoginNick(e.target.value)}
            onBlur={() => {
              // 再読み込みのあとでも、PINを入れる前に、ロック中だと分かるようにする
              if (loginNick.trim() === '') return;
              void repo.getLoginLock(loginNick).then((until) => {
                if (until !== null) lock(until);
              });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            disabled={locked}
            maxLength={NICKNAME_MAX}
            autoComplete="username"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            placeholder="例: たろう"
          />
          <div className="pin-area">
            <p className="label center">PIN({PIN_LENGTH}桁の数字)</p>
            <PinPad
              length={PIN_LENGTH}
              onComplete={onLoginComplete}
              onInput={() => {
                if (!locked) setLoginMsg('');
              }}
              message={locked ? LOCK_MESSAGE : loginMsg}
              disabled={locked}
            />
          </div>
        </section>
      )}

      {/* 登録 */}
      {tab === 'register' && (
        <section className={`panel is-active${tabMoved === 'register' ? ' enter' : ''}`} id="panelRegister" role="tabpanel" aria-labelledby="tabRegister">
          {step === 'name' && (
            <div className={`step${enter}`} data-step="name">
              <div className="step-head">
                <p className="h2" tabIndex={-1} ref={setHeading}>
                  はじめまして
                </p>
                <span className="count num">1 / 3</span>
              </div>

              <div className="icon-wrap">
                <button type="button" className={`icon-pick${iconUrl ? ' has-img' : ''}`} aria-label="アイコン画像を選ぶ" onClick={() => fileRef.current?.click()}>
                  {iconUrl ? (
                    <img src={iconUrl} alt="選んだアイコンのプレビュー" />
                  ) : (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  )}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    void onIconChange(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <p className={`small ${iconError ? '' : 'muted'}`} style={iconError ? { color: 'var(--danger)' } : undefined} role={iconError ? 'status' : undefined}>
                  {iconError || (iconUrl ? 'アイコンを変更する' : 'アイコンを選ぶ(任意)')}
                </p>
              </div>

              <Field
                label="ニックネーム"
                id="regNick"
                value={regNick}
                error={regNickMsg}
                onChange={(e) => {
                  setRegNick(e.target.value);
                  setRegNickMsg('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submitName();
                }}
                maxLength={NICKNAME_MAX}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                placeholder="例: たろう"
              />

              <div className="step-foot stack">
                <Button variant="primary" block onClick={() => void submitName()} disabled={checking}>
                  次へ
                </Button>
                <p className="small muted center">メールアドレスは必要ありません。</p>
              </div>
            </div>
          )}

          {step === 'pin' && (
            <div className={`step${enter}`} data-step="pin">
              <div className="step-head">
                <button type="button" className="ui-back" onClick={() => goStep('name')}>
                  <IconBack />
                  戻る
                </button>
                <span className="count num">2 / 3</span>
              </div>
              <div className="step-title">
                <h2 className="h2" tabIndex={-1} ref={setHeading}>
                  PINを決めます
                </h2>
                <p className="small muted">覚えやすい{PIN_LENGTH}桁の数字で。</p>
              </div>
              <div className="pin-area">
                <PinPad length={PIN_LENGTH} onComplete={onFirstPin} />
              </div>
            </div>
          )}

          {step === 'confirm' && (
            <div className={`step${enter}`} data-step="confirm">
              <div className="step-head">
                <button
                  type="button"
                  className="ui-back"
                  onClick={() => {
                    setFirstPin('');
                    goStep('pin');
                  }}
                >
                  <IconBack />
                  戻る
                </button>
                <span className="count num">3 / 3</span>
              </div>
              <div className="step-title">
                <h2 className="h2" tabIndex={-1} ref={setHeading}>
                  もう一度入力します
                </h2>
                <p className="small muted">確認のため、同じ{PIN_LENGTH}桁を入力します。</p>
              </div>
              <div className="pin-area">
                <PinPad length={PIN_LENGTH} onComplete={onConfirmPin} onInput={() => setConfirmMsg('')} message={confirmMsg} />
              </div>
            </div>
          )}

          {step === 'done' && (
            <div className={`step${enter}`} data-step="done">
              <div className="done">
                <svg className="done-ring" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M7.5 12.5l3 3 6-6.5" />
                </svg>
                <h2 className="h2" tabIndex={-1} ref={setHeading}>
                  登録しました
                </h2>
                <div className="done-id">
                  <Avatar name={created?.nickname ?? regNick.trim()} src={created?.iconUrl} className="done-avatar" />
                  <span className="h2">{created?.nickname ?? regNick.trim()}</span>
                </div>
                <p className="small muted">別の端末でも、同じニックネームとPINで入れます。</p>
              </div>
              <div className="step-foot">
                <Button variant="primary" block to="/">
                  はじめる
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
