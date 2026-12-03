/** 現在時刻。テストで差し替えられるよう、Date.now() を直接使わずここを通す */
let source: () => number = () => Date.now();

export const now = (): number => source();

/** テスト用。引数なしで元に戻す */
export function setClock(fn?: () => number): void {
  source = fn ?? (() => Date.now());
}
