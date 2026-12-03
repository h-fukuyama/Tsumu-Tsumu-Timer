# @study-timer/web — Tsumu Tsumu Timer(画面)

React + TypeScript + Vite の PWA。いまは、データを端末内のモック(localStorage)で動かしている。API結合は、`data/` の継ぎ目(Repository)を差し替えて行う。

## 構成

```
src/
  main.tsx            エントリ。フォント(@fontsource)・styles・RepoProvider・ルーター
  App.tsx             ルート(契約)、未ログイン・強制PIN変更の扱い、下部タブの出し分け
  styles/             tokens.css(トークン)/ base.css(基本・枠・文字)/ components.css(部品)
  ui/                 共有コンポーネント(使い方は ui/README.md)
  data/               画面とデータの境界(下記)
  pages/
    auth/             LoginPage, PinChangePage
    measure/          HomePage, StartPage, ResumePage, TimerPage, FinishPage
    records/          RecordsPage, CategoryPage, TaskDetailPage, AnalysisPage
    social/           EveryonePage(一覧と /everyone/:nickname)
    settings/         SettingsPage, SyncPage
  lib/                api.ts, clock.ts(API結合用。いまは使っていない)
e2e/                  Playwright(helpers.ts, *.spec.ts, test-cases.md)
```

デザインは、決定済みの「配色=古書(インディゴ) / フォント=古書(Zen Old Mincho・Klee One・Courier Prime) / ダークのみ / 質感=B 薄明」だけ。`design/poc/` の theme.css と variants.css の B を、`styles/` に移してある。ライト・他の配色・切替は作らない。フォントは `@fontsource` の日本語分割(unicode-range)で、画面に出た文字を含む分だけ読み込まれる(`vite.config.ts` の `fontsourceSlim` が、使わない言語と .woff を取り除く)。

## データ層の継ぎ目(`src/data/`)

| ファイル | 役割 |
|---|---|
| `types.ts` | 画面で使う型(`TaskView`, `ActiveSessionView`, `StatsResult` など)。計測の型(`Session`)は `@study-timer/core` のもの |
| `repository.ts` | `Repository` インターフェース(すべて非同期)、`RepoError`(`code` と日本語の `message`)、定数 |
| `localRepository.ts` | モック実装。localStorage(キー `tsumu:v1`)。タイマーの遷移と経過時間は core の関数。時刻は注入できる `now()` |
| `seed.ts` | 保存の形(`StoredDoc`)と、最初のサンプルデータ(PoC の README と同じ)。localStorage が空のときだけ読み込む |
| `RepoProvider.tsx` | `<RepoProvider>` と `useRepo()`。既定はモック。URL パラメータの処理 |
| `hooks.ts` | `useRepoQuery`(変更の購読つきの取得)、`useAuth`、`useNow` |

**API結合のとき**: `apiRepository.ts` で `Repository` を実装し(`lib/api.ts` と `lib/clock.ts` を使う)、`RepoProvider` の既定(`getDefaultRepository`)を差し替える。画面は `useRepo()` と `RepoError.code` だけに依存しているので変えない。API側のエラーコードを `RepoErrorCode` に対応させる。サーバーが持つ部分(PINの照合・ロック・集計・分析)は、API の応答をそのまま `types.ts` の型に写す。

URL パラメータ(テスト・確認用。読み込み後に URL から取り除く):

| パラメータ | 動き |
|---|---|
| `?reset=1` | 保存済みのデータを捨てて、サンプルから始める(未ログイン) |
| `?reset=1&login=1` | サンプルから始めて、たろうでログイン済み |
| `?reset=1&temppin=1` | たろうが仮のPINでログインした状態(強制のPIN変更) |

サンプルデータ: 利用者 たろう(PIN `123456`)、はなこ・けんじ・みどり(ログイン不可)。固定のID: `u-taro`、`c-read` `c-study`、`t-wagahai` `t-botchan` `t-sanshiro` `t-eigo` `t-takken`、回は `s-<タスク>-<番号>`(`s-eigo-4` が中断中)、同期の競合 `x-takken` `x-botchan`。日付は読み込んだ時刻を「今日」とした相対で、今日が 2026-12-06(日)なら PoC と同じ日付になる。

## ルート(契約)

| パス | ファイル | 下部タブ |
|---|---|---|
| `/login`(`?tab=register`) | `pages/auth/LoginPage.tsx` | なし |
| `/`(ホーム) | `pages/measure/HomePage.tsx` | あり |
| `/start` | `pages/measure/StartPage.tsx` | なし |
| `/resume`(`?task=<taskId>` で確認画面から) | `pages/measure/ResumePage.tsx` | なし |
| `/timer`(`?session=<sessionId>` 任意) | `pages/measure/TimerPage.tsx` | なし |
| `/finish`(`?session=<sessionId>`) | `pages/measure/FinishPage.tsx` | なし |
| `/records` | `pages/records/RecordsPage.tsx` | あり |
| `/records/category/:categoryId` | `pages/records/CategoryPage.tsx` | あり |
| `/records/task/:taskId` | `pages/records/TaskDetailPage.tsx` | あり |
| `/records/category/:categoryId/analysis` | `pages/records/AnalysisPage.tsx` | あり |
| `/everyone`、`/everyone/:nickname` | `pages/social/EveryonePage.tsx` | あり |
| `/settings` | `pages/settings/SettingsPage.tsx` | あり |
| `/settings/pin`(`?forced=1`) | `pages/auth/PinChangePage.tsx` | なし |
| `/sync` | `pages/settings/SyncPage.tsx` | なし |

未ログインは `/login` へ。仮のPINでログインした状態は、PINを変更するまで `/settings/pin?forced=1` から先へ進めない。開発中は `/__ui` に部品の一覧が出る(本番のビルドには含まれない)。

## コマンド

| コマンド | 内容 |
|---|---|
| `npm run dev -w @study-timer/web` | 開発サーバー(`npm run dev:web`) |
| `npm run build` | 型チェック+ビルド(`apps/web/dist`) |
| `npm run typecheck` | 全体の型チェック(web は `src` と `e2e`) |
| `npm test` | 単体テスト(`src/data/localRepository.test.ts` など。vitest) |
| `npm run e2e` | ビルドして、Playwright(Edge)で `e2e/*.spec.ts` を実行 |
| `npm run e2e:only` | ビルドせずに実行(`dist` が最新のとき) |
| `npm run e2e:report -w @study-timer/web` | 結果のレポートを開く |

E2E: `playwright.config.ts` は、`vite preview` を `E2E_PORT`(既定 4173)で `--strictPort` 起動する(`reuseExistingServer: false`)。ブラウザは `channel: 'msedge'`(ダウンロードしない)、幅390×844のモバイル、タイムゾーン Asia/Tokyo、Service Worker は無効。時計は `page.clock.install({ time: new Date('2026-12-06T12:00:00+09:00') })` で固定できる。`e2e/helpers.ts` に、時計を固定してサンプルから始める `openFresh` / `openLoggedIn`、画面の数字キーでPINを入れる `enterPin`、画面の判定 `expectScreen`(根の要素の `data-screen`)がある。結果・画像は `apps/web/.artifacts/` に出る(git に入れない)。

## 補足

- 計測の時間は、保存した時刻から毎回計算し直す(カウントアップしない)。アプリを閉じて開き直しても、時間はずれない。
- フォントの CSS は分割ぶん(日本語は1フォントあたり約120ブロック)あるため、CSS は約320KB(gzip 125KB)。ネットワークに出るのは、使われた分割だけ。
- PWA のアイコン(PNG 192/512px、apple-touch-icon 180px)は未用意(`vite.config.ts` の TODO)。
