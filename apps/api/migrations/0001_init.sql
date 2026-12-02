-- 自己研鑽タイマー 初期スキーマ
-- 仕様: docs/design/DB設計.md (v0.4)
-- 日時はすべて UNIX ミリ秒(UTC)の整数。

-- ユーザー
CREATE TABLE users (
  id               TEXT PRIMARY KEY,
  nickname         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  icon             TEXT,                                   -- 縮小済み画像(50KB以下)のデータURL
  visibility       TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  pin_hash         TEXT NOT NULL,
  pin_must_change  INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);

-- ログイン状態(トークン本体は保存せずハッシュだけ持つ)
CREATE TABLE auth_tokens (
  token_hash    TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE INDEX idx_auth_tokens_user ON auth_tokens(user_id);

-- カテゴリ(自由作成・上限なし)
CREATE TABLE categories (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  color       TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  UNIQUE (user_id, name)
);

-- タスク(1冊の本・1つの科目)
CREATE TABLE tasks (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id    TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  title          TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  trim_sec       INTEGER NOT NULL DEFAULT 0 CHECK (trim_sec >= 0),
  total_sec      INTEGER NOT NULL DEFAULT 0 CHECK (total_sec >= 0),
  session_count  INTEGER NOT NULL DEFAULT 0,
  pause_count    INTEGER NOT NULL DEFAULT 0,
  started_at     INTEGER NOT NULL,
  completed_at   INTEGER,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  UNIQUE (user_id, category_id, title)                     -- 完了済みを含め、同名タスクは作れない(BR-10)
);
CREATE INDEX idx_tasks_category ON tasks(user_id, category_id, status);
CREATE INDEX idx_tasks_recent   ON tasks(user_id, updated_at DESC);

-- セッション(1回のまとまった計測)
CREATE TABLE sessions (
  id            TEXT PRIMARY KEY,
  task_id       TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seq           INTEGER NOT NULL,
  state         TEXT NOT NULL CHECK (state IN ('running', 'paused', 'ended')),
  started_at    INTEGER NOT NULL,
  ended_at      INTEGER,
  end_kind      TEXT CHECK (end_kind IN ('task_completed', 'task_held', 'split')),
  measured_sec  INTEGER,                                   -- 元の計測値(終了時に確定)
  adjusted_sec  INTEGER CHECK (adjusted_sec <= measured_sec), -- 短縮後。元の値より大きくできない
  pause_count   INTEGER NOT NULL DEFAULT 0,
  memo          TEXT,
  start_day     TEXT NOT NULL,                             -- 開始日(JST)。集計の基準
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX idx_sessions_task ON sessions(task_id, seq);
CREATE INDEX idx_sessions_day  ON sessions(user_id, start_day);
-- 同時に「計測中」にできるのは1ユーザーにつき1件(BR-08)
CREATE UNIQUE INDEX ux_sessions_running ON sessions(user_id) WHERE state = 'running';
-- 1タスクで「計測中または中断中」のセッションは1件まで
CREATE UNIQUE INDEX ux_sessions_open ON sessions(task_id) WHERE state IN ('running', 'paused');

-- 中断の記録
CREATE TABLE pauses (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  paused_at   INTEGER NOT NULL,
  resumed_at  INTEGER                                      -- NULL は再開していない
);
CREATE INDEX idx_pauses_session ON pauses(session_id, paused_at);

-- 処理済みの操作(再送しても重複しないための記録)
CREATE TABLE processed_ops (
  op_id       TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  result      TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_processed_ops_created ON processed_ops(created_at);

-- LLM分析のキャッシュ(Could。Q09)
CREATE TABLE analyses (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope       TEXT NOT NULL,
  result      TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

-- ログイン失敗の記録(存在しないニックネームも記録する。外部キーなし)
CREATE TABLE login_attempts (
  nickname_key  TEXT PRIMARY KEY,
  failed_count  INTEGER NOT NULL DEFAULT 0,
  locked_until  INTEGER,
  updated_at    INTEGER NOT NULL
);
