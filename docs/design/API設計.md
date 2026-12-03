# API設計(v0.8)

> 対応要件: [要件定義書 v0.2](../requirements/自己研鑽タイマー_要件定義.md)。【要確認:Qxx】は未決事項。構成は [構成図](構成図.md)、テーブルは [DB設計](DB設計.md) を参照。
> v0.8の変更(2026-12-03、集計・みんな・書き出しの実装): `GET /stats/summary` は今日の合計(`{ day, totalSec }`)、`GET /stats/trend?unit=day|week|month&offset=` は日(時間帯別)・週・月のグラフ、`GET /stats/insights?categoryId=` は直近30日の傾向を返す。`GET /users` は `{ users }`(自分が先頭、あとは五十音順。`weekSec`・`mainCategory` つき)。`GET /users/{nickname}/summary` は直近7日のカテゴリ別、`/tasks` はタスク一覧(メモ・時刻・内部IDなし)。`GET /export` は `Content-Disposition` つきのファイル(CSV は BOM つき)。集計の計算は `packages/core/src/stats.ts`。
> v0.7の変更(2026-12-03、タスク・計測の実装): 状態を変える操作(start・pause・resume・end)は、本文の `opId` が同じ再送には、最初の結果をそのまま返す(`processed_ops`)。`sessionId`・`pauseId`・`newSessionId`・`taskId`(新規のとき)は、クライアントが作る。応答の形: start/pause/resume は `{ task, session }`、end は加えて `finish`、`GET /tasks` は `{ tasks }`、`GET /tasks/{id}` は `{ task, sessions }`。タスクの状態は `phase`(`in_progress` / `completed`)。`task` には画面用の集計(`totalSec`・`trimSec`・`pausedSession`・`nextNo` など)を含める。カテゴリの `POST` は、同名(全角半角・大小の違いを除く)があれば既存を200で返す。タスクの一覧は、いまはページ分けしない。
> v0.6の変更(2026-12-03、認証の実装): 画面のために `GET /auth/nickname-available`(登録の1ステップ目で使えるか確認)と `GET /auth/lock`(ロック中か。存在しないニックネームと区別できない値だけ返す)を追加。`GET /users/{nickname}/icon` はトークンなし(`<img>` から読むため)。仮のPINのトークンは `PUT /me/pin` に加え、`GET /me` と `POST /auth/logout` も使える。PINは PBKDF2-SHA256(10,000回・塩つき)+ `PIN_PEPPER`。レート制限は D1 の `rate_limits`、ニックネームの一意は `users.nickname_key`(マイグレーション 0002)。
> v0.5の変更(2026-12-02): タスクの詳細(title)を1〜50文字に(BR-14)。画面の言葉(回・途中・今回はここまで)との対応を注記。APIの形は変えない。
> v0.4の変更: 別のタスクが中断中でも開始できる(Q17)。`GET /sessions/active` が、計測中1件と中断中の複数件を返す形に変更。
> v0.3の変更: ログインを「ニックネーム+PIN」に変更(`/auth/register`・`/auth/login` の項目、`PUT /me/pin` を追加、ロックのルールを追加。招待コードは採用しない)。
> v0.2の主な変更: 復旧コードを廃止してニックネームログインに変更 / アイコン画像 / セッションの終了とタスクの完了を1つのAPIに統合 / オフライン同期API(`/sync`)を追加 / 件数上限を撤廃。

## 1. 共通仕様

| 項目 | 内容 |
|---|---|
| ベースURL | `/api/v1` |
| 形式 | JSON(UTF-8)。日時はUNIXミリ秒(UTC)の整数。画面表示のみJSTに変換 |
| 認証 | `Authorization: Bearer <token>`(登録・ログイン以外は必須)。トークンは端末に保存し、有効期限は最終利用から90日 |
| ID | UUID(クライアントが生成)。同じIDでの再送は **冪等**(重複登録せず、同じ結果を返す) |
| サーバー時刻 | すべての応答の `X-Server-Time` ヘッダーに、サーバーの現在時刻(ミリ秒)を入れる。端末は「サーバー時刻 − 端末時刻」の差を保存しておく |
| 操作時刻(`occurredAt`) | 状態を変える操作は、操作が起きた時刻を送る。端末は `端末時刻 + 保存した差` に補正した値を送る(オフライン中の操作も同じ)。サーバーは「受信時刻より60秒より未来でない」「同じセッションの直前の操作より前でない」を検証し、違反は `400 INVALID_TIME` |
| 一覧 | `?limit=50&cursor=...`(カーソル方式) |
| レート制限 | 認証系: 1IPあたり10回/分。その他: 1ユーザーあたり120回/分。超過は `429`(件数の上限は設けない) |
| ログインのロック | 同じニックネームで **5回連続してログインに失敗すると15分間ロック** する(ロック中は正しいPINでも `429 LOGIN_LOCKED`)。ニックネームが存在するかどうかにかかわらず、同じ動作にする(存在の有無を推測されないため) |

### エラー形式

```json
{ "error": { "code": "SESSION_ALREADY_RUNNING", "message": "計測中のセッションがあります", "details": {} } }
```

| HTTP | code(例) | 意味 |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_TIME` | 入力不正、時刻の不整合 |
| 401 | `UNAUTHORIZED`, `INVALID_CREDENTIALS` | トークンなし/無効。ニックネームまたはPINが違う(どちらが違うかは区別しない) |
| 403 | `FORBIDDEN` | 他人のデータの変更、非公開ユーザーの閲覧(将来の公開設定用) |
| 404 | `NOT_FOUND` | 存在しない/削除済み |
| 409 | `NICKNAME_TAKEN`, `DUPLICATE_TITLE`, `SESSION_ALREADY_RUNNING`, `INVALID_STATE`, `TASK_COMPLETED` | 状態の競合 |
| 422 | `TRIM_EXCEEDS_MEASURED` | 短縮した時間が元の値より長い |
| 403 | `PIN_CHANGE_REQUIRED` | 仮のPINでログインしたため、PINの変更(`PUT /me/pin`)以外のAPIを使えない |
| 429 | `RATE_LIMITED`, `LOGIN_LOCKED` | 通信回数の制限、ログインのロック(`Retry-After` ヘッダーで残り秒数) |

## 2. エンドポイント一覧

| 区分 | メソッド・パス | 概要 | 要求ID |
|---|---|---|---|
| 認証 | `POST /auth/register` | ニックネーム+PIN+アイコンで登録。トークンを返す | REQ-011, 022 |
| 認証 | `POST /auth/login` | ニックネーム+PINでログイン。トークンを返す | REQ-011 |
| 認証 | `POST /auth/logout` | トークン失効 | REQ-011 |
| ユーザー | `GET /me` | 自分の情報 | REQ-011 |
| ユーザー | `PATCH /me` | ニックネーム変更(公開設定の項目は予約。UIなし) | REQ-011, 013 |
| ユーザー | `PUT /me/icon` | アイコン画像の変更 | REQ-022 |
| ユーザー | `PUT /me/pin` | PINの変更(現在のPINが必要) | REQ-023 |
| ユーザー | `DELETE /me` | アカウントと全記録の削除 | REQ-015 |
| カテゴリ | `GET /categories` | 自分のカテゴリ一覧 | REQ-001 |
| カテゴリ | `POST /categories` | カテゴリ作成(上限なし) | REQ-001 |
| カテゴリ | `PATCH /categories/{id}` | 名称・色・並び順の変更 | REQ-001 |
| カテゴリ | `DELETE /categories/{id}` | 削除(配下のタスク・セッションも削除) | REQ-008 |
| タスク | `GET /tasks` | タスク一覧(`categoryId`、`phase` で絞込) | REQ-002, 009 |
| タスク | `GET /tasks/{id}` | タスク詳細(セッション一覧つき) | REQ-009 |
| タスク | `PATCH /tasks/{id}` | タイトル変更(同名は不可) | REQ-009 |
| タスク | `DELETE /tasks/{id}` | 削除 | REQ-008 |
| 計測 | `GET /sessions/active` | 計測中のセッション(最大1件)と中断中のセッション(複数)を取得(復元・ホーム表示用) | REQ-003, 004 |
| 計測 | `POST /sessions/start` | 新規または再開で新しいセッションを開始 | REQ-001, 002 |
| 計測 | `POST /sessions/{id}/pause` | 中断 | REQ-004 |
| 計測 | `POST /sessions/{id}/resume` | 再開(`mode`: `continue`/`new`) | REQ-005 |
| 計測 | `POST /sessions/{id}/end` | セッションの終了(確定。画面では「今回はここまで」)。タスクの完了または途中(`hold`)を指定 | REQ-006, 021 |
| 計測 | `PUT /sessions/{id}/memo` | メモの保存 | REQ-007 |
| 計測 | `POST /sessions/{id}/trim` | 確定後の短縮編集 | REQ-008 |
| 計測 | `DELETE /sessions/{id}` | セッション削除 | REQ-008 |
| 同期 | `POST /sync` | オフライン中にためた操作を、順番にまとめて送る | REQ-017 |
| 集計 | `GET /stats/summary` | カテゴリ別の合計 | REQ-009 |
| 集計 | `GET /stats/trend` | 日・週・月の推移 | REQ-010 |
| 集計 | `GET /stats/insights` | 曜日別・平均セッション時間などの傾向 | REQ-019 |
| 分析 | `POST /analysis` | LLM分析の実行(Could。方式は Q09) | REQ-020 |
| 他人 | `GET /users?q=` | ニックネーム検索(アイコンつき)。`q`なしは一覧 | REQ-012 |
| 他人 | `GET /users/{nickname}/summary` | 他人のカテゴリ別集計 | REQ-012 |
| 他人 | `GET /users/{nickname}/tasks` | 他人のタスク一覧 | REQ-012 |
| 他人 | `GET /users/{nickname}/icon` | アイコン画像(キャッシュ可) | REQ-022 |
| 書き出し | `GET /export?format=csv\|json` | 自分の全データ | REQ-014 |

## 3. 主要APIの詳細

### 3.1 `POST /auth/register`

```json
// request
{ "nickname": "たろう", "pin": "123456", "icon": "data:image/webp;base64,...." }
// response 201
{ "user": { "id": "u_...", "nickname": "たろう", "iconUrl": "/api/v1/users/たろう/icon" },
  "token": "<長いランダム文字列>" }
```
- ニックネーム: 1〜20文字、前後の空白は除去。大文字小文字・全角半角の違いは同一視して一意。使用済みなら `409 NICKNAME_TAKEN`。
- アイコン: 端末内で縮小した画像(256px四方、WebPまたはJPEG)。サーバーは **50KB以下・画像形式のみ** を受け付ける。省略時は既定のアイコン。
- ※ 削除したアカウントのニックネームは再利用できる。

### 3.2 `POST /auth/login`

```json
{ "nickname": "たろう", "pin": "123456" }
// response 200: { "token": "...", "user": {...}, "pinChangeRequired": false }
```
- ニックネームとPINが一致すればログインできる。ニックネームが存在しない場合も、PINが違う場合も、同じ `401 INVALID_CREDENTIALS` を返す。
- 同じニックネームで5回連続して失敗すると15分間ロックされる(共通仕様)。成功するとカウントはリセットされる。ロックの記録は存在しないニックネームにも付ける。
- 発案者がリセットした仮のPINでログインした場合は `pinChangeRequired: true`。この状態のトークンは `PUT /me/pin` だけを使える(他は `403 PIN_CHANGE_REQUIRED`)。

### 3.2b `PUT /me/pin`

```json
{ "currentPin": "123456", "newPin": "654321" }
// response 204
```
- 現在のPINが違うと `401 INVALID_CREDENTIALS`(失敗はロックのカウントに含める)。変更に成功したら、他の端末のトークンは失効する(自分の端末は維持)。
- PINは6桁の数字(桁数は仮。要件定義書 8)。同じ数字の連続(例: 111111)や連番(例: 123456)は登録時に拒否する(任意の対策。実装時に判断する)。

### 3.3 `POST /sessions/start`

新規と再開の両方を扱う。

```json
// 新規(カテゴリ+詳細)
{ "sessionId": "<uuid>", "occurredAt": 1764547200000,
  "categoryId": "c_...", "title": "吾輩は猫である" }
// 再開(途中のタスクを指定)
{ "sessionId": "<uuid>", "occurredAt": 1764547200000, "taskId": "t_..." }

// response 201
{ "task": { "id": "t_...", "title": "...", "phase": "running" },
  "session": { "id": "...", "seq": 1, "state": "running", "startedAt": 1764547200000 } }
```
- 新規は `categoryId` と `title` が必須(`400`)。同じカテゴリに同じタイトル(完了済みを含む)があれば `409 DUPLICATE_TITLE`(BR-10)。
- 再開は `taskId` を指定。完了済みなら `409 TASK_COMPLETED`。
- 別のセッションが計測中なら `409 SESSION_ALREADY_RUNNING`(BR-08)。
- 対象タスクに **中断中のセッション** がある場合は `409 INVALID_STATE`。`details.pausedSessionId` で `resume` の利用を促す(BR-05)。
- **他のタスクのセッションが中断中でも開始できる**(BR-13)。中断中のセッションは変更せず、そのまま残る。エラーにしない。

### 3.4 `pause` / `resume` / `end`

```json
// pause
{ "occurredAt": 1764550800000, "pauseId": "<uuid>" }

// resume: 直前のセッションから
{ "occurredAt": 1764551400000, "mode": "continue" }
// resume: 新しいセッション(直前のセッションは中断した時刻で終了)
{ "occurredAt": 1764551400000, "mode": "new", "newSessionId": "<uuid>" }

// end: セッションの終了(確定)
{ "occurredAt": 1764555000000,
  "adjustedSec": 15000,
  "taskAction": "complete",
  "taskAdjustedSec": 15000 }
```

| 操作 | 前提の状態 | 結果 |
|---|---|---|
| pause | 計測中 | 中断中。`pauses` に1行追加(中断回数+1) |
| resume `continue` | 中断中 | 計測中に戻る。中断の終了時刻を記録 |
| resume `new` | 中断中 | 直前のセッションを「中断した時刻」で終了済みにし(タスクは途中のまま)、新しいセッションを計測中で開始 |
| end | 計測中/中断中 | セッションを終了済みにする。`taskAction` に応じてタスクを完了または途中にする |

`end` のパラメータ:

| 項目 | 内容 |
|---|---|
| `adjustedSec` | 省略可。短縮後のセッション時間。`0以上かつ計測値以下`。省略時は計測値のまま(BR-11) |
| `taskAction` | `"complete"`(タスクを完了)または `"hold"`(タスクを途中のままにする) |
| `taskAdjustedSec` | `complete` のときのみ省略可。短縮後のタスク合計時間。`0以上かつ(このセッションを含む)セッション合計以下`(BR-11) |

終了の応答:

```json
{ "session": { "id": "...", "state": "ended", "measuredSec": 15600, "adjustedSec": 15000, "pauseCount": 2 },
  "task": { "id": "...", "phase": "completed", "totalSec": 15000, "sessionCount": 1, "pauseCount": 2 } }
```
- 計測値 `measuredSec` = (終了時刻 − 開始時刻 − 再開済みの中断の合計)を秒に切り捨て。中断中に終了した場合、終了時刻は中断を始めた時刻になる。
- 状態が合わない操作は `409 INVALID_STATE`。同じIDの再送は同じ結果を返す。
- 中断回数は「中断」の操作の数(BR-12)。`end` は数えない。

### 3.5 `PUT /sessions/{id}/memo`

```json
{ "memo": "第3章まで。要点は…" }
```
- 最大2,000文字(目安)。1セッション1件で、上書き。終了後も編集可。

### 3.6 `POST /sessions/{id}/trim`(確定後の短縮編集)

```json
{ "adjustedSec": 3000 }
```
- `adjustedSec` は `0以上かつ measuredSec以下`。超える場合は `422 TRIM_EXCEEDS_MEASURED`。
- 元の値(`measuredSec`)は変更不可。手入力・増加編集のAPIは存在しない(REQ-008)。
- 実行後、タスクの `totalSec` を再計算する。確定前の短縮は `end` で指定する。

### 3.7 `POST /sync`(オフラインの同期。REQ-017)

端末がオフライン中にためた操作を、発生順にまとめて送る。各操作は冪等で、`opId` で重複を防ぐ。

```json
// request
{ "ops": [
  { "opId": "<uuid>", "type": "category.create", "occurredAt": 1764547000000,
    "payload": { "categoryId": "c_...", "name": "資格" } },
  { "opId": "<uuid>", "type": "session.start",  "occurredAt": 1764547200000,
    "payload": { "sessionId": "...", "categoryId": "c_...", "title": "宅建" } },
  { "opId": "<uuid>", "type": "session.pause",  "occurredAt": 1764550800000,
    "payload": { "sessionId": "...", "pauseId": "..." } },
  { "opId": "<uuid>", "type": "session.resume", "occurredAt": 1764551400000,
    "payload": { "sessionId": "...", "mode": "continue" } },
  { "opId": "<uuid>", "type": "session.memo",   "occurredAt": 1764552000000,
    "payload": { "sessionId": "...", "memo": "…" } },
  { "opId": "<uuid>", "type": "session.end",    "occurredAt": 1764555000000,
    "payload": { "sessionId": "...", "adjustedSec": 15000, "taskAction": "hold" } } ] }

// response 200
{ "results": [
  { "opId": "...", "status": "ok" },
  { "opId": "...", "status": "ok" },
  { "opId": "...", "status": "duplicate" },
  { "opId": "...", "status": "conflict", "code": "SESSION_ALREADY_RUNNING", "details": { "runningSessionId": "..." } },
  { "opId": "...", "status": "skipped" } ] }
```

| status | 意味 |
|---|---|
| `ok` | 登録した |
| `duplicate` | 登録済み(再送)。前回と同じ結果として扱う |
| `conflict` | 競合のため拒否した(別の端末で計測中、同名のタスクがあるなど)。端末は確認画面を出し、端末内のデータを残す |
| `skipped` | 先の操作が失敗したため、同じセッション・タスクに関する後続の操作を実行しなかった |
| `error` | 入力不正(`code` を参照)。再送しても同じ結果になる |

- 操作は送られた順に処理し、無関係な操作は続けて処理する。
- 通常のオンライン操作は個別のAPI(`/sessions/...`)を使い、オフラインからの復帰時のみ `/sync` を使う。

### 3.8 `GET /stats/trend`

```text
GET /stats/trend?categoryId=c_...&unit=day|week|month&from=2026-11-01&to=2026-11-30
```
```json
{ "unit": "day", "points": [ { "date": "2026-11-01", "sec": 5400, "sessions": 2 }, ... ] }
```
- データのない期間も `sec: 0` で返す。集計日はセッションの開始日(JST)(要件の決定: Q08)。

### 3.9 `GET /users?q=` と他人の閲覧

```json
// GET /users?q=たろ
{ "users": [ { "nickname": "たろう", "iconUrl": "/api/v1/users/たろう/icon" } ] }
// GET /users/たろう/summary
{ "nickname": "たろう", "iconUrl": "...", "categories": [ { "name": "読書", "totalSec": 120000, "taskCount": 8 } ] }
// GET /users/たろう/tasks?category=読書
{ "tasks": [ { "title": "吾輩は猫である", "phase": "completed", "totalSec": 15600, "sessionCount": 1 } ] }
```
- 現状は全員が公開。ただし閲覧APIは `users.visibility = 'public'` を条件にしておき、将来「非公開」を設定できるようにする(`403 FORBIDDEN`)(REQ-013、BR-07)。
- メモ・セッション単位の時刻・内部IDは返さない。

### 3.10 `GET /sessions/active`

```json
{ "running": { "session": { "id": "...", "taskId": "...", "state": "running", "startedAt": 1764547200000,
                            "pauses": [ { "pausedAt": 1764548400000, "resumedAt": 1764548700000 } ], "memo": "" },
               "task": { "id": "...", "title": "...", "categoryId": "..." } },
  "paused": [ { "session": { "id": "...", "taskId": "...", "state": "paused", "startedAt": 1764400000000,
                             "measuredSoFarSec": 5400,
                             "pauses": [ { "pausedAt": 1764405400000, "resumedAt": null } ], "memo": "" },
                "task": { "id": "...", "title": "...", "categoryId": "..." } } ] }
```
- `running` は最大1件(なければ `null`)。`paused` は、中断中のセッションの一覧(0件以上、タスクごとに最大1件。BR-13)。`measuredSoFarSec` は、中断した時点までの計測時間(中断中は増えない)。
- アプリ起動時に呼び、端末の状態とサーバーの状態の差を解消する。未送信の操作がある場合は、先に `/sync` を行ってから呼ぶ。

### 3.11 `POST /analysis`(Could。Q09)

```json
{ "scope": "category", "categoryId": "c_...", "period": "last_30_days", "includeMemo": false }
// response 200
{ "comment": "直近30日は週末に読書時間が集中しています…", "model": "…", "generatedAt": 1764550800000 }
```
- 提供方式(Cloudflare Workers AI / Claude API / 手動)は Q09 で決める。Claudeのサブスクリプションは使えない。
- 既定では集計値のみをモデルに渡す。`includeMemo: true` は本人の明示操作のときのみ。結果は `analyses` テーブルにキャッシュする。

## 4. 検証ルール(抜粋)

| 項目 | ルール |
|---|---|
| ニックネーム | 1〜20文字。制御文字・空白のみは不可 |
| PIN | 6桁の数字(仮) |
| カテゴリ名 | 1〜20文字。同一ユーザー内で重複不可。件数の上限なし |
| タスクの詳細(title) | 1〜50文字(BR-14)。同一ユーザー・同一カテゴリ内で重複不可(BR-10) |
| メモ | 0〜2,000文字 |
| アイコン画像 | 画像形式、50KB以下 |
| `occurredAt` | 受信時刻より60秒を超えて未来でない。同じセッションの直前の操作より前でない |
| 計測の整合性 | 終了時刻 ≥ 開始時刻、中断区間が重ならない、1ユーザーの計測中は1件 |
| 短縮 | セッション: `0 ≤ adjustedSec ≤ measuredSec`。タスク(完了時): `0 ≤ taskAdjustedSec ≤ セッション合計` |
