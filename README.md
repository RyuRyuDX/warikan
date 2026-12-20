# 割り勘ログ

ふたりで使うシンプルな割り勘アプリ。Next.js + Supabase。

## 目次

- [機能](#機能)
- [技術スタック](#技術スタック)
- [セットアップ](#セットアップ)
- [開発ワークフロー](#開発ワークフロー)
- [GitHub にプッシュする手順](#github-にプッシュする手順)
- [Vercel にデプロイ](#vercel-にデプロイ)
- [LINE 連携（任意）](#line-連携任意)
- [ディレクトリ構成](#ディレクトリ構成)
- [拡張アイデア（将来）](#拡張アイデア将来)
- [トラブルシューティング](#トラブルシューティング)
- [ライセンス](#ライセンス)

## 機能

- カレンダーで日付を選んで支出を入力（日付・金額・カテゴリ・立て替え者）
- 比率（デフォ 7:3）を自動適用
- 月次サマリーで「相手→あなた ¥30,000」のように精算額を表示
- 招待リンクでふたりに紐付け
- カテゴリは自由に追加・削除
- 表示名は各自カスタマイズ可
- LINE に「1200 ランチ」と送るだけで支出を追加（任意・[LINE 連携](#line-連携任意)）

## 技術スタック

- Next.js 15 (App Router) / React 19 / TypeScript
- Supabase (Auth + Postgres + RLS)
- Tailwind CSS
- date-fns

---

## セットアップ

### 1. 依存パッケージのインストール

```bash
npm install
```

### 2. Supabase プロジェクトを作成

1. https://supabase.com/dashboard で新規プロジェクトを作成（無料）
2. プロジェクトの **Settings → API** から以下をコピー：
   - `Project URL`
   - `anon public` キー

### 3. 環境変数の設定

`.env.example` をコピーして `.env.local` を作成：

```bash
cp .env.example .env.local
```

`.env.local` を編集して上記の値を貼り付け：

```
NEXT_PUBLIC_SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiI...
```

### 4. データベーススキーマを適用

Supabase ダッシュボードの **SQL Editor** を開き、`supabase/migrations/0001_initial.sql` の中身を全部コピペして実行。テーブル・RLS・RPC関数が一気に作られます。

続けて `0002_fix_create_couple.sql`、`0003_harden_couple_members_rls.sql`、`0004_line_integration.sql` も番号順に実行してください（RPC 修正・RLS 強化・LINE 連携）。既に運用中の環境も、未適用のものを順に流せば追随できます。

### 5. 認証設定

メールアドレス + パスワード認証を使います。

Supabase ダッシュボードの **Authentication → Providers → Email** で：

- **Enable Email provider**: ON
- **Confirm email**: OFF（メール確認なしで即ログイン可にする）

`Confirm email` を ON のままだと新規登録のたびに確認メールが必要になります。
個人やふたりでの利用なら OFF が楽。

### 6. ローカル起動

```bash
npm run dev
```

http://localhost:3000 を開いて、メールアドレス + パスワードで新規登録 → 表示名を入れて使い始められます。

---

## 開発ワークフロー

コード変更は「ループ」で回す方針です（変更 → チェック → 修正を緑になるまで繰り返す）。

### チェックコマンド

| 種類 | コマンド |
|---|---|
| 型チェック | `npx tsc --noEmit` |
| Lint | `npm run lint` |
| RPC テスト | `bash supabase/tests/run_tests.sh`（ローカル Postgres 必要） |
| 本番ビルド | `npm run build` |

### Claude Code 用ハーネス

このリポジトリには、AI 支援開発の品質を保つためのガードを同梱しています（`.claude/`）。

- **Stop 検証ゲート** (`.claude/hooks/verify.sh`): 未コミットの `.ts/.tsx` 変更があるとき `tsc + lint` を実行し、赤いままの「完了」をブロックするフック。デフォルトでは未登録なので、使う場合は `CLAUDE.md` の手順で `.claude/settings.json` に登録してください。
- **fixer サブエージェント** (`.claude/agents/fixer.md`): チェックが赤いときに呼ぶ修正専門エージェント。
- **プロジェクト指示** (`CLAUDE.md`): 完了基準・チェックコマンド・コーディング規約をまとめています。

`.claude/settings.local.json` と `.claude/scheduled_tasks.lock` は各自のローカル設定なので Git 管理対象外です。

---

## GitHub にプッシュする手順

```bash
# 1. リポジトリ初期化
git init
git add .
git commit -m "initial commit"

# 2. GitHub で新しいリポジトリを作成（Web UIから、Privateでも Publicでも可）
#    https://github.com/new

# 3. リモート追加 & プッシュ（YOUR_USER と REPO_NAME は適宜置き換え）
git branch -M main
git remote add origin git@github.com:YOUR_USER/REPO_NAME.git
git push -u origin main
```

---

## Vercel にデプロイ

1. https://vercel.com にログイン（GitHub アカウントでOK）
2. 「Add New → Project」→ さっき push した GitHub リポジトリを選択
3. 「Environment Variables」セクションで `.env.local` の中身（Supabase の URL とキー）をそのままコピペ
4. Deploy ボタンを押す → 1〜2分でデプロイ完了
5. 発行された URL（例: `warikan-abc.vercel.app`）を Supabase の **Authentication → URL Configuration** の Site URL と Redirect URLs にも追加

その後は `git push` するたびに自動でデプロイされます。

---

## LINE 連携（任意）

LINE の公式アカウントを友だち追加すると、トークに金額とメモを送るだけで支出を追加できます。

### 使い方

1. 設定画面の「LINE連携」で **連携コードを発行** する（10 分有効）
2. warikan の LINE を友だち追加して、「連携 XXXXXXXX」と送る（「LINEで送る」ボタンでも可）
3. あとは送るだけ

| 送る文 | 追加される支出 |
|---|---|
| `1200 ランチ` / `ランチ 1,200円` / `ランチ1200` | 自分が払った ¥1,200「ランチ」 |
| `相手 1200 ランチ` | パートナーが払った ¥1,200「ランチ」 |

- 日付は送った日（日本時間）、比率はデフォルト比率
- カテゴリは、メモにカテゴリ名があればそれ → メモの言葉から推定（「ランチ」なら外食など）→ どれでもなければ「その他」
- 追加後の返事にある「取り消す」で消せる（自分が追加した支出だけ）
- ふたりとも LINE から入れる場合は、それぞれ連携する

### 準備

1. [LINE Official Account Manager](https://manager.line.biz/) で LINE 公式アカウントを作る（無料プランで可。Bot の返事は無料プランの通数に数えられない）
2. 公式アカウントの **設定 → Messaging API** で Messaging API を有効にする
3. [LINE Developers コンソール](https://developers.line.biz/console/) でそのチャネルを開き、次の値を控える
   - **チャネル基本設定 → チャネルシークレット** → `LINE_CHANNEL_SECRET`
   - **Messaging API設定 → チャネルアクセストークン（長期）** を発行 → `LINE_CHANNEL_ACCESS_TOKEN`
   - 公式アカウントのベーシック ID（`@` から始まる）→ `NEXT_PUBLIC_LINE_BOT_ID`
4. Supabase の **Settings → API Keys** の service_role（secret）キー → `SUPABASE_SERVICE_ROLE_KEY`（サーバー専用。公開しない）
5. Vercel の **Settings → Environment Variables** に上の 4 つを追加して、再デプロイする
6. `supabase/migrations/0004_line_integration.sql` を SQL Editor で実行する（まだなら）
7. LINE Developers の **Messaging API設定** で
   - Webhook URL に `https://<本番のドメイン>/api/line/webhook` を入れて「検証」が成功することを確認
   - **Webhook の利用** をオン
8. LINE Official Account Manager の **設定 → 応答設定** で **応答メッセージ** と **あいさつメッセージ** をオフにする（Bot の返事と二重にならないように）

---

## ディレクトリ構成

```
warikan/
├── app/
│   ├── (app)/                  # 認証必須のエリア（下部タブ付き）
│   │   ├── calendar/           # カレンダー画面（メイン）
│   │   ├── summary/            # 月次サマリー
│   │   └── settings/           # 設定
│   ├── api/line/webhook/       # LINE から支出を受け取る webhook
│   ├── auth/callback/          # マジックリンクのコールバック
│   ├── invite/[token]/         # 招待リンクからの参加
│   ├── login/                  # ログイン画面
│   ├── onboarding/             # 初回のふたり登録
│   └── layout.tsx              # ルートレイアウト
├── lib/
│   ├── supabase/               # Supabaseクライアント（admin.ts は webhook 専用）
│   ├── calculations.ts         # 比率・精算ロジック
│   └── line.ts                 # LINE のメッセージ解析・署名検証・返信
├── supabase/
│   ├── migrations/             # DBスキーマ
│   └── tests/                  # RPC の SQL E2E テスト
└── public/                     # 静的ファイル
```

---

## 拡張アイデア（将来）

- 個別比率オーバーライド（旅行だけ 50:50 など）
- 月またぎの精算履歴の閲覧
- レシート画像の添付
- カテゴリ別グラフ（折れ線・円グラフ）
- パートナーの入力をリアルタイム反映（Supabase Realtime）
- CSVエクスポート
- 通知（Web Push、月末リマインダー等）

---

## トラブルシューティング

### `npm run dev` でエラー
- Node.js 20 以上を推奨
- `.env.local` に Supabase の値が入っているか確認

### ログインできない
- メールアドレス・パスワードが正しいか確認
- 「Confirm email」が ON のままだと新規登録時に確認メールが必要 (Supabase の Authentication → Providers → Email でトグル OFF を推奨)
- 既存のマジックリンク経由ユーザーをパスワード認証に移行したい場合は、Supabase ダッシュボードで該当ユーザーを削除して再登録する

### 招待リンクから参加できない
- Supabase の Redirect URLs に該当ドメインが追加されているか
- 既に2人埋まっていないか

### `Could not find the function public.create_couple(p_display_name) in the schema cache`
表示名を決めて「始める」を押した時に出る場合：
- `supabase/migrations/0002_fix_create_couple.sql` の中身を SQL Editor にコピペして実行
- 旧バージョンのパラメータ名 (`display_name` 等) で作られた関数を作り直し、PostgREST のスキーマキャッシュを再読込する

### LINE に送っても返事が来ない
- LINE Developers の Webhook URL の「検証」が成功するか（`401` なら `LINE_CHANNEL_SECRET` が違う）
- 「Webhook の利用」がオンか
- Vercel の環境変数を追加したあと再デプロイしたか
- Supabase のプロジェクトが一時停止していないか（無料プランはしばらく使わないと止まる）

---

## ライセンス

私的利用前提。お好きにどうぞ。
