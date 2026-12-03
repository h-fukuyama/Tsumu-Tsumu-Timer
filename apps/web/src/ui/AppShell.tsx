import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { TabBar } from './TabBar';
import { ShellContext, type ShellContextValue } from './shellContext';

/**
 * アプリの枠。スマホは全面、PC(560px以上)は中央に幅480px程度で表示する。
 * - children は、スクロール領域(.screen)の中に入る。ページは <div className="page ..."> を返す。
 * - tabs が true のときだけ、下部タブを出す(PoC で下部タブがある画面だけ)。
 * - シート・ダイアログ・通知は、この枠(.phone)の中に描く(Sheet / Dialog / useToast を使う)。
 * - 画面を移動したら、スクロール位置を先頭に戻す。
 * App.tsx が1つだけ置く(ページごとには置かない)。
 */
export function AppShell({ tabs, children }: { tabs: boolean; children: ReactNode }) {
  const phoneRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLElement>(null);
  const [overlayEl, setOverlayEl] = useState<HTMLElement | null>(null);
  const locks = useRef(0);
  const { pathname } = useLocation();

  // 画面を移動したら、先頭に戻し、フォーカスを本文(main)へ移して、画面名(title)を読み上げに伝える。
  // 画面側が先にフォーカスを移していたら(ログインの入力欄など)、それは動かさない。最初の表示でも動かさない
  const [announce, setAnnounce] = useState('');
  const prevPath = useRef(pathname);
  useEffect(() => {
    const screen = screenRef.current;
    screen?.scrollTo({ top: 0 });
    if (prevPath.current === pathname) return;
    prevPath.current = pathname;
    const active = document.activeElement;
    if (screen && !(active && active !== screen && screen.contains(active))) screen.focus({ preventScroll: true });
    setAnnounce(document.title.split(' | ')[0] ?? '');
  }, [pathname]);

  const setInert = useCallback((value: boolean) => {
    const root = phoneRef.current;
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLElement>(':scope > .screen, :scope > .tabbar')) el.inert = value;
  }, []);

  const lock = useCallback(() => {
    locks.current += 1;
    setInert(true);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      locks.current -= 1;
      if (locks.current <= 0) {
        locks.current = 0;
        setInert(false);
      }
    };
  }, [setInert]);

  // 通知
  const [toastText, setToastText] = useState('');
  const [toastOpen, setToastOpen] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const toast = useCallback((message: string, durationMs = 2400) => {
    setToastText(message);
    setToastOpen(true);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastOpen(false), durationMs);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const value = useMemo<ShellContextValue>(() => ({ overlayEl, lock, toast }), [overlayEl, lock, toast]);

  return (
    <ShellContext.Provider value={value}>
      <div className="app-stage">
        <div className="phone" ref={phoneRef}>
          <main className="screen" id="screen" ref={screenRef} tabIndex={-1}>
            {children}
          </main>
          {tabs && <TabBar />}
          <div className="sr-only" role="status" aria-live="polite">
            {announce}
          </div>
          <div ref={setOverlayEl} style={{ display: 'contents' }} />
          <div
            className={`toast${tabs ? '' : ' toast--top'}${toastOpen ? ' is-open' : ''}`}
            role="status"
            aria-live="polite"
          >
            {toastText}
          </div>
        </div>
      </div>
    </ShellContext.Provider>
  );
}
