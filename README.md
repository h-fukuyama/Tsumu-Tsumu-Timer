# Tsumu Tsumu Timer(旧仮称: 自己研鑽タイマー)

読書・勉強などに使った時間を、タスク(本・科目)ごとに計測するWebアプリ(PWA)。
仕様は [docs/](docs/README.md) を参照(企画資料・要件定義書・構成図・API設計・DB設計・画面設計)。

## 構成

```text
study-timer/
├─ packages/core/   計測の中核ロジック(画面とサーバーで共有)。時間の計算・状態遷移・短縮ルール・時刻補正
├─ apps/web/        画面(React + Vite + PWA)
├─ apps/api/        API(Cloudflare Workers + Hono + D1)。DBのマイグレーションを含む
├─ design/poc/      画面イメージ(動くHTML 全14画面。古書×古書×ダーク×B薄明。配色などの切替つき)
└─ docs/            企画・要件・設計・デザイン方針
```

| 場所 | 役割 | 仕様の根拠 |
|---|---|---|
| `packages/core/src/timer.ts` | 経過時間の計算、中断・再開・終了、新しいセッションでの再開 | 要件定義書 5.2(BR-03, BR-05, BR-12) |
| `packages/core/src/task.ts` | タスクの集計、短縮の検証 | BR-04, BR-11、DB設計 5. |
| `packages/core/src/time.ts` | 開始日(JST)、端末の時計の補正、操作時刻の検証、HH:MM:SS | API設計 1.、Q08 |
| `apps/api/migrations/0001_init.sql` | 全テーブルと制約 | DB設計 |
| `apps/api/src/routes.ts` | エンドポイントの一覧(未実装は501) | API設計 2. |
| `apps/web/src/lib/useLocalSession.ts` | 端末内だけで動く計測の試作 | REQ-003 |

## 必要なもの

- Node.js 22以上(確認したバージョン: 22.20)

## コマンド

```powershell
npm install            # 依存関係のインストール(初回のみ)
npm run typecheck      # 型チェック(core / api / web)
npm test               # テスト(core: 18件、api: マイグレーションの制約 10件)
npm run build          # webのビルド
npm run dev:web        # 画面の開発サーバー  http://localhost:5173
npm run dev:api        # APIの開発サーバー   http://127.0.0.1:8787/api/v1/health
npm run design         # 画面イメージの一覧     http://127.0.0.1:5180/
```

`dev:web` は `/api` を `localhost:8787`(`dev:api`)へ転送する。画面だけ確認するなら `dev:web` だけで動く。

## 現在の状態(雛形)

| 項目 | 状態 |
|---|---|
| core: 時間計算・状態遷移・短縮・時刻補正 | 実装済み・テスト済み(要件定義書 5.4 の2つのシナリオを含む) |
| api: DBスキーマ | 実装済み。制約(1ユーザー1件の計測中、同名タスク禁止、短縮の上限など)をテスト済み |
| api: エンドポイント | `GET /api/v1/health` のみ実装。ほかは501の枠。`X-Server-Time` ヘッダーは全応答に付く |
| web: 画面の骨組み | 下部タブ(計測/記録/みんな/設定)と、スマホ向けのスタイル。PWAのマニフェストとService Worker |
| web: 計測の試作 | 端末内だけで動作。開始・中断・再開・セッションの終了。再読み込みしても復元される |
| 未実装 | ログイン・登録、カテゴリ・タスク、サーバーとの同期、オフライン同期、グラフ、他ユーザーの閲覧、書き出し など |

## 次の作業(案)

1. **MVP**(企画資料 7.): 認証(登録・ログイン・PIN変更)→ カテゴリ・タスク → 計測のAPI(start / pause / resume / end)→ 画面(S00〜S07)。
2. 計測中の状態を、localStorage から IndexedDB へ移し、未送信の操作のキューを作る(構成図 6.2)。
3. PWAのアイコン(192/512pxのPNG、iPhone用の180pxの `apple-touch-icon`)を用意する。いまはSVGのみ。
4. Cloudflareの準備(Q13の確認後): D1の作成 → `wrangler.toml` の `database_id` を設定 → `npm run db:migrate:remote` → `wrangler secret put PIN_PEPPER`。

## ローカルでのDB(D1)の使い方

```powershell
cd apps/api
copy .dev.vars.example .dev.vars        # PIN_PEPPER を長いランダム文字列に変える
npm run db:migrate:local                # ローカルのSQLiteにスキーマを適用
npm run dev                             # APIを起動
```

## メモ

- TypeScript 7、Vite 8、React 19 など、インストール時点の最新版を使っている。
- 計測中のiPhoneをロックしても、時間は「開始時刻との差」で計算するため正しく進む(docs/design/構成図.md 5.)。
- ライブアクティビティ、ウィジェット、NFC、アプリブロックはWebアプリでは使えない(要件定義書 2.)。
