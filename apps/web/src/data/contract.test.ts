import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 契約テスト: 同じ内容を、端末内のモック(localRepository)と、API につなぐ実装(apiRepository)の両方で実行する。
 * 画面は Repository だけを見るので、2つの実装の振る舞いがそろっていれば、画面は変えずに差し替えられる。
 *
 * API 側は、本物のコード(apps/api/src)を同じプロセスで動かし、D1 の代わりに node:sqlite(メモリ上)をつなぐ。
 * 時計は、Date だけを偽物にして、両方の実装で同じ時刻にする。
 * 新しく登録した利用者から始める(サンプルデータには頼らない)。
 */

// localStorage の代用(トークン・時計の差・設定の保存先)。lib/clock.ts が読み込み時に読むので、先に用意する
const store = vi.hoisted(() => {
  const m = new Map<string, string>();
  const s = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
  (globalThis as { localStorage?: unknown }).localStorage = s;
  return s;
});

import { createApiRepository } from './apiRepository';
import { createLocalRepository } from './localRepository';
import { RepoError, type Repository } from './repository';
// @ts-ignore 型のない .mjs(API のテスト用の部品)
import { newEnv } from '../../../api/test/helpers.mjs';
import app from '../../../api/src/index';

const T0 = new Date('2026-12-06T12:00:00+09:00').getTime(); // 日曜 12:00 JST
const MIN = 60_000;

interface Harness {
  repo: Repository;
}
type Factory = () => Promise<Harness>;

let ipCounter = 0;
/** API を実際に呼んだ回数(API の実装のテストが、本当に通信しているかの確認用) */
let apiCalls = 0;
const realFetch = globalThis.fetch;

/** fetch を、同じプロセスの API(新しい DB)につなぐ。IP は呼び出しごとに分けて、レート制限の影響を避ける */
function mountApi(): void {
  const { env } = newEnv() as { env: unknown };
  const ip = `203.0.113.${++ipCounter % 250}`;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('CF-Connecting-IP', ip);
    apiCalls++;
    return app.request(String(input), { ...init, headers }, env as never);
  }) as typeof fetch;
}

const factories: [string, Factory][] = [
  [
    'local(端末内のモック)',
    async () => ({ repo: createLocalRepository({ storage: null, now: () => Date.now(), seed: { login: false }, analysisDelayMs: 0 }) }),
  ],
  [
    'api(API につなぐ実装)',
    async () => {
      mountApi();
      return { repo: createApiRepository() };
    },
  ],
];

const advance = (min: number) => vi.setSystemTime(Date.now() + min * MIN);

async function code(p: Promise<unknown>): Promise<string | null> {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  if (e === null) return null;
  if (!(e instanceof RepoError)) throw e;
  return e.code;
}

beforeEach(() => {
  store.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  apiCalls = 0;
});
afterEach(() => {
  vi.useRealTimers();
  globalThis.fetch = realFetch;
});

describe.each(factories)('契約: %s', (_name, make) => {
  /** 登録済みでログイン中の利用者と、カテゴリ「読書」 */
  async function ready(nickname = 'けいやく') {
    const { repo } = await make();
    await repo.register({ nickname, pin: '135790' });
    const cat = await repo.addCategory('読書');
    return { repo, cat };
  }

  it('登録・ログアウト・ログイン。ニックネームの重複(全角半角・大小の違いを含む)は nickname_taken', async () => {
    const { repo } = await make();
    expect(await repo.currentUser()).toBeNull();
    expect(await repo.isNicknameAvailable('Taro')).toBe(true);
    const u = await repo.register({ nickname: 'Taro', pin: '135790' });
    expect(u).toMatchObject({ nickname: 'Taro', mustChangePin: false });
    expect((await repo.currentUser())?.id).toBe(u.id);
    expect(await repo.isNicknameAvailable('ＴＡＲＯ')).toBe(false);
    await repo.logout();
    expect(await repo.currentUser()).toBeNull();
    expect(await code(repo.register({ nickname: 'ｔａｒｏ', pin: '135790' }))).toBe('nickname_taken');
    expect(await code(repo.register({ nickname: 'a', pin: '12345' }))).toBe('validation');
    expect((await repo.login('taro', '135790')).id).toBe(u.id);
  });

  it('ログイン失敗: invalid_credentials。5回連続でロック(getLoginLock で見える)。15分で解除。存在しない名前も同じ', async () => {
    const { repo } = await make();
    await repo.register({ nickname: 'ろっく', pin: '135790' });
    await repo.logout();
    for (let i = 0; i < 4; i++) expect(await code(repo.login('ろっく', '000000'))).toBe('invalid_credentials');
    expect(await code(repo.login('ろっく', '000000'))).toBe('locked');
    const until = await repo.getLoginLock('ろっく');
    expect(until).toBe(Date.now() + 15 * MIN);
    expect(await code(repo.login('ろっく', '135790'))).toBe('locked');
    expect(await repo.getLoginLock('いない人')).toBeNull();
    advance(15);
    expect(await repo.getLoginLock('ろっく')).toBeNull();
    expect((await repo.login('ろっく', '135790')).nickname).toBe('ろっく');
    expect(await code(repo.login('ゆうれい', '135790'))).toBe('invalid_credentials');
  });

  it('PINの変更: 現在のPINが違うと invalid_credentials。変更後は新しいPINでログインできる', async () => {
    const { repo } = await ready();
    expect(await code(repo.changePin('000000', '246802'))).toBe('invalid_credentials');
    expect(await code(repo.changePin('135790', '12'))).toBe('validation');
    expect((await repo.changePin('135790', '246802')).mustChangePin).toBe(false);
    await repo.logout();
    expect(await code(repo.login('けいやく', '135790'))).toBe('invalid_credentials');
    await repo.login('けいやく', '246802');
  });

  it('ニックネームの変更と、アカウント削除(確認のニックネームが違うと validation)', async () => {
    const { repo } = await ready();
    expect((await repo.updateProfile({ nickname: 'あたらしい' })).nickname).toBe('あたらしい');
    expect(await code(repo.deleteAccount('ちがう'))).toBe('validation');
    await repo.deleteAccount('あたらしい');
    expect(await repo.currentUser()).toBeNull();
    expect(await code(repo.login('あたらしい', '135790'))).toBe('invalid_credentials');
  });

  it('カテゴリ: 同名(全角半角・大小の違いを除く)は同じものを返す。名前は1〜20文字', async () => {
    const { repo } = await ready();
    const a = await repo.addCategory('English');
    expect((await repo.addCategory('ＥＮＧＬＩＳＨ')).id).toBe(a.id);
    expect(await code(repo.addCategory(''))).toBe('validation');
    expect(await code(repo.addCategory('あ'.repeat(21)))).toBe('validation');
    expect((await repo.listCategories()).map((c) => c.name).sort()).toEqual(['English', '読書']);
  });

  it('BR-10・BR-14: 同名のタスクは作れない(全角半角を同一視)。詳細は1〜50文字。BR-08: 計測中は1つ', async () => {
    const { repo, cat } = await ready();
    expect(await code(repo.startTask({ categoryId: cat.id, title: '' }))).toBe('validation');
    expect(await code(repo.startTask({ categoryId: cat.id, title: 'あ'.repeat(51) }))).toBe('validation');
    const a = await repo.startTask({ categoryId: cat.id, title: 'Ｂｏｏｋ' });
    expect(a).toMatchObject({ no: 1, state: 'running', taskTitle: 'Ｂｏｏｋ', categoryName: '読書' });
    expect(await code(repo.startTask({ categoryId: cat.id, title: 'Other' }))).toBe('active_session_exists');
    advance(1);
    await repo.confirmFinish({ sessionId: a.id, adjustedSec: 60, outcome: 'hold' });
    expect(await code(repo.startTask({ categoryId: cat.id, title: 'book' }))).toBe('duplicate_task');
  });

  it('F1: 1時間 → 中断(3分)→ 再開 → 1時間 = 2時間・中断1回。中断中は時間が増えない', async () => {
    const { repo, cat } = await ready();
    const a = await repo.startTask({ categoryId: cat.id, title: '吾輩は猫である' });
    advance(60);
    const p = await repo.pauseSession(a.id);
    expect(p).toMatchObject({ state: 'paused', pauseCount: 1 });
    advance(3);
    expect((await repo.getActiveSession(a.id))?.elapsedSec).toBe(3600);
    expect(await repo.getRunningSession()).toBeNull();
    expect((await repo.listPausedSessions()).map((s) => s.id)).toEqual([a.id]);
    await repo.resumeSession(a.id);
    advance(60);
    const preview = await repo.beginFinish(a.id);
    expect(preview).toMatchObject({ no: 1, measuredSec: 7200, pauseCount: 1, previousSec: 0 });
    advance(10); // 確認中に時間は増えない
    const r = await repo.confirmFinish({ sessionId: a.id, adjustedSec: 7200, outcome: 'hold' });
    expect(r).toMatchObject({ measuredSec: 7200, adjustedSec: 7200, taskTotalSec: 7200, outcome: 'hold' });
    expect(r.task).toMatchObject({ status: 'hold', sessionCount: 1, pauseCount: 1, totalSec: 7200 });
  });

  it('BR-13: 別のタスクが中断中でも始められる。計測中があるときは、続きから再開できない', async () => {
    const { repo, cat } = await ready();
    const a = await repo.startTask({ categoryId: cat.id, title: 'A' });
    advance(5);
    await repo.pauseSession(a.id);
    const b = await repo.startTask({ categoryId: cat.id, title: 'B' });
    expect(b.state).toBe('running');
    expect((await repo.getRunningSession())?.id).toBe(b.id);
    expect(await code(repo.resumeSession(a.id))).toBe('active_session_exists');
    expect((await repo.listTasks())[0]?.title).toBe('A'); // 中断中が先頭
  });

  it('再開(S05): 続きから / 新しい回(前の回は中断時点で終了。中断は数える)。完了したタスクは再開できない', async () => {
    const { repo, cat } = await ready();
    const a = await repo.startTask({ categoryId: cat.id, title: 'A' });
    advance(10);
    await repo.pauseSession(a.id);
    advance(30);
    const cont = await repo.resumeTask(a.taskId, 'continue');
    expect(cont.id).toBe(a.id);
    expect(cont.no).toBe(1);
    advance(5);
    await repo.pauseSession(a.id);
    advance(60);
    const next = await repo.resumeTask(a.taskId, 'new');
    expect(next.no).toBe(2);
    expect(next.id).not.toBe(a.id);
    const d = await repo.getTask(a.taskId);
    expect(d.sessions.map((s) => s.no)).toEqual([2, 1]);
    expect(d.sessions[1]).toMatchObject({ state: 'ended', measuredSec: 15 * 60, pauseCount: 2 });
    expect(d.task.pauseCount).toBe(2);
    advance(1);
    await repo.confirmFinish({ sessionId: next.id, adjustedSec: 60, outcome: 'done' });
    expect(await code(repo.resumeTask(a.taskId, 'new'))).toBe('task_done');
  });

  it('今回はここまで: 短縮は元の値まで(exceeds_measured)。完了で合計を短縮すると、タスクの合計だけが減る(BR-11)', async () => {
    const { repo, cat } = await ready();
    const a = await repo.startTask({ categoryId: cat.id, title: 'A' });
    advance(60);
    expect(await code(repo.confirmFinish({ sessionId: a.id, adjustedSec: 3601, outcome: 'hold' }))).toBe('exceeds_measured');
    expect(await repo.getRunningSession()).not.toBeNull(); // 失敗しても終わらない
    const r1 = await repo.confirmFinish({ sessionId: a.id, adjustedSec: 3000, outcome: 'hold' });
    expect(r1.task.totalSec).toBe(3000);
    advance(1);
    const b = await repo.resumeTask(a.taskId, 'new');
    advance(10);
    expect(await code(repo.confirmFinish({ sessionId: b.id, adjustedSec: 600, outcome: 'done', taskTotalSec: 3601 }))).toBe('exceeds_measured');
    const r2 = await repo.confirmFinish({ sessionId: b.id, adjustedSec: 600, outcome: 'done', taskTotalSec: 3000 });
    expect(r2).toMatchObject({ taskMeasuredTotalSec: 3600, taskTotalSec: 3000, outcome: 'done' });
    expect(r2.task).toMatchObject({ status: 'done', trimSec: 600, totalSec: 3000 });
    const d = await repo.getTask(a.taskId);
    expect(d.sessions.map((s) => s.adjustedSec)).toEqual([600, 3000]); // 回ごとの記録は、そのまま
  });

  it('中断中に今回はここまで: 中断を始めた時刻で終了し、中断中の時間は含まない', async () => {
    const { repo, cat } = await ready();
    const a = await repo.startTask({ categoryId: cat.id, title: 'A' });
    advance(20);
    await repo.pauseSession(a.id);
    advance(500);
    const p = await repo.beginFinish(a.id);
    expect(p.measuredSec).toBe(20 * 60);
    const r = await repo.confirmFinish({ sessionId: a.id, adjustedSec: 20 * 60, outcome: 'hold' });
    expect(r.measuredSec).toBe(20 * 60);
    expect(await repo.listPausedSessions()).toEqual([]);
  });

  it('メモの保存と、記録の編集(短くするだけ。元の値までは戻せる)・削除', async () => {
    const { repo, cat } = await ready();
    const a = await repo.startTask({ categoryId: cat.id, title: 'A' });
    await repo.setMemo(a.id, '第3章まで');
    expect((await repo.getActiveSession(a.id))?.memo).toBe('第3章まで');
    advance(60);
    await repo.confirmFinish({ sessionId: a.id, adjustedSec: 3600, outcome: 'hold' });
    expect((await repo.getTask(a.taskId)).sessions[0]?.memo).toBe('第3章まで');
    expect((await repo.shortenSession(a.id, 1800)).adjustedSec).toBe(1800);
    expect((await repo.getTask(a.taskId)).task.totalSec).toBe(1800);
    expect(await code(repo.shortenSession(a.id, 3601))).toBe('exceeds_measured');
    expect((await repo.shortenSession(a.id, 3600)).adjustedSec).toBe(3600);
    await repo.deleteSession(a.id);
    expect((await repo.getTask(a.taskId)).sessions).toEqual([]);
    await repo.deleteTask(a.taskId);
    expect(await code(repo.getTask(a.taskId))).toBe('not_found');
  });

  it('集計: 今日の合計・週(7本で今日が最後)・カテゴリ別・傾向', async () => {
    const { repo, cat } = await ready();
    const eng = await repo.addCategory('英語');
    const a = await repo.startTask({ categoryId: cat.id, title: 'A' });
    advance(60);
    await repo.confirmFinish({ sessionId: a.id, adjustedSec: 3000, outcome: 'hold' });
    advance(5);
    const b = await repo.startTask({ categoryId: eng.id, title: 'B' });
    advance(30);
    await repo.confirmFinish({ sessionId: b.id, adjustedSec: 1800, outcome: 'hold' });
    expect(await repo.getToday()).toMatchObject({ day: '2026-12-06', totalSec: 4800 });
    const w = await repo.getStats('week');
    expect(w.bars).toHaveLength(7);
    expect(w.bars[6]).toMatchObject({ isToday: true, sec: 4800 });
    expect(w.totalSec).toBe(4800);
    expect(Object.fromEntries(w.byCategory.map((c) => [c.name, c.sec]))).toEqual({ 読書: 3000, 英語: 1800 });
    expect((await repo.getStats('day')).bars).toHaveLength(24);
    expect((await repo.getStats('month')).bars).toHaveLength(30);
    expect((await repo.getStats('week', -1)).totalSec).toBe(0);
    const t = await repo.getTrend(cat.id);
    expect(t).toMatchObject({ last30Sec: 3000, sessionCount: 1, avgSessionSec: 3000, peakWeekday: 0 });
    expect((await repo.getTrend()).last30Sec).toBe(4800);
  });

  it('みんな: 自分が先頭。検索できる。いない人は null。他人の記録にメモは含まれない', async () => {
    const { repo, cat } = await ready('じぶん');
    const a = await repo.startTask({ categoryId: cat.id, title: 'ひみつ本' });
    await repo.setMemo(a.id, 'ひみつのメモ');
    advance(30);
    await repo.confirmFinish({ sessionId: a.id, adjustedSec: 1800, outcome: 'hold' });
    const list = await repo.listUsers();
    expect(list[0]).toMatchObject({ nickname: 'じぶん', isSelf: true, weekSec: 1800, mainCategory: '読書' });
    expect((await repo.listUsers('じぶ')).map((u) => u.nickname)).toContain('じぶん');
    expect(await repo.getPublicProfile('いない人')).toBeNull();
    const p = await repo.getPublicProfile('じぶん');
    expect(p).toMatchObject({ weekSec: 1800, user: { nickname: 'じぶん', isSelf: true } });
    expect(p?.tasks).toEqual([{ categoryName: '読書', title: 'ひみつ本', status: 'hold', sessionCount: 1, totalSec: 1800 }]);
    expect(JSON.stringify(p)).not.toContain('ひみつのメモ');
  });

  it('書き出し(JSON / CSV): 記録の行が含まれる', async () => {
    const { repo, cat } = await ready();
    const a = await repo.startTask({ categoryId: cat.id, title: '吾輩は猫である' });
    advance(10);
    await repo.confirmFinish({ sessionId: a.id, adjustedSec: 600, outcome: 'hold' });
    const j = await repo.exportData('json');
    expect(j.mime).toContain('json');
    expect(j.filename).toMatch(/\.json$/);
    const rows = (JSON.parse(j.content) as { records: { task: string; recordedSec: number }[] }).records;
    expect(rows.find((r) => r.task === '吾輩は猫である')?.recordedSec).toBe(600);
    const c = await repo.exportData('csv');
    expect(c.filename).toMatch(/\.csv$/);
    expect(c.content.startsWith('﻿"カテゴリ"')).toBe(true);
    expect(c.content).toContain('吾輩は猫である');
  });

  it('実装の取り違えがない(API の実装は、実際に API を呼ぶ。モックは呼ばない)', async () => {
    const { repo } = await ready();
    await repo.listTasks();
    expect(apiCalls > 0).toBe(_name.startsWith('api'));
  });

  it('変更があると、購読者に知らせる', async () => {
    const { repo, cat } = await ready();
    let n = 0;
    const off = repo.subscribe(() => n++);
    await repo.startTask({ categoryId: cat.id, title: 'A' });
    expect(n).toBeGreaterThan(0);
    off();
  });
});
