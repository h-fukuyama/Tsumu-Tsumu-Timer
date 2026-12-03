import { useEffect, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IconBack } from './icons';

export interface BackLinkProps {
  /** 戻り先のパス。-1 なら、ひとつ前の画面(履歴) */
  to: string | -1;
  /** 文言(既定「戻る」)。「計測へ」「記録」など */
  children?: ReactNode;
  /** 押したとき(遷移の前)に呼ぶ。例: 確認を始めた状態の取り消し */
  onClick?: () => void;
  className?: string;
  'aria-label'?: string;
}

/** 戻るリンク(44px以上のタップ領域)。 */
export function BackLink({ to, children = '戻る', onClick, className, ...rest }: BackLinkProps) {
  const navigate = useNavigate();
  const cls = `ui-back${className ? ` ${className}` : ''}`;
  if (to === -1) {
    return (
      <button
        type="button"
        className={cls}
        aria-label={rest['aria-label']}
        onClick={() => {
          onClick?.();
          navigate(-1);
        }}
      >
        <IconBack />
        {children}
      </button>
    );
  }
  return (
    <Link to={to} className={cls} aria-label={rest['aria-label']} onClick={onClick}>
      <IconBack />
      {children}
    </Link>
  );
}

/** 上部の行(左に戻る、右にステップ位置など)。 */
export function TopBar({ children, side }: { children?: ReactNode; side?: ReactNode }) {
  return (
    <div className="ui-topbar">
      {children}
      {side ? <span className="ui-topbar__side num">{side}</span> : null}
    </div>
  );
}

/** タブの題名を「画面名 | Tsumu Tsumu Timer」にする(PoC の <title> と同じ)。 */
export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} | Tsumu Tsumu Timer`;
  }, [title]);
}
