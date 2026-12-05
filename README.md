# Motion Lab

自分用のモーションライブラリ（ボタンエフェクト・画面遷移・コメント・通知・展開・テキスト・ゲーム演出・入れ替え）。認識合わせのための、動きの実物集です。

- ビューア: 素の HTML / CSS / WAAPI。ビルド工程なし
- カタログとテスト: Storybook（`@storybook/html-vite`）+ `@storybook/addon-vitest`（Node 20.19+ / 22.12+）
- 方針: すべてオリジナルのデモとコードで構成する

## 公開URL

- GitHub Pages: https://tttdddkkk.github.io/motion-lab/ （main への push で更新）
- Netlify（本番）: https://motion-lab-tttdddkkk.netlify.app/ （一般公開していないため、閲覧には Netlify へのログインが必要。手動デプロイのみで、main より古いことがある。ADR 0015）

## なぜ作るか

見た目の挙動は、口頭では合っているつもりでもすれ違いやすい。実物を見せれば認識の食い違いが減り、指示も ID と数値で済む。AI が実装を安く出せる時代は、「何を作るか」の認識合わせがボトルネックになるため、その共通言語と辞書として使う。

実装を配布するライブラリではなく、採用した値をコピーして、各自の実装や指示書に貼る道具。ビューアは外部ライブラリを前提にしない。

外部ライブラリの導入判断と、Motion Lab の位置づけの詳細は [docs/philosophy.md](docs/philosophy.md) を参照。

## 構成

- `motions/motions.js` … モーション定義の入口（`MOTIONS` 配列）。ビューアと Storybook の両方がここを読む。中身は `motions/categories/` のカテゴリ別ファイルを集めたもの（ADR 0020）
- `motions/categories/` … カテゴリごとのモーション定義（`button` `transition` `comment` `notice` `expand` `text` `game` `swap`）と、そのカテゴリだけが使うヘルパー
- `motions/runtime.js` / `motions/seek.js` … 複数のカテゴリが使う共通部分（`makeCtx` と `settle`、アニメーションをまとめて止める `cancelAll`、縮小表示の倍率 `scaleOf`、シークバー付きの再生）
- `motions/kit.js` … 操作できるデモ（ゲーム演出・入れ替え）の共通部分。描き直し、待ちの取り消し、演出中のタップで飛ばす、素材の枠 `asset`、押した瞬間の反応 `press`
- `motions/motions.css` … 共有トークンとデモ用スタイル
- `index.html` … スマホ向けビューアの骨組み（HTML だけ）。「差分比較」への切り替え（`#compare`）を含む
- `motions/viewer.js` / `motions/viewer.css` … ビューアの動作と画面レイアウト。`index.html` から読み込む。スマホ幅ではプレビューを上部に固定し、一覧を折りたためる（ADR 0022）
- `motions/tokens.js` … 複数のファイルで同じ値を使うタイミングの定数（トーストの時間など）。通知モーションと差分比較で、値が別々に書かれてずれないようにする
- `motions/dom.js` … DOM の共通の道具。要素を取る `q` / `qa`（見つからなければ、探したセレクタつきの例外にする）、HTML のエスケープ `esc`、コピーボタンの処理 `copyWithFeedback`
- `motions/compare.js` … 差分比較のデータ（バリアント定義とトラック生成）。`MOTIONS` とは別で、ストーリーは不要。`motions/compare-ui.js` が描画する（ADR 0012）
- `motions/custom.js` … カスタマイズのデータとロジック（対象 `SUBJECTS`、動きの部品 `EFFECTS` とその設定項目、出発点 `PRESETS`、トラック生成、URL の書き出し・読み込み）。`motions/custom-ui.js` が描画する。対象に部品を重ね、部品ごとに細かく設定して自分の動きを作り、WAAPI / JSON / 共有 URL（`#custom=…`）で持ち出す（ADR 0023）
- `motions/player.js` … 差分比較とカスタマイズが共有する、トラックの再生と「動きを減らす」設定の扱い
- `stories/motions.stories.js` … 1モーション1行のストーリーと振る舞いテスト（`play`）
- `motions/types.js` … JSDoc の型定義（`Motion` / `Ctx` / 差分比較のバリアントなど）。実行時には読まれない（ADR 0018）
- `tests/` … `MOTIONS` とストーリーの対応漏れ、差分比較・カスタマイズのデータの整合を検出するテスト。`tests/viewer.test.js` はビューアの基本操作（一覧・フィルタ・速度・タブ・モード切り替え・カスタマイズの操作・URL の `#`）を、実際に Chromium で開いて確かめる

## 使い方

- ビューア: ES Modules を使うため `file://` では開けない。GitHub Pages か、`npx serve` などのローカルサーバー経由で開く
- Storybook: `npm install` → `npm run storybook`
- 型検査: `npm run typecheck`
- 重複検出: `npm run dup`
- テスト: `npm test`（初回のみ `npx playwright install chromium`）

## モーションを追加する

1. `motions/categories/<カテゴリ>.js` の配列にオブジェクトを1つ足す（`id / cat / name / feel / use / ms / msLabel / easing / desc / setup / code{css, waapi, reduced}`。`msLabel` は `ms` が何の時間か。モーションごとに意味が違うため必須）
2. `stories/motions.stories.js` の末尾に `export const Xxx = story('<id>');` を1行足す（忘れると `npm test` が失敗する）

## 開発環境設定

| 設定 | ツール | 用途 |
| --- | --- | --- |
| CI | GitHub Actions（`.github/workflows/ci.yml`） | push / PR 時に `npm ci` → `npm run typecheck` → `npm run dup` → `npm test` → `npm run build-storybook` |
| 依存更新 | Dependabot（`.github/dependabot.yml`） | 毎週月曜に npm と Actions の更新 PR。公開から7日（major は14日）経ったバージョンだけ取り込む |
| 脆弱性対応 | Dependabot alerts / security updates | GitHub のリポジトリ設定で有効化する |
| プレビュー | Netlify Deploy Preview（`netlify.toml`） | PR ごとにビューアのプレビューURLを発行（ADR 0009 / 0010） |
| 本番デプロイ（Netlify） | GitHub Actions（`.github/workflows/deploy-netlify.yml`） | 手動実行（`workflow_dispatch`）のみ。クレジット消費を自分で制御する（ADR 0015） |
| Node | `.node-version` | CI とローカルで揃える |

### あえて入れていないもの

判断の経緯は [docs/adr/](docs/adr/) を参照。

- Renovate: 依存が少なく、Dependabot で足りるため（ADR 0004）
- 更新 PR の自動マージ: 未導入。マージ前チェックの必須化は済んでいる（ADR 0004 / 0006）
- Storybook の利用統計: `.storybook/main.js` の `disableTelemetry` で無効化している

## 検索エンジンについて

`<meta name="robots" content="noindex,nofollow">` と `robots.txt` で検索結果に載りにくくしている。アクセス制限ではないため、URL を知っていれば誰でも閲覧できる。
