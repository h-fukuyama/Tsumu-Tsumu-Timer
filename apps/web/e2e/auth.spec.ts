import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { DEMO_PIN, enterPin, openFresh } from './helpers';

/**
 * AUTH 登録・ログイン(S00)。ケースは e2e/test-cases.md の AUTH-001〜013。
 * テスト名の先頭がケースの id。
 */

// 他の実施者と並行実行されて重いときの時間切れを避ける
// 起動直後の最初の goto が固まる環境起因の不安定さに備えて、再試行を許す
test.describe.configure({ retries: 2 });
test.beforeEach(() => {
  test.setTimeout(90_000);
});

const WRONG_PIN = '000000';
const GENERIC_ERROR = 'ニックネームまたはPINが違います';
const LOCK_TEXT = '何度も失敗したため、15分後にもう一度お試しください';

const dots = (page: Page, n: number) => page.getByRole('img', { name: new RegExp(`6桁中${n}桁を入力済み`) });
const nickInput = (page: Page) => page.getByLabel('ニックネーム');
const tabbar = (page: Page) => page.locator('.tabbar');
const mainTabs = (page: Page) => page.getByRole('navigation', { name: 'メインメニュー' });

/** 失敗するPINを入れて、メッセージが出て、点が空に戻るまで待つ */
async function failOnce(page: Page, pin = WRONG_PIN, message = GENERIC_ERROR) {
  await enterPin(page, pin);
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(dots(page, 0)).toBeVisible();
}

async function logout(page: Page) {
  await mainTabs(page).getByRole('link', { name: '設定' }).click();
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

async function loginAs(page: Page, nick: string, pin: string) {
  await nickInput(page).fill(nick);
  await enterPin(page, pin);
}

/** 登録を最後まで進める(ニックネーム → PIN → 確認)。登録済みの画面(「登録しました」)で止まる */
async function register(page: Page, nick: string, pin: string) {
  await nickInput(page).fill(nick);
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByText('PINを決めます')).toBeVisible();
  await enterPin(page, pin);
  await expect(page.getByText('もう一度入力します')).toBeVisible();
  await enterPin(page, pin);
  await expect(page.getByText('登録しました')).toBeVisible();
}

/** 単色の PNG を作る(画像の大きさの確認用) */
function makePng(width: number, height: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = (crcTable[(c ^ b) & 0xff] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8bit
  ihdr[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) {
    row[1 + x * 3] = (x * 255) / width;
    row[2 + x * 3] = 120;
    row[3 + x * 3] = 200;
  }
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y++) row.copy(raw, y * row.length);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('AUTH-001 ログイン画面の初期表示と登録タブの切り替え', async ({ page }) => {
  await openFresh(page, '/login');
  await expect(page.getByRole('heading', { level: 1, name: 'Tsumu Tsumu Timer' })).toBeVisible();
  const login = page.getByRole('tab', { name: 'ログイン' });
  const reg = page.getByRole('tab', { name: '登録' });
  await expect(login).toHaveAttribute('aria-selected', 'true');
  await expect(reg).toHaveAttribute('aria-selected', 'false');
  await expect(nickInput(page)).toBeVisible();
  await expect(page.getByText('PIN(6桁の数字)')).toBeVisible();
  await expect(dots(page, 0)).toBeVisible();
  const keypad = page.getByRole('group', { name: '数字キー' });
  for (const d of '0123456789') await expect(keypad.getByRole('button', { name: d, exact: true })).toBeVisible();
  await expect(keypad.getByRole('button', { name: '1つ戻す' })).toBeVisible();
  // 説明文・PINを忘れたときの案内は出ない
  await expect(page.getByText(/忘れ|サブタイトル|お問い合わせ/)).toHaveCount(0);
  await expect(tabbar(page)).toHaveCount(0);

  await reg.click();
  await expect(reg).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('はじめまして')).toBeVisible();
  await expect(page.getByText('1 / 3')).toBeVisible();
  await login.click();
  await expect(login).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('PIN(6桁の数字)')).toBeVisible();

  // ?tab=register は、最初から登録
  await page.goto('/login?tab=register');
  await expect(page.getByRole('tab', { name: '登録' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('はじめまして')).toBeVisible();
});

test('AUTH-002 ログイン成功(ボタン不要)と再読み込み後の維持', async ({ page }) => {
  await openFresh(page, '/login');
  await loginAs(page, 'たろう', DEMO_PIN);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('12月6日(日)')).toBeVisible();
  await expect(page.getByText('今日の合計')).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();
});

test('AUTH-003 PINまたはニックネームが違う(どちらが違うかは伝えない)', async ({ page }) => {
  await openFresh(page, '/login');
  await nickInput(page).fill('たろう');
  await enterPin(page, WRONG_PIN);
  await expect(page.getByText(GENERIC_ERROR, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  // 約0.5秒後に点が空に戻る
  await expect(dots(page, 0)).toBeVisible();
  // 次の数字を押すとメッセージが消える
  await page.locator('.keypad [data-key="1"]').click();
  await expect(page.getByText(GENERIC_ERROR, { exact: true })).toHaveCount(0);
  await expect(dots(page, 1)).toBeVisible();
  await page.locator('.keypad [data-key="del"]').click();

  // 存在しないニックネームでも、同じ文言
  await nickInput(page).fill('ぜんぜん');
  await enterPin(page, '135790');
  await expect(page.getByText(GENERIC_ERROR, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('AUTH-004 ニックネーム未入力でPINを入れる', async ({ page }) => {
  await openFresh(page, '/login');
  await enterPin(page, '135790');
  await expect(page.getByText('ニックネームを入力してください', { exact: true })).toBeVisible();
  await expect(dots(page, 0)).toBeVisible();
  await expect(nickInput(page)).toBeFocused();
  await expect(page).toHaveURL(/\/login$/);

  await nickInput(page).fill('   ');
  await enterPin(page, '135790');
  await expect(page.getByText('ニックネームを入力してください', { exact: true })).toBeVisible();
  await expect(dots(page, 0)).toBeVisible();
  await expect(nickInput(page)).toBeFocused();
  await expect(page).toHaveURL(/\/login$/);
});

test('AUTH-005 5回連続で失敗するとロックされる(4回目まではロックされない)', async ({ page }) => {
  await openFresh(page, '/login');
  await nickInput(page).fill('たろう');
  for (let i = 1; i <= 4; i++) {
    await failOnce(page);
    await expect(page.getByText(LOCK_TEXT)).toHaveCount(0);
    await expect(page.locator('.keypad [data-key="1"]')).toBeEnabled();
  }
  // 5回目
  await enterPin(page, WRONG_PIN);
  await expect(page.getByText(LOCK_TEXT, { exact: true })).toBeVisible();
  await expect(page.getByText(GENERIC_ERROR, { exact: true })).toHaveCount(0);
  for (const d of '0123456789') await expect(page.locator(`.keypad [data-key="${d}"]`)).toBeDisabled();
  await expect(page.locator('.keypad [data-key="del"]')).toBeDisabled();
  await expect(nickInput(page)).toBeDisabled();
});

test('AUTH-006 ロック中は正しいPINでも入れず、15分後に解除される', async ({ page }) => {
  await openFresh(page, '/login');
  await nickInput(page).fill('たろう');
  for (let i = 1; i <= 4; i++) await failOnce(page);
  await enterPin(page, WRONG_PIN);
  await expect(page.getByText(LOCK_TEXT, { exact: true })).toBeVisible();

  // 再読み込みしても、正しいPINで入れない
  await page.reload();
  await nickInput(page).fill('たろう');
  // ニックネームの入力を終えると、PINを入れる前に、ロック中だと分かる(UX-016)
  await nickInput(page).blur();
  await expect(page.getByText(LOCK_TEXT, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('.keypad [data-key="1"]')).toBeDisabled();

  // ロックが解けるのは、ロックした時刻の15分後。その少し前は、まだ入れない
  const lockedUntil = await page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem('tsumu:v1') ?? '{}');
    return Object.values(doc.loginFails as Record<string, { lockedUntil: number }>)[0]?.lockedUntil ?? 0;
  });
  expect(lockedUntil).toBeGreaterThan(0);
  const now1 = await page.evaluate(() => Date.now());
  await page.clock.fastForward(lockedUntil - now1 - 20_000); // 15分の20秒前(時計は進み続けるので、遅い環境でも超えないよう余裕を持たせる)
  await page.reload();
  await nickInput(page).fill('たろう');
  await nickInput(page).blur();
  await expect(page.getByText(LOCK_TEXT, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);

  // 15分たつと、入れる
  await page.clock.fastForward(25_000);
  await expect(page.locator('.keypad [data-key="1"]')).toBeEnabled();
  await expect(nickInput(page)).toBeEnabled();
  await expect(page.getByText(LOCK_TEXT)).toHaveCount(0);
  await enterPin(page, DEMO_PIN);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();
});

test('AUTH-007 ログインに成功すると失敗回数が数え直しになる', async ({ page }) => {
  await openFresh(page, '/login');
  await nickInput(page).fill('たろう');
  for (let i = 1; i <= 4; i++) await failOnce(page);
  await expect(page.getByText(LOCK_TEXT)).toHaveCount(0);
  await enterPin(page, DEMO_PIN);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();

  await logout(page);
  await nickInput(page).fill('たろう');
  for (let i = 1; i <= 4; i++) await failOnce(page);
  await expect(page.getByText(LOCK_TEXT)).toHaveCount(0);
  await enterPin(page, DEMO_PIN);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();
});

test('AUTH-008 PINの数字キーの操作(1つ戻す・桁数の上限・物理キーボード)', async ({ page }) => {
  await openFresh(page, '/login');
  const key = (k: string) => page.locator(`.keypad [data-key="${k}"]`);
  for (const k of '123') await key(k).click();
  await expect(dots(page, 3)).toBeVisible();
  await key('del').click();
  await expect(dots(page, 2)).toBeVisible();
  await key('del').click();
  await key('del').click();
  await expect(dots(page, 0)).toBeVisible();
  // 0個のときに「1つ戻す」を押しても何も起きない
  await key('del').click();
  await expect(dots(page, 0)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  // 6桁そろったあと(結果が出る前)の入力は、受け付けない
  for (const k of '123456') await key(k).click();
  await key('7').click({ force: true });
  await expect(dots(page, 6)).toBeVisible();
  await expect(page.getByText('ニックネームを入力してください', { exact: true })).toBeVisible();
  await expect(dots(page, 0)).toBeVisible();

  // 物理キーボード(ニックネーム欄以外にフォーカス)
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('1');
  await page.keyboard.press('2');
  await expect(dots(page, 2)).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(dots(page, 1)).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(dots(page, 0)).toBeVisible();

  // ニックネーム欄に打った数字は、ニックネームに入り、PINには入らない
  await nickInput(page).click();
  await page.keyboard.press('5');
  await expect(nickInput(page)).toHaveValue('5');
  await expect(dots(page, 0)).toBeVisible();
});

test('AUTH-009 登録: ニックネームの検証(未入力・使用済み)', async ({ page }) => {
  await openFresh(page, '/login?tab=register');
  await expect(page.getByText('1 / 3')).toBeVisible();
  await expect(page.getByText('はじめまして')).toBeVisible();
  await expect(page.getByText('アイコンを選ぶ(任意)')).toBeVisible();
  await expect(page.getByText('メールアドレスは必要ありません。')).toBeVisible();
  const next = page.getByRole('button', { name: '次へ' });

  await next.click();
  await expect(page.getByText('ニックネームを入力してください', { exact: true })).toBeVisible();
  await expect(page.getByText('1 / 3')).toBeVisible();

  for (const used of ['はなこ', 'たろう']) {
    await nickInput(page).fill(used);
    await expect(page.getByText('このニックネームは使われています')).toHaveCount(0); // 入力を変えるとメッセージが消える
    await next.click();
    await expect(page.getByText('このニックネームは使われています', { exact: true })).toBeVisible();
    await expect(page.getByText('1 / 3')).toBeVisible();
    await expect(page.getByText('2 / 3')).toHaveCount(0);
  }

  await nickInput(page).fill('ゆうこ');
  await next.click();
  await expect(page.getByText('2 / 3')).toBeVisible();
  await expect(page.getByText('PINを決めます')).toBeVisible();
  await expect(page.getByText('覚えやすい6桁の数字で。')).toBeVisible();
});

test('AUTH-010 登録の完了までの流れと、登録した内容でのログイン', async ({ page }) => {
  await openFresh(page, '/login?tab=register');
  await nickInput(page).fill('ゆうこ');
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByText('PINを決めます')).toBeVisible();
  await enterPin(page, '135790');
  await expect(page.getByText('3 / 3')).toBeVisible();
  await expect(page.getByText('もう一度入力します')).toBeVisible();
  await expect(page.getByText('確認のため、同じ6桁を入力します。')).toBeVisible();
  await enterPin(page, '135790');
  await expect(page.getByText('登録しました')).toBeVisible();
  await expect(page.locator('.done-avatar')).toHaveText('ゆ');
  await expect(page.locator('.done-id')).toContainText('ゆうこ');
  await expect(page.getByText('別の端末でも、同じニックネームとPINで入れます。')).toBeVisible();
  await page.getByRole('link', { name: 'はじめる' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();

  await logout(page);
  await loginAs(page, 'ゆうこ', '135790');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('今日の合計')).toBeVisible();

  await logout(page);
  await loginAs(page, 'ゆうこ', '246810');
  await expect(page.getByText(GENERIC_ERROR, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test('AUTH-011 登録: PINの確認が一致しない・戻る操作', async ({ page }) => {
  await openFresh(page, '/login?tab=register');
  await nickInput(page).fill('ゆうこ');
  await page.getByRole('button', { name: '次へ' }).click();
  await enterPin(page, '135790');
  await expect(page.getByText('3 / 3')).toBeVisible();
  await enterPin(page, '111111');
  await expect(page.getByText('PINが一致しません。もう一度入力してください', { exact: true })).toBeVisible();
  await expect(page.getByText('3 / 3')).toBeVisible();
  await expect(dots(page, 0)).toBeVisible();

  await page.getByRole('button', { name: '戻る' }).click();
  await expect(page.getByText('2 / 3')).toBeVisible();
  await expect(page.getByText('PINを決めます')).toBeVisible();
  await expect(dots(page, 0)).toBeVisible();
  await page.getByRole('button', { name: '戻る' }).click();
  await expect(page.getByText('1 / 3')).toBeVisible();
  await expect(nickInput(page)).toHaveValue('ゆうこ');

  await page.getByRole('button', { name: '次へ' }).click();
  await enterPin(page, '135790');
  await expect(page.getByText('3 / 3')).toBeVisible();
  await enterPin(page, '135790');
  await expect(page.getByText('登録しました')).toBeVisible();
});

test('AUTH-012 登録: アイコンの選択(画像・画像以外・大きな画像)', async ({ page }) => {
  const small = makePng(8, 8);
  const textFile = { name: 'memo.txt', mimeType: 'text/plain', buffer: Buffer.from('これは画像ではありません') };
  await openFresh(page, '/login?tab=register');
  const file = page.locator('input[type=file]');
  const preview = page.getByRole('img', { name: '選んだアイコンのプレビュー' });

  await file.setInputFiles(textFile);
  await expect(preview).toHaveCount(0);
  await expect(page.getByText('アイコンを選ぶ(任意)')).toBeVisible();

  await file.setInputFiles({ name: 'icon.png', mimeType: 'image/png', buffer: small });
  await expect(preview).toBeVisible();
  await expect(page.getByText('アイコンを変更する')).toBeVisible();

  await register(page, 'ゆうこ', '135790');
  await expect(page.locator('.done-avatar img')).toBeVisible();
  await page.getByRole('link', { name: 'はじめる' }).click();
  await mainTabs(page).getByRole('link', { name: '設定' }).click();
  await expect(page.locator('.profile .avatar img')).toBeVisible();

  // 大きな画像(2000×2000)は、256px四方以内・50KB以下に縮小される
  await openFresh(page, '/login?tab=register');
  await page.locator('input[type=file]').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: makePng(2000, 2000) });
  await expect(page.getByRole('img', { name: '選んだアイコンのプレビュー' })).toBeVisible();
  await register(page, 'ゆうこ2', '135790');
  const info = await page.evaluate(async () => {
    const doc = JSON.parse(localStorage.getItem('tsumu:v1') ?? '{}');
    const u = doc.users.find((x: { nickname: string }) => x.nickname === 'ゆうこ2');
    const url: string = u?.iconUrl ?? '';
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('icon decode'));
      img.src = url;
    });
    const base64 = url.slice(url.indexOf(',') + 1);
    return { w: img.naturalWidth, h: img.naturalHeight, bytes: Math.floor((base64.length * 3) / 4), isData: url.startsWith('data:image/') };
  });
  expect(info.isData).toBe(true);
  expect(info.w).toBeLessThanOrEqual(256);
  expect(info.h).toBeLessThanOrEqual(256);
  expect(info.bytes).toBeLessThanOrEqual(50 * 1024);
});

test('AUTH-013 未ログインでは保護された画面に入れない', async ({ page }) => {
  await openFresh(page, '/login');
  const paths = [
    '/',
    '/start',
    '/resume',
    '/timer',
    '/finish',
    '/records',
    '/records/category/1',
    '/records/task/1',
    '/everyone',
    '/everyone/はなこ',
    '/settings',
    '/settings/pin',
    '/sync',
  ];
  for (const p of paths) {
    await page.goto(p);
    await expect(page, p).toHaveURL(/\/login$/);
    await expect(page.locator('[data-screen]').first(), p).toHaveAttribute('data-screen', 'login');
  }
  await page.goto('/login');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('[data-screen]').first()).toHaveAttribute('data-screen', 'login');
});
