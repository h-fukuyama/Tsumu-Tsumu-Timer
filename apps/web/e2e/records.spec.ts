import { expect, test, type Page } from '@playwright/test';
import { expectScreen, openLoggedIn, openFresh } from './helpers';

/**
 * 記録(S08 記録一覧 / S09 カテゴリ詳細 / S10 タスク詳細 / S14 分析)の確認。REC-001〜REC-015。
 * 要素は role + 表示文言で特定する。時計は helpers の openLoggedIn で 2026-12-06(日)12:00 JST に固定する。
 */

const tabs = (page: Page) => page.getByRole('navigation', { name: 'メインメニュー' });
const bar = (page: Page, name: string | RegExp) => page.getByRole('group', { name: '棒グラフ' }).getByRole('button', { name });
const readout = (page: Page) => page.locator('section[aria-label="グラフ"] .ui-readout');
const chartTitle = (page: Page) => page.locator('section[aria-label="グラフ"] > .label');
const seg = (page: Page, name: string) => page.getByRole('group', { name: '集計の単位' }).getByRole('button', { name, exact: true });
const total = (page: Page) => page.locator('section[aria-label="合計時間"]');
const period = (page: Page) => page.locator('.ui-period__label');
const trendCard = (page: Page, label: string) => page.locator('section[aria-label="傾向"] .card', { has: page.getByText(label, { exact: true }) });

/** 新規で開始する(ログイン済みの状態から /start を開いて入力する) */
async function startNew(page: Page, category: string, title: string) {
  await page.goto('/start');
  await page.getByRole('button', { name: category, exact: true }).click();
  await page.getByPlaceholder('本のタイトル・科目名').fill(title);
  await page.getByRole('button', { name: '開始', exact: true }).click();
  await expect(page).toHaveURL(/\/timer/);
}
const advance = (page: Page, ms: number) => page.clock.fastForward(ms);
const MIN = 60_000;
/** 一時的に中断する */
async function pauseTemporarily(page: Page) {
  await page.getByRole('button', { name: '中断', exact: true }).click();
  await page.getByRole('dialog', { name: '中断します' }).getByText('一時的に中断').click();
  await expect(page.getByRole('button', { name: '再開', exact: true })).toBeVisible();
}
/** 計測画面から、今回はここまで→途中のままにする→保存 */
async function finishAsHold(page: Page) {
  if (await page.getByRole('button', { name: '中断', exact: true }).count()) {
    await page.getByRole('button', { name: '中断', exact: true }).click();
    await page.getByRole('dialog', { name: '中断します' }).getByText('今回はここまで').click();
  } else {
    await page.getByRole('link', { name: '今回はここまで' }).click();
  }
  await expect(page.getByRole('heading', { name: '今回はここまで' })).toBeVisible();
  await page.getByRole('button', { name: '途中のままにする' }).click();
  await expect(page.getByText('保存しました')).toBeVisible();
}

test.describe('records', () => {
  // 並行実行で重いと、30秒の既定では足りないことがある(画面の不具合ではない)
  test.describe.configure({ timeout: 90_000 });

  test('REC-001 記録一覧の初期表示(今週・seed)', async ({ page }) => {
    await openLoggedIn(page, '/');
    await tabs(page).getByRole('link', { name: '記録' }).click();
    await expect.soft(page).toHaveURL(/\/records$/);
    await expectScreen(page, 'records');
    await expect.soft(page.getByRole('heading', { name: '記録', level: 1 })).toBeVisible();
    // 日・週・月(週が選択中)
    await expect.soft(seg(page, '日')).toHaveAttribute('aria-pressed', 'false');
    await expect.soft(seg(page, '週')).toHaveAttribute('aria-pressed', 'true');
    await expect.soft(seg(page, '月')).toHaveAttribute('aria-pressed', 'false');
    await expect.soft(period(page)).toContainText('今週');
    await expect.soft(period(page)).toContainText('11/30〜12/6');
    // 合計と内訳
    await expect.soft(total(page)).toContainText('合計');
    await expect.soft(total(page)).toContainText('13時間50分');
    await expect.soft(total(page)).toContainText('読書');
    await expect.soft(total(page)).toContainText('8時間40分');
    await expect.soft(total(page)).toContainText('勉強');
    await expect.soft(total(page)).toContainText('5時間10分');
    // 絞り込み
    const filter = page.getByRole('group', { name: '分類の絞り込み' });
    await expect.soft(filter.getByRole('button')).toHaveText(['すべて', '読書', '勉強']);
    await expect.soft(filter.getByRole('button', { name: 'すべて' })).toHaveAttribute('aria-pressed', 'true');
    // グラフ: 月〜日の7本
    await expect.soft(chartTitle(page)).toHaveText('日別');
    await expect.soft(page.getByRole('group', { name: '棒グラフ' }).getByRole('button')).toHaveCount(7);
    await expect.soft(page.locator('.ui-chart__xaxis')).toContainText('月火水木金土日');
    // 傾向
    const trend = page.locator('section[aria-label="傾向"]');
    await expect.soft(trend).toContainText('1回の平均');
    await expect.soft(trend).toContainText('最も多い曜日');
    await expect.soft(trend).toContainText('今週の合計');
    await expect.soft(trend).toContainText('1日あたり');
    // タスク
    const tasks = page.locator('section[aria-label="タスク"]');
    const rows = tasks.locator('.rec-trow');
    await expect.soft(rows).toHaveCount(5);
    const expected: [string, string, string][] = [
      ['読書 / 吾輩は猫である', '1:30:00', '途中'],
      ['読書 / 坊っちゃん', '3:30:00', '完了'],
      ['読書 / 三四郎', '5:45:00', '途中'],
      ['勉強 / 英語', '12:05:00', '途中'],
      ['勉強 / 宅建', '6:20:00', '途中'],
    ];
    for (const [name, time, status] of expected) {
      const row = rows.filter({ hasText: name.split(' / ')[1]! });
      await expect.soft(row).toHaveCount(1);
      await expect.soft(row).toContainText(name.split(' / ')[0]!);
      await expect.soft(row).toContainText(time);
      await expect.soft(row).toContainText(status);
    }
    await expect.soft(tasks).toContainText('タスクの時間は、これまでの累計です。');
    // 下部タブ
    await expect.soft(tabs(page).getByRole('link', { name: '記録' })).toHaveAttribute('aria-current', 'page');
  });

  test('REC-002 棒グラフの選択(読み出し・キーボード)', async ({ page }) => {
    await openLoggedIn(page, '/records');
    await expectScreen(page, 'records');
    // 最初は、最後のデータのある日(日)
    await expect(readout(page)).toContainText('12/6(日)');
    await expect(readout(page)).toContainText('2時間15分');
    await bar(page, /12\/5\(土\)/).click();
    await expect(readout(page)).toContainText('12/5(土)');
    await expect(readout(page)).toContainText('3時間35分');
    await bar(page, /12\/1\(火\)/).click();
    await expect(readout(page)).toContainText('12/1(火)');
    await expect(readout(page)).toContainText('0分');
    // aria-label の形と選択状態
    await expect(bar(page, '12/5(土) 3時間35分')).toHaveAttribute('aria-pressed', 'false');
    await bar(page, '12/5(土) 3時間35分').click();
    await expect(bar(page, '12/5(土) 3時間35分')).toHaveAttribute('aria-pressed', 'true');
    // ← →
    await page.keyboard.press('ArrowRight');
    await expect(bar(page, /12\/6\(日\)/)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(bar(page, /12\/4\(金\)/)).toHaveAttribute('aria-pressed', 'true');
    await expect(bar(page, /12\/5\(土\)/)).toHaveAttribute('aria-pressed', 'false');
  });

  test('REC-003 日・週・月の切り替えと期間の移動', async ({ page }) => {
    await openLoggedIn(page, '/records');
    await seg(page, '日').click();
    await expect(period(page)).toContainText('今日');
    await expect(period(page)).toContainText('12/6(日)');
    await expect(chartTitle(page)).toHaveText('時間帯別');
    await expect(total(page)).toContainText('2時間15分');
    await expect(page.locator('section[aria-label="傾向"]')).toContainText('最も多い時間帯');
    await expect(page.getByRole('button', { name: '次の日' })).toBeDisabled();
    await page.getByRole('button', { name: '前の日' }).click();
    await expect(period(page)).toContainText('昨日');
    await expect(period(page)).toContainText('12/5(土)');
    await expect(total(page)).toContainText('3時間35分');
    await page.getByRole('button', { name: '次の日' }).click();
    await expect(period(page)).toContainText('今日');
    await expect(page.getByRole('button', { name: '次の日' })).toBeDisabled();

    await seg(page, '月').click();
    await expect(period(page)).toContainText('直近30日');
    await expect(period(page)).toContainText('11/7〜12/6');
    await expect(chartTitle(page)).toHaveText('日別(30日間)');
    await expect(page.locator('section[aria-label="傾向"]')).toContainText('この30日の合計');
    await expect(page.getByRole('button', { name: '次の30日' })).toBeDisabled();
    await page.getByRole('button', { name: '前の30日' }).click();
    await expect(period(page)).toContainText('30日間');
    await expect(period(page)).not.toContainText('直近30日');
    await page.getByRole('button', { name: '次の30日' }).click();
    await expect(period(page)).toContainText('直近30日');

    await seg(page, '週').click();
    await expect(period(page)).toContainText('今週');
    await page.getByRole('button', { name: '前の週' }).click();
    await expect(period(page)).toContainText('先週');
    await expect(period(page)).toContainText('11/23〜11/29');
    await page.getByRole('button', { name: '次の週' }).click();
    await expect(period(page)).toContainText('今週');
    await expect(page.getByRole('button', { name: '次の週' })).toBeDisabled();
  });

  test('REC-004 分類の絞り込み(グラフとタスクが変わり、合計は全体のまま)', async ({ page }) => {
    await openLoggedIn(page, '/records');
    const filter = page.getByRole('group', { name: '分類の絞り込み' });
    const rows = page.locator('section[aria-label="タスク"] .rec-trow');
    await filter.getByRole('button', { name: '読書' }).click();
    await expect.soft(chartTitle(page)).toHaveText('日別(読書)');
    await expect.soft(rows).toHaveCount(3);
    await expect.soft(rows.filter({ hasText: '勉強' })).toHaveCount(0);
    await expect.soft(total(page)).toContainText('13時間50分');
    await filter.getByRole('button', { name: '勉強' }).click();
    await expect.soft(chartTitle(page)).toHaveText('日別(勉強)');
    await expect.soft(rows).toHaveCount(2);
    await expect.soft(rows.nth(0)).toContainText('英語');
    await expect.soft(rows.nth(1)).toContainText('宅建');
    await expect.soft(total(page)).toContainText('13時間50分');
    await filter.getByRole('button', { name: 'すべて' }).click();
    await expect.soft(chartTitle(page)).toHaveText('日別');
    await expect.soft(rows).toHaveCount(5);
  });

  test('REC-005 記録のない期間は0として表示される', async ({ page }) => {
    await openLoggedIn(page, '/records');
    const prev = page.getByRole('button', { name: '前の週' });
    // seed の過去の記録は 90 日前まで。13週前(97〜91日前)は、記録がない
    for (let i = 0; i < 13; i++) await prev.click();
    await expect(page.getByRole('group', { name: '棒グラフ' }).getByRole('button')).toHaveCount(7);
    await expect(total(page)).toContainText('0分');
    const trend = page.locator('section[aria-label="傾向"]');
    await expect(trendCard(page, '1回の平均')).toContainText('—');
    await expect(trendCard(page, '最も多い曜日')).toContainText('—');
    await expect(trend).toBeVisible();
    await expect(readout(page)).toContainText('0分');
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('REC-006 新しく記録した回が記録の集計に反映される', async ({ page }) => {
    await openLoggedIn(page, '/');
    // F1: 羅生門を開始 → 1時間 → 中断 → 3分 → 再開 → 1時間(02:00:00)
    await startNew(page, '読書', '羅生門');
    await advance(page, 60 * MIN);
    await pauseTemporarily(page);
    await advance(page, 3 * MIN);
    await page.getByRole('button', { name: '再開', exact: true }).click();
    await advance(page, 60 * MIN);
    await expect.soft(page.getByRole('timer', { name: '経過時間' })).toHaveText(/02:00:\d\d/);
    await finishAsHold(page);
    await page.getByRole('link', { name: 'ホームへ' }).click();
    await tabs(page).getByRole('link', { name: '記録' }).click();
    await expect.soft(period(page)).toContainText('今週');
    await expect.soft(total(page)).toContainText('15時間50分');
    await expect.soft(total(page)).toContainText('10時間40分');
    await expect.soft(total(page)).toContainText('5時間10分');
    await expect.soft(readout(page)).toContainText('12/6(日)');
    await expect.soft(readout(page)).toContainText('4時間15分');
    const row = page.locator('section[aria-label="タスク"] .rec-trow', { hasText: '羅生門' });
    await expect.soft(row).toHaveCount(1);
    await expect.soft(row).toContainText('読書');
    await expect.soft(row).toContainText(/2:00:\d\d/);
    await expect.soft(row).toContainText('途中');
  });

  test('REC-007 日をまたいだ回は開始日に集計される(JST)', async ({ page }) => {
    await openFresh(page, '/start', { login: true, clock: new Date('2026-12-06T23:50:00+09:00') });
    await page.getByRole('button', { name: '読書', exact: true }).click();
    await page.getByPlaceholder('本のタイトル・科目名').fill('徹夜');
    await page.getByRole('button', { name: '開始', exact: true }).click();
    await expect(page).toHaveURL(/\/timer/);
    await advance(page, 20 * MIN);
    await finishAsHold(page);
    await page.getByRole('link', { name: 'ホームへ' }).click();
    await tabs(page).getByRole('link', { name: '記録' }).click();
    await seg(page, '日').click();
    // いまは 12/7(月)0:10 JST
    await expect(period(page)).toContainText('12/7(月)');
    await expect(total(page)).toContainText('0分');
    await expect(total(page)).not.toContainText('時間');
    await page.getByRole('button', { name: '前の日' }).click();
    await expect(period(page)).toContainText('12/6(日)');
    await expect(total(page)).toContainText('2時間35分');
  });

  test('REC-008 カテゴリ詳細(読書): グラフ・傾向・タスク', async ({ page }) => {
    await openLoggedIn(page, '/records');
    await page.locator('.rec-legend').getByRole('link', { name: '読書' }).click();
    await expect.soft(page).toHaveURL(/\/records\/category\/c-read$/);
    await expectScreen(page, 'category');
    await expect.soft(page.getByRole('link', { name: '記録', exact: true }).first()).toBeVisible();
    await expect.soft(page.getByRole('heading', { name: '読書', level: 1 })).toBeVisible();
    await expect.soft(seg(page, '週')).toHaveAttribute('aria-pressed', 'true');
    await expect.soft(total(page)).toContainText('8時間40分');
    await expect.soft(trendCard(page, '1回の平均')).toContainText('42分');
    await expect.soft(trendCard(page, '最も多い曜日')).toContainText('土曜日');
    await expect.soft(trendCard(page, 'この30日の合計')).toContainText('35時間15分');
    await expect.soft(trendCard(page, 'この30日の合計')).toContainText('1日あたり 1時間10分');
    await expect.soft(page.getByRole('link', { name: '分析コメントを見る' })).toBeVisible();
    const rows = page.locator('.rec-trow');
    await expect.soft(rows).toHaveCount(3);
    const exp: [string, string, string, string][] = [
      ['吾輩は猫である', '途中', '1回', '1:30:00'],
      ['坊っちゃん', '完了', '2回', '3:30:00'],
      ['三四郎', '途中', '3回', '5:45:00'],
    ];
    for (const [n, st, cnt, t] of exp) {
      const r = rows.filter({ hasText: n });
      await expect.soft(r).toContainText(st);
      await expect.soft(r).toContainText(cnt);
      await expect.soft(r).toContainText(t);
    }
    await seg(page, '日').click();
    await expect.soft(chartTitle(page)).toHaveText('時間帯別');
    await expect.soft(period(page)).toContainText('12/6(日)');
    await seg(page, '月').click();
    await expect.soft(chartTitle(page)).toHaveText('日別(30日間)');
    await expect.soft(period(page)).toContainText('11/7〜12/6');
    await expect.soft(tabs(page).getByRole('link', { name: '記録' })).toHaveAttribute('aria-current', 'page');
    await rows.filter({ hasText: '坊っちゃん' }).click();
    await expect.soft(page).toHaveURL(/\/records\/task\/t-botchan$/);
  });

  test('REC-009 タスク詳細(坊っちゃん): 回ごとの記録とメモ', async ({ page }) => {
    await openLoggedIn(page, '/records/category/c-read');
    await page.locator('.rec-trow', { hasText: '坊っちゃん' }).click();
    await expectScreen(page, 'task');
    await expect(page.getByRole('heading', { name: '坊っちゃん', level: 1 })).toBeVisible();
    const head = page.locator('.tk-head');
    await expect(head).toContainText('読書');
    await expect(head).toContainText('完了');
    const summary = page.locator('section[aria-label="概要"]');
    await expect(summary).toContainText('3:30:00');
    await expect(summary).toContainText('回数');
    await expect(summary.locator('.tk-pair > div').nth(0)).toContainText('2回');
    await expect(summary.locator('.tk-pair > div').nth(1)).toContainText('2回');
    await expect(summary).toContainText('中断');
    // 回ごとの記録(新しい順)
    await expect(page.getByRole('heading', { name: '回ごとの記録' })).toBeVisible();
    const items = page.locator('.tk-sessions > li');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText(/#?2/);
    await expect(items.nth(0)).toContainText('12/5(土)');
    await expect(items.nth(0)).toContainText('2:00:00');
    await expect(items.nth(0)).toContainText('中断1回');
    await expect(items.nth(0)).toContainText('最後まで読了。結末は、あっさりしていた');
    await expect(items.nth(1)).toContainText('12/4(金)');
    await expect(items.nth(1)).toContainText('1:30:00');
    await expect(items.nth(1)).toContainText('中断1回');
    await expect(items.nth(1)).toContainText('第三章まで。坊っちゃんの気性が面白い');
    // 操作
    await expect(page.getByRole('button', { name: '時間を短くする' })).toHaveCount(2);
    await expect(items.nth(0).getByRole('button', { name: '時間を短くする' })).toBeVisible();
    await expect(items.nth(0).getByRole('button', { name: /削除/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'タスクを削除' })).toBeVisible();
    // 時間を増やす操作はない
    await expect(page.getByRole('button', { name: /増や|追加|長く/ })).toHaveCount(0);
    // 戻る
    await page.getByRole('link', { name: '戻る' }).click();
    await expect(page).toHaveURL(/\/records\/category\/c-read$/);
  });

  test('REC-010 記録済みの時間を短くする', async ({ page }) => {
    await openLoggedIn(page, '/records/task/t-botchan');
    const second = page.locator('.tk-sessions > li').nth(0);
    await second.getByRole('button', { name: '時間を短くする' }).click();
    const sheet = page.getByRole('dialog', { name: '時間を短くする' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText("2回目 12/5(土)");
    await expect(sheet).toContainText('現在の計測値');
    await expect(sheet.locator('output')).toHaveText('2:00:00');
    await expect(sheet.getByRole('button', { name: '変更する' })).toBeDisabled();
    await sheet.getByRole('button', { name: '5分短くする' }).click();
    await expect(sheet.locator('output')).toHaveText('1:55:00');
    await expect(sheet).toContainText('元の時間から 0:05:00 短くしています');
    await expect(sheet.getByRole('button', { name: '変更する' })).toBeEnabled();
    await sheet.getByRole('button', { name: '変更する' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('.toast.is-open')).toHaveText('記録しました');
    await expect(second).toContainText('1:55:00');
    await expect(second).toContainText('計測 2:00:00');
    await expect(page.locator('section[aria-label="概要"]')).toContainText('3:25:00');
    // 記録一覧にも反映
    await tabs(page).getByRole('link', { name: '記録' }).click();
    await expect(page.locator('.rec-trow', { hasText: '坊っちゃん' })).toContainText('3:25:00');
  });

  test('REC-011 短縮の上限は元の計測値(ちょうど元までは戻せるが、超えられない)', async ({ page }) => {
    await openLoggedIn(page, '/records/task/t-botchan');
    const second = page.locator('.tk-sessions > li').nth(0);
    const sheet = page.getByRole('dialog', { name: '時間を短くする' });
    const open = () => second.getByRole('button', { name: '時間を短くする' }).click();
    // 前提: REC-010 の後(1:55:00)
    await open();
    await sheet.getByRole('button', { name: '5分短くする' }).click();
    await sheet.getByRole('button', { name: '変更する' }).click();
    await expect(second).toContainText('1:55:00');
    await advance(page, 5000);
    await expect(page.locator('.toast.is-open')).toHaveCount(0);

    await open();
    await expect(sheet.locator('output')).toHaveText('1:55:00');
    const plus = sheet.getByRole('button', { name: /5分長くする/ });
    await plus.click();
    await expect(sheet.locator('output')).toHaveText('2:00:00');
    await expect(sheet).toContainText('元の時間のまま');
    await expect(plus).toBeDisabled();
    await expect(sheet.getByRole('slider', { name: '記録する時間' })).toHaveAttribute('max', '7200');
    await expect(sheet).toContainText('元の時間より長くはできません');
    // キャンセル
    const minus = sheet.getByRole('button', { name: '5分短くする' });
    await minus.click();
    await minus.click();
    await sheet.getByRole('button', { name: 'キャンセル' }).click();
    await expect(sheet).toBeHidden();
    await expect(second).toContainText('1:55:00');
    await expect(page.locator('.toast.is-open')).toHaveCount(0);
    // Esc
    await open();
    await minus.click();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(second).toContainText('1:55:00');
    await expect(page.locator('.toast.is-open')).toHaveCount(0);
    // 暗幕
    await open();
    await minus.click();
    await page.locator('.scrim.is-open').click({ position: { x: 10, y: 10 } });
    await expect(sheet).toBeHidden();
    await expect(second).toContainText('1:55:00');
    await expect(page.locator('.toast.is-open')).toHaveCount(0);
  });

  test('REC-012 回の削除(確認ダイアログ・集計から除外・最後の1件)', async ({ page }) => {
    await openLoggedIn(page, '/records/task/t-botchan');
    const items = page.locator('.tk-sessions > li');
    const dialog = page.getByRole('alertdialog', { name: 'この回の記録を削除しますか?' });
    await items.nth(1).getByRole('button', { name: /削除/ }).click();
    await expect.soft(dialog).toBeVisible();
    await expect.soft(dialog).toContainText('削除すると元に戻せません。');
    await dialog.getByRole('button', { name: 'やめる' }).click();
    await expect.soft(dialog).toBeHidden();
    await expect.soft(items).toHaveCount(2);
    // 削除する(1回目 #1)
    await items.nth(1).getByRole('button', { name: /削除/ }).click();
    await dialog.getByRole('button', { name: '削除する' }).click();
    await expect.soft(page.locator('.toast.is-open')).toHaveText('削除しました');
    await expect.soft(items).toHaveCount(1);
    await expect.soft(items.nth(0)).toContainText('12/5(土)');
    const summary = page.locator('section[aria-label="概要"]');
    await expect.soft(summary).toContainText('2:00:00');
    await expect.soft(summary.locator('.tk-pair > div').nth(0)).toContainText('1回');
    await expect.soft(summary.locator('.tk-pair > div').nth(1)).toContainText('1回');
    // 最後の1件
    await items.nth(0).getByRole('button', { name: /削除/ }).click();
    await dialog.getByRole('button', { name: '削除する' }).click();
    await expect.soft(page.getByText('記録はありません')).toBeVisible();
    await expect.soft(items).toHaveCount(0);
    // 集計から除外
    await tabs(page).getByRole('link', { name: '記録' }).click();
    await expect.soft(total(page)).toContainText('10時間20分');
    await expect.soft(page.locator('.rec-trow', { hasText: '坊っちゃん' })).not.toContainText('3:30:00');
  });

  test('REC-013 タスクの削除と、同じ名前の再利用', async ({ page }) => {
    await openLoggedIn(page, '/records/task/t-botchan');
    const dialog = page.getByRole('alertdialog', { name: 'このタスクと、すべての回の記録を削除しますか?' });
    await page.getByRole('button', { name: 'タスクを削除' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('削除すると元に戻せません。');
    await dialog.getByRole('button', { name: 'やめる' }).click();
    await expect(dialog).toBeHidden();
    await expectScreen(page, 'task');
    await page.getByRole('button', { name: 'タスクを削除' }).click();
    await dialog.getByRole('button', { name: '削除する' }).click();
    await expect(page).toHaveURL(/\/records\/category\/c-read$/);
    await expectScreen(page, 'category');
    await expect(page.locator('.rec-trow', { hasText: '坊っちゃん' })).toHaveCount(0);
    await expect(page.locator('.rec-trow')).toHaveCount(2);
    // 同じ名前で新規開始できる
    await tabs(page).getByRole('link', { name: '計測' }).click();
    await page.getByRole('link', { name: /新規/ }).click();
    await page.getByRole('button', { name: '読書', exact: true }).click();
    const title = page.getByPlaceholder('本のタイトル・科目名');
    await title.fill('坊っちゃん');
    await expect(title).not.toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('button', { name: '開始', exact: true })).toBeEnabled();
  });

  test('REC-014 分析(読書・直近30日): 表示・もう一度分析・戻る', async ({ page }) => {
    await openLoggedIn(page, '/records/category/c-read');
    await page.getByRole('link', { name: '分析コメントを見る' }).click();
    await expect.soft(page).toHaveURL(/\/records\/category\/c-read\/analysis$/);
    await expectScreen(page, 'analysis');
    await expect.soft(page.getByRole('heading', { name: '分析', level: 1 })).toBeVisible();
    await expect.soft(page.locator('.ana-scope')).toHaveText('読書 ・ 直近30日');
    const card = page.locator('section.ana');
    await expect.soft(card.getByRole('heading', { level: 2 })).toHaveText('週末に集まる読書時間');
    await expect.soft(card.locator('.ana-body')).not.toBeEmpty();
    const facts = page.getByRole('list', { name: '根拠の数字' });
    await expect.soft(facts.locator('li', { hasText: '平日の平均' })).toContainText('57分');
    await expect.soft(facts.locator('li', { hasText: '土日の平均' })).toContainText('1:39:00');
    await expect.soft(facts.locator('li', { hasText: '1回の平均' })).toContainText('42分');
    await expect.soft(page.getByText('集計データのみを使っています。メモは使いません。')).toBeVisible();
    // もう一度
    const again = page.getByRole('button', { name: 'もう一度分析する' });
    await again.click();
    await expect.soft(page.getByText('分析しています')).toBeVisible();
    await expect.soft(again).toBeDisabled();
    await advance(page, 1500);
    await expect.soft(page.getByText('分析しています')).toHaveCount(0);
    await expect.soft(card.getByRole('heading', { level: 2 })).toHaveText('週末に集まる読書時間');
    await expect.soft(again).toBeEnabled();
    // 戻る
    await page.getByRole('link', { name: 'カテゴリ詳細へ戻る' }).click();
    await expect.soft(page).toHaveURL(/\/records\/category\/c-read$/);
    await expect.soft(tabs(page).getByRole('link', { name: '記録' })).toHaveAttribute('aria-current', 'page');
    // 分析の画面でも、下部タブは「記録」が現在位置
    await page.getByRole('link', { name: '分析コメントを見る' }).click();
    await expect.soft(tabs(page).getByRole('link', { name: '記録' })).toHaveAttribute('aria-current', 'page');
  });

  test('REC-015 計測中に書いたメモが、終了後の回ごとの記録に出る', async ({ page }) => {
    await openLoggedIn(page, '/');
    await startNew(page, '読書', '羅生門');
    await page.getByLabel('メモ').fill('第3章まで');
    await advance(page, 5 * MIN);
    await finishAsHold(page);
    await page.getByRole('link', { name: 'ホームへ' }).click();
    await tabs(page).getByRole('link', { name: '記録' }).click();
    await page.locator('.rec-legend').getByRole('link', { name: '読書' }).click();
    await page.locator('.rec-trow', { hasText: '羅生門' }).click();
    await expectScreen(page, 'task');
    const first = page.locator('.tk-sessions > li').nth(0);
    await expect(first).toContainText(/0:05:\d\d/);
    await expect(first).toContainText('メモ');
    await expect(first).toContainText('第3章まで');
  });
});
