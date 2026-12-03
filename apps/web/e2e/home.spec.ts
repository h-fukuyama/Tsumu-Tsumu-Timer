import { expect, test, type Page } from '@playwright/test';
import { TODAY, enterPin, openFresh } from './helpers';

/**
 * HOME ホーム・新規・再開(S01, S02, S03, S05)。ケースは e2e/test-cases.md の HOME-001〜021。
 * テスト名の先頭がケースの id。
 *
 * 時計: 2026-12-06(日)12:00:01 JST で止めて(pauseAt)、進めるときは fastForward だけで進める。
 * 実時間では進まないので、「00:05:00」のような値を、そのまま比べられる。
 * 止まった時計の上では、PINの自動送信(setTimeout)などの時間待ちは進まない。それらを使うケース(HOME-008)は、時計を止めない。
 */

const SEC = 1000;
const MIN = 60 * SEC;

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

const timerEl = (page: Page) => page.locator('.timer-xl');
const tabbar = (page: Page) => page.locator('.tabbar');
const mainTabs = (page: Page) => page.getByRole('navigation', { name: 'メインメニュー' });
const regionOf = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const newTile = (page: Page) => page.getByRole('link', { name: /^新規/ });
const resumeTile = (page: Page) => page.getByRole('link', { name: /^再開/ });
const backLink = (page: Page) => page.getByRole('link', { name: '戻る' });
const titleInput = (page: Page) => page.getByPlaceholder('本のタイトル・科目名');
const addCategoryInput = (page: Page) => page.getByPlaceholder('新しいカテゴリ名');
const chip = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const startBtn = (page: Page) => page.getByRole('button', { name: '開始', exact: true });
const DUP = '同じ名前のタスクがあります。別の名前にしてください';

/** ホームから「新規」で開始する(ホーム → /start → /timer) */
async function startNewFromHome(page: Page, category: string, title: string) {
  await newTile(page).click();
  await expect(page).toHaveURL(/\/start$/);
  await chip(page, category).click();
  await titleInput(page).fill(title);
  await startBtn(page).click();
  await expect(page).toHaveURL(/\/timer/);
  await expect(timerEl(page)).toBeVisible();
}

async function backToHomeFromTimer(page: Page) {
  await page.getByRole('link', { name: 'ホームへ戻る(計測は続きます)' }).click();
  await expect(page).toHaveURL(/\/$/);
}

async function pauseTemporarily(page: Page) {
  await page.getByRole('button', { name: '中断', exact: true }).click();
  await page.getByRole('dialog', { name: '中断します' }).getByRole('button', { name: '一時的に中断' }).click();
  await expect(page.getByRole('button', { name: '再開', exact: true })).toBeVisible();
}

async function expectTimerState(page: Page, state: 'running' | 'paused') {
  await expect(page.locator('[data-screen="timer"]')).toHaveAttribute('data-state', state);
  await expect(page.locator('.top .status').locator(`[data-for="${state === 'running' ? 'running' : 'paused'}"]`)).toBeVisible();
}

/** 計測画面の「中断」→シートの「今回はここまで」 */
async function toFinishFromSheet(page: Page) {
  await page.getByRole('button', { name: '中断', exact: true }).click();
  await page.getByRole('dialog', { name: '中断します' }).getByRole('link', { name: '今回はここまで' }).click();
  await expect(page.getByRole('heading', { name: '今回はここまで' })).toBeVisible();
}

const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();

test.describe('home', () => {
  test('HOME-001 ホームの初期表示(seed)', async ({ page }) => {
    await boot(page, '/');
    await expect(page.locator('.today .date')).toHaveText(/12月6日[(（]日[)）]/);
    await expect(page.getByRole('region', { name: '今日の合計' })).toContainText('2時間15分');

    await expect(newTile(page)).toContainText('新しく始める');
    await expect(newTile(page)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(resumeTile(page)).toContainText('続きから');
    await expect(resumeTile(page)).not.toHaveAttribute('aria-disabled', 'true');

    const paused = regionOf(page, '中断中');
    await expect(paused).toBeVisible();
    await expect(paused).toContainText('勉強 / 英語');
    expect(norm(await paused.innerText())).toContain('4回目 ・ 1:05:00 で中断');
    await expect(paused.getByRole('button', { name: /再開/ })).toBeVisible();
    await expect(paused.getByRole('link', { name: /今回はここまで/ })).toBeVisible();

    const hold = regionOf(page, '途中のタスク');
    await expect(hold.getByRole('link')).toHaveCount(3);
    const text = norm(await hold.innerText());
    expect(text).toContain('読書 / 吾輩は猫である 合計 1:30:00 ・ 1回');
    expect(text).toContain('読書 / 三四郎 合計 5:45:00 ・ 3回');
    expect(text).toContain('勉強 / 宅建 合計 6:20:00 ・ 2回');
    expect(text).not.toContain('英語');
    expect(text).not.toContain('坊っちゃん');

    await expect(mainTabs(page).getByRole('link')).toHaveText(['計測', '記録', 'みんな', '設定']);
    await expect(mainTabs(page).getByRole('link', { name: '計測' })).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.banner')).toHaveCount(0);
    await expect(page.getByText('未送信')).toHaveCount(0);
  });

  test('HOME-002 新規・再開への遷移と戻る', async ({ page }) => {
    await boot(page, '/');
    await newTile(page).click();
    await expect(page).toHaveURL(/\/start$/);
    await expect(page.getByRole('heading', { name: '新規', level: 1 })).toBeVisible();
    await backLink(page).click();
    await expect(page).toHaveURL(/\/$/);
    await resumeTile(page).click();
    await expect(page).toHaveURL(/\/resume$/);
    await expect(page.getByRole('heading', { name: '再開', level: 1 })).toBeVisible();
    await backLink(page).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('HOME-003 「途中のタスク」の行から確認画面へ(一覧を経由しない)', async ({ page }) => {
    await boot(page, '/');
    await regionOf(page, '途中のタスク').getByRole('link', { name: /三四郎/ }).click();
    await expect(page).toHaveURL(/\/resume\?task=t-sanshiro$/);
    await expect(page.locator('.head .label')).toHaveText('読書');
    await expect(page.getByRole('heading', { name: '三四郎', level: 1 })).toBeVisible();
    const card = page.locator('.card');
    expect(norm(await card.innerText())).toContain('合計時間 5:45:00');
    expect(norm(await card.innerText())).toContain('回数 3回');
    expect(norm(await card.innerText())).toContain('最終 11/29');
    const newBtn = page.getByRole('button', { name: /新しい回を始める/ });
    await expect(newBtn).toBeVisible();
    expect(norm(await newBtn.innerText())).toContain('4回目を 0:00:00 から開始します');
    await expect(page.getByRole('button', { name: /中断したところから再開/ })).toHaveCount(0);
    await backLink(page).click();
    await expect(page).toHaveURL(/\/resume$/);
    await expect(page.getByRole('heading', { name: '再開', level: 1 })).toBeVisible();
  });

  test('HOME-004 「中断中」の行の「再開」は確認なしで同じ回の続きから', async ({ page }) => {
    await boot(page, '/');
    await regionOf(page, '中断中').getByRole('button', { name: /再開/ }).click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(page.locator('.task')).toHaveText(/勉強\s*\/\s*英語\s*・4回目/);
    await expectTimerState(page, 'running');
    await expect(timerEl(page)).toHaveText('01:05:00');
    await adv(page, 5 * SEC);
    await expect(timerEl(page)).toHaveText('01:05:05');
    await expect(page.locator('.meta')).toContainText('中断 1回');
  });

  test('HOME-005 「中断中」の行の「今回はここまで」→途中のままにする→ホーム', async ({ page }) => {
    await boot(page, '/');
    await regionOf(page, '中断中').getByRole('link', { name: /今回はここまで/ }).click();
    await expect(page).toHaveURL(/\/finish\?session=s-eigo-4$/);
    await expect(page.getByRole('heading', { name: '今回はここまで', level: 1 })).toBeVisible();
    await expect(page.getByText('勉強 / 英語 ・ 4回目')).toBeVisible();
    await expect(page.locator('.pair')).toHaveText(/今回の時間1:05:00中断1回/);
    await expect(page.getByText('1 / 2')).toBeVisible();

    await page.getByRole('button', { name: '途中のままにする' }).click();
    await expect(page.getByRole('heading', { name: '保存しました' })).toBeVisible();
    expect(norm(await page.locator('.card').innerText())).toContain('今回の記録 1:05:00');
    expect(norm(await page.locator('.card').innerText())).toContain('タスク 途中');

    await page.getByRole('link', { name: 'ホームへ' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(regionOf(page, '中断中')).toHaveCount(0);
    const hold = regionOf(page, '途中のタスク');
    expect(norm(await hold.innerText())).toContain('勉強 / 英語 合計 12:05:00 ・ 4回');
  });

  test('HOME-006 計測中はバナーが出て、新規・再開は押せない(BR-08)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await backToHomeFromTimer(page);

    const banner = page.locator('.banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('計測中');
    await expect(banner).toContainText('読書 / 羅生門');
    await expect(newTile(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(resumeTile(page)).toHaveAttribute('aria-disabled', 'true');
    await newTile(page).click({ force: true });
    await expect(page.getByText('計測中の回があります')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await resumeTile(page).click({ force: true });
    await expect(page).toHaveURL(/\/$/);

    await adv(page, MIN);
    await banner.click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(timerEl(page)).toHaveText('00:01:00');
  });

  test('HOME-007 別タスクが中断中でも新規・再開ができ、中断中の回は残って止まったまま(BR-13)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await backToHomeFromTimer(page);
    const paused = regionOf(page, '中断中');
    expect(norm(await paused.innerText())).toContain('勉強 / 英語');
    expect(norm(await paused.innerText())).toContain('4回目 ・ 1:05:00 で中断');
    await adv(page, 10 * MIN);
    expect(norm(await paused.innerText())).toContain('4回目 ・ 1:05:00 で中断');

    await page.locator('.banner').click();
    await expect(timerEl(page)).toHaveText('00:10:00');
    await pauseTemporarily(page);
    await backToHomeFromTimer(page);
    const rows = regionOf(page, '中断中').locator('li');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: '読書 / 羅生門' })).toHaveCount(1);
    await expect(rows.filter({ hasText: '勉強 / 英語' })).toHaveCount(1);
    for (let i = 0; i < 2; i++) {
      await expect(rows.nth(i).getByRole('button', { name: /再開/ })).toBeVisible();
      await expect(rows.nth(i).getByRole('link', { name: /今回はここまで/ })).toBeVisible();
    }
    expect(norm(await rows.filter({ hasText: '勉強 / 英語' }).innerText())).toContain('4回目 ・ 1:05:00 で中断');
  });

  test('HOME-008 空の状態(記録がない新しい利用者)', async ({ page }) => {
    // 時計は止めない(PINの自動送信が時間で動くため)
    await openFresh(page, '/login?tab=register', { clock: null });
    await page.getByLabel('ニックネーム').fill('ゆうこ');
    await page.getByRole('button', { name: '次へ' }).click();
    await expect(page.getByText('PINを決めます')).toBeVisible();
    await enterPin(page, '135790');
    await expect(page.getByText('もう一度入力します')).toBeVisible();
    await enterPin(page, '135790');
    await expect(page.getByText('登録しました')).toBeVisible();
    await page.getByRole('link', { name: 'はじめる' }).or(page.getByRole('button', { name: 'はじめる' })).click();
    await expect(page).toHaveURL(/\/$/);

    // 以降は expect.soft(ホームと記録の両方の不足を、一度に報告するため)
    await expect.soft(page.getByText('まだ記録がありません。『新規』から計測を始めましょう')).toBeVisible();
    await expect(page.getByRole('region', { name: '今日の合計' })).toContainText('0分');
    await expect(regionOf(page, '中断中')).toHaveCount(0);
    await expect(regionOf(page, '途中のタスク')).toHaveCount(0);

    await mainTabs(page).getByRole('link', { name: '記録' }).click();
    await expect(page).toHaveURL(/\/records$/);
    await expect.soft(page.getByText('まだ記録がありません。『新規』から計測を始めましょう')).toBeVisible();
  });

  test('HOME-009 新規開始画面の初期表示', async ({ page }) => {
    await boot(page, '/start');
    await expect(backLink(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: '新規', level: 1 })).toBeVisible();
    await expect(page.getByRole('region', { name: /カテゴリ.必須./ })).toBeVisible();
    await expect(chip(page, '読書')).toHaveAttribute('aria-pressed', 'false');
    await expect(chip(page, '勉強')).toHaveAttribute('aria-pressed', 'false');
    await expect(addCategoryInput(page)).toBeVisible();
    await expect(page.getByRole('button', { name: '追加', exact: true })).toBeDisabled();
    await expect(page.getByText(/詳細.必須./)).toBeVisible();
    await expect(titleInput(page)).toBeVisible();
    await expect(startBtn(page)).toBeDisabled();
    await expect(page.getByText('これまでの詳細')).toHaveCount(0);
    await expect(tabbar(page)).toHaveCount(0);
  });

  test('HOME-010 新規開始(カテゴリ+詳細)で 00:00:00 から計測が始まる', async ({ page }) => {
    await boot(page, '/start');
    await chip(page, '読書').click();
    await expect(chip(page, '読書')).toHaveAttribute('aria-pressed', 'true');
    await titleInput(page).fill('羅生門');
    await expect(startBtn(page)).toBeEnabled();
    await startBtn(page).click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(page.locator('.task')).toHaveText(/読書\s*\/\s*羅生門\s*・1回目/);
    await expectTimerState(page, 'running');
    await expect(timerEl(page)).toHaveText('00:00:00');
    await expect(page.locator('.meta')).toContainText('中断 0回');
    await adv(page, SEC);
    await expect(timerEl(page)).toHaveText('00:00:01');
  });

  test('HOME-011 新規開始の必須入力(カテゴリ・詳細が空なら開始できない)', async ({ page }) => {
    await boot(page, '/start');
    await titleInput(page).fill('羅生門');
    await expect(startBtn(page)).toBeDisabled();
    await titleInput(page).fill('');
    await chip(page, '読書').click();
    await expect(startBtn(page)).toBeDisabled();
    await titleInput(page).fill('   ');
    await expect(startBtn(page)).toBeDisabled();
    await titleInput(page).fill('　　');
    await expect(startBtn(page)).toBeDisabled();
    await titleInput(page).fill('羅生門');
    await expect(startBtn(page)).toBeEnabled();
  });

  test('HOME-012 詳細は50文字まで(49・50・51文字の境界)', async ({ page }) => {
    await boot(page, '/start');
    await chip(page, '読書').click();
    const input = titleInput(page);
    await input.pressSequentially('あ'.repeat(49));
    await expect(input).toHaveValue('あ'.repeat(49));
    await expect(startBtn(page)).toBeEnabled();
    await input.fill('');
    await input.pressSequentially('あ'.repeat(50));
    await expect(input).toHaveValue('あ'.repeat(50));
    await expect(startBtn(page)).toBeEnabled();
    await input.fill('');
    await input.pressSequentially('あ'.repeat(51));
    await expect(input).toHaveValue('あ'.repeat(50));
    await startBtn(page).click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(page.locator('.task b')).toHaveText('あ'.repeat(50));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow).toBe(false);
  });

  test('HOME-013 同名のタスクは作れない(完了・途中とも。BR-10)', async ({ page }) => {
    await boot(page, '/start');
    await chip(page, '読書').click();
    const input = titleInput(page);
    for (const dup of ['三四郎', '坊っちゃん', '三四郎 ']) {
      await input.fill(dup);
      await expect(page.getByText(DUP)).toBeVisible();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await expect(startBtn(page)).toBeDisabled();
      await expect(page).toHaveURL(/\/start$/);
    }
    await input.fill('三四郎2');
    await expect(page.getByText(DUP)).toHaveCount(0);
    await expect(startBtn(page)).toBeEnabled();
    await input.fill('三四郎');
    await expect(page.getByText(DUP)).toBeVisible();
    await chip(page, '勉強').click();
    await expect(page.getByText(DUP)).toHaveCount(0);
    await expect(startBtn(page)).toBeEnabled();
  });

  test('HOME-014 カテゴリの追加(追加すると選択済みになる・境界・重複)', async ({ page }) => {
    await boot(page, '/start');
    const add = page.getByRole('button', { name: '追加', exact: true });
    await addCategoryInput(page).fill('   ');
    await expect(add).toBeDisabled();
    await addCategoryInput(page).fill('料理');
    await add.click();
    await expect(chip(page, '料理')).toHaveAttribute('aria-pressed', 'true');
    await expect(addCategoryInput(page)).toHaveValue('');
    await expect(page.getByText('これまでの詳細')).toHaveCount(0);
    await titleInput(page).fill('カレー');
    await startBtn(page).click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(page.locator('.task')).toHaveText(/料理\s*\/\s*カレー\s*・1回目/);

    // 別の回(計測中のままでも、入力の確認はできる)
    await page.goto('/start');
    await addCategoryInput(page).pressSequentially('あ'.repeat(21));
    await expect(addCategoryInput(page)).toHaveValue('あ'.repeat(20));
    await add.click();
    await expect(chip(page, 'あ'.repeat(20))).toHaveAttribute('aria-pressed', 'true');

    await addCategoryInput(page).fill('読書');
    await addCategoryInput(page).press('Enter');
    await expect(page.getByRole('button', { name: '読書', exact: true })).toHaveCount(1);
    await expect(chip(page, '読書')).toHaveAttribute('aria-pressed', 'true');
    await expect(addCategoryInput(page)).toHaveValue('');
  });

  test('HOME-015 「これまでの詳細」の表示と、押すと入力欄に入る', async ({ page }) => {
    await boot(page, '/start');
    await chip(page, '読書').click();
    const items = page.locator('.suggest-list li');
    await expect(items).toHaveCount(3);
    await expect(items.filter({ hasText: '坊っちゃん' })).toContainText('完了');
    await expect(items.filter({ hasText: '三四郎' })).toContainText('途中');
    await expect(items.filter({ hasText: '吾輩は猫である' })).toContainText('途中');
    await items.filter({ hasText: '三四郎' }).getByRole('button').click();
    await expect(titleInput(page)).toHaveValue('三四郎');
    await expect(page.getByText(DUP)).toBeVisible();
    await expect(startBtn(page)).toBeDisabled();
    await chip(page, '勉強').click();
    await expect(items).toHaveCount(2);
    await expect(items.filter({ hasText: '英語' })).toContainText('途中');
    await expect(items.filter({ hasText: '宅建' })).toContainText('途中');
    await expect(items.filter({ hasText: '三四郎' })).toHaveCount(0);
  });

  test('HOME-016 計測中にURLを直接開いて新規・再開しようとしても二重に計測できない(BR-08)', async ({ page }) => {
    await boot(page, '/');
    await startNewFromHome(page, '読書', '羅生門');
    await page.goto('/start');
    await chip(page, '勉強').click();
    await titleInput(page).fill('宅建2');
    await startBtn(page).click();
    await expect(page.getByText('計測中の回があります')).toBeVisible();
    await expect(page).toHaveURL(/\/start$/);

    await page.goto('/resume?task=t-sanshiro');
    await page.getByRole('button', { name: /新しい回を始める/ }).click();
    await expect(page.getByText('計測中の回があります')).toBeVisible();
    await expect(page).toHaveURL(/\/resume\?task=t-sanshiro$/);

    await page.goto('/timer');
    await expect(page.locator('.task')).toHaveText(/読書\s*\/\s*羅生門\s*・1回目/);
    await expectTimerState(page, 'running');
    await page.goto('/');
    await expect(page.locator('.banner')).toHaveCount(1);
  });

  test('HOME-017 再開の一覧の表示(完了は出ない・中断中が先頭・ラジオなし)', async ({ page }) => {
    await boot(page, '/resume');
    await expect(backLink(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: '再開', level: 1 })).toBeVisible();
    const choices = page.locator('.choice');
    await expect(choices).toHaveCount(4);
    const first = norm(await choices.first().innerText());
    expect(first).toContain('勉強 / 英語');
    expect(first).toContain('合計 12:05:00 ・ 4回 ・ 最終 12/6');
    expect(first).toContain('中断中');
    const all = norm(await page.locator('.choices').innerText());
    expect(all).toContain('読書 / 吾輩は猫である 合計 1:30:00 ・ 1回 ・ 最終 12/1');
    expect(all).toContain('読書 / 三四郎 合計 5:45:00 ・ 3回 ・ 最終 11/29');
    expect(all).toContain('勉強 / 宅建 合計 6:20:00 ・ 2回 ・ 最終 11/30');
    expect(all).not.toContain('坊っちゃん');
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /決定/ })).toHaveCount(0);
    await expect(tabbar(page)).toHaveCount(0);
  });

  test('HOME-018 確認画面(中断中の回があるタスク): 2つの選択肢', async ({ page }) => {
    await boot(page, '/resume');
    await page.locator('.choice').filter({ hasText: '勉強 / 英語' }).click();
    await expect(page).toHaveURL(/\/resume\?task=t-eigo$/);
    await expect(page.locator('.head .label')).toHaveText('勉強');
    await expect(page.getByRole('heading', { name: '英語', level: 1 })).toBeVisible();
    await expect(page.locator('.head .status')).toHaveText('4回目が中断中');
    const card = norm(await page.locator('.card').innerText());
    expect(card).toContain('合計時間 12:05:00');
    expect(card).toContain('回数 4回');
    expect(card).toContain('最終 12/6');
    const cont = page.getByRole('button', { name: /中断したところから再開/ });
    const newer = page.getByRole('button', { name: /新しい回を始める/ });
    expect(norm(await cont.innerText())).toContain('4回目を 1:05:00 から再開します');
    expect(norm(await newer.innerText())).toContain('5回目を 0:00:00 から開始します');
    await backLink(page).click();
    await expect(page).toHaveURL(/\/resume$/);
    await expect(page.getByRole('heading', { name: '再開', level: 1 })).toBeVisible();
  });

  test('HOME-019 「中断したところから再開」で同じ回の続きが始まる', async ({ page }) => {
    await boot(page, '/resume?task=t-eigo');
    await page.getByRole('button', { name: /中断したところから再開/ }).click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(page.locator('.task')).toHaveText(/勉強\s*\/\s*英語\s*・4回目/);
    await expectTimerState(page, 'running');
    await expect(timerEl(page)).toHaveText('01:05:00');
    await adv(page, MIN);
    await expect(timerEl(page)).toHaveText('01:06:00');
    await toFinishFromSheet(page);
    await expect(page.getByText('勉強 / 英語 ・ 4回目')).toBeVisible();
    await expect(page.locator('.pair')).toHaveText(/今回の時間1:06:00/);
  });

  test('HOME-020 「新しい回を始める」(中断中の回があるタスク)で前の回は終了済みになる', async ({ page }) => {
    await boot(page, '/resume?task=t-eigo');
    await page.getByRole('button', { name: /新しい回を始める/ }).click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(page.locator('.task')).toHaveText(/勉強\s*\/\s*英語\s*・5回目/);
    await expect(timerEl(page)).toHaveText('00:00:00');
    await expectTimerState(page, 'running');
    await backToHomeFromTimer(page);
    await expect(regionOf(page, '中断中')).toHaveCount(0);
    await page.locator('.banner').click();
    await adv(page, 2 * MIN);
    await toFinishFromSheet(page);
    await page.getByRole('button', { name: '途中のままにする' }).click();
    await expect(page.getByRole('heading', { name: '保存しました' })).toBeVisible();

    await page.goto('/records/task/t-eigo');
    const sessions = page.locator('.tk-sessions li');
    await expect(sessions).toHaveCount(5);
    await expect(sessions.filter({ hasText: '4回目' })).toContainText('1:05:00');
    await expect(sessions.filter({ hasText: '5回目' })).toContainText('0:02:00');
    await expect(page.locator('section[aria-label="概要"]')).toContainText('12:07:00');
    await expect(page.locator('section[aria-label="概要"]')).toContainText('5回');
  });

  test('HOME-021 確認画面(途中のタスク): 「新しい回を始める」だけ', async ({ page }) => {
    await boot(page, '/resume');
    await page.locator('.choice').filter({ hasText: '勉強 / 宅建' }).click();
    await expect(page.locator('.head .label')).toHaveText('勉強');
    await expect(page.getByRole('heading', { name: '宅建', level: 1 })).toBeVisible();
    const card = norm(await page.locator('.card').innerText());
    expect(card).toContain('合計時間 6:20:00');
    expect(card).toContain('回数 2回');
    expect(card).toContain('最終 11/30');
    await expect(page.locator('.head .status')).toHaveCount(0);
    await expect(page.locator('.options .btn')).toHaveCount(1);
    const newer = page.getByRole('button', { name: /新しい回を始める/ });
    expect(norm(await newer.innerText())).toContain('3回目を 0:00:00 から開始します');
    await expect(page.getByRole('button', { name: /中断したところから再開/ })).toHaveCount(0);
    await newer.click();
    await expect(page).toHaveURL(/\/timer/);
    await expect(page.locator('.task')).toHaveText(/勉強\s*\/\s*宅建\s*・3回目/);
    await expect(timerEl(page)).toHaveText('00:00:00');
    await expectTimerState(page, 'running');
  });
});
