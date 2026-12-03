# Web実装メモ(apps/web)

> 2026-12-03。PoC(`design/poc/`)の14画面を、React に移した時点のメモ。API結合の前に読む。
> 構成・コマンド・URLパラメータは `apps/web/README.md` にある。ここには、**API結合でやること**と、未解決の点を書く。

## 1. 状態

- **API結合の進み具合**(2026-12-03): スライス1(基盤と認証)・2(カテゴリ・タスク・計測)・3(集計・みんな・書き出し)済み。API は `apps/api`(テスト 60件)、画面側は `data/apiRepository.ts`(分析と同期だけ「未実装」のエラー)。集計の計算は、サーバー側が `packages/core/src/stats.ts`、モックが `localRepository.ts` に同じものがある(数字を変えるときは両方)。`VITE_REPO=api` でビルドまたは起動すると、API につながる。既定(と E2E)は、モックのまま。
- **本番**(2026-12-03): https://timer.tsumu-tsumu.workers.dev に、画面と API を同じオリジンで公開した(スライス4)。本番用ビルド(`npm run build`)は `apps/web/.env.production` の `VITE_REPO=api` で API につながる。契約テスト(`src/data/contract.test.ts`)が、モックと API の両方に同じ17項目を流す。公開の手順: ルートで `npm run build` → `npm run db:migrate:remote -w @study-timer/api`(新しい移行があるとき)→ `npm run deploy -w @study-timer/api`。`PIN_PEPPER` は Cloudflare に設定済み(`wrangler secret put PIN_PEPPER`。なくすと、全員のPINが使えなくなる)。
- ローカルで確かめる: `apps/api/.dev.vars` に `PIN_PEPPER=…` を書く → `npm run db:migrate:local` → ルートで `VITE_REPO=api npm run build` → `npm run dev:api`(http://localhost:8787 に、画面と API が同じオリジンで出る)。

- 14画面が動く(データは端末内のモック。localStorage のキー `tsumu:v1`)。型検査・ビルド・単体テスト(web 22件、core ほか18件)・E2E(119件)が通る。
- 自動のアクセシビリティ検査(axe)は、13画面で serious・critical が0。**色のコントラストは、axe の対象外**にしてある(すりガラス・グローの背景で判定が不正確なため)。コントラストは、デザインレビューの目視で見た。
- 未確認: iPhone 実機、実際の通信がある状態、ライトモード(作らない方針)。

## 2. 画面とファイル

| 画面 | ルート | ファイル |
|---|---|---|
| S00 登録・ログイン | `/login` | `pages/auth/LoginPage.tsx` |
| S16 PINの変更 | `/settings/pin` | `pages/auth/PinChangePage.tsx` |
| S01 ホーム | `/` | `pages/measure/HomePage.tsx` |
| S02 新規 | `/start` | `pages/measure/StartPage.tsx` |
| S03・S05 再開(確認) | `/resume` | `pages/measure/ResumePage.tsx` |
| S04 計測中 | `/timer` | `pages/measure/TimerPage.tsx` |
| S06・S07 今回はここまで | `/finish` | `pages/measure/FinishPage.tsx` |
| S08 記録 / S09 カテゴリ / S10 タスク / S14 分析 | `/records…` | `pages/records/*.tsx` |
| S11・S12 みんな | `/everyone` | `pages/social/EveryonePage.tsx` |
| S13 設定 / S15 同期の確認 | `/settings`、`/sync` | `pages/settings/*.tsx` |

## 3. データ層の継ぎ目と、API結合でやること

画面は `useRepo()`(`data/RepoProvider.tsx`)で `Repository`(`data/repository.ts`)だけを使う。**API結合は、`apiRepository.ts` を作って、`getDefaultRepository()` の既定を差し替える**。画面は変えない。

### 3.1 Repository のメソッド(すべて非同期)

| 区分 | メソッド |
|---|---|
| 認証・アカウント | `currentUser` `isNicknameAvailable` `register` `login` `getLoginLock` `logout` `changePin` `updateProfile` `deleteAccount` `getSettings` `updateSettings` `exportData` |
| カテゴリ・タスク | `listCategories` `addCategory` `listTasks` `getTask` `deleteTask` |
| 計測 | `startTask` `resumeTask` `getRunningSession` `listPausedSessions` `getActiveSession` `pauseSession` `resumeSession` `setMemo` |
| 今回はここまで | `beginFinish` `cancelFinish` `confirmFinish` `shortenSession` `deleteSession` |
| 集計 | `getToday` `getStats` `getTrend` `getAnalysis` |
| みんな | `listUsers` `getPublicProfile` |
| 同期 | `getSyncState` `deferConflict` `renameConflict` |

### 3.2 モックと、API の差(結合のときに、決めて直す)

| 点 | モック(いま) | API結合で必要なこと |
|---|---|---|
| PINの照合・ロック | 端末内で照合・5回失敗で15分ロック | **サーバーで行う**。`getLoginLock` は、API の「ロック状態」応答に対応させる。存在しないニックネームと、ロック中でないものを区別できない値だけを返す |
| テスト用URL(`?reset=1` など) | 開発用とE2E用ビルドだけで有効(`import.meta.env.DEV` または `MODE === 'e2e'`)。**本番では無効** | API結合後も、本番で有効にしない |
| 完了時の短縮 | タスクの `trimSec` に持ち、各回・日別には按分しない(DB設計と同じ)。画面は「完了時の短縮 −h:mm:ss」で差を見せる | API の `taskAdjustedSec` と `trim_sec` に対応させる |
| 時刻 | 端末の `Date.now()`(`lib/clock.ts` は未使用) | サーバー時刻との差を補正する(`lib/clock.ts`)。計測は、保存した時刻からの差で計算するので、補正は開始・終了の時刻にだけ効く |
| 保存の壊れ | `tsumu:v1` が壊れていると、黙ってサンプルに戻る(UX3-12) | API結合後は、サーバーが正。端末内は、未送信の分だけ持つ |
| オフライン | なし(常に端末内) | 未送信のキューと `/sync`(S15)。競合の扱いは `getSyncState` などの形に合わせてある |
| エラー | `RepoError`(`code` と日本語の `message`) | API のエラーコードを `RepoErrorCode` に対応させる |

### 3.3 手順の案

1. `lib/api.ts` に、トークンの保管(メモリ+再起動後の復元)と、共通のエラー変換を作る。
2. `apiRepository.ts` を、認証→タスク・計測→集計→みんな→同期の順に作る。モックの `localRepository.test.ts` を、両方の実装で通る形にして、共通の契約テストにする。
3. Worker から、静的ファイル(`apps/web/dist`)を配信する(構成図 v0.4)。API は同じオリジン。
4. オフラインのキューを作り、`/sync` に結ぶ。
5. E2E は、モックのまま残し、API結合のテストは別に足す。

## 4. 未解決の指摘(minor。API結合のときに、まとめて決める)

| ID | 内容 |
|---|---|
| UX-008 | 計測中のとき、「新規」「再開」のタイルと、中断中の行の「再開」が無効になるが、理由が出ない |
| UX3-03 | 画面移動の読み上げが、ログイン直後に、前の画面名を伝える |
| UX3-07 | 画面名(`document.title`)が、タスク詳細などで、中身を表していない |
| UX3-08 | 50文字のタスク名・20文字のカテゴリ名で、計測画面の上部が省略され、読めない |
| UX3-09 | 端末の文字サイズが大きいと、「今回はここまで」ボタンの文字がはみ出す |
| UX3-10 | 計測中・中断中の回があるタスクも、通常の確認だけで削除できる |
| UX3-11 | 通常のログインでも `?forced=1` を付けると、強制表示になる(既存テスト MORE-021 が、この動きを期待している) |
| UX3-12 | 保存データが壊れていると、黙ってサンプルに戻る |
| D03〜D08 | PoCとの細かい差(「>」は残す決定、「回」の字は PoC と同じ、余白数px、赤枠) |
| 色のコントラスト | axe の対象外。目視のみ |

## 5. E2E

- `npm run e2e`(`build:e2e` で `dist-e2e` を作り、Playwright(Edge)で全 spec を実行)。並列の負荷で落ちることがあるときは、`--workers=3` にする。
- `e2e/test-cases.md` が、ケース表(93件+追加分)。実装は `e2e/*.spec.ts`(auth・home・timer・records・more・foundation・acceptance・a11y・regression)。
