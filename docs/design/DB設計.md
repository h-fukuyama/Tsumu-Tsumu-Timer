# DB設計(v0.4)

> 対応要件: [要件定義書 v0.2](../requirements/自己研鑽タイマー_要件定義.md)。DBは Cloudflare D1(SQLite)を想定。【要確認:Qxx】は未決事項。
> v0.4の変更(2026-12-02): `tasks.title` は1〜50文字(アプリ側で検証。BR-14)。「中断(保留)」の表示を「途中」に(内部名 `on_hold` は変更なし)。
> v0.3の変更: ログインをニックネーム+PINに変更(`users` に `pin_hash`・`pin_must_change` を追加、`login_attempts` テーブルを追加)。
> v0.2の主な変更: 復旧コードを廃止 / アイコン列を追加 / タスクに短縮値と同名禁止の制約を追加 / セッションの状態名を `ended` に変更 / 冪等管理テーブル(`processed_ops`)を追加 / 件数上限なし。

## 1. 設計方針

- IDは文字列(UUID)。クライアント生成のIDを使い、再送しても重複しない(冪等)。
- 日時はUNIXミリ秒(UTC)の整数で保存し、画面表示のときにJSTへ変換する。
- 計測値は「元の計測値(`measured_sec`)」と「調整後の値(`adjusted_sec`)」を分けて保持する。**調整後の値は元の値以下**(REQ-008)。
- タスクの完了時に合計時間を短縮できる(REQ-021)ため、タスクに短縮値(`trim_sec`)を持つ。
- 一覧の高速化のため、タスクに集計値(合計時間・セッション数・中断回数)を持たせ、セッションの終了・編集・削除のたびに同じトランザクションで更新する。
- 無料枠の読み取り行数を節約するため、集計はインデックスを使い、必要な範囲だけ読む。
- 件数の上限は設けない。ただしAPIのレート制限で無料枠を守る。

## 2. ER図

```mermaid
erDiagram
  users ||--o{ auth_tokens : "持つ"
  users ||--o{ categories : "作る"
  users ||--o{ tasks : "持つ"
  categories ||--o{ tasks : "分類する"
  tasks ||--o{ sessions : "含む"
  sessions ||--o{ pauses : "含む"
  users ||--o{ processed_ops : "送る"
  users ||--o{ analyses : "持つ"

  users {
    text id PK
    text nickname UK
    text icon
    text visibility
    text pin_hash
    int pin_must_change
    int created_at
    int updated_at
  }
  auth_tokens {
    text token_hash PK
    text user_id FK
    int created_at
    int last_used_at
    int expires_at
  }
  categories {
    text id PK
    text user_id FK
    text name
    text color
    int sort_order
    int created_at
  }
  tasks {
    text id PK
    text user_id FK
    text category_id FK
    text title
    text status
    int trim_sec
    int total_sec
    int session_count
    int pause_count
    int started_at
    int completed_at
    int created_at
    int updated_at
  }
  sessions {
    text id PK
    text task_id FK
    text user_id FK
    int seq
    text state
    int started_at
    int ended_at
    text end_kind
    int measured_sec
    int adjusted_sec
    int pause_count
    text memo
    text start_day
    int created_at
    int updated_at
  }
  pauses {
    text id PK
    text session_id FK
    int paused_at
    int resumed_at
  }
  processed_ops {
    text op_id PK
    text user_id FK
    text result
    int created_at
  }
  analyses {
    text id PK
    text user_id FK
    text scope
    text result
    int created_at
  }
  login_attempts {
    text nickname_key PK
    int failed_count
    int locked_until
    int updated_at
  }
```

## 3. テーブル定義

### 3.1 `users`(ユーザー)

| 列 | 型 | 制約 | 説明 |
|---|---|---|---|
| id | TEXT | PK | ユーザーID |
| nickname | TEXT | NOT NULL, UNIQUE(`COLLATE NOCASE`) | ニックネーム。ログインに使う。全角半角などの正規化はアプリ側で実施 |
| icon | TEXT | | アイコン画像(縮小済み、50KB以下)をデータURLで保存。NULLは既定アイコン |
| visibility | TEXT | NOT NULL, DEFAULT 'public', CHECK IN ('public','private') | 公開設定。**今回は全員 'public' のまま、切替UIなし**。将来の切替に備えた項目(REQ-013) |
| pin_hash | TEXT | NOT NULL | PIN(6桁の数字)のハッシュ。ユーザーごとのソルトと、サーバーだけが持つ秘密の値(ペッパー)を使い、PBKDF2などの遅いハッシュ方式で作る。6桁は総当たりに弱いため、ハッシュ値が漏れないことが前提。ログインの失敗回数制限(`login_attempts`)も併用する |
| pin_must_change | INTEGER | NOT NULL DEFAULT 0 | 1のとき、次回ログイン後にPINの変更を必須にする。発案者が仮のPINを発行(リセット)したときに1にする |
| created_at / updated_at | INTEGER | NOT NULL | 作成・更新日時 |

### 3.2 `auth_tokens`(ログイン状態)

| 列 | 型 | 制約 | 説明 |
|---|---|---|---|
| token_hash | TEXT | PK | トークンのハッシュ(トークン本体は保存しない) |
| user_id | TEXT | NOT NULL, FK→users ON DELETE CASCADE | |
| created_at / last_used_at | INTEGER | NOT NULL | |
| expires_at | INTEGER | NOT NULL | 有効期限(最終利用から90日) |

### 3.3 `categories`(カテゴリ。自由作成)

| 列 | 型 | 制約 | 説明 |
|---|---|---|---|
| id | TEXT | PK | |
| user_id | TEXT | NOT NULL, FK→users ON DELETE CASCADE | |
| name | TEXT | NOT NULL | 例: 読書、勉強。ユーザー内で一意。件数の上限なし |
| color | TEXT | | 表示色 |
| sort_order | INTEGER | NOT NULL DEFAULT 0 | 並び順 |
| created_at | INTEGER | NOT NULL | |

`UNIQUE(user_id, name)`

### 3.4 `tasks`(タスク: 1冊の本・1つの科目)

| 列 | 型 | 制約 | 説明 |
|---|---|---|---|
| id | TEXT | PK | |
| user_id | TEXT | NOT NULL, FK→users ON DELETE CASCADE | |
| category_id | TEXT | NOT NULL, FK→categories ON DELETE CASCADE | |
| title | TEXT | NOT NULL | 詳細(本のタイトル・科目名)。1〜50文字(アプリ側で検証。BR-14) |
| status | TEXT | NOT NULL DEFAULT 'in_progress', CHECK IN ('in_progress','completed') | 完了したか |
| trim_sec | INTEGER | NOT NULL DEFAULT 0 | タスクの完了確定時に短縮した秒数(REQ-021)。0以上 |
| total_sec | INTEGER | NOT NULL DEFAULT 0 | 合計時間 = `max(0, セッションの adjusted_sec の合計 − trim_sec)` |
| session_count | INTEGER | NOT NULL DEFAULT 0 | セッション数 |
| pause_count | INTEGER | NOT NULL DEFAULT 0 | 中断回数の合計(BR-12) |
| started_at | INTEGER | NOT NULL | 最初のセッションの開始時刻 |
| completed_at | INTEGER | | 完了時刻 |
| created_at / updated_at | INTEGER | NOT NULL | |

`UNIQUE(user_id, category_id, title)`(完了済みも含めて同名は作れない。BR-10)

**画面に出す状態(`phase`)** は列を持たず、次のように求める。

| phase | 条件 |
|---|---|
| running | `status='in_progress'` かつ、`state='running'` のセッションがある |
| paused | `status='in_progress'` かつ、`state='paused'` のセッションがある |
| on_hold(途中) | `status='in_progress'` かつ、`running`/`paused` のセッションがない |
| completed | `status='completed'` |

### 3.5 `sessions`(セッション: 1回のまとまった計測)

| 列 | 型 | 制約 | 説明 |
|---|---|---|---|
| id | TEXT | PK | クライアント生成のUUID |
| task_id | TEXT | NOT NULL, FK→tasks ON DELETE CASCADE | |
| user_id | TEXT | NOT NULL, FK→users ON DELETE CASCADE | 権限検証と集計を速くするための冗長列 |
| seq | INTEGER | NOT NULL | タスク内の通し番号(1,2,3…) |
| state | TEXT | NOT NULL, CHECK IN ('running','paused','ended') | 状態 |
| started_at | INTEGER | NOT NULL | 開始時刻 |
| ended_at | INTEGER | | 終了時刻(中断中に終了した場合は中断を始めた時刻) |
| end_kind | TEXT | CHECK IN ('task_completed','task_held','split') | 終了の種類: タスク完了 / タスクは途中 / 再開時に新しいセッションへ分割 |
| measured_sec | INTEGER | | 元の計測値(終了時に確定。以後変更不可) |
| adjusted_sec | INTEGER | CHECK (adjusted_sec <= measured_sec) | 短縮後の値。短縮なしは measured_sec と同じ |
| pause_count | INTEGER | NOT NULL DEFAULT 0 | このセッションの中断回数 |
| memo | TEXT | | セッションメモ(2,000文字以内)。他ユーザーには返さない |
| start_day | TEXT | NOT NULL | 開始日(JST、`YYYY-MM-DD`)。集計の基準(Q08の決定) |
| created_at / updated_at | INTEGER | NOT NULL | |

**制約(部分ユニークインデックス)**

```sql
-- 1ユーザーが同時に「計測中」にできるのは1件(BR-08)
CREATE UNIQUE INDEX ux_sessions_running ON sessions(user_id) WHERE state = 'running';
-- 1タスクで「計測中または中断中」のセッションは1件まで
CREATE UNIQUE INDEX ux_sessions_open ON sessions(task_id) WHERE state IN ('running','paused');
```

### 3.6 `pauses`(中断の記録)

| 列 | 型 | 制約 | 説明 |
|---|---|---|---|
| id | TEXT | PK | |
| session_id | TEXT | NOT NULL, FK→sessions ON DELETE CASCADE | |
| paused_at | INTEGER | NOT NULL | 中断開始時刻 |
| resumed_at | INTEGER | | 再開時刻。NULLは「再開していない」(中断中、または中断のままセッションを終了した) |

- `sessions.pause_count` = このセッションの `pauses` の行数。

### 3.7 `processed_ops`(処理済みの操作。冪等管理)

| 列 | 型 | 制約 | 説明 |
|---|---|---|---|
| op_id | TEXT | PK | クライアントが付けた操作ID(`/sync` の `opId`、個別APIの冪等キー) |
| user_id | TEXT | NOT NULL, FK→users ON DELETE CASCADE | |
| result | TEXT | NOT NULL | 前回返した結果(JSON)。再送時に同じ結果を返す |
| created_at | INTEGER | NOT NULL | 30日を過ぎたものは定期的に削除する |

### 3.8 `analyses`(LLM分析のキャッシュ。Could・Q09)

| 列 | 型 | 制約 | 説明 |
|---|---|---|---|
| id | TEXT | PK | |
| user_id | TEXT | NOT NULL, FK→users ON DELETE CASCADE | |
| scope | TEXT | NOT NULL | 例: `category:<id>:last_30_days` |
| result | TEXT | NOT NULL | 生成されたコメント |
| created_at | INTEGER | NOT NULL | 同じ範囲の再生成を避けるキャッシュ判定に使う |

### 3.9 `login_attempts`(ログイン失敗の記録)

| 列 | 型 | 制約 | 説明 |
|---|---|---|---|
| nickname_key | TEXT | PK | 正規化したニックネーム(存在しないニックネームも記録する。存在の有無を推測されないため。外部キーなし) |
| failed_count | INTEGER | NOT NULL DEFAULT 0 | 連続して失敗した回数。成功でリセット |
| locked_until | INTEGER | | ロックの終了時刻。5回連続して失敗したら「現在時刻 + 15分」を設定 |
| updated_at | INTEGER | NOT NULL | 最終失敗時刻。古い行(例: 1日以上前)は定期的に削除する |

**PINのリセット(発案者の運用)**: 発案者が、仮のPINを決めて `pin_hash` を更新し、`pin_must_change = 1` にして、`login_attempts` の該当行を削除する。作業用のスクリプト(例: `scripts/reset-pin`)を用意し、Wranglerのコマンドで実行する。仮のPINは本人に直接伝える。

## 4. インデックス

| 対象 | インデックス | 用途 |
|---|---|---|
| users | `UNIQUE(nickname COLLATE NOCASE)` | 重複防止、ログイン、検索 |
| categories | `UNIQUE(user_id, name)` | 重複防止 |
| tasks | `UNIQUE(user_id, category_id, title)` | 同名タスクの禁止(BR-10) |
| tasks | `(user_id, category_id, status)` | カテゴリ別一覧 |
| tasks | `(user_id, updated_at DESC)` | 最近のタスク |
| sessions | `(task_id, seq)` | タスク詳細 |
| sessions | `(user_id, start_day)` | 日・週・月の集計(REQ-010) |
| pauses | `(session_id, paused_at)` | 中断の復元 |
| auth_tokens | `(user_id)` | ログアウト・アカウント削除 |
| processed_ops | `(created_at)` | 古い行の削除 |

## 5. 計算ルール

| 項目 | 計算 |
|---|---|
| measured_sec | `floor((ended_at − started_at − Σ(resumed_at − paused_at)) / 1000)`。再開済みの中断だけを差し引く。再開していない中断(resumed_atがNULL)で終了した場合、`ended_at` は中断を始めた時刻なので、その区間は計測に含まれない |
| sessions.adjusted_sec | 既定は measured_sec。短縮した場合は、その値(`≤ measured_sec`) |
| tasks.total_sec | `max(0, Σ adjusted_sec(終了済みセッション) − trim_sec)`。計測中の分は画面で加算して表示 |
| tasks.session_count | 削除されていないセッションの数 |
| tasks.pause_count | `sessions.pause_count` の合計(「中断」操作の回数。セッションの終了は数えない) |
| 日・週・月の集計 | `sessions.start_day` で集計し、`adjusted_sec` を合計する(`trim_sec` は日別に按分せず、タスクの合計にのみ反映) |

**シナリオ2の例**(要件定義書 5.4): 1日目のセッション(中断1回、1:30)と2日目のセッション(中断1回、2:00)で、`tasks.session_count=2`、`total_sec=3時間30分`、`pause_count=2`。

## 6. データの扱い

| 項目 | 内容 |
|---|---|
| 想定データ量 | 5人程度。1人あたり月150セッション程度。1年で数千行。D1の無料枠に対して十分に余裕がある |
| アイコン | 50KB以下の画像をDBに直接保存(5人程度なら十分。数十人以上に増えたら、オブジェクトストレージへ移行) |
| 削除 | ユーザー削除は子テーブルを CASCADE で削除。論理削除は使わない(復元不可の方針)。ニックネームは再利用できる |
| 他人の閲覧 | `users.visibility = 'public'` のユーザーの tasks と集計のみ。`sessions.memo` は他人向けAPIで選択しない |
| 移行 | `migrations/0001_init.sql` のようにSQLファイルで管理し、Wranglerで適用 |
| バックアップ | D1の復元機能(保持期間は要確認)+ 利用者のデータ書き出し |
