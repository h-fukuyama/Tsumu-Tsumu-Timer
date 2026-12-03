import { expect, test, type Page } from '@playwright/test';
import { TODAY } from './helpers';

/**
 * TIMER 計測・今回はここまで・完了(S04, S06, S07)。ケースは e2e/test-cases.md の TIMER-001〜019。
 * テスト名の先頭がケースの id。
 *
 * 時計: 2026-12-06(日)12:00:01 JST で止めて(pauseAt)、進めるときは fastForward だけで進める。
 * 実時間では進まないので、「01:23:45」のような値を、そのまま比べられる。
 */

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** 時計を固定(止める)して、サンプルデータ・ログイン済みで path を開く */
async function boot(page: Page, path = '/') {
  await page.clock.install({ time: TODAY });
  await page.clock.pauseAt(new Date(TODAY.getTime() + SEC));
  const [pathname, search = ''] = path.split('?');
  const q = new URLSearchParams(search);
  q.set('reset', '1');
  q.set('login', '1');
  await page.goto(`${pathname}?${q.toString()}`);
}
const adv = (page: Page, ms: number) => page.clock.fastForward(ms);

const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();
const timerEl = (page: Page) => page.locator('.timer-xl');
const tabbar = (page: Page) => page.locator('.tabbar');
const regionOf = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const toggleBtn = (page: Page, name: '中断' | '再開') => page.getByRole('button', { name, exact: true });
const sheet = (page: Page) => page.getByRole('dialog', { name: '中断します' });
const finishLink = (page: Page) => page.getByRole('link', { name: '今回はここまで' });
const less5 = (page: Page) => page.getByRole('button', { name: '5分短くする' });
const more5 = (page: Page) => page.getByRole('button', { name: /^5分長くする/ });
const stepperValue = (page: Page) => page.locator('.ui-stepper__value');
const DUP = '同じ名前のタスクがあります。別の名前にしてください';

async function expectTimerState(page: Page, state: 'running' | 'paused') {
  await expect(page.locator('[data-screen="timer"]')).toHaveAttribute('data-state', state);
  await expect(page.locator('.top .status').locator(`[data-for="${state}"]`)).toBeVisible();
}

/** ホームから「新規」で開始する(ホーム → /start → /timer) */
async function startNewFromHome(page: Page, category: string, title: string) {
  await page.getByRole('link', { name: /^新規/ }).click();
  await expect(page).toHaveURL(/\/start$/);
  await page.getByRole('button', { name: category, exact: true }).click();
  await page.getByPlaceholder('本のタイトル・科目名').fill(title);
  await page.getByRole('button', { name: '開始', exact: true }).click();
  await expect(page).toHaveURL(/\/timer/);
  await expect(timerEl(page)).toHaveText('00:00:00');
}

async function pauseTemporarily(page: Page) {
  await toggleBtn(page, '中断').click();
  await sheet(page).getByRole('button', { name: '一時的に中断' }).click();
  await expect(toggleBtn(page, '再開')).toBeVisible();
  await expectTimerState(page, 'paused');
}

async function resume(page: Page) {
  await toggleBtn(page, '再開').click();
  await expect(toggleBtn(page, '中断')).toBeVisible();
  await expectTimerState(page, 'running');
}

/** 計測画面の「中断」→シートの「今回はここまで」→ S06 */
async function toFinishFromSheet(page: Page) {
  await toggleBtn(page, '中断').click();
  await sheet(page).getByRole('link', { name: '今回はここまで' }).click();
  await expect(page).toHaveURL(/\/finish/);
  await expect(page.getByRole('heading', { name: '今回はここまで', level: 1 })).toBeVisible();
}

/** F1: 「読書 / 羅生門」を新規で開始 → 1時間 → 一時的に中断 → 3分 → 再開 → 1時間。結果は 02:00:00・中断1回・計測中 */
async function prepareF1(page: Page) {
  await boot(page, '/');
  await startNewFromHome(page, '読書', '羅生門');
  await adv(page, HOUR);
  await pauseTemporarily(page);
  await adv(page, 3 * MIN);
  await resume(page);
  await adv(page, HOUR);
  await expect(timerEl(page)).toHaveText('02:00:00');
  await expect(page.locator('.meta')).toContainText('中断 1回');
}

const sessionIdOf = (page: Page) => new URL(page.url()).searchParams.get('session') ?? '';
/** 記録(/records)のタスク一覧の、そのタスクの行 */
const recordRow = (page: Page, title: string) => regionOf(page, 'タスク').getByRole('link').filter({ hasText: title });

test.describe('timer', () => {
  test('TIMER-001 計測画面の初期表示', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await expect(page.locator('.task')).toHaveText(/読書\s*\/\s*羅生門\s*・1回目/);
    await expectTimerState(page, 'running');
    await expect(page.locator('.top .status')).toContainText('計測中');
    await expect(page.getByRole('timer', { name: '経過時間' })).toHaveText('00:00:00');
    await expect(page.locator('.meta')).toContainText('中断 0回');
    await expect(page.getByRole('button', { name: '数字を隠す' })).toBeVisible();
    await expect(page.getByLabel('メモ')).toBeVisible();
    await expect(page.getByLabel('メモ')).toHaveAttribute('placeholder', '気づいたこと、ここまで進んだ範囲など');
    await expect(toggleBtn(page, '中断')).toBeVisible();
    await expect(finishLink(page)).toBeVisible();
    await expect(page.locator('span[data-for="running"]', { hasText: '画面を閉じても、時間は進みます。' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'ホームへ戻る(計測は続きます)' })).toBeVisible();
    await expect(tabbar(page)).toHaveCount(0);
    await expect(page).toHaveTitle('計測中 | Tsumu Tsumu Timer');
    await expect(page.locator('input[type="number"]')).toHaveCount(0);
    await expect(page.getByRole('spinbutton')).toHaveCount(0);
  });

  test('TIMER-002 計測中は時間が HH:MM:SS で進む', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await adv(page, SEC);
    await expect(timerEl(page)).toHaveText('00:00:01');
    await adv(page, 89 * SEC);
    await expect(timerEl(page)).toHaveText('00:01:30');
    await adv(page, HOUR + 22 * MIN + 15 * SEC);
    await expect(timerEl(page)).toHaveText('01:23:45');
  });

  test('TIMER-003 「中断」を押すとシートで選ばせる。キャンセル・暗幕・Esc では計測が続く(BR-15)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await toggleBtn(page, '中断').click();
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page)).toContainText('読書 / 羅生門 ・ 1回目');
    expect(norm(await sheet(page).getByRole('button', { name: /一時的に中断/ }).innerText())).toContain('1回目のまま、あとで続きから再開できます');
    expect(norm(await sheet(page).getByRole('link', { name: /今回はここまで/ }).innerText())).toContain('1回目を終えて記録します。続きは2回目から');
    await expect(sheet(page).getByRole('button', { name: 'キャンセル' })).toBeVisible();
    const inert = await page.evaluate(() => (document.querySelector('.screen') as HTMLElement).inert);
    expect(inert).toBe(true);
    // シートを開いただけでは中断されない
    await adv(page, MIN);
    await expect(timerEl(page)).toHaveText('00:01:00');
    await expect(page.locator('[data-screen="timer"]')).toHaveAttribute('data-state', 'running');
    await expect(page.locator('.meta')).toContainText('中断 0回');

    await sheet(page).getByRole('button', { name: 'キャンセル' }).click();
    await expect(sheet(page)).toBeHidden();
    await expect(toggleBtn(page, '中断')).toBeFocused();
    await expectTimerState(page, 'running');
    await adv(page, MIN);
    await expect(timerEl(page)).toHaveText('00:02:00');

    await toggleBtn(page, '中断').click();
    await expect(sheet(page)).toBeVisible();
    await page.locator('.scrim.is-open').click({ position: { x: 8, y: 8 } });
    await expect(sheet(page)).toBeHidden();
    await expect(toggleBtn(page, '中断')).toBeFocused();

    await toggleBtn(page, '中断').click();
    await expect(sheet(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toBeHidden();
    await expect(toggleBtn(page, '中断')).toBeFocused();
    await expectTimerState(page, 'running');
    await expect(page.locator('.meta')).toContainText('中断 0回');
    await expect(timerEl(page)).toHaveText('00:02:00');
  });

  test('TIMER-004 「一時的に中断」で止まり、中断回数が増える', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await adv(page, 5 * MIN);
    await expect(timerEl(page)).toHaveText('00:05:00');
    await pauseTemporarily(page);
    await adv(page, MIN);
    await expect(sheet(page)).toBeHidden();
    await expect(page.locator('.top .status')).toContainText('中断中');
    await expect(toggleBtn(page, '再開')).toBeVisible();
    await expect(page.locator('.meta')).toContainText('中断 1回');
    await expect(timerEl(page)).toHaveText('00:05:00');
    await expect(page.locator('span[data-for="paused"]', { hasText: '画面を閉じても、中断中のまま残ります。' })).toBeVisible();
    await expect(page).toHaveTitle('中断中 | Tsumu Tsumu Timer');
  });

  test('TIMER-005 中断中の「再開」は確認なしで続きから。中断していた時間は含まれない(BR-03)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await adv(page, 5 * MIN);
    await pauseTemporarily(page);
    await adv(page, 3 * MIN);
    await expect(timerEl(page)).toHaveText('00:05:00');
    await toggleBtn(page, '再開').click();
    // シートも確認も出さず、すぐ計測中に戻る
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expectTimerState(page, 'running');
    await expect(timerEl(page)).toHaveText('00:05:00');
    await adv(page, 2 * MIN);
    await expect(timerEl(page)).toHaveText('00:07:00');
    await expect(page.locator('.meta')).toContainText('中断 1回');
    await expect(page.locator('.task')).toContainText('1回目');
  });

  test('TIMER-006 中断回数は「一時的に中断」の回数。キャンセルと「今回はここまで」は数えない(BR-12)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    for (let i = 0; i < 2; i++) {
      await pauseTemporarily(page);
      await resume(page);
    }
    await expect(page.locator('.meta')).toContainText('中断 2回');
    await toggleBtn(page, '中断').click();
    await sheet(page).getByRole('button', { name: 'キャンセル' }).click();
    await expect(sheet(page)).toBeHidden();
    await expect(page.locator('.meta')).toContainText('中断 2回');
    await toFinishFromSheet(page);
    await expect(page.locator('.pair')).toHaveText(/中断\s*2\s*回/);
  });

  test('TIMER-007 「今回はここまで」へ進む3つの入口と「計測へ」で戻る操作', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    const expectFinish = async () => {
      await expect(page).toHaveURL(/\/finish\?session=/);
      await expect(page.getByRole('heading', { name: '今回はここまで', level: 1 })).toBeVisible();
      await expect(page.getByText('読書 / 羅生門 ・ 1回目')).toBeVisible();
      await expect(page.getByText('1 / 2')).toBeVisible();
    };
    // 入口1: 計測中の画面の「今回はここまで」
    await finishLink(page).click();
    await expectFinish();
    await page.getByRole('link', { name: '計測へ' }).click();
    await expect(page).toHaveURL(/\/timer/);
    await expectTimerState(page, 'running');
    // 入口2: 中断中の画面の「今回はここまで」
    await pauseTemporarily(page);
    await finishLink(page).click();
    await expectFinish();
    await page.getByRole('link', { name: '計測へ' }).click();
    await expectTimerState(page, 'paused');
    // 入口3: シートの「今回はここまで」
    await resume(page);
    await toggleBtn(page, '中断').click();
    await sheet(page).getByRole('link', { name: '今回はここまで' }).click();
    await expectFinish();
    await page.getByRole('link', { name: '計測へ' }).click();
    await expectTimerState(page, 'running');
  });

  test('TIMER-008 「数字を隠す」で数字が文字に変わり、計測は続く(REQ-024)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await adv(page, MIN);
    await expect(timerEl(page)).toHaveText('00:01:00');
    await page.getByRole('button', { name: '数字を隠す' }).click();
    await expect(page.getByRole('button', { name: '数字を表示' })).toBeVisible();
    await expect(timerEl(page)).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('.veil [data-for="running"]')).toBeVisible();
    await expect(page.locator('.veil [data-for="running"]')).toHaveText('計測中');
    await adv(page, MIN);
    await pauseTemporarily(page);
    await expect(page.locator('.veil [data-for="paused"]')).toBeVisible();
    await expect(page.locator('.veil [data-for="paused"]')).toHaveText('中断中');
    await resume(page);
    await expect(page.locator('.veil [data-for="running"]')).toBeVisible();
    await page.getByRole('button', { name: '数字を表示' }).click();
    await expect(page.getByRole('button', { name: '数字を隠す' })).toBeVisible();
    await expect(page.getByRole('timer', { name: '経過時間' })).toHaveText('00:02:00');
  });

  test('TIMER-009 メモの入力が端末に保存され、再読み込みしても残る', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    const memo = page.getByLabel('メモ');
    await memo.fill('第3章まで');
    await page.reload();
    await expect(page.getByLabel('メモ')).toHaveValue('第3章まで');
    await pauseTemporarily(page);
    await resume(page);
    await expect(page.getByLabel('メモ')).toHaveValue('第3章まで');
  });

  test('TIMER-010 アプリを閉じて開き直しても、時間は実時間で進み、状態が復元される', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await adv(page, 5 * MIN);
    await expect(timerEl(page)).toHaveText('00:05:00');
    // 閉じる → 10分 → 開き直す
    await page.goto('about:blank');
    await adv(page, 10 * MIN);
    await page.goto('/timer');
    await expectTimerState(page, 'running');
    await expect(timerEl(page)).toHaveText('00:15:00');
    // 中断中に再読み込みしても、止まったまま
    await pauseTemporarily(page);
    await page.reload();
    await expectTimerState(page, 'paused');
    await adv(page, 10 * MIN);
    await expect(timerEl(page)).toHaveText('00:15:00');

    // 別の回: 非表示の間も、時間は進む
    await page.goto('/?reset=1&login=1');
    await startNewFromHome(page, '読書', '羅生門');
    const setVisibility = (state: 'hidden' | 'visible') =>
      page.evaluate((s) => {
        Object.defineProperty(document, 'visibilityState', { value: s, configurable: true });
        Object.defineProperty(document, 'hidden', { value: s === 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);
    await setVisibility('hidden');
    await adv(page, 10 * MIN);
    await setVisibility('visible');
    await expect(timerEl(page)).toHaveText('00:10:00');
  });

  test('TIMER-011 計測画面への入り方(ホームへ戻る・パラメータなし・session指定)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await page.getByRole('link', { name: 'ホームへ戻る(計測は続きます)' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.banner')).toContainText('計測中');
    await page.locator('.banner').click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(page.locator('.task')).toHaveText(/読書\s*\/\s*羅生門/);
    await expectTimerState(page, 'running');
    await page.goto('/timer');
    await expect(page.locator('.task')).toHaveText(/読書\s*\/\s*羅生門/);
    await expectTimerState(page, 'running');
    await page.goto('/timer?session=s-eigo-4');
    await expect(page.locator('.task')).toHaveText(/勉強\s*\/\s*英語\s*・4回目/);
    await expectTimerState(page, 'paused');
    await expect(timerEl(page)).toHaveText('01:05:00');

    // 計測中も中断中もないとき: 英語の回を終えてから /timer を開く
    await page.goto('/?reset=1&login=1');
    await page.goto('/finish?session=s-eigo-4');
    await page.getByRole('button', { name: '途中のままにする' }).click();
    await expect(page.getByRole('heading', { name: '保存しました' })).toBeVisible();
    await page.goto('/timer');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('[data-screen="home"]')).toBeVisible();
  });

  test('TIMER-012 今回はここまで(S06)の表示', async ({ page }) => {
    await prepareF1(page);
    await toFinishFromSheet(page);
    await expect(page.getByRole('link', { name: '計測へ' })).toBeVisible();
    await expect(page.getByLabel('ステップ 1、全2')).toHaveText('1 / 2');
    await expect(page.getByText('読書 / 羅生門 ・ 1回目')).toBeVisible();
    await expect(page.locator('.pair')).toHaveText(/今回の時間2:00:00中断1回/);
    await expect(page.getByText('中断中の時間は含みません')).toBeVisible();
    await expect(page.getByText(/記録する時間.短くできます./)).toBeVisible();
    await expect(less5(page)).toHaveText('−5分');
    await expect(stepperValue(page)).toHaveText('2:00:00');
    await expect(more5(page)).toHaveText('+5分');
    await expect(more5(page)).toBeDisabled();
    await expect(page.getByText('元の時間より長くはできません')).toBeVisible();
    await expect(page.getByText('このタスクをどうしますか?')).toBeVisible();
    await expect(page.getByRole('button', { name: '完了にする' })).toBeVisible();
    await expect(page.getByRole('button', { name: '途中のままにする' })).toBeVisible();
    await adv(page, MIN);
    await expect(page.locator('.pair')).toHaveText(/今回の時間2:00:00/);
    await expect(page.getByRole('spinbutton')).toHaveCount(0);
    await expect(page.locator('input[type="number"], input[type="text"], textarea')).toHaveCount(0);
    await expect(tabbar(page)).toHaveCount(0);
  });

  test('TIMER-013 今回の時間の短縮と境界(元の時間・下限1分)', async ({ page }) => {
    await prepareF1(page);
    await toFinishFromSheet(page);
    await less5(page).click();
    await expect(stepperValue(page)).toHaveText('1:55:00');
    await expect(page.getByText('元の時間から 0:05:00 短くしています')).toBeVisible();
    await more5(page).click();
    await expect(stepperValue(page)).toHaveText('2:00:00');
    await expect(page.getByText('元の時間のまま')).toBeVisible();
    await expect(more5(page)).toBeDisabled();
    await expect(page.getByRole('slider', { name: '記録する時間' })).toHaveAttribute('max', '7200');

    // F0: 3分だけ計測した S06
    await prepareF0Again(page);
    await expect(stepperValue(page)).toHaveText('0:03:00');
    await less5(page).click();
    await expect(stepperValue(page)).toHaveText('0:01:00');
    await expect(less5(page)).toBeDisabled();
    await more5(page).click();
    await expect(stepperValue(page)).toHaveText('0:03:00');
    await expect(more5(page)).toBeDisabled();
  });

  test('TIMER-014 「完了にする」でタスクの完了画面(S07)へ。戻ると何も保存されない', async ({ page }) => {
    await prepareF1(page);
    await toFinishFromSheet(page);
    await less5(page).click();
    await expect(stepperValue(page)).toHaveText('1:55:00');
    await page.getByRole('button', { name: '完了にする' }).click();
    await expect(page.getByRole('heading', { name: 'タスクの完了', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: '戻る' })).toBeVisible();
    await expect(page.getByLabel('ステップ 2、全2')).toHaveText('2 / 2');
    await expect(page.getByText('読書 / 羅生門', { exact: true })).toBeVisible();
    const card = norm(await page.locator('.card').innerText());
    expect(card).toContain('回数 1回');
    expect(card).toContain('合計時間 1:55:00');
    expect(card).toContain('中断 1回');
    await expect(page.getByText(/記録する合計時間.短くできます./)).toBeVisible();
    await expect(less5(page)).toBeVisible();
    await expect(more5(page)).toBeDisabled();
    await expect(page.getByText('元の合計より長くはできません')).toBeVisible();
    await expect(page.getByRole('button', { name: '完了を確定する' })).toBeVisible();
    await expect(page.getByText('完了すると、続きは始められません')).toBeVisible();

    await page.getByRole('button', { name: '戻る' }).click();
    await expect(page.getByRole('heading', { name: '今回はここまで', level: 1 })).toBeVisible();
    await expect(stepperValue(page)).toHaveText('1:55:00');

    // まだ確定していない: 記録の一覧で羅生門は「完了」になっていない
    await page.getByRole('link', { name: '計測へ' }).click();
    await page.goto('/records');
    await expect(regionOf(page, 'タスク')).toBeVisible();
    await expect(recordRow(page, '羅生門')).not.toContainText('完了');
  });

  test('TIMER-015 タスクの完了を確定する(合計時間の短縮と上限)', async ({ page }) => {
    const sessionId = await completeRashomonAs1h50(page);
    await expect(page.getByRole('heading', { name: '記録しました' })).toBeVisible();
    await expect(page.getByText('読書 / 羅生門', { exact: true })).toBeVisible();
    await expect(page.locator('.stamp')).toHaveText('完了');
    const card = norm(await page.locator('.card').innerText());
    expect(card).toContain('回数 1回');
    expect(card).toContain('合計時間 1:50:00');
    expect(card).toContain('計測 1:55:00 から短縮');
    expect(card).toContain('中断 1回');
    await page.getByRole('link', { name: 'ホームへ' }).click();
    await expect(page).toHaveURL(/\/$/);

    // 確定後に /finish を開き直しても、二重に保存されない
    await page.goto(`/finish?session=${encodeURIComponent(sessionId)}`);
    await expect(page).toHaveURL(/\/$/);
    await page.goto('/records');
    const row = recordRow(page, '羅生門');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('完了');
    await expect(row).toContainText('1:50:00');
    // 回数は、タスク詳細で確認する(一覧には出ない)
    await row.click();
    await expect(page.getByRole('heading', { name: '羅生門', level: 1 })).toBeVisible();
    const summary = norm(await page.locator('section[aria-label="概要"]').innerText());
    expect(summary).toContain('合計 1:50:00');
    expect(summary).toContain('回数 1回');
    await expect(page.locator('.tk-sessions li')).toHaveCount(1);
  });

  test('TIMER-016 「途中のままにする」で回を確定して、ホームの途中のタスクに入る', async ({ page }) => {
    await prepareF1(page);
    await toFinishFromSheet(page);
    await page.getByRole('button', { name: '途中のままにする' }).click();
    await expect(page.getByRole('heading', { name: '保存しました' })).toBeVisible();
    await expect(page.getByText('読書 / 羅生門 ・ 1回目')).toBeVisible();
    const card = norm(await page.locator('.card').innerText());
    expect(card).toContain('今回の記録 2:00:00');
    expect(card).toContain('タスク 途中');
    await expect(page.getByText('続きは、ホームの「再開」から、次の回として始められます。')).toBeVisible();

    await page.getByRole('link', { name: 'ホームへ' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(regionOf(page, '今日の合計')).toContainText('4時間15分');
    expect(norm(await regionOf(page, '途中のタスク').innerText())).toContain('読書 / 羅生門 合計 2:00:00 ・ 1回');
    const paused = regionOf(page, '中断中').locator('li');
    await expect(paused).toHaveCount(1);
    await expect(paused).toContainText('勉強 / 英語');
    await expect(page.locator('.banner')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^新規/ })).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByRole('link', { name: /^再開/ })).not.toHaveAttribute('aria-disabled', 'true');

    await page.getByRole('link', { name: /^再開/ }).click();
    await expect(page).toHaveURL(/\/resume$/);
    const choice = page.locator('.choice').filter({ hasText: '読書 / 羅生門' });
    await expect(choice).toHaveCount(1);
    expect(norm(await choice.innerText())).toContain('最終 12/6');
  });

  test('TIMER-017 完了したタスクは再開できず、同名でも作れない(BR-10)', async ({ page }) => {
    await completeRashomonAs1h50(page);
    await page.getByRole('link', { name: 'ホームへ' }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(norm(await regionOf(page, '途中のタスク').innerText())).not.toContain('羅生門');
    expect(norm(await regionOf(page, '中断中').innerText())).not.toContain('羅生門');

    await page.getByRole('link', { name: /^再開/ }).click();
    await expect(page.locator('.choice').first()).toBeVisible();
    await expect(page.locator('.choice').filter({ hasText: '羅生門' })).toHaveCount(0);

    await page.goto('/start');
    await page.getByRole('button', { name: '読書', exact: true }).click();
    await page.getByPlaceholder('本のタイトル・科目名').fill('羅生門');
    await expect(page.getByText(DUP)).toBeVisible();
    await expect(page.getByRole('button', { name: '開始', exact: true })).toBeDisabled();

    await page.goto('/records');
    const row = recordRow(page, '羅生門');
    await expect(row).toContainText('完了');
    await expect(row).toContainText('1:50:00');
  });

  test('TIMER-018 シナリオ1: 1回で1冊を読み切る(要件 5.4)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', 'A');
    await adv(page, HOUR);
    await pauseTemporarily(page);
    await adv(page, 5 * MIN);
    await resume(page);
    await adv(page, HOUR);
    await pauseTemporarily(page);
    await adv(page, 5 * MIN);
    await resume(page);
    await adv(page, 2 * HOUR + 20 * MIN);
    await expect(timerEl(page)).toHaveText('04:20:00');
    await toFinishFromSheet(page);
    await expect(page.locator('.pair')).toHaveText(/今回の時間4:20:00中断2回/);
    await page.getByRole('button', { name: '完了にする' }).click();
    await expect(page.getByRole('heading', { name: 'タスクの完了', level: 1 })).toBeVisible();
    let card = norm(await page.locator('.card').innerText());
    expect(card).toContain('回数 1回');
    expect(card).toContain('合計時間 4:20:00');
    expect(card).toContain('中断 2回');
    await page.getByRole('button', { name: '完了を確定する' }).click();
    await expect(page.getByRole('heading', { name: '記録しました' })).toBeVisible();
    await expect(page.locator('.stamp')).toHaveText('完了');
    card = norm(await page.locator('.card').innerText());
    expect(card).toContain('回数 1回');
    expect(card).toContain('合計時間 4:20:00');
    expect(card).toContain('中断 2回');

    await page.goto('/records');
    const row = recordRow(page, 'A');
    await expect(row).toContainText('完了');
    await expect(row).toContainText('4:20:00');
  });

  test('TIMER-019 シナリオ2: 2回に分けて1冊を読み切る(要件 5.4)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', 'B');
    await adv(page, 30 * MIN);
    await pauseTemporarily(page);
    await adv(page, 5 * MIN);
    await resume(page);
    await adv(page, HOUR);
    await expect(timerEl(page)).toHaveText('01:30:00');
    await toFinishFromSheet(page);
    await expect(page.locator('.pair')).toHaveText(/今回の時間1:30:00中断1回/);
    await page.getByRole('button', { name: '途中のままにする' }).click();
    await expect(page.getByRole('heading', { name: '保存しました' })).toBeVisible();

    await adv(page, DAY);
    await page.getByRole('link', { name: 'ホームへ' }).click();
    await page.getByRole('link', { name: /^再開/ }).click();
    await page.locator('.choice').filter({ hasText: '読書 / B' }).click();
    await expect(page.getByRole('heading', { name: 'B', level: 1 })).toBeVisible();
    await expect(page.locator('.options .btn')).toHaveCount(1);
    expect(norm(await page.getByRole('button', { name: /新しい回を始める/ }).innerText())).toContain('2回目を 0:00:00 から開始します');
    await page.getByRole('button', { name: /新しい回を始める/ }).click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(page.locator('.task')).toHaveText(/読書\s*\/\s*B\s*・2回目/);
    await adv(page, HOUR);
    await pauseTemporarily(page);
    await adv(page, 5 * MIN);
    await resume(page);
    await adv(page, HOUR);
    await expect(timerEl(page)).toHaveText('02:00:00');
    await toFinishFromSheet(page);
    await expect(page.locator('.pair')).toHaveText(/今回の時間2:00:00中断1回/);
    await page.getByRole('button', { name: '完了にする' }).click();
    let card = norm(await page.locator('.card').innerText());
    expect(card).toContain('回数 2回');
    expect(card).toContain('合計時間 3:30:00');
    expect(card).toContain('中断 2回');
    await page.getByRole('button', { name: '完了を確定する' }).click();
    await expect(page.getByRole('heading', { name: '記録しました' })).toBeVisible();
    card = norm(await page.locator('.card').innerText());
    expect(card).toContain('回数 2回');
    expect(card).toContain('合計時間 3:30:00');
    expect(card).toContain('中断 2回');
  });
});

/** F0: 3分だけ計測した S06(TIMER-013)。サンプルから始め直す */
async function prepareF0Again(page: Page) {
  await page.goto('/?reset=1&login=1');
  await expect(page.locator('[data-screen="home"]')).toBeVisible();
  await startNewFromHome(page, '読書', '羅生門');
  await adv(page, 3 * MIN);
  await expect(timerEl(page)).toHaveText('00:03:00');
  await toFinishFromSheet(page);
}

/** F1 → S06 で −5分(1:55:00)→「完了にする」→ S07 で −5分・+5分・−5分(1:50:00)→「完了を確定する」。確定後の画面で止まる */
async function completeRashomonAs1h50(page: Page): Promise<string> {
  await prepareF1(page);
  await toFinishFromSheet(page);
  const sessionId = sessionIdOf(page);
  await less5(page).click();
  await expect(stepperValue(page)).toHaveText('1:55:00');
  await page.getByRole('button', { name: '完了にする' }).click();
  await expect(page.getByRole('heading', { name: 'タスクの完了', level: 1 })).toBeVisible();
  await less5(page).click();
  await expect(stepperValue(page)).toHaveText('1:50:00');
  await more5(page).click();
  await expect(stepperValue(page)).toHaveText('1:55:00');
  await expect(more5(page)).toBeDisabled();
  await less5(page).click();
  await expect(stepperValue(page)).toHaveText('1:50:00');
  await page.getByRole('button', { name: '完了を確定する' }).click();
  await expect(page.getByRole('heading', { name: '記録しました' })).toBeVisible();
  return sessionId;
}

