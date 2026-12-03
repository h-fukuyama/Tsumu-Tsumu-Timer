import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { initialOf } from './format';

export type StatusKind = 'running' | 'paused' | 'hold' | 'done';

const STATUS_LABEL: Record<StatusKind, string> = {
  running: '計測中',
  paused: '中断中',
  hold: '途中',
  done: '完了',
};

/**
 * 状態の表示(点+文字。色だけに頼らない)。
 * running=計測中、paused=中断中、hold=途中、done=完了。children で文言を差し替えられる(例: 「4回目が中断中」)。
 */
export function StatusBadge({ kind, children, className, ...rest }: { kind: StatusKind; children?: ReactNode } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={`status status--${kind}${className ? ` ${className}` : ''}`} {...rest}>
      {children ?? STATUS_LABEL[kind]}
    </span>
  );
}

export interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  /** 渡すと押せるチップ(絞り込み)になる。aria-pressed が付く */
  pressed?: boolean;
  onClick?: () => void;
  children: ReactNode;
}

/** チップ。pressed か onClick を渡すと、押せる絞り込みのチップ(高さ44px)になる。 */
export function Chip({ pressed, onClick, className, children, ...rest }: ChipProps) {
  if (pressed === undefined && !onClick) {
    return <span className={`chip${className ? ` ${className}` : ''}`}>{children}</span>;
  }
  return (
    <button type="button" className={`chip chip--pick${className ? ` ${className}` : ''}`} aria-pressed={!!pressed} onClick={onClick} {...rest}>
      {children}
    </button>
  );
}

/** 計器風の目盛り(装飾。1画面に1か所まで) */
export function Ticks({ className }: { className?: string }) {
  return <div className={`ticks${className ? ` ${className}` : ''}`} aria-hidden="true" />;
}

/** 完了のスタンプ(1画面に1〜2個まで) */
export function Stamp({ children = '完了', className }: { children?: ReactNode; className?: string }) {
  return <span className={`stamp${className ? ` ${className}` : ''}`}>{children}</span>;
}

/** アイコンのアバター。画像がなければ、ニックネームの頭文字。 */
export function Avatar({ name, src, size = 'md', className }: { name: string; src?: string | null; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const cls = ['avatar', size === 'sm' && 'avatar--sm', size === 'lg' && 'avatar--lg', className].filter(Boolean).join(' ');
  return (
    <span className={cls} aria-hidden="true">
      {src ? <img src={src} alt="" /> : initialOf(name)}
    </span>
  );
}
