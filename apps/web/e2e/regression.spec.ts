// ラウンド3のレビューで見つかった見た目の不具合が、戻らないことの確認(R3-D01, R3-D02)
import { test, expect } from '@playwright/test';
import { openLoggedIn } from './helpers';

test('R3-D01 同期の保存後の通知が縦に伸びない', async ({ page }) => {
  await openLoggedIn(page, '/sync');
  const takken = page.locator('article').filter({ hasText: '勉強 / 宅建' });
  await takken.getByRole('button', { name: /別の名前で保存/ }).click();
  const sheet = page.getByRole('dialog', { name: '別の名前で保存' });
  await sheet.getByLabel('タスク名').fill('宅建 別冊');
  await sheet.getByRole('button', { name: '保存する' }).click();
  const toast = page.locator('.toast.is-open');
  await expect(toast).toBeVisible();
  const box = await toast.boundingBox();
  console.log('TOAST', JSON.stringify(box));
  expect(box!.height).toBeLessThan(80);
});

test('R3-D02 記録の合計カードの凡例が2列で、時間が名前の隣にある', async ({ page }) => {
  await openLoggedIn(page, '/records');
  const items = page.locator('.rec-legend > li');
  await expect(items).toHaveCount(2);
  const a = await items.nth(0).boundingBox();
  const b = await items.nth(1).boundingBox();
  console.log('LEGEND', JSON.stringify(a), JSON.stringify(b));
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(6);
  const num = await items.nth(0).locator('.num').boundingBox();
  const name = await items.nth(0).locator('.rec-legend__link').boundingBox();
  console.log('GAP name→time', num!.x - (name!.x + name!.width));
  expect(num!.x - (name!.x + name!.width)).toBeLessThan(20);
});
