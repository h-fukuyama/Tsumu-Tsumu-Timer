import { useEffect, useId, useRef, type FormEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useShell } from './shellContext';

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

interface LayerProps {
  open: boolean;
  /** 暗幕を押す・Esc を押すと呼ばれる */
  onClose: () => void;
  kind: 'sheet' | 'dialog';
  title: string;
  /** 見出しの下の短い説明(任意) */
  description?: ReactNode;
  role?: 'dialog' | 'alertdialog';
  /** 渡すと <form> として描く(Enter で送信) */
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
}

/**
 * シートとダイアログの共通部分。
 * - AppShell の中(.phone)に描く。開いている間は、背面(画面・下部タブ)を操作できなくする(inert)。
 * - 開くと、中の最初の操作できる要素(data-autofocus があればそれ)にフォーカスする。閉じると、開く前の要素に戻す。
 * - フォーカスは中で循環する(トラップ)。Esc で閉じる。暗幕を押しても閉じる。
 */
export function Layer({ open, onClose, kind, title, description, role, onSubmit, children }: LayerProps) {
  const { overlayEl, lock } = useShell();
  const panelRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = lock();
    const panel = panelRef.current;
    // 開く動き(240ms)の前に、フォーカスを移す
    const raf = requestAnimationFrame(() => {
      const target = panel?.querySelector<HTMLElement>('[data-autofocus]') ?? panel?.querySelector<HTMLElement>(FOCUSABLE) ?? panel;
      target?.focus({ preventScroll: true });
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0] as HTMLElement;
      const last = items[items.length - 1] as HTMLElement;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
      unlock();
      if (opener && document.body.contains(opener) && opener !== document.body) opener.focus({ preventScroll: true });
    };
  }, [open, lock]);

  if (!overlayEl) return null;

  const common = {
    className: `${kind}${open ? ' is-open' : ''}`,
    role: role ?? (kind === 'dialog' ? 'alertdialog' : 'dialog'),
    'aria-modal': true as const,
    'aria-labelledby': titleId,
    'aria-describedby': description ? descId : undefined,
    'aria-hidden': open ? undefined : true,
    tabIndex: -1,
  };
  const content = (
    <>
      <h2 className="h2" id={titleId}>
        {title}
      </h2>
      {description ? (
        <p className="small muted" id={descId}>
          {description}
        </p>
      ) : null}
      {children}
    </>
  );

  return createPortal(
    <>
      <div className={open ? 'scrim is-open' : 'scrim'} onClick={onClose} aria-hidden="true" />
      {onSubmit ? (
        <form {...common} ref={panelRef as RefObject<HTMLFormElement>} onSubmit={onSubmit} noValidate>
          {content}
        </form>
      ) : (
        <section {...common} ref={panelRef as RefObject<HTMLElement>}>
          {content}
        </section>
      )}
    </>,
    overlayEl,
  );
}
