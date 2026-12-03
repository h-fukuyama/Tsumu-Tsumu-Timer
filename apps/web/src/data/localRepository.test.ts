import { describe, expect, it } from 'vitest';
import { createLocalRepository, type LocalRepository } from './localRepository';
import { RepoError } from './repository';

// 2026-12-06(日)12:00 JST。サンプルデータの「今日」(PoC と同じ日付)
const T0 = new Date('2026-12-06T12:00:00+09:00').getTime();

function setup(login = true) {
  const clock = { t: T0 };
  const repo = createLocalRepository({ storage: null, now: () => clock.t, seed: { login }, analysisDelayMs: 0 });
  const advance = (min: number) => {
    clock.t += min * 60_000;
  };
  return { repo, clock, advance };
}

async function expectCode(p: Promise<unknown>, code: string) {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(RepoError);
  expect((e as RepoError).code).toBe(code);
}

describe('サンプルデータ(PoC の README と同じ)', () => {
  it('タスクの合計・回数・最終日・状態', async () => {
    const { repo } = setup();
    const tasks = await repo.listTasks();
    const by = Object.fromEntries(tasks.map((t) => [t.title, t]));
    expect(by['吾輩は猫である']).toMatchObject({ status: 'hold', sessionCount: 1, totalSec: 5400, lastDay: '2026-12-01' });
    expect(by['坊っちゃん']).toMatchObject({ status: 'done', sessionCount: 2, totalSec: 12600, pauseCount: 2 });
    expect(by['三四郎']).toMatchObject({ status: 'hold', sessionCount: 3, totalSec: 20700, lastDay: '2026-11-29' });
    expect(by['英語']).toMatchObject({ status: 'hold', sessionCount: 4, totalSec: 43500, lastDay: '2026-12-06' });
    expect(by['英語']?.pausedSession).toMatchObject({ no: 4, elapsedSec: 3900 });
    expect(by['宅建']).toMatchObject({ status: 'hold', sessionCount: 2, totalSec: 22800, lastDay: '2026-11-30', nextNo: 3 });
    // 中断中のタスクが先頭
    expect(tasks[0]?.title).toBe('英語');
  });

  it('今週は PoC の README のとおり(月90・火0・水135・木80・金175・土215・日135=830分、読書8時間40分・勉強5時間10分)', async () => {
    const { repo } = setup();
    const week = await repo.getStats('week');
    expect(week.bars.map((b) => b.sec / 60)).toEqual([90, 0, 135, 80, 175, 215, 135]);
    expect(week.totalSec).toBe(830 * 60);
    expect(Object.fromEntries(week.byCategory.map((c) => [c.name, c.sec / 60]))).toEqual({ 読書: 520, 勉強: 310 });
    expect((await repo.listUsers())[0]).toMatchObject({ nickname: 'たろう', weekSec: 830 * 60, mainCategory: '読書' });
  });

  it('読書の傾向: 1回の平均 42分・最も多い曜日 土曜日・30日の合計 35時間15分。分析の見出しは数字と合う', async () => {
    const { repo } = setup();
    const t = await repo.getTrend('c-read');
    expect(t).toMatchObject({ last30Sec: 35 * 3600 + 15 * 60, peakWeekday: 6 });
    expect(Math.floor((t.avgSessionSec ?? 0) / 60)).toBe(42);
    const a = await repo.getAnalysis('c-read');
    expect(a.facts.weekendAvgSec).toBeGreaterThan(a.facts.weekdayAvgSec * 1.2);
    expect(a.title).toBe('週末に集まる読書時間');
  });

  it('今日の合計は 2時間15分', async () => {
    const { repo } = setup();
    expect(await repo.getToday()).toEqual({ day: '2026-12-06', totalSec: 135 * 60 });
  });

  it('週の集計: 7本で、今日が最後。月は30本、日は24本', async () => {
    const { repo } = setup();
    const week = await repo.getStats('week');
    expect(week.bars).toHaveLength(7);
    expect(week.startDay).toBe('2026-11-30');
    expect(week.endDay).toBe('2026-12-06');
    expect(week.bars[6]).toMatchObject({ isToday: true, weekday: 0 });
    expect(week.bars[6]?.sec).toBe(135 * 60);
    expect((await repo.getStats('month')).bars).toHaveLength(30);
    const day = await repo.getStats('day');
    expect(day.bars).toHaveLength(24);
    expect(day.totalSec).toBe(135 * 60);
    expect((await repo.getStats('week', -1)).endDay).toBe('2026-11-29');
  });

  it('時間帯別: 英語4回目は、中断した時刻までの時間帯に入る', async () => {
    const { repo } = setup();
    const day = await repo.getStats('day');
    const study = day.bars.map((b) => b.secByCategory['c-study'] ?? 0);
    expect(study.reduce((a, b) => a + b, 0)).toBe(65 * 60);
    expect(study.slice(10, 12).every((v) => v === 0)).toBe(false); // 10:45〜11:55
    expect([...study.slice(0, 10), ...study.slice(12)].every((v) => v === 0)).toBe(true);
  });
});

describe('認証', () => {
  it('デモのPINでログイン、違えば invalid_credentials、5回でロック、15分で解除', async () => {
    const { repo, advance } = setup(false);
    expect(await repo.currentUser()).toBeNull();
    for (let i = 0; i < 4; i++) await expectCode(repo.login('たろう', '000001'), 'invalid_credentials');
    await expectCode(repo.login('たろう', '000001'), 'locked');
    await expectCode(repo.login('たろう', '123456'), 'locked'); // 正しくても入れない
    advance(14.9);
    await expectCode(repo.login('たろう', '123456'), 'locked');
    advance(0.2);
    expect((await repo.login('たろう', '123456')).nickname).toBe('たろう');
  });

  it('登録: 使用済みは nickname_taken。PINは6桁の数字', async () => {
    const { repo } = setup(false);
    await expectCode(repo.register({ nickname: 'はなこ', pin: '123456' }), 'nickname_taken');
    await expectCode(repo.register({ nickname: 'あいう', pin: '12345' }), 'validation');
    const u = await repo.register({ nickname: 'あいう', pin: '123456' });
    expect(u.nickname).toBe('あいう');
    expect(await repo.listCategories()).toEqual([]);
    expect(await repo.isNicknameAvailable('あいう')).toBe(false);
  });

  it('PIN変更: 仮のPINのフラグが外れる', async () => {
    const clock = { t: T0 };
    const repo = createLocalRepository({ storage: null, now: () => clock.t, seed: { tempPin: true } });
    expect((await repo.currentUser())?.mustChangePin).toBe(true);
    await expectCode(repo.changePin('999999', '654321'), 'invalid_credentials');
    expect((await repo.changePin('123456', '654321')).mustChangePin).toBe(false);
    await repo.logout();
    expect((await repo.login('たろう', '654321')).id).toBe('u-taro');
  });
});

describe('計測(業務ルール)', () => {
  it('BR-10: 同名のタスクは、完了・途中のどちらでも作れない。BR-14: 詳細は50文字まで', async () => {
    const { repo } = setup();
    await expectCode(repo.startTask({ categoryId: 'c-read', title: '坊っちゃん' }), 'duplicate_task');
    await expectCode(repo.startTask({ categoryId: 'c-read', title: '三四郎' }), 'duplicate_task');
    await expectCode(repo.startTask({ categoryId: 'c-read', title: '　三四郎 ' }), 'duplicate_task');
    await expectCode(repo.startTask({ categoryId: 'c-read', title: ' ' }), 'validation');
    await expectCode(repo.startTask({ categoryId: 'c-read', title: 'あ'.repeat(51) }), 'validation');
    expect((await repo.startTask({ categoryId: 'c-read', title: 'あ'.repeat(50) })).no).toBe(1);
    // 別のカテゴリなら、同名でも作れる
    await repo.pauseSession((await repo.getRunningSession())!.id);
    expect((await repo.startTask({ categoryId: 'c-study', title: '坊っちゃん' })).no).toBe(1);
  });

  it('BR-08: 計測中は1つ。BR-13: 別タスクの中断中があっても始められる', async () => {
    const { repo } = setup();
    const a = await repo.startTask({ categoryId: 'c-read', title: '羅生門' }); // 英語が中断中のまま
    expect(a.state).toBe('running');
    expect((await repo.listPausedSessions()).map((s) => s.taskTitle)).toEqual(['英語']);
    await expectCode(repo.startTask({ categoryId: 'c-read', title: '蜘蛛の糸' }), 'active_session_exists');
    await expectCode(repo.resumeTask('t-wagahai', 'new'), 'active_session_exists');
    await expectCode(repo.resumeSession('s-eigo-4'), 'active_session_exists');
  });

  it('F1: 1時間 → 中断(3分)→ 再開 → 1時間 = 02:00:00・中断1回。時間は保存した時刻から計算する', async () => {
    const { repo, advance } = setup();
    const a = await repo.startTask({ categoryId: 'c-read', title: '羅生門' });
    advance(60);
    await repo.pauseSession(a.id);
    advance(3);
    const mid = (await repo.getActiveSession(a.id))!;
    expect(mid).toMatchObject({ state: 'paused', pauseCount: 1, elapsedSec: 3600 });
    await repo.resumeSession(a.id);
    advance(60);
    const s = (await repo.getActiveSession())!;
    expect(s).toMatchObject({ id: a.id, state: 'running', pauseCount: 1, elapsedSec: 7200 });
    const preview = await repo.beginFinish(a.id);
    expect(preview).toMatchObject({ measuredSec: 7200, pauseCount: 1, no: 1 });
    advance(10); // 確認画面にいる間は、時間が増えない
    const result = await repo.confirmFinish({ sessionId: a.id, adjustedSec: 7200, outcome: 'hold' });
    expect(result).toMatchObject({ measuredSec: 7200, adjustedSec: 7200, taskTotalSec: 7200, outcome: 'hold' });
    expect((await repo.getTask(a.taskId)).task.status).toBe('hold');
  });

  it('再開(S05): 中断したところから再開 / 新しい回を始める(前の回は中断時点で終了、中断回数は数える)', async () => {
    const a = setup();
    const r = await a.repo.resumeTask('t-eigo', 'continue');
    expect(r).toMatchObject({ id: 's-eigo-4', no: 4, state: 'running', pauseCount: 1 });
    expect(r.session.pauses[0]?.resumedAt).toBe(T0);
    a.advance(5);
    expect((await a.repo.getActiveSession('s-eigo-4'))?.elapsedSec).toBe(3900 + 300);

    const b = setup();
    const n = await b.repo.resumeTask('t-eigo', 'new');
    expect(n).toMatchObject({ no: 5, state: 'running', pauseCount: 0 });
    const eigo = (await b.repo.getTask('t-eigo')).task;
    expect(eigo).toMatchObject({ sessionCount: 5, pauseCount: 4, totalSec: 43500, nextNo: 6 });
    const s4 = (await b.repo.getTask('t-eigo')).sessions.find((s) => s.no === 4);
    expect(s4).toMatchObject({ state: 'ended', measuredSec: 3900, adjustedSec: 3900 });

    const c = setup();
    await expectCode(c.repo.resumeTask('t-botchan', 'new'), 'task_done');
    await expectCode(c.repo.resumeTask('t-wagahai', 'continue'), 'invalid_state');
    expect((await c.repo.resumeTask('t-wagahai', 'new')).no).toBe(2);
  });

  it('今回はここまで(S06/S07): 短縮は元の値まで。完了で合計も短縮できる(BR-11)', async () => {
    const { repo, advance } = setup();
    const a = await repo.resumeTask('t-wagahai', 'new');
    advance(30);
    const p = await repo.beginFinish(a.id);
    expect(p).toMatchObject({ measuredSec: 1800, previousSec: 5400, previousSessionCount: 1 });
    await expectCode(repo.confirmFinish({ sessionId: a.id, adjustedSec: 1801, outcome: 'hold' }), 'exceeds_measured');
    await expectCode(repo.confirmFinish({ sessionId: a.id, adjustedSec: 1500, outcome: 'done', taskTotalSec: 7000 }), 'exceeds_measured'); // 5400+1500=6900 を超える
    const done = await repo.confirmFinish({ sessionId: a.id, adjustedSec: 1500, outcome: 'done', taskTotalSec: 6000 });
    expect(done).toMatchObject({ adjustedSec: 1500, taskTotalSec: 6000, taskMeasuredTotalSec: 6900 });
    const t = (await repo.getTask('t-wagahai')).task;
    // 完了時の短縮は、タスクの短縮秒数(trimSec)に持つ。各回の記録の合計 − trimSec = 合計 になる(画面で理由を見せるため)
    expect(t).toMatchObject({ status: 'done', totalSec: 6000, sessionCount: 2, trimSec: 900 });
    expect((await repo.getTask('t-wagahai')).sessions.reduce((s, x) => s + x.adjustedSec, 0) - t.trimSec).toBe(t.totalSec);
    await expectCode(repo.resumeTask('t-wagahai', 'new'), 'task_done');
    expect((await repo.getRunningSession())).toBeNull();
  });

  it('中断中に今回はここまで: 中断を始めた時刻で終了し、中断中の時間は含まない', async () => {
    const { repo, advance } = setup();
    advance(30);
    const p = await repo.beginFinish('s-eigo-4');
    expect(p.measuredSec).toBe(3900);
    const r = await repo.confirmFinish({ sessionId: 's-eigo-4', adjustedSec: 3000, outcome: 'hold' });
    expect(r).toMatchObject({ measuredSec: 3900, adjustedSec: 3000 });
    expect((await repo.getTask('t-eigo')).task).toMatchObject({ pausedSession: null, totalSec: 39600 + 3000 });
  });

  it('戻る(cancelFinish)と、メモの保存', async () => {
    const { repo } = setup();
    await repo.beginFinish('s-eigo-4');
    await repo.cancelFinish('s-eigo-4');
    await repo.setMemo('s-eigo-4', '第3章');
    expect((await repo.getActiveSession('s-eigo-4'))?.memo).toBe('第3章');
    expect((await repo.getActiveSession())?.id).toBe('s-eigo-4'); // 計測中がなければ、最後に中断した回
  });

  it('記録の編集(S10): 短くするだけ。元の値までは戻せる。削除', async () => {
    const { repo } = setup();
    const v = await repo.shortenSession('s-botchan-2', 6000);
    expect(v).toMatchObject({ adjustedSec: 6000, measuredSec: 7200 });
    await expectCode(repo.shortenSession('s-botchan-2', 7201), 'exceeds_measured');
    expect((await repo.shortenSession('s-botchan-2', 7200)).adjustedSec).toBe(7200);
    await expectCode(repo.shortenSession('s-eigo-4', 100), 'invalid_state');
    await repo.deleteSession('s-botchan-1');
    expect((await repo.getTask('t-botchan')).task).toMatchObject({ sessionCount: 1, totalSec: 7200 });
    await repo.deleteTask('t-botchan');
    await expectCode(repo.getTask('t-botchan'), 'not_found');
  });
});

describe('傾向・みんな・同期・書き出し', () => {
  it('傾向と分析(モック)', async () => {
    const { repo } = setup();
    const trend = await repo.getTrend('c-read');
    expect(trend.last30Sec).toBeGreaterThan(0);
    expect(trend.peakWeekday).not.toBeNull();
    const a = await repo.getAnalysis('c-read');
    expect(a.title).toContain('読書');
    for (let i = 0; i < 4; i++) await repo.getAnalysis('c-read');
    await expectCode(repo.getAnalysis('c-read'), 'limit');
  });

  it('みんな: 自分が先頭、あとは五十音順。検索。他ユーザーの記録にはメモがない', async () => {
    const { repo } = setup();
    expect((await repo.listUsers()).map((u) => u.nickname)).toEqual(['たろう', 'けんじ', 'はなこ', 'みどり']);
    expect((await repo.listUsers('は')).map((u) => u.nickname)).toEqual(['はなこ']);
    expect(await repo.listUsers('ぜんぜん')).toEqual([]);
    const h = await repo.getPublicProfile('はなこ');
    expect(h?.weekSec).toBe(320 * 60);
    expect(h?.tasks).toHaveLength(3);
    expect(await repo.getPublicProfile('いない')).toBeNull();
  });

  it('同期の競合: 後で確認する、別の名前で保存(同名は不可)', async () => {
    const { repo } = setup();
    const s = await repo.getSyncState();
    expect(s.conflicts.map((c) => c.title)).toEqual(['宅建', '坊っちゃん']);
    await repo.deferConflict('x-takken', true);
    expect((await repo.getSyncState()).conflicts[0]?.deferred).toBe(true);
    await expectCode(repo.renameConflict('x-botchan', '坊っちゃん'), 'duplicate_task');
    await repo.renameConflict('x-botchan', '坊っちゃん(2)');
    expect((await repo.getSyncState()).conflicts.map((c) => c.id)).toEqual(['x-takken']);
    expect((await repo.listTasks({ categoryId: 'c-read' })).map((t) => t.title)).toContain('坊っちゃん(2)');
  });

  it('書き出し(CSV / JSON)とアカウント削除', async () => {
    const { repo } = setup();
    const csv = await repo.exportData('csv');
    expect(csv.filename).toBe('tsumu-records-20261206.csv');
    // 回の記録(12件)と、集計に入っている過去の記録(archive)を、どちらも書き出す
    const json = JSON.parse((await repo.exportData('json')).content) as { records: { startedAt: string; recordedSec: number }[] };
    expect(csv.content.split('\r\n').length).toBe(1 + json.records.length);
    expect(json.records.length).toBeGreaterThan(12);
    // 今週(11/30〜12/6)の合計が、記録の画面の集計(13時間50分)と一致する
    const week = json.records.filter((r) => r.startedAt >= '2026-11-30' && r.startedAt < '2026-12-07');
    expect(week.reduce((sum, r) => sum + r.recordedSec, 0)).toBe(830 * 60);
    await expectCode(repo.deleteAccount('ちがう'), 'validation');
    await repo.deleteAccount('たろう');
    expect(await repo.currentUser()).toBeNull();
    expect(await repo.isNicknameAvailable('たろう')).toBe(true);
  });
});

describe('保存と購読', () => {
  it('変更が保存され、別の Repository(同じ保存先)に引き継がれる。購読者に知らせる', async () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    const clock = { t: T0 };
    const a: LocalRepository = createLocalRepository({ storage, now: () => clock.t, seed: { login: true } });
    let n = 0;
    a.subscribe(() => n++);
    await a.addCategory('音楽');
    expect(n).toBe(1);
    expect(await a.addCategory(' 音楽 ')).toMatchObject({ name: '音楽' }); // 同名は、既存を返す
    const b = createLocalRepository({ storage, now: () => clock.t });
    expect((await b.listCategories()).map((c) => c.name)).toEqual(['読書', '勉強', '音楽']);
    // 保存先を外から書き換えても、次の呼び出しで取り込む(テスト・別タブ)
    store.delete('tsumu:v1');
    expect(await a.currentUser()).toBeNull(); // サンプルから始め直し(ログインしていない状態)
  });
});
