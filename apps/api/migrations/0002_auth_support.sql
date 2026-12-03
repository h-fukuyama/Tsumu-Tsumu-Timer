-- 認証まわりの追加
-- 1) ニックネームの一意判定用キー(全角半角・大文字小文字・空白の違いを除いた形。NOCASE は ASCII しか効かないため)
-- 2) レート制限のカウンタ(1分の固定窓)

ALTER TABLE users ADD COLUMN nickname_key TEXT;
CREATE UNIQUE INDEX ux_users_nickname_key ON users(nickname_key);

CREATE TABLE rate_limits (
  key     TEXT PRIMARY KEY,
  window  INTEGER NOT NULL,   -- 1分ごとの窓の番号(UNIXミリ秒 / 60000)
  count   INTEGER NOT NULL
);
