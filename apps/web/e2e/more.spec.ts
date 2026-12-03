import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_PIN, TODAY, enterPin, openFresh, openLoggedIn } from './helpers';

/**
 * MORE みんな・設定・PIN変更・同期・横断(S11, S12, S13, S15, S16)。ケースは e2e/test-cases.md の MORE-001〜025。
 * テスト名の先頭がケースの id。MORE-025(オフライン)は API 結合後のため、ここでは自動化しない。
 */

// 他の実施者と並行実行されて重いときの時間切れを避ける
// 起動直後の最初の goto が固まる環境起因の不安定さに備えて、再試行を許す
test.describe.configure({ retries: 2 });
test.beforeEach(() => {
  test.setTimeout(90_000);
});

const GENERIC_ERROR = 'ニックネームまたはPINが違います';
const LOCK_TEXT = '何度も失敗したため、15分後にもう一度お試しください';
const MIN = 60_000;

const mainTabs = (page: Page) => page.getByRole('navigation', { name: 'メインメニュー' });
const dots = (page: Page, n: number) => page.getByRole('img', { name: new RegExp(`6桁中${n}桁を入力済み`) });
const nickInput = (page: Page) => page.getByLabel('ニックネーム');
const key = (page: Page, k: string) => page.locator(`.keypad [data-key="${k}"]`);
const detailOf = (page: Page) => page.locator('section[aria-label="ユーザーの記録"]');
const anyLayer = (page: Page) => page.getByRole('dialog').or(page.getByRole('alertdialog'));

/** 1つのPNG(1×1)。アイコン変更の確認用 */
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const TEXT_FILE = { name: 'memo.txt', mimeType: 'text/plain', buffer: Buffer.from('これは画像ではありません') };
const PNG_FILE = { name: 'icon.png', mimeType: 'image/png', buffer: PNG_1PX };

async function logout(page: Page) {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

async function loginAs(page: Page, nick: string, pin: string) {
  await nickInput(page).fill(nick);
  await enterPin(page, pin);
}

/** 新規で開始する(ログイン済みの状態から /start を開いて入力する) */
async function startNew(page: Page, category: string, title: string) {
  await page.goto('/start');
  await page.getByRole('button', { name: category, exact: true }).click();
  await page.getByPlaceholder('本のタイトル・科目名').fill(title);
  await page.getByRole('button', { name: '開始', exact: true }).click();
  await expect(page).toHaveURL(/\/timer/);
}

async function pauseTemporarily(page: Page) {
  await page.getByRole('button', { name: '中断', exact: true }).click();
  await page.getByRole('dialog', { name: '中断します' }).getByText('一時的に中断').click();
  await expect(page.getByRole('button', { name: '再開', exact: true })).toBeVisible();
}

async function finishAsHold(page: Page) {
  await page.getByRole('button', { name: '中断', exact: true }).click();
  await page.getByRole('dialog', { name: '中断します' }).getByText('今回はここまで').click();
  await expect(page.getByRole('heading', { name: '今回はここまで' })).toBeVisible();
  await page.getByRole('button', { name: '途中のままにする' }).click();
  await expect(page.getByText('保存しました')).toBeVisible();
}

/** 保存済みのデータから、画面の ID を引く */
async function ids(page: Page) {
  return page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem('tsumu:v1') ?? '{}');
    const cat = (name: string) => (doc.categories as { id: string; name: string }[]).find((c) => c.name === name)?.id ?? '';
    const task = (title: string) => (doc.tasks as { id: string; title: string }[]).find((t) => t.title === title)?.id ?? '';
    // 計測中の回を先に(seed には、中断中の 英語の4回目 もある)
    const all = doc.sessions as { id: string; session: { state: string } }[];
    const running = all.find((s) => s.session.state === 'running') ?? all.find((s) => s.session.state === 'paused');
    return { readingCat: cat('読書'), botchan: task('坊っちゃん'), eigo: task('英語'), sanshiro: task('三四郎'), activeSession: running?.id ?? '' };
  });
}

/** いまの画面の、文字・属性・入力部品を集める(画面の言葉・禁止した要素の確認用) */
async function scan(page: Page) {
  return page.evaluate(() => {
    const body = document.body.cloneNode(true) as HTMLElement;
    body.querySelectorAll('script,style').forEach((e) => e.remove());
    const texts = [document.title, body.textContent ?? ''];
    for (const el of Array.from(document.querySelectorAll('[aria-label],[title],[placeholder],[alt]'))) {
      for (const a of ['aria-label', 'title', 'placeholder', 'alt']) {
        const v = el.getAttribute(a);
        if (v) texts.push(v);
      }
    }
    const inputs = Array.from(document.querySelectorAll('input'));
    return {
      text: texts.join('\n'),
      radios: document.querySelectorAll('input[type=radio],[role=radio],[role=radiogroup]').length,
      timeInputs: inputs.filter((i) => ['number', 'time', 'date', 'datetime-local', 'month', 'week'].includes(i.type)).length,
      ranges: inputs.filter((i) => i.type === 'range').map((i) => ({ min: Number(i.min), max: Number(i.max) })),
    };
  });
}

type Scan = Awaited<ReturnType<typeof scan>>;

/** 横断の確認で見る、全画面とシート・ダイアログ。cb は、画面(や開いたシート)ごとに呼ばれる */
async function eachScreen(page: Page, cb: (label: string, s: Scan) => void | Promise<void>) {
  const settle = () => page.waitForTimeout(350);
  const visit = async (path: string) => {
    await page.goto(path);
    await expect(page.locator('[data-screen]').first()).toBeAttached();
    await settle();
    await cb(path, await scan(page));
  };
  const openClose = async (label: string, open: () => Promise<unknown>) => {
    await open();
    await expect(anyLayer(page).first()).toBeVisible();
    await settle();
    await cb(label, await scan(page));
    await page.keyboard.press('Escape');
    await expect(anyLayer(page)).toHaveCount(0);
  };

  // ログインの画面は、未ログインで
  await openFresh(page, '/login');
  await expect(page.locator('[data-screen]').first()).toBeAttached();
  await cb('/login', await scan(page));
  await page.goto('/login?tab=register');
  await settle();
  await cb('/login?tab=register', await scan(page));

  // ログインして、保護された画面
  await page.goto('/?reset=1&login=1');
  await expect(page.getByText('今日の合計')).toBeVisible();
  const id = await ids(page);
  const paths = [
    '/',
    '/start',
    '/resume',
    `/resume?task=${id.eigo}`,
    `/resume?task=${id.sanshiro}`,
    '/records',
    `/records/category/${id.readingCat}`,
    `/records/task/${id.botchan}`,
    `/records/category/${id.readingCat}/analysis`,
    '/everyone',
    '/everyone/はなこ',
    '/settings',
    '/settings/pin',
    '/sync',
  ];
  for (const p of paths) await visit(p);

  // シート・ダイアログ
  await page.goto(`/records/task/${id.botchan}`);
  await expect(page.getByRole('heading', { name: '坊っちゃん' })).toBeVisible();
  await openClose('時間を短くする', () => page.getByRole('button', { name: /^\d+回目の時間を短くする/ }).first().click({ timeout: 10_000 }));
  await openClose('回の削除', () => page.getByRole('button', { name: /^\d+回目を削除/ }).first().click({ timeout: 10_000 }));
  await openClose('タスクを削除', () => page.getByRole('button', { name: 'タスクを削除' }).click());
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: '設定', level: 1 })).toBeVisible();
  await openClose('ニックネームを変更', () => page.getByRole('button', { name: 'ニックネームを変更' }).click());
  await openClose('アカウントを削除', () => page.getByRole('button', { name: 'アカウントを削除' }).click());
  await page.goto('/sync');
  await expect(page.getByRole('heading', { name: '同期できない記録' })).toBeVisible();
  await openClose('別の名前で保存', () => page.getByRole('button', { name: /別の名前で保存/ }).first().click());

  // 計測中の画面(計測・中断のシート・今回はここまで)
  await startNew(page, '読書', '羅生門');
  const id2 = await ids(page);
  await settle();
  await cb('/timer', await scan(page));
  await openClose('中断のシート', () => page.getByRole('button', { name: '中断', exact: true }).click());
  await page.goto(`/finish?session=${id2.activeSession}`);
  await expect(page.getByRole('heading', { name: '今回はここまで' })).toBeVisible();
  await settle();
  await cb('/finish', await scan(page));
}

// ---------------------------------------------------------------- みんな(S11, S12)

test('MORE-001 みんなの一覧(自分が先頭・五十音順)', async ({ page }) => {
  await openLoggedIn(page, '/');
  await mainTabs(page).getByRole('link', { name: 'みんな' }).click();
  await expect(page).toHaveURL(/\/everyone$/);
  await expect(page.getByRole('heading', { level: 1, name: 'みんな' })).toBeVisible();
  await expect(page.getByPlaceholder('ニックネームで検索')).toBeVisible();
  await expect(page.getByText('ユーザー', { exact: true })).toBeVisible();
  const rows = page.locator('.users .row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('たろう');
  await expect(rows.nth(0)).toContainText('あなた');
  await expect.soft(rows.nth(0)).toContainText('今週 13時間50分');
  await expect.soft(rows.nth(0)).toContainText('読書');
  await expect(rows.nth(1)).toContainText('けんじ');
  await expect.soft(rows.nth(1)).toContainText('今週 3時間10分');
  await expect.soft(rows.nth(1)).toContainText('勉強');
  await expect(rows.nth(2)).toContainText('はなこ');
  await expect.soft(rows.nth(2)).toContainText('今週 5時間20分');
  await expect.soft(rows.nth(2)).toContainText('読書');
  await expect(rows.nth(3)).toContainText('みどり');
  await expect.soft(rows.nth(3)).toContainText('今週 2時間5分');
  await expect.soft(rows.nth(3)).toContainText('読書');
  // 「あなた」の印は自分だけ。各行にアイコン(頭文字)
  await expect(page.locator('.users .row-self')).toHaveCount(1);
  await expect(rows.nth(2).locator('.avatar')).toHaveText('は');
  await expect(mainTabs(page).getByRole('link', { name: 'みんな' })).toHaveAttribute('aria-current', 'page');
});

test('MORE-002 ニックネームで検索する', async ({ page }) => {
  await openLoggedIn(page, '/everyone');
  const search = page.getByLabel('ニックネームで検索');
  const rows = page.locator('.users .row');
  await expect(rows).toHaveCount(4);
  await search.fill('は');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('はなこ');
  await search.fill('ぜんぜん');
  await expect(page.getByText('該当するニックネームはありません。')).toBeVisible();
  await expect(rows).toHaveCount(0);
  await search.fill('');
  await expect(rows).toHaveCount(4);
  await expect(page.getByText('該当するニックネームはありません。')).toHaveCount(0);
});

test('MORE-003 他ユーザーの記録は閲覧専用で、メモや回ごとの時刻は出ない(BR-07)', async ({ page }) => {
  await openLoggedIn(page, '/everyone');
  await page.locator('.users .row', { hasText: 'はなこ' }).click();
  await expect(page).toHaveURL(/\/everyone\/.+/);
  const d = detailOf(page);
  await expect(d.getByRole('heading', { name: 'はなこ' })).toBeVisible();
  await expect(d.getByText('閲覧専用')).toBeVisible();
  await expect(d.locator('.avatar').first()).toHaveText('は');
  await expect(d.getByText('今週の合計')).toBeVisible();
  await expect(d.locator('.total')).toContainText('5時間20分');
  await expect(d.locator('.cat', { hasText: '読書' })).toContainText('3時間50分');
  await expect(d.locator('.cat', { hasText: '勉強' })).toContainText('1時間30分');
  const task = (title: string) => d.locator('li', { hasText: title });
  await expect(task('銀河鉄道の夜')).toContainText('読書');
  await expect(task('銀河鉄道の夜')).toContainText('3回');
  await expect(task('銀河鉄道の夜')).toContainText('4:10:00');
  await expect(task('銀河鉄道の夜')).toContainText('完了');
  await expect(task('簿記2級')).toContainText('勉強');
  await expect(task('簿記2級')).toContainText('6回');
  await expect(task('簿記2級')).toContainText('18:30:00');
  await expect(task('簿記2級')).toContainText('途中');
  await expect(task('星の王子さま')).toContainText('読書');
  await expect(task('星の王子さま')).toContainText('1回');
  await expect(task('星の王子さま')).toContainText('1:20:00');
  await expect(task('星の王子さま')).toContainText('途中');
  await expect(d.getByText('メモは本人だけが見られます。')).toBeVisible();
  // 注記以外に「メモ」はなく、編集の操作もない
  const text = (await d.textContent()) ?? '';
  expect(text.replace('メモは本人だけが見られます。', '')).not.toContain('メモ');
  await expect(page.getByRole('button', { name: /時間を短くする|削除|編集/ })).toHaveCount(0);

  // 自分の画面にも、編集操作はなく、メモも出ない(羅生門にメモがある状態)
  await startNew(page, '読書', '羅生門');
  await page.getByLabel('メモ').fill('第3章まで');
  await expect.poll(() => page.evaluate(() => (localStorage.getItem('tsumu:v1') ?? '').includes('第3章まで'))).toBe(true);
  await page.goto('/everyone/たろう');
  await expect(d.getByRole('heading', { name: 'たろう' })).toBeVisible();
  await expect(d.getByText('羅生門')).toBeVisible();
  const mine = (await d.textContent()) ?? '';
  expect(mine).not.toContain('第3章まで');
  expect(mine.replace('メモは本人だけが見られます。', '')).not.toContain('メモ');
  await expect(page.getByRole('button', { name: /時間を短くする|削除|編集/ })).toHaveCount(0);
});

test('MORE-004 みんな: 戻る操作とURL直接アクセス', async ({ page }) => {
  await openLoggedIn(page, '/');
  await page.goto('/everyone/はなこ');
  await expect(detailOf(page).getByRole('heading', { name: 'はなこ' })).toBeVisible();
  await expect(detailOf(page).locator('.total')).toContainText('5時間20分');

  // 画面の「みんな」(戻る)
  await page.getByRole('button', { name: 'みんな', exact: true }).click();
  await expect(page).toHaveURL(/\/everyone$/);
  await expect(page.locator('.users .row')).toHaveCount(4);

  // 下部タブの「みんな」
  await page.locator('.users .row', { hasText: 'はなこ' }).click();
  await expect(page).toHaveURL(/\/everyone\/.+/);
  await mainTabs(page).getByRole('link', { name: 'みんな' }).click();
  await expect(page).toHaveURL(/\/everyone$/);
  await expect(page.locator('.users .row')).toHaveCount(4);

  // ブラウザの戻る
  await page.locator('.users .row', { hasText: 'はなこ' }).click();
  await expect(page).toHaveURL(/\/everyone\/.+/);
  await page.goBack();
  await expect(page).toHaveURL(/\/everyone$/);
  await expect(page.locator('.users .row')).toHaveCount(4);
});

// ---------------------------------------------------------------- 設定(S13)

test('MORE-005 設定の初期表示', async ({ page }) => {
  await openLoggedIn(page, '/');
  await mainTabs(page).getByRole('link', { name: '設定' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('heading', { level: 1, name: '設定' })).toBeVisible();
  await expect(page.locator('.profile .avatar')).toHaveText('た');
  await expect(page.locator('.profile')).toContainText('たろう');
  for (const g of ['アカウント', '計測', 'データ', '使い方']) await expect(page.getByText(g, { exact: true }).first()).toBeVisible();
  await expect(page.locator('li', { hasText: 'アイコン' }).getByRole('button', { name: 'アイコンを変更' })).toBeVisible();
  await expect(page.locator('li', { hasText: 'ニックネーム' }).locator('.row-val')).toHaveText('たろう');
  await expect(page.getByRole('button', { name: 'ニックネームを変更' })).toHaveText('変更');
  await expect(page.locator('li', { hasText: 'PIN' }).first()).toContainText('●●●●●●');
  await expect(page.getByRole('link', { name: 'PINを変更' })).toHaveText('変更');
  const sw = page.getByRole('switch', { name: '計測中に画面を消さない' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText('iOS 18.4以降')).toBeVisible();
  await expect(page.getByText('書き出し', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'CSV' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'JSON' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ホーム画面への追加方法' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'アカウントを削除' })).toBeVisible();
  await expect(page.locator('#screen')).not.toContainText(/公開|非公開|テーマ|配色|ライト|ダーク|モード/);
  await expect(mainTabs(page).getByRole('link', { name: '設定' })).toHaveAttribute('aria-current', 'page');
});

test('MORE-006 ニックネームの変更と、変更後のログイン', async ({ page }) => {
  await openLoggedIn(page, '/settings');
  await page.getByRole('button', { name: 'ニックネームを変更' }).click();
  const sheet = page.getByRole('dialog', { name: 'ニックネームを変更' });
  await expect(sheet).toBeVisible();
  const field = sheet.getByLabel('新しいニックネーム');
  await expect(field).toHaveValue('たろう');
  await expect(sheet.getByRole('button', { name: '変更する' })).toBeDisabled();
  await field.fill('ゆうた');
  await sheet.getByRole('button', { name: '変更する' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText('変更しました')).toBeVisible();
  await expect(page.locator('li', { hasText: 'ニックネーム' }).locator('.row-val')).toHaveText('ゆうた');
  await expect(page.locator('.profile')).toContainText('ゆうた');
  await expect(page.locator('.profile .avatar')).toHaveText('ゆ');

  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await loginAs(page, 'ゆうた', DEMO_PIN);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();

  await logout(page);
  await loginAs(page, 'たろう', DEMO_PIN);
  await expect(page.getByText(GENERIC_ERROR, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('MORE-007 ニックネーム変更の検証とキャンセル', async ({ page }) => {
  await openLoggedIn(page, '/settings');
  await page.getByRole('button', { name: 'ニックネームを変更' }).click();
  const sheet = page.getByRole('dialog', { name: 'ニックネームを変更' });
  const field = sheet.getByLabel('新しいニックネーム');
  const submit = sheet.getByRole('button', { name: '変更する' });
  await expect(sheet).toBeVisible();

  await field.fill('はなこ');
  await expect(sheet.getByText('このニックネームは使われています')).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill('');
  await expect(submit).toBeDisabled();
  await field.fill('たろう');
  await expect(submit).toBeDisabled();

  // 開いている間、背景(画面と下部タブ)は操作できない
  await expect(page.locator('#screen')).toHaveJSProperty('inert', true);
  await expect(page.locator('.tabbar')).toHaveJSProperty('inert', true);

  // キャンセル・Esc・暗幕
  const nickValue = page.locator('li', { hasText: 'ニックネーム' }).locator('.row-val');
  await sheet.getByRole('button', { name: 'キャンセル' }).click();
  await expect(sheet).toBeHidden();
  await expect(nickValue).toHaveText('たろう');
  await page.getByRole('button', { name: 'ニックネームを変更' }).click();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'ニックネームを変更' }).click();
  await expect(sheet).toBeVisible();
  await page.locator('.scrim.is-open').click({ position: { x: 10, y: 10 } });
  await expect(sheet).toBeHidden();
  await expect(nickValue).toHaveText('たろう');
  await expect(page.locator('#screen')).toHaveJSProperty('inert', false);
  await page.waitForTimeout(300);
  await expect(page.getByText('変更しました')).toHaveCount(0);
});

test('MORE-008 アイコンの変更', async ({ page }) => {
  await openLoggedIn(page, '/settings');
  const file = page.locator('input[type=file]');
  await expect(page.locator('.profile .avatar img')).toHaveCount(0);

  await file.setInputFiles(TEXT_FILE);
  await page.waitForTimeout(600);
  await expect(page.getByText('変更しました')).toHaveCount(0);
  await expect(page.locator('.profile .avatar img')).toHaveCount(0);

  await file.setInputFiles(PNG_FILE);
  await expect(page.getByText('変更しました')).toBeVisible();
  await expect(page.locator('.profile .avatar img')).toBeVisible();
  await expect(page.locator('li', { hasText: 'アイコン' }).locator('.avatar img')).toBeVisible();
});

test('MORE-009 「計測中に画面を消さない」のスイッチと「ホーム画面への追加方法」', async ({ page }) => {
  await openLoggedIn(page, '/settings');
  const sw = page.getByRole('switch', { name: '計測中に画面を消さない' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  // 行のどこを押しても切り替わる
  await page.getByText('計測中に画面を消さない', { exact: true }).click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('switch', { name: '計測中に画面を消さない' })).toHaveAttribute('aria-checked', 'true');
  // スイッチ自身でも戻せる
  await page.getByRole('switch', { name: '計測中に画面を消さない' }).click();
  await expect(page.getByRole('switch', { name: '計測中に画面を消さない' })).toHaveAttribute('aria-checked', 'false');

  const how = page.getByRole('button', { name: 'ホーム画面への追加方法' });
  await expect(how).toHaveAttribute('aria-expanded', 'false');
  await how.click();
  await expect(how).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('Safariの共有ボタンを押す')).toBeVisible();
  await expect(page.getByText('「ホーム画面に追加」を選ぶ')).toBeVisible();
  await expect(page.getByText('追加したアイコンから開く')).toBeVisible();
  await how.click();
  await expect(how).toHaveAttribute('aria-expanded', 'false');
});

test('MORE-010 データの書き出し(CSV・JSON)', async ({ page }) => {
  await openLoggedIn(page, '/settings');
  const download = async (name: string) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name, exact: true }).click()]);
    await expect(page.getByText('書き出しました')).toBeVisible();
    const path = await dl.path();
    return { filename: dl.suggestedFilename(), text: await readFile(path, 'utf8') };
  };
  const json = await download('JSON');
  expect(json.filename).toMatch(/\.json$/);
  const doc = JSON.parse(json.text) as { records: { startedAt: string; recordedSec: number }[] };
  const sum = (rows: { recordedSec: number }[]) => rows.reduce((s, r) => s + r.recordedSec, 0);
  expect(doc.records.length).toBeGreaterThan(0);
  const inWeek = (r: { startedAt: string }) => r.startedAt.slice(0, 10) >= '2026-11-30' && r.startedAt.slice(0, 10) <= '2026-12-06';

  await page.waitForTimeout(2600); // 通知が消えてから、次へ
  const csv = await download('CSV');
  expect(csv.filename).toMatch(/\.csv$/);
  const lines = csv.text.replace(/^﻿/, '').split(/\r\n/).filter(Boolean);
  expect(lines.length).toBe(doc.records.length + 1);
  const cells = (l: string) => l.split('","').map((c) => c.replace(/^"|"$/g, ''));
  const head = cells(lines[0] as string);
  const iRec = head.indexOf('記録(秒)');
  const iStart = head.indexOf('開始(日本時間)');
  expect(iRec).toBeGreaterThanOrEqual(0);
  const csvRows = lines.slice(1).map((l) => ({ recordedSec: Number(cells(l)[iRec]), startedAt: cells(l)[iStart] as string }));
  expect(sum(csvRows)).toBe(sum(doc.records));

  // 記録の画面の集計(今週 13時間50分)と一致する
  await mainTabs(page).getByRole('link', { name: '記録' }).click();
  const totalText = (await page.locator('section[aria-label="合計時間"]').textContent()) ?? '';
  const m = totalText.match(/合計(?:(\d+)時間)?(\d+)分/);
  expect(m, totalText).not.toBeNull();
  const uiSec = (Number(m![1] ?? 0) * 60 + Number(m![2])) * 60;
  expect(sum(doc.records.filter(inWeek)), `書き出しの今週の合計(秒)と、記録の画面の「合計${m![0]}」`).toBe(uiSec);
});

test('MORE-011 ログアウト', async ({ page }) => {
  await openLoggedIn(page, '/settings');
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.goBack();
  await expect(page.getByText('今日の合計')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ログアウト' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/login$/);
});

test('MORE-012 アカウントの削除(ニックネームの入力で確認)', async ({ page }) => {
  await openLoggedIn(page, '/settings');
  await page.getByRole('button', { name: 'アカウントを削除' }).click();
  const dlg = page.getByRole('alertdialog', { name: 'アカウントを削除しますか?' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText('すべての記録が復元できなくなります。確認のため、ニックネームを入力してください。')).toBeVisible();
  const input = dlg.getByPlaceholder('ニックネーム');
  const del = dlg.getByRole('button', { name: '削除する' });
  await expect(del).toBeDisabled();
  await input.fill('たろ');
  await expect(del).toBeDisabled();
  await input.fill(' たろう ');
  await expect(del).toBeEnabled();

  // やめる: 何も削除されない
  await dlg.getByRole('button', { name: 'やめる' }).click();
  await expect(dlg).toBeHidden();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator('.profile')).toContainText('たろう');

  await page.getByRole('button', { name: 'アカウントを削除' }).click();
  await expect(dlg).toBeVisible();
  await expect(del).toBeDisabled(); // 開き直すと、入力は空
  await input.fill('たろう');
  await del.click();
  await expect(page).toHaveURL(/\/login$/);
  await loginAs(page, 'たろう', DEMO_PIN);
  await expect(page.getByText(GENERIC_ERROR, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

// ---------------------------------------------------------------- PINの変更(S16)

test('MORE-013 PINの変更(設定から)と、変更後のログイン', async ({ page }) => {
  await openLoggedIn(page, '/settings');
  await page.getByRole('link', { name: 'PINを変更' }).click();
  await expect(page).toHaveURL(/\/settings\/pin$/);
  await expect(page.getByRole('link', { name: '戻る' })).toBeVisible();
  await expect(page.getByText('1 / 3')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'PINの変更' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '現在のPIN' })).toBeVisible();
  await expect(page.locator('.tabbar')).toHaveCount(0);
  await enterPin(page, DEMO_PIN);
  await expect(page.getByText('2 / 3')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '新しいPIN' })).toBeVisible();
  await enterPin(page, '246810');
  await expect(page.getByText('3 / 3')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'もう一度入力' })).toBeVisible();
  await enterPin(page, '246810');
  await expect(page.getByText('変更しました')).toBeVisible();
  await expect(page.getByText('ほかの端末のログインは解除されます')).toBeVisible();
  await page.getByRole('link', { name: '設定へ' }).click();
  await expect(page).toHaveURL(/\/settings$/);

  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await loginAs(page, 'たろう', '246810');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();
  await logout(page);
  await loginAs(page, 'たろう', DEMO_PIN);
  await expect(page.getByText(GENERIC_ERROR, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('MORE-014 PIN変更: 現在のPINが違うと進めず、5回でロックされる', async ({ page }) => {
  await openLoggedIn(page, '/settings/pin');
  await expect(page.getByText('1 / 3')).toBeVisible();
  for (let i = 1; i <= 4; i++) {
    await enterPin(page, '000000');
    await expect(page.getByText('PINが違います', { exact: true })).toBeVisible();
    await expect(dots(page, 0)).toBeVisible();
    await expect(page.getByText('1 / 3')).toBeVisible();
    await expect(page.getByText(LOCK_TEXT)).toHaveCount(0);
  }
  await enterPin(page, '000000');
  await expect(page.getByText(LOCK_TEXT, { exact: true })).toBeVisible();
  for (const d of '0123456789') await expect(key(page, d)).toBeDisabled();
  await expect(key(page, 'del')).toBeDisabled();
});

test('MORE-015 PIN変更: 現在と同じPIN・確認の不一致', async ({ page }) => {
  await openLoggedIn(page, '/settings/pin');
  await enterPin(page, DEMO_PIN);
  await expect(page.getByText('2 / 3')).toBeVisible();
  await enterPin(page, DEMO_PIN);
  await expect(page.getByText('現在と違うPINにしてください', { exact: true })).toBeVisible();
  await expect(page.getByText('2 / 3')).toBeVisible();
  await expect(dots(page, 0)).toBeVisible();
  await enterPin(page, '246810');
  await expect(page.getByText('3 / 3')).toBeVisible();
  await enterPin(page, '111111');
  await expect(page.getByText('2 / 3')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '新しいPIN' })).toBeVisible();
  await expect(page.getByText('一致しません', { exact: true })).toBeVisible();
});

test('MORE-016 仮のPINでの強制変更(変更するまで他の画面に進めない)', async ({ page }) => {
  // 仮のPINでログインした状態: ログイン直後に自動で強制の変更画面になる
  await openFresh(page, '/', { tempPin: true });
  await expect(page).toHaveURL(/\/settings\/pin\?forced=1/);
  await expect(page.getByText('仮のPINでログインしました。ご自身のPINに変更してください。')).toBeVisible();
  await expect(page.getByRole('link', { name: '戻る' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '戻る' })).toHaveCount(0);
  await expect(page.locator('.tabbar')).toHaveCount(0);
  for (const p of ['/', '/records', '/settings']) {
    await page.goto(p);
    await expect(page, p).toHaveURL(/\/settings\/pin\?forced=1/);
  }
  await expect(page.getByText('1 / 3')).toBeVisible();
  await enterPin(page, DEMO_PIN); // 仮のPIN(サンプルでは たろうの PIN と同じ)
  await expect(page.getByText('2 / 3')).toBeVisible();
  await enterPin(page, '246810');
  await expect(page.getByText('3 / 3')).toBeVisible();
  await enterPin(page, '246810');
  await expect(page.getByText('変更しました')).toBeVisible();
  await expect(page.getByRole('link', { name: '設定へ' })).toHaveCount(0);
  await page.getByRole('link', { name: 'ホームへ' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();
  await page.goto('/records');
  await expect(page).toHaveURL(/\/records$/);
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/settings$/);

  // URL を直接開いた強制変更(forced=1 だけ)でも、同じ表示
  await openFresh(page, '/settings/pin?forced=1', { login: true });
  await expect(page.getByText('仮のPINでログインしました。ご自身のPINに変更してください。')).toBeVisible();
  await expect(page.getByRole('link', { name: '戻る' })).toHaveCount(0);
  await expect(page.locator('.tabbar')).toHaveCount(0);
});

// ---------------------------------------------------------------- 同期の確認(S15)

test('MORE-017 同期の確認: 競合の一覧と「後で確認する」', async ({ page }) => {
  await openLoggedIn(page, '/sync');
  await expect(page.getByRole('heading', { level: 1, name: '同期できない記録' })).toBeVisible();
  await expect(page.getByText('端末内の記録は消えません')).toBeVisible();
  await expect(page.getByRole('link', { name: '戻る' })).toBeVisible();
  await expect(page.locator('.tabbar')).toHaveCount(0);
  const cards = page.locator('article');
  await expect(cards).toHaveCount(2);
  const takken = cards.filter({ hasText: '勉強 / 宅建' });
  const botchan = cards.filter({ hasText: '読書 / 坊っちゃん' });
  await expect(takken).toContainText('12/3 の計測');
  await expect(takken).toContainText('1:20:00');
  await expect(takken).toContainText('理由');
  await expect(takken).toContainText('別の端末で計測中です');
  await expect(botchan).toContainText('12/4 の計測');
  await expect(botchan).toContainText('0:45:00');
  await expect(botchan).toContainText('同じ名前のタスクがあります');
  for (const c of [takken, botchan]) {
    await expect(c.getByRole('button', { name: /別の名前で保存/ })).toBeVisible();
    await expect(c.getByRole('button', { name: /後で確認する/ })).toBeVisible();
  }

  const later = takken.getByRole('button', { name: /後で確認する/ });
  await expect(later).toHaveAttribute('aria-pressed', 'false');
  await later.click();
  await expect(later).toHaveAttribute('aria-pressed', 'true');
  await expect(takken.getByText('あとで')).toBeVisible();
  await expect(cards).toHaveCount(2); // 端末内の記録は消えない
  await later.click();
  await expect(later).toHaveAttribute('aria-pressed', 'false');
  await expect(takken.getByText('あとで')).toHaveCount(0);

  await page.getByRole('link', { name: '戻る' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();
});

test('MORE-018 別の名前で保存: 入力の検証(空・同名・50文字)', async ({ page }) => {
  await openLoggedIn(page, '/sync');
  const cards = page.locator('article');
  await expect(cards).toHaveCount(2);
  const takken = cards.filter({ hasText: '勉強 / 宅建' });
  await takken.getByRole('button', { name: /別の名前で保存/ }).click();
  const sheet = page.getByRole('dialog', { name: '別の名前で保存' });
  await expect(sheet).toBeVisible();
  const field = sheet.getByLabel('タスク名');
  await expect(field).toHaveValue('宅建');
  const save = sheet.getByRole('button', { name: '保存する' });

  await field.fill('');
  await save.click();
  await expect(sheet.getByText('名前を入力してください')).toBeVisible();
  await expect(sheet).toBeVisible();

  // 同じカテゴリ(勉強)に、すでにあるタスク名
  await field.fill('英語');
  await expect(sheet.getByText('名前を入力してください')).toHaveCount(0);
  await save.click();
  await expect(sheet.getByText('同じ名前のタスクがあります')).toBeVisible();
  await expect(sheet).toBeVisible();

  // 51文字(50文字まで)
  await field.fill('');
  await field.pressSequentially('あ'.repeat(51));
  // 入力欄は50文字で止まる(51文字目は入らない)。開始の画面の詳細(HOME-012)と同じ動き
  await expect(field).toHaveValue('あ'.repeat(50));
  await expect(sheet).toBeVisible();
  await expect(cards).toHaveCount(2);

  // キャンセル・Esc
  await sheet.getByRole('button', { name: 'キャンセル' }).click();
  await expect(sheet).toBeHidden();
  await expect(cards).toHaveCount(2);
  await takken.getByRole('button', { name: /別の名前で保存/ }).click();
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(cards).toHaveCount(2);
  await expect(takken).toBeVisible();
});

test('MORE-019 別の名前で保存して競合を解決し、すべて終わると空の状態になる', async ({ page }) => {
  await openLoggedIn(page, '/sync');
  const cards = page.locator('article');
  await expect(cards).toHaveCount(2);
  const rename = async (card: string, name: string) => {
    await cards.filter({ hasText: card }).getByRole('button', { name: /別の名前で保存/ }).click();
    const sheet = page.getByRole('dialog', { name: '別の名前で保存' });
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('タスク名').fill(name);
    await sheet.getByRole('button', { name: '保存する' }).click();
    await expect(sheet).toBeHidden();
  };
  await rename('勉強 / 宅建', '宅建2');
  await expect(page.getByText('保存しました')).toBeVisible();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('読書 / 坊っちゃん');
  await rename('読書 / 坊っちゃん', '坊っちゃん2');
  await expect(cards).toHaveCount(0);
  await expect(page.getByText('同期できない記録はありません')).toBeVisible();
  await expect(page.getByText('端末内の記録は消えません')).toHaveCount(0);
  await page.getByRole('link', { name: 'ホームへ' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();
  // 保存した記録が、途中のタスクに入っている
  await expect(page.getByText('宅建2')).toBeVisible();
});

// ---------------------------------------------------------------- 横断

test('MORE-020 画面の言葉: 「セッション」「保留」「テーマ」が出ない', async ({ page }) => {
  test.setTimeout(180_000);
  const FORBIDDEN = /セッション|保留|テーマ/;
  const STYLE = /配色|ライトモード|ダークモード|ライト|モード|フォント/;
  const seen: string[] = [];
  let all = '';
  await eachScreen(page, (label, s) => {
    seen.push(label);
    expect(s.text.match(FORBIDDEN)?.[0], `${label} に禁止語`).toBeUndefined();
    expect(s.text.match(STYLE)?.[0], `${label} に配色・モードの切り替え`).toBeUndefined();
    all += `\n${s.text}`;
  });
  expect(seen.length).toBeGreaterThanOrEqual(24);
  // 決まった言葉が使われている
  for (const w of ['今回はここまで', '中断中', '途中', '完了', '中断したところから再開', '新しい回を始める', '一時的に中断', 'タスク']) {
    expect(all, w).toContain(w);
  }
  expect(all).toMatch(/\d回目/);
});

test('MORE-021 下部タブの表示する画面・しない画面と、タブの遷移', async ({ page }) => {
  test.setTimeout(120_000);
  // /login は未ログインで
  await openFresh(page, '/login');
  await expect(page.locator('[data-screen]').first()).toBeAttached();
  await expect(page.locator('.tabbar')).toHaveCount(0);

  await page.goto('/?reset=1&login=1');
  await expect(page.getByText('今日の合計')).toBeVisible();
  await startNew(page, '読書', '羅生門');
  const id = await ids(page);
  expect(id.activeSession).not.toBe('');
  const withTabs: [string, string][] = [
    ['/', '計測'],
    ['/records', '記録'],
    [`/records/category/${id.readingCat}`, '記録'],
    [`/records/task/${id.botchan}`, '記録'],
    [`/records/category/${id.readingCat}/analysis`, '記録'],
    ['/everyone', 'みんな'],
    ['/everyone/はなこ', 'みんな'],
    ['/settings', '設定'],
  ];
  for (const [p, current] of withTabs) {
    await page.goto(p);
    await expect(page.locator('[data-screen]').first(), p).toBeAttached();
    await expect(mainTabs(page), p).toBeVisible();
    for (const t of ['計測', '記録', 'みんな', '設定']) {
      const link = mainTabs(page).getByRole('link', { name: t, exact: true });
      await expect(link, `${p} ${t}`).toBeVisible();
      if (t === current) await expect(link, `${p} ${t}`).toHaveAttribute('aria-current', 'page');
      else await expect(link, `${p} ${t}`).not.toHaveAttribute('aria-current', 'page');
    }
  }
  const withoutTabs = ['/start', '/resume', '/timer', `/finish?session=${id.activeSession}`, '/settings/pin', '/sync'];
  for (const p of withoutTabs) {
    await page.goto(p);
    await expect(page.locator('[data-screen]').first(), p).toBeAttached();
    await page.waitForTimeout(250);
    await expect(page.locator('.tabbar'), p).toHaveCount(0);
  }

  // 各タブの遷移
  await page.goto('/');
  for (const [t, re] of [
    ['記録', /\/records$/],
    ['みんな', /\/everyone$/],
    ['設定', /\/settings$/],
    ['計測', /\/$/],
  ] as const) {
    await mainTabs(page).getByRole('link', { name: t, exact: true }).click();
    await expect(page, t).toHaveURL(re);
    await expect(mainTabs(page).getByRole('link', { name: t, exact: true })).toHaveAttribute('aria-current', 'page');
  }
});

test('MORE-022 禁止した要素がない(ラジオボタン・時間の手入力・公開設定)', async ({ page }) => {
  test.setTimeout(180_000);
  let ranges = 0;
  await eachScreen(page, (label, s) => {
    expect(s.radios, `${label} にラジオ`).toBe(0);
    expect(s.timeInputs, `${label} に時間・数の入力欄`).toBe(0);
    expect(s.text.match(/公開|非公開/)?.[0], `${label} に公開設定`).toBeUndefined();
    for (const r of s.ranges) {
      ranges++;
      // 時間を変えられる部品は、スライダー(最大は元の計測値)。坊っちゃん2回目は 2:00:00。
      // 今回はここまで(S06)は、計測した時間までの短縮(開始直後なので、数分以内)
      if (label === '/finish') expect(r.max, `${label} のスライダーの最大`).toBeLessThanOrEqual(600);
      else expect(r.max, `${label} のスライダーの最大`).toBe(7200);
    }
  });
  expect(ranges).toBeGreaterThanOrEqual(1);
});

test('MORE-023 見た目の決まり(ダークのみ・44px・文字併用・モーション・画面幅)', async ({ page, browser }, testInfo) => {
  test.setTimeout(240_000);
  const luminance = () =>
    page.evaluate(() => {
      const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
      const lum = (c: string) => {
        const [r = 0, g = 0, b = 0, a = 1] = parse(c);
        return a === 0 ? null : (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      };
      return {
        body: lum(getComputedStyle(document.body).backgroundColor),
        html: lum(getComputedStyle(document.documentElement).backgroundColor),
        phone: lum(getComputedStyle(document.querySelector('.phone') ?? document.body).backgroundColor),
        screen: lum(getComputedStyle(document.querySelector('.screen') ?? document.body).backgroundColor),
      };
    });

  // 1. ライトにしても、ダークのまま
  await page.emulateMedia({ colorScheme: 'light' });
  await openFresh(page, '/login');
  await expect(page.locator('[data-screen]').first()).toBeAttached();
  for (const l of Object.values(await luminance())) if (l !== null) expect(l).toBeLessThan(0.3);
  await page.goto('/?reset=1&login=1');
  await expect(page.getByText('今日の合計')).toBeVisible();
  for (const l of Object.values(await luminance())) if (l !== null) expect(l).toBeLessThan(0.3);
  await expect(page.getByText(/配色|ライト|モード/)).toHaveCount(0);
  await page.emulateMedia({ colorScheme: 'dark' });

  // 2. 押す部品は 44px 以上
  const tooSmall = () =>
    page.evaluate(() => {
      const out: string[] = [];
      const sel = 'button, a[href], [role=switch], [role=tab], select, input:not([type=hidden]):not([type=file]), textarea';
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
        if (el.closest('[inert],[aria-hidden=true],[hidden]')) continue;
        // 棒グラフの棒(データの表示。30日では1本が細い)とスイッチ(行全体が押せる)は、対象外
        if (el.closest('.ui-chart__cols') || el.matches('.switch,[role=switch]')) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.height < 43.5 || r.width < 43.5) out.push(`${el.tagName.toLowerCase()}"${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 16)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return out;
    });
  const small: string[] = [];
  const check = async (label: string) => {
    for (const s of await tooSmall()) small.push(`${label}: ${s}`);
  };
  const id = await ids(page);
  for (const p of ['/', '/start', '/resume', `/resume?task=${id.eigo}`, '/records', `/records/category/${id.readingCat}`, `/records/task/${id.botchan}`, '/everyone', '/everyone/はなこ', '/settings', '/settings/pin', '/sync']) {
    await page.goto(p);
    await expect(page.locator('[data-screen]').first(), p).toBeAttached();
    await page.waitForTimeout(350);
    await check(p);
  }
  await page.goto('/start');
  await page.getByRole('button', { name: '読書', exact: true }).click();
  await check('/start 選択後');
  await startNew(page, '読書', '羅生門');
  await page.waitForTimeout(350);
  await check('/timer');
  await page.getByRole('button', { name: '中断', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '中断します' })).toBeVisible();
  await page.waitForTimeout(350);
  await check('中断のシート');
  await page.keyboard.press('Escape');
  await openFresh(page, '/login');
  await page.waitForTimeout(350);
  await check('/login');
  expect(small, `44px 未満の部品:\n${small.join('\n')}`).toEqual([]);

  // 3. 状態は文字でも示される
  await page.goto('/?reset=1&login=1');
  await startNew(page, '読書', '羅生門');
  await expect(page.getByText('計測中', { exact: true }).first()).toBeVisible();
  await pauseTemporarily(page);
  await expect(page.getByText('中断中', { exact: true }).first()).toBeVisible();
  await page.goto(`/records/category/${id.readingCat}`);
  await expect(page.locator('li', { hasText: '坊っちゃん' })).toContainText('完了');
  await expect(page.locator('li', { hasText: '三四郎' })).toContainText('途中');

  // 4. モーション: 通常は動き、reduce では止まる
  const sheetDur = () => page.locator('.sheet.is-open').evaluate((el) => getComputedStyle(el).transitionDuration);
  const secs = (d: string) => d.split(',').map((x) => parseFloat(x));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/settings');
  await page.getByRole('button', { name: 'ニックネームを変更' }).click();
  await expect(page.getByRole('dialog', { name: 'ニックネームを変更' })).toBeVisible();
  expect(Math.max(...secs(await sheetDur()))).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(anyLayer(page)).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'ニックネームを変更' }).click();
  await expect(page.getByRole('dialog', { name: 'ニックネームを変更' })).toBeVisible();
  expect(Math.max(...secs(await sheetDur()))).toBe(0);
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // 5. 画面幅 360/390/430 で、横スクロールが出ない
  const overflow: string[] = [];
  const paths = ['/', '/start', '/resume', `/resume?task=${id.eigo}`, '/timer', '/records', `/records/category/${id.readingCat}`, `/records/task/${id.botchan}`, `/records/category/${id.readingCat}/analysis`, '/everyone', '/everyone/はなこ', '/settings', '/settings/pin', '/sync'];
  for (const w of [360, 390, 430]) {
    await page.setViewportSize({ width: w, height: 844 });
    for (const p of paths) {
      await page.goto(p);
      await expect(page.locator('[data-screen]').first(), p).toBeAttached();
      await page.waitForTimeout(250);
      const m = await page.evaluate(() => {
        const de = document.documentElement;
        const sc = document.querySelector('.screen') as HTMLElement | null;
        const phone = document.querySelector('.phone') as HTMLElement | null;
        return { doc: de.scrollWidth - window.innerWidth, screen: sc ? sc.scrollWidth - sc.clientWidth : 0, phone: phone ? phone.scrollWidth - phone.clientWidth : 0 };
      });
      if (m.doc > 0 || m.screen > 0 || m.phone > 0) overflow.push(`${w}px ${p}: ${JSON.stringify(m)}`);
    }
  }
  expect(overflow, overflow.join('\n')).toEqual([]);

  // 6. PC(1280px)では、中央に幅480px程度の列
  const base = testInfo.project.use.baseURL as string;
  const pc = await (browser as Browser).newContext({ baseURL: base, viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, locale: 'ja-JP', timezoneId: 'Asia/Tokyo', colorScheme: 'dark', serviceWorkers: 'block' });
  try {
    const p2 = await pc.newPage();
    await p2.clock.install({ time: TODAY });
    await p2.goto('/?reset=1&login=1');
    await expect(p2.getByText('今日の合計')).toBeVisible();
    const box = await p2.locator('.phone').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(400);
    expect(box!.width).toBeLessThanOrEqual(560);
    expect(Math.abs(box!.x + box!.width / 2 - 640)).toBeLessThan(6);
  } finally {
    await pc.close();
  }
});

test('MORE-024 端末内のデータが再読み込み・再起動後も残る', async ({ page, browser }, testInfo) => {
  await openLoggedIn(page, '/');
  await startNew(page, '読書', '羅生門');
  await page.clock.fastForward(3 * MIN);
  await expect(page.getByRole('timer', { name: '経過時間' })).toHaveText('00:03:00');
  await finishAsHold(page);

  const check = async (p: Page) => {
    await p.goto('/');
    const row = p.locator('li, a', { hasText: '羅生門' }).first();
    await expect(row).toBeVisible();
    await expect(row).toContainText('読書');
    await expect(row).toContainText(/0:03:0\d/); // 時計は進み続けるので、数秒の幅を許す
    await expect(row).toContainText('1回');
    await p.goto('/records');
    await expect(p.locator('#screen')).toContainText('羅生門');
  };

  // 再読み込み
  await page.reload();
  await expect(page.getByText('今日の合計')).toBeVisible(); // ログイン状態も残っている
  await check(page);

  // ブラウザのコンテキストを閉じて、同じ保存領域で開き直す
  const state = await page.context().storageState();
  await page.context().close();
  const ctx = await browser.newContext({
    baseURL: testInfo.project.use.baseURL as string,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    colorScheme: 'dark',
    serviceWorkers: 'block',
    storageState: state,
  });
  try {
    const p2 = await ctx.newPage();
    await p2.clock.install({ time: new Date(TODAY.getTime() + 10 * MIN) });
    await p2.goto('/');
    await expect(p2.getByText('今日の合計')).toBeVisible();
    await expect(p2).toHaveURL(/\/$/);
    await check(p2);
  } finally {
    await ctx.close();
  }
});
