import { defineConfig } from '@playwright/test';

/**
 * E2E(画面遷移・操作の確認)。
 * - ブラウザは、インストール済みの Microsoft Edge(channel: 'msedge')。ブラウザのダウンロードはしない。
 * - ビルドした画面を vite preview で配信して確認する(npm run e2e -w @study-timer/web は、ビルドしてから実行する)。
 * - ポートは E2E_PORT(既定 4173)。ほかの作業とぶつからないように、並行して実行するときは別の番号にする。
 * - 時計は、テスト側で page.clock.install({ time: new Date('2026-12-06T12:00:00+09:00') }) で固定できる
 *   (アプリは Repository の now() = Date.now() で時刻を取る)。
 * - 作業中の画像・結果は apps/web/.artifacts/ に置く(git に入れない)。
 */
const PORT = Number(process.env.E2E_PORT || 4173);

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  outputDir: './.artifacts/test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './.artifacts/playwright-report' }]],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: 'msedge',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    colorScheme: 'dark',
    // PWA の Service Worker が、古い画面を返さないようにする
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    // E2E用のビルド(dist-e2e。テスト用のURLパラメータが有効)を配信する。本番のビルド(dist)では、無効
    command: `npx vite preview --outDir dist-e2e --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
