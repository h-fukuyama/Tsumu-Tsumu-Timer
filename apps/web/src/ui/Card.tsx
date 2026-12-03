import type { ElementType, HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** 淡い面(--tint)。集計の強調など */
  tint?: boolean;
  /** 描く要素(既定は div。section / a / li など) */
  as?: ElementType;
  /** as="a" のときなど */
  to?: string;
  href?: string;
  children: ReactNode;
}

/** すりガラス風のカード。1画面に面は3〜4枚まで。区切りは余白と点線の罫線で行う。 */
export function Card({ tint, as: Tag = 'div', className, children, ...rest }: CardProps) {
  return (
    <Tag className={['card', tint && 'card--tint', className].filter(Boolean).join(' ')} {...rest}>
      {children}
    </Tag>
  );
}

/** カードを2列に並べる(.span-2 を付けると2列ぶん) */
export function Bento({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={['bento', className].filter(Boolean).join(' ')} {...rest}>
      {children}
    </div>
  );
}

/** セクション見出し(小さなラベル+細い線) */
export function SectionTitle({ as: Tag = 'h2', className, children, ...rest }: HTMLAttributes<HTMLElement> & { as?: ElementType }) {
  return (
    <Tag className={['section-title', className].filter(Boolean).join(' ')} {...rest}>
      {children}
    </Tag>
  );
}
