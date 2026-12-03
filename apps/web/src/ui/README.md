# ui/ 共有コンポーネント(画面担当者向け)

すべて `import { ... } from '../../ui'`(`ui/index.ts`)から使う。見た目は `styles/components.css`(B「薄明」、ダークのみ)。
開発サーバー(`npm run dev`)で `/__ui` を開くと、部品の一覧(`Gallery.tsx`)で見た目と使い方を確認できる(本番には含まれない)。

## 画面の作り方

- ページは `default export`。根の要素は `<div className="page" data-screen="home">`(`data-screen` は E2E が画面の判定に使う。スタブの値を残す)。
- 枠(`AppShell`)・下部タブ・シート・ダイアログ・通知は `App.tsx` が1つだけ持つ。ページは枠を描かない。
- 画面固有のCSSは `pages/<領域>/<Page>.css` に書いて、ページから import する。**全ページのCSSは1つに結合されて全体に効く**ので、必ず根のクラス(例 `.p-home`)の下に書く(`.p-home .tile { ... }`。CSSのネストも使える)。`.back` `.topbar` `.head` `.step` `.pair` `.rows` `.note` のような PoC の画面ごとの名前を、そのまま全体に書かない。
- 色は `var(--...)`(tokens.css)だけ。16進の直書きをしない。
- 共通クラス(`.btn .card .bento .chip .status .stamp .ticks .list .avatar .field .pin-dots .keypad .switch .segmented .h1 .h2 .label .muted .small .note .num .unit .timer-xl .stack .cluster .between .center .grow .ellipsis .spacer .sr-only .section-title`)は、PoC と同じ名前でそのまま使える。
- 数字は `.num`(等幅)。数字+単位は `<span className="num">2</span><span className="unit">時間</span>`、または `<Duration sec>`。
- 計測の時間は、Repository の `session` と core の `elapsedSec(session, now)` で毎回計算し直す(`useNow()` で更新)。足し算でカウントアップしない。
- 時刻は `useNow()` / `repo.now()`。`Date.now()` を直接使わない(E2E が時計を固定するため)。
- 動きは 120ms(`--t-press`)と 240ms(`--t-move`)。`prefers-reduced-motion` は base.css が止める。

## コンポーネント

| 名前 | 用途 | 主な props |
|---|---|---|
| `AppShell` | アプリの枠(App.tsx が使う)。スマホは全面、PCは中央に480px。`.screen` の中に children。移動時に先頭へスクロール | `tabs: boolean`(下部タブの有無) |
| `TabBar` | 下部タブ(計測・記録・みんな・設定)。AppShell が出す。現在地に `aria-current` | なし |
| `TopBar` | 上部の行(左に戻る、右に「1 / 2」など) | `side?`(右端の文字)、children(通常 `BackLink`) |
| `BackLink` | 戻る(44px)。`to` は戻り先のパス。`-1` なら履歴で戻る | `to: string \| -1`、`children?`(既定「戻る」)、`onClick?`(遷移の前に呼ぶ。例: `cancelFinish`) |
| `usePageTitle(title)` | タブの題名を「画面名 \| Tsumu Tsumu Timer」にする | — |
| `Button` | ボタン(高さ52px、`sm` は44px、`round` は76pxの丸) | `variant: 'default' \| 'primary' \| 'ghost' \| 'danger'`、`size: 'md' \| 'sm' \| 'round'`、`block`、`to`(指定すると `<a>`)、`disabled`、`onClick` |
| `Card` | すりガラス風の面。1画面に3〜4枚まで | `tint`(淡い面)、`as`(要素)、`className` |
| `Bento` | 2列のグリッド(`.span-2` で2列ぶん) | — |
| `SectionTitle` | 小さなラベル+細い線の見出し | `as?`(既定 h2) |
| `StatusBadge` | 点+文字の状態表示 | `kind: 'running' \| 'paused' \| 'hold' \| 'done'`(既定の文言: 計測中/中断中/途中/完了)、`children?`(言い換え) |
| `Chip` | 小さな札。`pressed` か `onClick` を渡すと、押せる絞り込み(高さ44px、`aria-pressed`) | `pressed?`、`onClick?` |
| `Ticks` | 計器風の目盛り(装飾。1画面に1か所) | — |
| `Stamp` | 完了のスタンプ(1画面に1〜2個) | `children?`(既定「完了」) |
| `Avatar` | アイコン(画像がなければ頭文字) | `name`、`src?`、`size: 'sm' \| 'md' \| 'lg'` |
| `Field` | ラベル+入力+エラー。高さ52px(`multiline` は96px)。エラー行の高さを確保する | `label`、`labelHidden`、`error`、`collapseError`、`multiline`、そのほか `<input>`/`<textarea>` の props(`maxLength` など) |
| `Message` | 静かなメッセージ(`role=status`) | `tone: 'error' \| 'muted'` |
| `Switch` | スイッチ(`role=switch`、56×32px) | `checked`、`onChange(next)`、`labelledBy` または `aria-label`、`describedBy`、`disabled` |
| `Segmented` | 切替。ラジオの代わり。押すとすぐ切り替わる | `options: {value,label}[]`、`value`、`onChange`、`label`(読み上げ)、`variant: 'pill' \| 'box'` |
| `PinPad` | PIN入力(点+数字キー)。`[data-key="0-9\|del"]`。物理キーボードの数字・Backspace も使える。桁がそろうと 180ms 後に `onComplete(pin)`。`false` を返すと 0.5秒後に空へ、それ以外はすぐ空へ | `length`(6)、`onComplete`、`onInput`(メッセージを消す)、`message`、`messageTone`、`disabled`(ロック)、`resetKey`(変えると空)、`keyboard`、`label` |
| `Sheet` | 下から出るシート。暗幕・フォーカストラップ・Esc・背面 inert・閉じたら元の要素へフォーカス。常にマウントして `open` で開閉 | `open`、`onClose`、`title`、`description?`、`onSubmit?`(渡すと form)。最初に操作できる要素にフォーカス(`data-autofocus` で指定) |
| `Dialog` | 中央の確認(`role=alertdialog`)。挙動は Sheet と同じ。削除の確認は「やめる」に `data-autofocus` | `open`、`onClose`、`title`、`description?`、`onSubmit?` |
| `useToast()` | 小さな通知を出す関数を返す。`toast('保存しました')`(2.4秒) | — |
| `Stepper` | 時間を短くする部品(−5分 / 値 / +5分 / スライダー)。元の時間までしか戻せない。時間を増やす入力はここにしかなく、上限は `maxSec` | `valueSec`、`maxSec`(元の時間)、`onChange(sec)`、`label`、`minSec`(既定60。`maxSec` が60未満なら `maxSec`)、`stepSec`(300)、`note`、`baseLabel`(既定「元の時間」) |
| `PeriodNav` | 期間の移動(◀ 今週 11/30〜12/6 ▶) | `label?`、`range`、`onPrev`、`onNext`、`prevLabel`、`nextLabel`、`nextDisabled` |
| `BarChart` | 棒グラフ(素のCSS、カードつき)。押す・なぞる・左右キーで棒を選ぶ。y軸は 30/60/120/240/360/480/720分 から上端を選ぶ | `title`、`bars: {minutes,text,xLabel?,today?}[]`、`view: 'day' \| 'week' \| 'month'`、`resetKey`(期間・絞り込みが変わったら変える) |
| `Duration` | 数字+単位の時間(「2時間15分」。分に切り捨て) | `sec` |
| アイコン | `IconTimer IconChart IconUsers IconSettings IconBack IconPrev IconNext IconChevron IconPlus IconRestart IconPause IconPlay IconCheck IconBackspace IconLogo`(線のアイコン。大きさは親のCSS。`.btn svg` と `.tab svg` は22px) | — |

## 書式(`format.ts`)

| 関数 | 例 |
|---|---|
| `formatClock(sec)` | `01:23:45`(計測中。core の formatHMS) |
| `formatDuration(sec)` | `1:05:00`、`12:05:00`(一覧・確認) |
| `formatHM(sec)` | `2時間15分`、`45分`(分に切り捨て) |
| `splitHM(sec)` | `{ h, m }` |
| `formatMD('2026-12-06')` / `formatMDW(...)` | `12/6` / `12/6(日)` |
| `formatDateJa(ms)` | `12月6日(日)`(ホームの見出し) |
| `weekdayName(0)` / `WEEKDAYS` | `日曜日` / `['日','月',...]` |
| `jstParts(ms)` / `jstDay(ms)` | 日本時間の年月日・曜日・時刻 / `YYYY-MM-DD` |
| `formatAxisMin(min)` / `initialOf(name)` | `2時間`、`30分` / 頭文字 |

## データ(`data/`)

- `useRepo()` で Repository(`data/repository.ts` のインターフェース)を受け取る。書き込みは `await repo.xxx()`。失敗は `RepoError`(`error.message` はそのまま画面に出せる日本語、`error.code` で分岐)。
- 読み取りは `useRepoQuery((r) => r.listTasks({ status: 'hold' }), [deps])`。変更があると自動で読み直す。`{ data, error, loading }`。計測中の値は `{ refreshMs }` でも更新できる。
- ログイン状態は `useAuth()`(`user`: `undefined`=確認中 / `null`=未ログイン)。
- 「今回はここまで」は、画面を開いたら `beginFinish(sessionId)`(この時刻で時間が止まる)、「計測へ」で戻るなら `cancelFinish`、確定は `confirmFinish`。
