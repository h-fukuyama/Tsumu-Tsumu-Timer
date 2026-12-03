import { createContext, useContext } from 'react';

export interface ShellContextValue {
  /** シート・ダイアログを描く先(.phone の中)。まだ用意できていない間は null */
  overlayEl: HTMLElement | null;
  /** 背面(画面と下部タブ)を操作できなくする。返り値で戻す。シート・ダイアログが使う */
  lock: () => () => void;
  /** 小さな通知を出す。例: toast('保存しました') */
  toast: (message: string, durationMs?: number) => void;
}

export const ShellContext = createContext<ShellContextValue>({
  overlayEl: null,
  lock: () => () => undefined,
  toast: () => undefined,
});

export const useShell = () => useContext(ShellContext);

/** 小さな通知を出す関数を返す。例: const toast = useToast(); toast('保存しました') */
export function useToast(): ShellContextValue['toast'] {
  return useContext(ShellContext).toast;
}
