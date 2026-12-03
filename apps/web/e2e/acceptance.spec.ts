/**
 * 受け入れの観点で足りなかったシナリオ(レビューの UX-015 / UX2-008 / UX-016 / UX2-006 / UX-004)。
 * ケース表は e2e/test-cases.md の末尾(ACC-001〜)。
 */
import { expect, test, type Page } from '@playwright/test';
import { DEMO_PIN, enterPin, openFresh, openLoggedIn } from './helpers';

async function startNew(page: Page, category: string, title: string) {
  await page.goto('/start');
  await page.getByRole('button', { name: category, exact: true }).click();
  await page.getByPlaceholder('本のタイトル・科目名').fill(title);
  await page.getByRole('button', { name: '開始', exact: true }).click();
  await expect(page).toHaveURL(/\/timer/);
}

test('ACC-001 別の回が計測中のとき、ホームの「中断中」の行の「再開」と、新規・再開のタイルは、押せない', async ({ page }) => {
  await openLoggedIn(page, '/');
  await startNew(page, '読書', '羅生門');
  await page.goto('/');
  // 中断中の行(英語 4回目)の「再開」は、押せない
  await expect(page.getByRole('button', { name: /再開/ }).first()).toBeDisabled();
  // 新規・再開のタイルも、押せない(aria-disabled)。理由の表示は、UX-008 として、未対応
  await expect(page.getByRole('link', { name: /^新規/ })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('link', { name: /^再開/ })).toHaveAttribute('aria-disabled', 'true');
});

test('ACC-002 開始を素早く2回押しても、回は1つだけ作られる', async ({ page }) => {
  await openLoggedIn(page, '/start');
  await page.getByRole('button', { name: '読書', exact: true }).click();
  await page.getByPlaceholder('本のタイトル・科目名').fill('二重タップ');
  await page.getByRole('button', { name: '開始', exact: true }).dblclick();
  await expect(page).toHaveURL(/\/timer/);
  await page.goto('/records');
  await page.getByRole('link', { name: /二重タップ/ }).click();
  await expect(page.getByRole('heading', { name: '二重タップ' })).toBeVisible();
  await expect(page.getByRole('region', { name: '概要' })).toContainText('1回');
});

test('ACC-003 計測中に再読み込みしても、計測は続き、画面が復元される', async ({ page }) => {
  await openLoggedIn(page, '/');
  await startNew(page, '読書', '再読み込み');
  await page.reload();
  await expect(page).toHaveURL(/\/timer/);
  await expect(page.getByRole('button', { name: '中断', exact: true })).toBeVisible();
});

test('ACC-004 ロック中に再読み込みしても、ニックネームを入れると、PINを入れる前にロックが分かる(UX-016)', async ({ page }) => {
  await openFresh(page, '/login');
  // 間違ったPINを5回入れて、ロックする
  await page.locator('#loginNick').fill('たろう');
  // 失敗するPINを入れて、メッセージが出て、点が空に戻るまで待つ(4回)。5回目でロックされる
  for (let i = 0; i < 4; i++) {
    await enterPin(page, '000000');
    await expect(page.getByText('ニックネームまたはPINが違います', { exact: true })).toBeVisible();
    await expect(page.getByRole('img', { name: /6桁中0桁を入力済み/ })).toBeVisible();
  }
  await enterPin(page, '000000');
  await expect(page.getByText(/15分後にもう一度/)).toBeVisible();
  // 再読み込み(保存は残る)。ニックネームを入れて、ほかへ移ると、ロックの表示が出る
  await page.goto('/login');
  await page.locator('#loginNick').fill('たろう');
  await page.locator('#loginNick').blur();
  await expect(page.getByText(/15分後にもう一度/)).toBeVisible();
  void DEMO_PIN;
});

test('ACC-005 存在しないニックネームの詳細を直接開くと、短く知らせて一覧へ戻る(UX2-006)', async ({ page }) => {
  await openLoggedIn(page, '/everyone/いない人');
  await expect(page).toHaveURL(/\/everyone$/);
  await expect(page.getByText('そのニックネームの人は、いません')).toBeVisible();
});

test('ACC-006 みんなの詳細は、ニックネームが見出し(h1)になる(UX-004)', async ({ page }) => {
  await openLoggedIn(page, '/everyone/はなこ');
  await expect(page.getByRole('heading', { name: 'はなこ', level: 1 })).toBeVisible();
});
