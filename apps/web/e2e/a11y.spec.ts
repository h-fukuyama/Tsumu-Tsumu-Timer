/**
 * アクセシビリティの自動検査(axe)。主要な画面で、深刻(serious)と重大(critical)な違反が0であること。
 * 色のコントラストは、すりガラス・グローの背景で、自動の判定が不正確になることがあるため、
 * 別に、画面設計の確認(デザインレビュー)で見ている。ここでは、それ以外のルールを検査する。
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { openFresh, openLoggedIn } from './helpers';

async function check(page: Page, name: string) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).disableRules(['color-contrast']).analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const summary = bad.map((v) => `${v.id}(${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(summary, `${name} のアクセシビリティ違反`).toEqual([]);
}

test('A11Y-001 ログイン', async ({ page }) => {
  await openFresh(page, '/login');
  await check(page, 'ログイン');
});

for (const [name, path] of [
  ['ホーム', '/'],
  ['新規', '/start'],
  ['再開', '/resume'],
  ['計測中(中断中の回)', '/timer?session=s-eigo-4'],
  ['記録', '/records'],
  ['カテゴリ詳細', '/records/category/c-read'],
  ['タスク詳細', '/records/task/t-botchan'],
  ['分析', '/records/category/c-read/analysis'],
  ['みんな', '/everyone'],
  ['みんなの詳細', '/everyone/はなこ'],
  ['設定', '/settings'],
  ['同期の確認', '/sync'],
] as const) {
  test(`A11Y ${name}`, async ({ page }) => {
    await openLoggedIn(page, path);
    await page.waitForLoadState('networkidle');
    await check(page, name);
  });
}
