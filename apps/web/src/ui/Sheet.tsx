import type { FormEvent, ReactNode } from 'react';
import { Layer } from './Layer';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** シートの見出し(読み上げの名前にもなる) */
  title: string;
  /** 見出しの下の短い一文(任意) */
  description?: ReactNode;
  /** 渡すと <form> になり、Enter で送信できる */
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
}

/**
 * 下から出るシート(中断のしかた、時間を短くする、ニックネームの変更など)。
 * 暗幕・フォーカストラップ・Esc・背面の inert は、自動で行う。
 * 中には、押すとすぐ次へ進むボタン(.btn .btn--block)を並べる。
 */
export function Sheet({ open, onClose, title, description, onSubmit, children }: SheetProps) {
  return (
    <Layer kind="sheet" open={open} onClose={onClose} title={title} description={description} onSubmit={onSubmit}>
      {children}
    </Layer>
  );
}
