import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
  /** sm=高さ44px(行の中・補助)、round=76pxの丸ボタン(計測の中断・再開) */
  size?: 'md' | 'sm' | 'round';
  /** 横幅いっぱい */
  block?: boolean;
  /** 指定すると、<a>(react-router の Link)として描く。遷移するボタン用 */
  to?: string;
  children: ReactNode;
}

/**
 * ボタン。押すとすぐ次へ進む、という作りに合わせて、遷移のボタンは to を指定する。
 * 高さは 52px(sm は 44px)で、タップ領域は 44px 以上を満たす。
 * 例: <Button variant="primary" block to="/start">新規</Button>
 */
export function Button({ variant = 'default', size = 'md', block, to, className, children, type, disabled, onClick, ...rest }: ButtonProps) {
  const cls = [
    'btn',
    variant === 'primary' && 'btn--primary',
    variant === 'ghost' && 'btn--ghost',
    variant === 'danger' && 'btn--danger',
    size === 'sm' && 'btn--sm',
    size === 'round' && 'btn--round',
    block && 'btn--block',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  if (to !== undefined) {
    const guard = (e: MouseEvent<HTMLAnchorElement>) => {
      if (disabled) e.preventDefault();
      else (onClick as unknown as ((e: MouseEvent<HTMLAnchorElement>) => void) | undefined)?.(e);
    };
    return (
      <Link to={to} className={cls} aria-disabled={disabled || undefined} onClick={guard} {...(rest as object)}>
        {children}
      </Link>
    );
  }
  return (
    <button type={type ?? 'button'} className={cls} disabled={disabled} onClick={onClick} {...rest}>
      {children}
    </button>
  );
}
