import type { FormEvent, ReactNode } from 'react';
import { Layer } from './Layer';

export interface DialogProps {
  open: boolean;
  /** Esc・暗幕で閉じるとき(「やめる」と同じ扱いにする) */
  onClose: () => void;
  /** 問いかけ(例: 「この回の記録を削除しますか?」) */
  title: string;
  /** 補足の一文(例: 「削除すると元に戻せません。」) */
  description?: ReactNode;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  /** ボタンなど。最初に押せる要素にフォーカスが入る(data-autofocus で指定できる。削除の確認は「やめる」に付ける) */
  children: ReactNode;
}

/** 中央の確認ダイアログ(role=alertdialog)。フォーカストラップ・Esc・背面の inert は自動。 */
export function Dialog({ open, onClose, title, description, onSubmit, children }: DialogProps) {
  return (
    <Layer kind="dialog" role="alertdialog" open={open} onClose={onClose} title={title} description={description} onSubmit={onSubmit}>
      {children}
    </Layer>
  );
}
