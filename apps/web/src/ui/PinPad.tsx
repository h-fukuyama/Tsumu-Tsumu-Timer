import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { IconBackspace } from './icons';
import { Message } from './Form';

export interface PinPadProps {
  /** 桁数(既定 6) */
  length?: number;
  /**
   * 桁がそろったら呼ばれる(最後の点が塗られてから 180ms 後)。
   * false を返す(または解決する)と「失敗」: 0.5秒後に入力を空に戻す。それ以外は、すぐ空に戻す。
   * 次のステップへ進む場合は、親で key か resetKey を変えて作り直してもよい。
   */
  onComplete: (pin: string) => void | boolean | Promise<void | boolean>;
  /** 1桁入力・削除のたびに呼ばれる(メッセージを消す用途) */
  onInput?: () => void;
  /** 点の下のメッセージ(エラーなど。親が持つ)。高さを確保するので、出ても画面が動かない */
  message?: ReactNode;
  messageTone?: 'error' | 'muted';
  /** 入力を受け付けない(ロック中など) */
  disabled?: boolean;
  /** この値が変わると、入力を空にする */
  resetKey?: string | number;
  /** パソコンの数字キー・Backspace でも入力できる(既定 true。同じ画面に複数置くときは、見えている1つだけ) */
  keyboard?: boolean;
  /** 読み上げの名前(例: 「現在のPIN」) */
  label?: string;
}

/**
 * PIN入力(点+数字キー)。画面に出る数字は伏せて、点だけを見せる。
 * 各キーは <button data-key="0〜9|del">。点は role=img で「6桁中2桁を入力済み」と読み上げる。
 */
export function PinPad({ length = 6, onComplete, onInput, message, messageTone = 'error', disabled, resetKey, keyboard = true, label }: PinPadProps) {
  const [value, setValue] = useState('');
  const valueRef = useRef('');
  const busyRef = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const onInputRef = useRef(onInput);
  onInputRef.current = onInput;
  const disabledRef = useRef(!!disabled);
  disabledRef.current = !!disabled;

  const setBoth = (v: string) => {
    valueRef.current = v;
    setValue(v);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    clearTimeout(timer.current);
    busyRef.current = false;
    setBoth('');
  }, [resetKey]);

  const press = useCallback(
    (key: string) => {
      if (disabledRef.current || busyRef.current || valueRef.current.length >= length) return;
      onInputRef.current?.();
      const next = valueRef.current + key;
      setBoth(next);
      if (next.length === length) {
        busyRef.current = true;
        timer.current = setTimeout(async () => {
          let ok: void | boolean = undefined;
          try {
            ok = await onCompleteRef.current(next);
          } catch {
            ok = false;
          }
          if (!mounted.current) return;
          const finish = () => {
            if (!mounted.current) return;
            busyRef.current = false;
            setBoth('');
          };
          if (ok === false) timer.current = setTimeout(finish, 500);
          else finish();
        }, 180);
      }
    },
    [length],
  );
  const del = useCallback(() => {
    if (disabledRef.current || busyRef.current || valueRef.current.length === 0) return;
    onInputRef.current?.();
    setBoth(valueRef.current.slice(0, -1));
  }, []);

  useEffect(() => {
    if (!keyboard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') del();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [keyboard, press, del]);

  const off = !!disabled;
  return (
    <div className={`ui-pinpad${off ? ' is-locked' : ''}`}>
      <div className="pin-dots" role="img" aria-label={`${label ? `${label}、` : ''}${length}桁中${value.length}桁を入力済み`}>
        {Array.from({ length }, (_, i) => (
          <i key={i} className={i < value.length ? 'on' : undefined} />
        ))}
      </div>
      <Message tone={messageTone}>{message}</Message>
      <div className="keypad" role="group" aria-label="数字キー">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => (
          <button key={k} type="button" data-key={k} disabled={off} onClick={() => press(k)}>
            <span className="num">{k}</span>
          </button>
        ))}
        <span aria-hidden="true" />
        <button type="button" data-key="0" disabled={off} onClick={() => press('0')}>
          <span className="num">0</span>
        </button>
        <button type="button" data-key="del" aria-label="1つ戻す" disabled={off} onClick={del}>
          <IconBackspace />
        </button>
      </div>
    </div>
  );
}
