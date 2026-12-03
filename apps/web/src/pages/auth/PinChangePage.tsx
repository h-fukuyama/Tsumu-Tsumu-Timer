import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BackLink, Button, PinPad, usePageTitle } from '../../ui';
import { useAuth, useNow, useRepo } from '../../data/hooks';
import { isRepoError, PIN_LENGTH } from '../../data/repository';
import './auth.css';
import './PinChangePage.css';

/**
 * PINの変更(画面設計 S16)。現在のPIN → 新しいPIN → もう一度入力 の3ステップ+完了。
 * - /settings/pin?forced=1 は、仮のPINでログインした直後の強制変更。戻るを出さず、完了後はホームへ。
 * - 途中の入力は、この画面の中だけで持つ。確定は repo.changePin(現在のPIN, 新しいPIN)。
 */

const TITLES = ['現在のPIN', '新しいPIN', 'もう一度入力'] as const;
const LOCK_MESSAGE = '何度も失敗したため、15分後にもう一度お試しください';
const LOCK_FALLBACK_MS = 15 * 60 * 1000;

export default function PinChangePage() {
  usePageTitle('PINの変更');
  const repo = useRepo();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const now = useNow(1000);

  // 強制変更(URL の forced=1、または仮のPINの状態)。変更が済んで状態が変わっても、この画面の中では保つ
  const forcedRef = useRef(false);
  if (params.get('forced') === '1' || user?.mustChangePin) forcedRef.current = true;
  const forced = forcedRef.current;

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [msg, setMsg] = useState('');
  const [lockedUntil, setLockedUntil] = useState(0);
  const [done, setDone] = useState(false);
  const [moved, setMoved] = useState(false);
  const locked = lockedUntil > now;

  const titleRef = useRef<HTMLElement | null>(null);
  const setTitle = (el: HTMLElement | null) => {
    titleRef.current = el;
  };
  const doneRef = useRef<HTMLHeadingElement>(null);

  // ステップが変わったら、見出しにフォーカス(読み上げ・キーボード用)
  useEffect(() => {
    if (!moved) return;
    if (done) doneRef.current?.focus({ preventScroll: true });
    else titleRef.current?.focus({ preventScroll: true });
  }, [step, done, moved]);

  const goStep = (next: 1 | 2 | 3, message = '') => {
    setMoved(true);
    setMsg(message);
    setStep(next);
  };
  const lock = (until: unknown) => {
    setMsg('');
    setLockedUntil(typeof until === 'number' ? until : repo.now() + LOCK_FALLBACK_MS);
  };

  const onComplete = async (pin: string): Promise<boolean | void> => {
    if (step === 1) {
      // 現在のPINの確認。Repository に確認だけの口がないので、ログインの確認で代える(失敗の回数は同じ数え方)
      const me = await repo.currentUser();
      if (!me) return false;
      try {
        await repo.login(me.nickname, pin);
      } catch (e) {
        if (isRepoError(e) && e.code === 'locked') lock(e.details.lockedUntil);
        else if (isRepoError(e) && e.code === 'invalid_credentials') setMsg('PINが違います');
        else setMsg(isRepoError(e) ? e.message : 'うまくいきませんでした');
        return false;
      }
      setCurrentPin(pin);
      goStep(2);
      return;
    }
    if (step === 2) {
      if (pin === currentPin) {
        setMsg('現在と違うPINにしてください');
        return false;
      }
      setNewPin(pin);
      goStep(3);
      return;
    }
    if (pin !== newPin) {
      setNewPin('');
      goStep(2, '一致しません');
      return;
    }
    try {
      await repo.changePin(currentPin, pin);
    } catch (e) {
      if (isRepoError(e) && e.code === 'locked') lock(e.details.lockedUntil);
      else if (isRepoError(e) && e.code === 'invalid_credentials') {
        setCurrentPin('');
        goStep(1, 'PINが違います');
      } else setMsg(isRepoError(e) ? e.message : 'うまくいきませんでした');
      return false;
    }
    setCurrentPin('');
    setNewPin('');
    setMoved(true);
    setDone(true);
    document.getElementById('screen')?.scrollTo({ top: 0 });
  };

  const enter = moved ? ' enter' : '';

  return (
    <div className="page p-auth p-pin" data-screen="pin">
      {/* 入力(3ステップ) */}
      {!done && (
        <div className="view" id="entry">
          <div className="top">
            {!forced && <BackLink to="/settings" />}
            <span className="count num">{step} / 3</span>
          </div>

          <header className="step-title">
            <h1 className="h1">PINの変更</h1>
            {forced && <p className="small muted">仮のPINでログインしました。ご自身のPINに変更してください。</p>}
            <h2 key={step} className={`h2${enter}`} tabIndex={-1} ref={setTitle}>
              {TITLES[step - 1]}
            </h2>
          </header>

          <div className="pin-area">
            <PinPad
              length={PIN_LENGTH}
              onComplete={onComplete}
              onInput={() => {
                if (!locked) setMsg('');
              }}
              message={locked ? LOCK_MESSAGE : msg}
              disabled={locked}
              resetKey={step}
              label={TITLES[step - 1]}
            />
          </div>
        </div>
      )}

      {/* 完了 */}
      {done && (
        <div className={`view${enter}`} id="doneView">
          <div className="done">
            <svg className="done-ring" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M7.5 12.5l3 3 6-6.5" />
            </svg>
            <h2 className="h2" tabIndex={-1} ref={doneRef}>
              変更しました
            </h2>
            <p className="small muted">ほかの端末のログインは解除されます</p>
          </div>
          <div className="done-foot">
            <Button variant="primary" block to={forced ? '/' : '/settings'}>
              {forced ? 'ホームへ' : '設定へ'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
