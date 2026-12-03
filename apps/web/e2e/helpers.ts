import { expect, type Page } from '@playwright/test';

/**
 * E2E の共通の補助。テスト担当者が使う。
 * - 時計は 2026-12-06(日)12:00 JST に固定する(サンプルデータの「今日」。PoC と同じ日付になる)。
 * - 初期化は、URL の ?reset=1(保存済みのデータを捨ててサンプルから)。?login=1 を足すと、たろうでログイン済み。
 *   ?reset=1&temppin=1 は、仮のPINでログインした状態(強制のPIN変更)。
 */

export const TODAY = new Date('2026-12-06T12:00:00+09:00');
export const DEMO_PIN = '123456';

/** 時計を固定して(時間は進み続ける)、サンプルデータから始める。path は /login など */
export async function openFresh(page: Page, path = '/', options: { login?: boolean; tempPin?: boolean; clock?: Date | null } = {}) {
  if (options.clock !== null) await page.clock.install({ time: options.clock ?? TODAY });
  const q = new URLSearchParams({ reset: '1' });
  if (options.login) q.set('login', '1');
  if (options.tempPin) q.set('temppin', '1');
  const [pathname, search = ''] = path.split('?');
  const rest = new URLSearchParams(search);
  rest.forEach((v, k) => q.set(k, v));
  await page.goto(`${pathname}?${q.toString()}`);
}

/** ログイン済み(たろう)で始める */
export const openLoggedIn = (page: Page, path = '/') => openFresh(page, path, { login: true });

/** 画面の数字キーでPINを入力する(0〜9)。桁がそろうと、自動で送られる */
export async function enterPin(page: Page, pin: string) {
  for (const d of pin) await page.locator(`.keypad [data-key="${d}"]`).click();
}

/** いまの画面(各ページの根の要素の data-screen) */
export async function expectScreen(page: Page, name: string) {
  await expect(page.locator('[data-screen]').first()).toHaveAttribute('data-screen', name);
}

/** 時計を進める(分)。実際には待たない */
export async function advanceMinutes(page: Page, minutes: number) {
  await page.clock.fastForward(minutes * 60 * 1000);
}
