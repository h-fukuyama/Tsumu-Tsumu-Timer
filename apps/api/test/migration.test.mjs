// マイグレーション(DB設計の制約)が、意図どおり動くかを確認する。
// Node 22 の node:sqlite(メモリ上のSQLite)を使うため、追加のインストールは不要。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const sql = readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8');

function newDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(sql);
  return db;
}

const NOW = 1_764_547_200_000;

function seed(db) {
  db.prepare(`INSERT INTO users (id, nickname, pin_hash, created_at, updated_at) VALUES ('u1', 'たろう', 'h', ?, ?)`).run(NOW, NOW);
  db.prepare(`INSERT INTO categories (id, user_id, name, created_at) VALUES ('c1', 'u1', '読書', ?)`).run(NOW);
  for (const [id, title] of [['t1', '吾輩は猫である'], ['t2', '坊っちゃん']]) {
    db.prepare(
      `INSERT INTO tasks (id, user_id, category_id, title, started_at, created_at, updated_at) VALUES (?, 'u1', 'c1', ?, ?, ?, ?)`,
    ).run(id, title, NOW, NOW, NOW);
  }
}

function addSession(db, id, taskId, state, extra = {}) {
  db.prepare(
    `INSERT INTO sessions (id, task_id, user_id, seq, state, started_at, measured_sec, adjusted_sec, start_day, created_at, updated_at)
     VALUES (?, ?, 'u1', 1, ?, ?, ?, ?, '2026-12-01', ?, ?)`,
  ).run(id, taskId, state, NOW, extra.measured ?? null, extra.adjusted ?? null, NOW, NOW);
}

test('マイグレーションが適用できる', () => {
  const db = newDb();
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all().map((r) => r.name);
  for (const t of ['users', 'auth_tokens', 'categories', 'tasks', 'sessions', 'pauses', 'processed_ops', 'analyses', 'login_attempts']) {
    assert.ok(tables.includes(t), `${t} がありません`);
  }
});

test('ニックネームは大文字小文字を区別せず一意', () => {
  const db = newDb();
  db.prepare(`INSERT INTO users (id, nickname, pin_hash, created_at, updated_at) VALUES ('a', 'Taro', 'h', 1, 1)`).run();
  assert.throws(() => db.prepare(`INSERT INTO users (id, nickname, pin_hash, created_at, updated_at) VALUES ('b', 'taro', 'h', 1, 1)`).run());
});

test('公開設定は既定で public', () => {
  const db = newDb();
  seed(db);
  assert.equal(db.prepare(`SELECT visibility FROM users WHERE id = 'u1'`).get().visibility, 'public');
});

test('同じカテゴリで同名のタスクは作れない(BR-10)', () => {
  const db = newDb();
  seed(db);
  assert.throws(() =>
    db.prepare(`INSERT INTO tasks (id, user_id, category_id, title, started_at, created_at, updated_at) VALUES ('t3', 'u1', 'c1', '坊っちゃん', 1, 1, 1)`).run(),
  );
});

test('1ユーザーが同時に「計測中」にできるのは1件(BR-08)', () => {
  const db = newDb();
  seed(db);
  addSession(db, 's1', 't1', 'running');
  assert.throws(() => addSession(db, 's2', 't2', 'running'));
});

test('別のタスクが「中断中」でも、計測中を開始できる(BR-13)。中断中は複数持てる', () => {
  const db = newDb();
  seed(db);
  addSession(db, 's1', 't1', 'paused');
  addSession(db, 's2', 't2', 'running'); // 別タスクが中断中でも開始できる
  db.prepare(
    `INSERT INTO tasks (id, user_id, category_id, title, started_at, created_at, updated_at) VALUES ('t3', 'u1', 'c1', '三四郎', 1, 1, 1)`,
  ).run();
  addSession(db, 's3', 't3', 'paused'); // 中断中は、別のタスクなら複数あってよい
});

test('1つのタスクで「計測中または中断中」のセッションは1件まで', () => {
  const db = newDb();
  seed(db);
  addSession(db, 's1', 't1', 'paused');
  assert.throws(() => addSession(db, 's2', 't1', 'running'));
});

test('終了済みのセッションは、同じタスクにいくつあってもよい', () => {
  const db = newDb();
  seed(db);
  addSession(db, 's1', 't1', 'ended', { measured: 100, adjusted: 100 });
  addSession(db, 's2', 't1', 'ended', { measured: 200, adjusted: 150 });
  addSession(db, 's3', 't1', 'running');
});

test('短縮後の時間は、元の計測値より大きくできない(BR-04)', () => {
  const db = newDb();
  seed(db);
  assert.throws(() => addSession(db, 's1', 't1', 'ended', { measured: 100, adjusted: 101 }));
});

test('ユーザーを削除すると、配下のデータがすべて消える', () => {
  const db = newDb();
  seed(db);
  addSession(db, 's1', 't1', 'paused');
  db.prepare(`INSERT INTO pauses (id, session_id, paused_at) VALUES ('p1', 's1', ?)`).run(NOW);
  db.prepare(`DELETE FROM users WHERE id = 'u1'`).run();
  for (const t of ['categories', 'tasks', 'sessions', 'pauses']) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, `${t} が残っています`);
  }
});
