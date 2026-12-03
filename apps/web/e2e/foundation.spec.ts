import { expect, test } from '@playwright/test';
import { expectScreen, openFresh, openLoggedIn } from './helpers';

/**
 * 土台(ルート・認証の入口・下部タブの出し分け・データ層の初期化)の確認。
 * 各画面の中身の確認は、画面ごとのテスト(*.spec.ts)で行う。
 */

test('未ログインで開くと /login へ行く', async ({ page }) => {
  await openFresh(page, '/');
  await expect(page).toHaveURL(/\/login$/);
  await expectScreen(page, 'login');
  await expect(page.locator('.tabbar')).toHaveCount(0);
});

test('ログイン済みでホームが開き、下部タブが出る', async ({ page }) => {
  await openLoggedIn(page, '/');
  await expect(page).toHaveURL(/\/$/);
  await expectScreen(page, 'home');
  const tabs = page.getByRole('navigation', { name: 'メインメニュー' });
  await expect(tabs.getByRole('link')).toHaveText(['計測', '記録', 'みんな', '設定']);
  await expect(tabs.getByRole('link', { name: '計測' })).toHaveAttribute('aria-current', 'page');
});

test('下部タブは、PoC と同じ画面にだけ出る', async ({ page }) => {
  await openLoggedIn(page, '/');
  const withTabs = ['/', '/records', '/records/category/c-read', '/records/task/t-botchan', '/records/category/c-read/analysis', '/everyone', '/everyone/はなこ', '/settings'];
  const withoutTabs = ['/start', '/resume', '/timer', '/finish', '/settings/pin', '/sync'];
  for (const p of withTabs) {
    await page.goto(p);
    await expect(page.locator('.tabbar'), p).toHaveCount(1);
  }
  for (const p of withoutTabs) {
    await page.goto(p);
    await expect(page.locator('.tabbar'), p).toHaveCount(0);
  }
});

test('契約のルートがすべて開ける(画面名が出る)', async ({ page }) => {
  await openLoggedIn(page, '/');
  const routes: [string, string][] = [
    ['/start', 'start'],
    ['/resume', 'resume'],
    ['/resume?task=t-eigo', 'resume'],
    ['/timer', 'timer'],
    ['/timer?session=s-eigo-4', 'timer'],
    ['/finish?session=s-eigo-4', 'finish'],
    ['/records', 'records'],
    ['/records/category/c-read', 'category'],
    ['/records/task/t-botchan', 'task'],
    ['/records/category/c-read/analysis', 'analysis'],
    ['/everyone', 'everyone'],
    ['/everyone/はなこ', 'everyone'],
    ['/settings', 'settings'],
    ['/settings/pin', 'pin'],
    ['/sync', 'sync'],
  ];
  for (const [path, screen] of routes) {
    await page.goto(path);
    await expectScreen(page, screen);
  }
});

test('仮のPINでログインした状態は、PINを変更するまで他の画面に進めない', async ({ page }) => {
  await openFresh(page, '/', { tempPin: true });
  await expect(page).toHaveURL(/\/settings\/pin\?forced=1$/);
  await page.goto('/records');
  await expect(page).toHaveURL(/\/settings\/pin\?forced=1$/);
});

test('?reset=1 のパラメータは、読み込み後に URL から取り除かれる', async ({ page }) => {
  await openFresh(page, '/login?tab=register');
  await expect(page).toHaveURL(/\/login\?tab=register$/);
});

test('データ層: サンプルデータが読み込まれ、状態の遷移が保存される', async ({ page }) => {
  await openLoggedIn(page, '/');
  // 画面は仮なので、画面のコンポーネントを通さず、保存された形(tsumu:v1)を確認する
  const doc = await page.evaluate(() => JSON.parse(localStorage.getItem('tsumu:v1') ?? 'null'));
  expect(doc.v).toBe(1);
  expect(doc.currentUserId).toBe('u-taro');
  expect(doc.tasks.map((t: { title: string }) => t.title)).toEqual(['吾輩は猫である', '坊っちゃん', '三四郎', '英語', '宅建']);
  const eigo4 = doc.sessions.find((s: { id: string }) => s.id === 's-eigo-4');
  expect(eigo4.session.state).toBe('paused');
});
