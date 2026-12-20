# System Design Doc — moonx

- 入力: `docs/design-spec.md`（画面・UX の正）、`docs/screen_flow.mermaid`
- この文書が正として持つもの: アーキテクチャ、技術選定（ADR）、環境と命名・環境変数・CI のシークレット・make ターゲット、ルーティング、API、**データモデル**、権限マトリクス（API の単位）、セキュリティ、エラーハンドリング、i18n、テスト、モニタリング（監視の項目と閾値を含む）
- 画面の存在・目的・レイアウト・認証要否は design-spec が正。ここには転記せず、画面番号（例: 13 検証ホーム）で参照する
- デザイントークンの具体値は `docs/06_design-tokens.json` が正

---

## 1. Goal / Non-Goal

### Goal

- design-spec 3章の全画面・モーダル・パネルを **Web（ブラウザ）** で提供する。スマホでは同じ Web を PWA としてホーム画面に追加して使う（ADR-031）。スマホのネイティブアプリ（iOS / Android）は最初の範囲に入れず、PRD 6章のとおり Web のデザインが固まったあとの feature で、同じ API を使って作る（ADR-001・ADR-003。2026-10-11 のユーザーの決定）。
- 3工程（自己分析 → アイデア検証 → ビジネスプラン）の入力・その場の計算・確認項目6つの自動判定・プランへの引き継ぎ・実行管理・Pitch Deck（PDF）・AI 往復・決定ログ・コメント・変更履歴・運営者の管理画面をすべて動かす（design-spec 1.2 のスコープ）。
- 計算（損益分岐・シナリオ・投資回収・ROI）と確認項目の判定は、**Web と API で同じコード**を使い、入力した瞬間に結果を出す（のちのネイティブアプリも同じコードを使う）。
- 複数人が同じアイデアを編集しても、上書きで内容が消えない（項目単位の楽観ロックと変更履歴）。
- サーバーと外部サービスの運用費は **月 $0〜10**。初期は BCDX だけの招待制で、一般公開に向けて構成を変えずに広げられる。
- 依存先を乗り換えやすくする。DB は標準の PostgreSQL として使い（ADR-008）、Web は「`/*` は静的ファイル、`/api/*` は API」という形だけで配る（ADR-004。今は API と同じ Cloud Run のサービスが両方を返す）。

### Non-Goal

プロダクトとして作らないもの（AI の組み込み、メール通知、決済、Drive との連携など）は `01_prd.md` 6章が正。ここには、技術の上で作らない仕組みだけを書く。

- AI の API の呼び出し（サーバーにもクライアントにも置かない）
- リアルタイムの共同編集の仕組み（WebSocket・CRDT。同じ欄を同時に打つと、後から保存した人に衝突を知らせるだけ。ADR-019）
- プッシュ通知の仕組み（Web Push・APNs・FCM。通知はアプリ内の一覧と未読数の取得だけ）
- オフラインでの入力と閲覧（入力には接続が要る。保存できなかった入力は、ページ（タブ）を開いている間だけ再送する。ADR-021。PWA がキャッシュするのは画面の外側だけ。ADR-031）
- 2つ目以降の言語のカタログ（作りは残す。ADR-026）

---

## 2. アーキテクチャ概要

```
 Web ブラウザ（PWA を含む）
   │ HTTPS  https://{DOMAIN}/（staging は https://stg.{DOMAIN}/）
   │ DNS: Vercel の CNAME → ghs.googlehosted.com（Cloud Run のドメインマッピング）
   ▼
 ┌──────────────────── Google Cloud（asia-southeast1） ────────────────────┐
 │ Cloud Run「moonx-api-{env}」 ElysiaJS on Bun（0〜3台）                     │
 │  ├ /*           Web の静的ファイル（見つからない画面のパスは _shell.html）    │
 │  ├ /api/auth/*  Better Auth（メール＋パスワード、Google）                   │
 │  ├ /api/v1/*    アプリの REST API（Eden Treaty の型を Web へ公開）           │
 │  └ /api/health  死活確認                                                  │
 │ Secret Manager  Artifact Registry                                         │
 │ Cloud Storage（プロフィール写真）  Cloud Logging / Monitoring               │
 └───────┬──────────────────────────────┬────────────────────────────────────┘
         │ PostgreSQL プロトコル（TLS）     │ HTTPS
 ┌───────▼─────────────────────┐  ┌────────▼───────────────┐  ┌───────────────┐
 │ Neon PostgreSQL              │  │ Resend（メール）         │  │ Sentry         │
 │ ap-southeast-1               │  │ 招待・パスワード再設定    │  │ エラー追跡      │
 │ branch: production / staging │  └────────────────────────┘  │ （web / api）   │
 └──────────────────────────────┘                               └───────────────┘
```

### 通信フロー

1. **Web**: ブラウザは `https://{DOMAIN}/` から Web を読み込む。静的ファイルと API は同じ Cloud Run のサービスが返す（ADR-004）。データは同じオリジンの `/api/v1/*` を Eden Treaty で呼ぶ。ログインは Better Auth の HttpOnly Cookie（同じオリジンなので SameSite=Lax で足りる）。
2. **スマホ**: Web を PWA としてホーム画面に追加して使う（ADR-031）。通信は 1 と同じ。ネイティブアプリはPRD 6章のとおり Web のデザインが固まったあとの featureで作る（ADR-001・ADR-003）。
3. **Cloud Run の入口**: Google のフロントが TLS を終え、`X-Forwarded-For` に接続元の IP を付けて API に渡す。API は入口のプラグイン（ADR-029）で、呼び出し元の IP をリクエストごとに1回だけ決める（7.2「呼び出し元の IP」）。共有シークレットのような、前段のプロキシを確かめる仕組みは無い（前段が無いため）。
4. **メール**: API が Resend の HTTP API で送る（送信元 `no-reply@{DOMAIN}`）。
5. **計算**: 損益分岐・シナリオ・確認項目・F/A/U の内訳・工程は `packages/domain` の純粋関数で計算する。クライアントは入力のたびにその場で計算して表示し、API は一覧・ダッシュボード・決定ログのスナップショット・版の保存・PDF で同じ関数を使う。DB には保存しない（6章「保存しないもの」）。
6. **通知の受け取り**: 常時接続は使わない。クライアントは画面を開いたとき・タブが前面に戻ったとき・60秒ごと（画面が見えている間だけ）に未読数を取りに行く。

### インフラ管理

この表が、何をどこで管理するかの正。ADR-015 と 03_dev-setup.md はこの表を参照する。

| 対象 | 管理方法 |
|---|---|
| Google Cloud の環境ごとの資源（Cloud Run・Cloud Run のドメインマッピング（`{DOMAIN}`・`stg.{DOMAIN}`）・Secret Manager・写真のバケットと、それに書く独自のロールと、それに付けるタグ `allUsersIngress=True`（ADR-024）・API のサービスアカウント・Cloud Run のリクエストのログを数える2つのログベースの指標（Terraform の `modules/environment`）。Monitoring のアラートは production だけ。11章） | **Terraform**（`infra/terraform/envs/{staging,production}/`） |
| Google Cloud の共有の資源（Artifact Registry のリポジトリ `moonx`・Workload Identity Federation と、CI が入るデプロイ用のサービスアカウント `moonx-deploy`・バックアップのバケット `{GCP_PROJECT_ID}-moonx-backups` と、それに書く独自のロール（ADR-028）・デプロイの記録のバケット `{GCP_PROJECT_ID}-moonx-deploys` と、それに書く独自のロール（ADR-016）・予算アラートと通知のチャンネル・Cloud Run のリクエストのログを `_Default` のシンクに入れない除外（7.2「個人情報」・11章）） | **Terraform**（`infra/terraform/envs/shared/`。状態は Cloud Storage のバケット `{GCP_PROJECT_ID}-tfstate`） |
| 組織 `dwnfrc.com` のポリシーの例外と、そのタグ `allUsersIngress=True` | **Google Cloud で手で入れる**（`{GCP_PROJECT_ID}` が属する組織は、組織のアカウントにだけロールを付けられるポリシー（`iam.allowedPolicyMemberDomains`。ドメインで制限された共有）を強制している。写真のバケットの `allUsers`（ADR-024）のために、このタグの付いた資源だけはどのアカウントにもロールを付けられるようにする。組織の設定で moonx のプロジェクトの外にあるので、Terraform の状態に入れない。2026-12-15 のユーザーの決定。手順は 03_dev-setup.md 5.4 B） |
| Terraform の変数の値 | 各 `envs` の `terraform.tfvars` に書いてコミットする。個人に紐づく値（`shared` の請求先アカウントの ID とアラート・予算の通知先のメール、`staging` のメールの送信の許可リスト）だけは、同じディレクトリの `private.auto.tfvars` に書き、コミットしない（リポジトリが公開のため。`.gitignore` で外す。2026-12-14 のユーザーの決定）。Terraform はどちらも自動で読む。手順は 03_dev-setup.md |
| `dwnfrc.app` の DNS のレコード（Web の CNAME 2つ（`{DOMAIN}`・`stg.{DOMAIN}` → `ghs.googlehosted.com`）、Resend の CNAME と TXT（Resend が出す CNAME 2つ（`send.{DOMAIN}`・`rsend.{DOMAIN}`）と DKIM の TXT）、DMARC の TXT、Search Console の所有の確認の TXT） | **Vercel の画面で手で入れる**（`dwnfrc.app` は Vercel で登録し、DNS も Vercel。Vercel のトークンはチームの全プロジェクトを触れるので、Terraform にも手元にも持たせない。手順は 03_dev-setup.md） |
| Search Console での `dwnfrc.app` の所有の確認 | ドメインマッピングを作る Google のアカウント（`make infra-apply` を動かすアカウント）で確認する（03_dev-setup.md） |
| Google の OAuth の同意画面とクライアント | Google Cloud のコンソール（Terraform では作れないため。手順は 03_dev-setup.md） |
| Neon（プロジェクトとブランチ。DB 名 `moonx`） | Neon CLI（かコンソール）で作り、接続文字列を Secret Manager と GitHub の環境のシークレットに入れる（無料プランは Terraform の対象にしない。手順は 03_dev-setup.md） |
| Sentry のプロジェクト（`moonx-web`・`moonx-api`） | Sentry の画面（03_dev-setup.md） |
| Resend のドメインと API キー | Resend の画面。API キーは Secret Manager に入れる（03_dev-setup.md） |
| GitHub の環境（`staging`・`production`・`production-backup`・`staging-db-cleanup`・`production-db-cleanup`）と承認の設定 | GitHub のリポジトリの設定（03_dev-setup.md） |
| DB のスキーマ | Drizzle のマイグレーション（`packages/db/migrations/`。CI がデプロイ前に適用する） |
| デプロイのきっかけ | `deploy/{staging,production}/version` の更新（GitHub Actions。04_deployment-procedure.md） |

### リポジトリ構成

Bun workspaces のモノレポ。実コマンドは `Makefile` が唯一の正で、ドキュメントはターゲット名だけを書く。

```
moonx/
├─ apps/
│  ├─ web/        TanStack Start（SPA モード）。public/ に静的なファイル（robots.txt など）。Service Worker（ADR-031）
│  └─ api/        ElysiaJS（Bun）。Better Auth・REST API・PDF・Web の静的ファイルの配信。Dockerfile（Web のビルドも入れる）
├─ packages/
│  ├─ domain/     計算・確認項目・F/A/U・工程・Pitch Deck の組み立て・AI 書き出し / 取り込みの書式（純粋関数）
│  ├─ schemas/    Zod のスキーマ（API の入出力とフォームの入力チェック）
│  ├─ db/         Drizzle のスキーマ・マイグレーション・シード・テンプレートの取り込みと公開（AD10・AD6）・KPI の SQL（queries/kpi.sql。11章）
│  ├─ i18n/       英語のメッセージカタログと書式（en-PH）
│  ├─ ui-tokens/  06_design-tokens.json から生成するテーマ（vanilla-extract・react-pdf 用）と PWA のアイコン・マニフェスト（生成物）
│  └─ ui-web/     Web の部品（React Aria Components ＋ vanilla-extract。design-spec 4.5 の部品）
├─ data/templates/bcdx/  BCDX のテンプレートのファイル（AD10 で取り込む。シードも使う。5.13）
├─ infra/terraform/  modules/ と envs/{shared,staging,production}/
├─ .github/       workflows/（CI/CD。04_deployment-procedure.md 2章）と PULL_REQUEST_TEMPLATE.md
├─ deploy/{staging,production}/version   デプロイする Git のコミット SHA（環境ごとに、最初の `make promote` が作る）
├─ e2e/           Playwright（Web）
├─ docker/        ローカルの PostgreSQL の初期化 SQL（docker-compose.yml が使う）
├─ scripts/       doc-lint、`.env` の作成（`make setup` が呼ぶ）、画面の検査（`style` 属性・JSX の生の文字列。`make lint` が呼ぶ）、マイグレーションの検査（`db-check`）、昇格（`promote`・`promote-check`）、無人ループの駆動（`draft-loop.sh`）
└─ Makefile
```

ネイティブアプリ（`apps/mobile`・`packages/ui-native`）はPRD 6章のとおり Web のデザインが固まったあとの featureで足す（ADR-001）。

### 環境と命名

| 項目 | local | staging | production |
|---|---|---|---|
| Web・API の URL | Web `http://localhost:5173`（Vite が `/api/` で始まるパスを API へ転送）・API `http://localhost:3000` | `https://stg.{DOMAIN}` | `https://{DOMAIN}` |
| Web と API（Cloud Run） | Web は `vite dev`、API は `bun --watch`（API は静的ファイルを返さない） | `moonx-api-staging`（Web も返す） | `moonx-api-production`（Web も返す） |
| DB | Docker の PostgreSQL 17（`localhost:5432`、DB 名 `moonx`） | Neon プロジェクト `moonx` のブランチ `staging` | 同じプロジェクトのブランチ `production` |
| メール | コンソールに出す | Resend（送信先は許可リストのメールだけ） | Resend |
| イメージ | — | `asia-southeast1-docker.pkg.dev/{GCP_PROJECT_ID}/moonx/api:<コミット SHA>`（Web と API を1つに入れ、両方の環境で同じイメージを使う） | 同左 |
| GitHub の環境 | — | `staging` と `staging-db-cleanup`（承認なし。期限の切れた行を消すロールの接続だけを持ち、`db-cleanup.yml` だけが使う。ADR-032） | `production`（デプロイに承認を要する）と `production-backup`（承認なし。読み取り専用の接続だけを持ち、`db-backup.yml` と `kpi.yml` だけが使う）と `production-db-cleanup`（`staging-db-cleanup` と同じ） |
| Sentry の environment | なし | `staging` | `production` |

名前に使う「staging」は、URL のホスト名（`stg.{DOMAIN}`）を除いてそのまま使う（GitHub の環境・Neon のブランチ・Sentry の environment・Cloud Run のサービス名）。

GitHub の環境はどれも `main` からだけ使える。Google Cloud への入口（Workload Identity Federation）も `main` で動くワークフローに限る（ADR-016・ADR-027）。

名前のプレースホルダ（ドキュメントの中ではプレースホルダのまま書く）:

| プレースホルダ | 値 | 決めた日・決める時期 |
|---|---|---|
| `{DOMAIN}` | `bcdx.dwnfrc.app`（既存の `dwnfrc.app` のサブドメイン。staging は `stg.{DOMAIN}`） | 2026-10-03 に決めた（ユーザーの決定。ADR-013） |
| `{GCP_PROJECT_ID}` | `moonx-platform`（staging と production で1つのプロジェクトを共有する。組織 `dwnfrc.com` の下に作った。世界で重複できず、あとから変えられない） | 2026-12-14 に決めた（ユーザーの決定） |

ネイティブアプリの ID（`{APP_ID}`）は、ネイティブの feature で決める（案は 01_prd.md 6章）。

### 環境変数

| 変数 | 使う場所 | 内容 | local の値 | staging / production の置き場所 |
|---|---|---|---|---|
| `APP_ENV` | api | `local` / `staging` / `production`（結合テストは設定を直接組み立てて `test` を使うが、環境変数からは読まない）。必須で、無い値や知らない値では起動しない（local の動作はデプロイした環境では安全でないため、既定値を持たない）。staging・production では `WEB_DIST_DIR`・`MAIL_TRANSPORT=resend`・`BETTER_AUTH_URL`・`MAIL_FROM`・`TRUSTED_ORIGINS` も必須。Web へは、API が返す HTML の meta 要素で渡す（ADR-004） | `local` | Cloud Run の環境変数 |
| `APP_VERSION` | api | `/api/health` の `version`（コミット SHA） | 未設定なら `dev` | API の Dockerfile が `build-api-image` の build-arg から環境変数に入れる |
| `PORT` | api, web（開発サーバー） | 待ち受けるポート（未設定なら `3000`。1〜65535 の整数でなければ起動しない）。API は、local では `127.0.0.1` だけで待ち受け（同じネットワークのほかの端末からは開けない）、staging・production ではすべてのインターフェースで待ち受ける。local と e2e では、Vite の開発サーバーが `/api/` で始まるパスをこのポートへ転送する（API と同じ値を、Makefile が `.env` から、e2e は Playwright の `webServer` が渡す） | `3000` | Cloud Run が `8080` を渡す |
| `WEB_DIST_DIR` | api | Web のビルドの出力の置き場所。ここにあるファイルを API が `/*` で返す（ADR-004）。置き場所が読めないとき、`_shell.html` か `index.html` が無いとき、HTML に `</head>` が無いときは起動しない | 未設定（静的ファイルを返さない。Web は Vite の開発サーバーが返す） | API の Dockerfile が入れる（イメージの中のパス） |
| `DATABASE_URL` | api, db | PostgreSQL の接続文字列（API は無ければ起動しない）。Neon の CLI とコンソールが付ける `channel_binding=require` は外す（postgres.js は URL の知らないパラメータを DB の設定として送り、DB が `unrecognized configuration parameter` で接続を断る。`sslmode=require` は残す） | `postgres://moonx:moonx@localhost:5432/moonx` | Secret Manager `moonx-{env}-database-url`（Neon のプール接続） |
| `DATABASE_URL_DIRECT` | db（マイグレーション・バックアップ・KPI の集計・期限の切れた行の削除） | プールを通さない接続文字列（`channel_binding` は `DATABASE_URL` と同じく外す）。`postgres://`（か `postgresql://`）の URL の形で書き、パスワードは `user:password@` の部分にパーセントエンコードして書く（`make db-backup`・`make kpi`・`make db-cleanup` は、パスワードを pg_dump と psql の引数に出さないためにそこから外す。URL の形でないものと、パスワードをほかの所に持つものでは止まる。「make ターゲット」の `kpi`） | `DATABASE_URL` と同じ | GitHub Actions の環境のシークレット |
| `DATABASE_URL_TEST` | api（`make test-api`・`make test-e2e`） | テスト用の DB（テストのたびに作り直してマイグレーションを当てる。作り直しはテーブルを全部消すので、DB の名前は `_test` で終わり、URL にクエリ文字列を付けないこと。作り直しは同じサーバーの `postgres` の DB につなぎ、その DB への接続を切って消してから作るので、ロールに CREATEDB の権限が要り、テスト用の DB の持ち主かスーパーユーザーでなければならない。local の Docker と CI のサービスコンテナのロールはスーパーユーザー） | `postgres://moonx:moonx@localhost:5432/moonx_test` | CI はサービスコンテナの DB |
| `BETTER_AUTH_SECRET` | api | セッションの署名鍵（32バイト以上の乱数。`openssl rand -base64 32` の出力。値が UTF-8 で32バイトに満たなければ起動しない） | `.env` に任意の値 | Secret Manager `moonx-{env}-better-auth-secret` |
| `BETTER_AUTH_URL` | api | 公開の URL（Cookie と OAuth のコールバックの基準） | `http://localhost:5173` | `https://stg.{DOMAIN}` / `https://{DOMAIN}` |
| `TRUSTED_ORIGINS` | api | 許可するオリジン（カンマ区切り。1つも無ければ起動しない） | `http://localhost:5173` | `https://stg.{DOMAIN}` / `https://{DOMAIN}` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | api | Google ログイン（OAuth クライアント。環境ごとに作る。片方だけ入れると起動しない。staging・production は空でも起動しない。local だけ空にでき、Google ログインだけが使えなくなる） | 開発用のクライアント | ID は環境変数、SECRET は Secret Manager `moonx-{env}-google-client-secret` |
| `MAIL_TRANSPORT` | api | `console` / `resend`（それ以外の値では起動しない。staging・production は `resend` でなければ起動しない。`console` は招待のリンクを含むメールの全文をログに出すので、local とテストだけで使う） | `console` | `resend` |
| `RESEND_API_KEY` | api | Resend の API キー（`MAIL_TRANSPORT=resend` のとき、空なら起動しない） | 不要 | Secret Manager `moonx-{env}-resend-api-key` |
| `MAIL_FROM` | api | 送信元 | `moonx <no-reply@localhost>` | `moonx <no-reply@{DOMAIN}>` |
| `MAIL_ALLOWLIST` | api | staging でだけ使う送信先の許可リスト（カンマ区切り。大文字小文字を区別しない）。staging では、ここに無い宛先にメールを送らない。空なら誰にも送らない（扱いは ADR-013）。local と production では読まない | 空 | staging だけ設定 |
| `AVATAR_BUCKET` | api | プロフィール写真のバケット（staging・production は空なら起動しない） | 空（local はディスク `./.data/avatars`。API が `/api/avatars/{name}` で返す。U9） | `{GCP_PROJECT_ID}-moonx-{env}-avatars` |
| `SENTRY_DSN` | api | Sentry（API。プロジェクト `moonx-api`） | 空 | Cloud Run の環境変数（Terraform の環境ごとの変数で入れる。DSN は秘密ではないので Secret Manager に置かない） |
| `WEB_SENTRY_DSN` | api | Sentry（Web。プロジェクト `moonx-web`）。API が Web の HTML の meta 要素 `moonx-sentry-dsn` で渡し、そのオリジンを CSP の `connect-src` に入れる（ADR-004・7.2）。http か https の URL でないとき、ホストに英数字・ハイフン・ドット以外の文字があるときは起動しない | 空（local の Web は Sentry に送らない） | Cloud Run の環境変数（`SENTRY_DSN` と同じく Terraform の環境ごとの変数で入れる） |
| `LOG_LEVEL` | api | `debug` / `info` / `warn` / `error`（それ以外の値では起動しない） | `debug` | `info` |

`NODE_ENV` は API のイメージで `production` にする（`apps/api/Dockerfile`。staging と production の Cloud Run はこれで動く）。イメージが動かす API のバンドルにも `process.env.NODE_ENV` を `production` と書き込む（`bun build` は指定しないと `development` と書き込む。Makefile の `API_BUNDLE`）。Elysia（Bun のサーバーの開発モードと、入力の検査のエラーの中身）・Better Auth・React（react-pdf が使う）が本番用の分岐に切り替わる。テストもその分岐を通るように、ビルドを返す e2e の API（ポート 3200。PWA の検査と `make first-paint`）を `NODE_ENV=production` で起動し、その分岐で 8章のエラーの形（入力の検査の 422 の `details`。Elysia の本番用のエラーの文は中身を省くが、API は `details` をスキーマから作り直す）・ログイン（2章「通信フロー」の Cookie）・P13 の PDF が docs のとおりに動くことを確かめる（`e2e/production.spec.ts`。10章）。Bun のサーバーの開発モードが変えるのは、ハンドラーが投げた失敗に Bun 自身が返すエラーのページで、API はどの失敗も Elysia のエラーの処理で 8.1 の形にして返すので、外から見える違いは無い（同じテストが、JSON として読めない本体の 400 と、ルートの無いパスの 404 が 8.1 の形で返ることを確かめる）。Better Auth の Cookie の `Secure` と `__Secure-` の前置きは `NODE_ENV` ではなく `APP_ENV`（staging・production）で決める（`advanced.useSecureCookies`）ので、`http://localhost` の e2e も、ほかの Cookie の決まりは本番と同じ分岐で動く。手元の開発サーバー（`make dev-api`）と e2e のもう1つの API（ポート 3100）は設定しない（`bun test` は `test` にする）。

API は値の前後の空白を除き、空の値（空白だけの値を含む）を未設定として扱う。local で未設定の `BETTER_AUTH_URL`・`TRUSTED_ORIGINS`・`MAIL_TRANSPORT`・`MAIL_FROM`・`LOG_LEVEL` には、上の表の「local の値」を使う。staging・production で未設定の `LOG_LEVEL` は `info` にする（ほかの4つは必須）。

`.env` はリポジトリの直下に1つ置く。`make setup` が `.env.example` をコピーする。直下の `.env` は Makefile が読み込んで各コマンドに渡し、Vite は `envDir` をリポジトリの直下にする。Web はビルドに環境ごとの値を持たない（環境名と Sentry の DSN は、API が返す HTML から読む。local の Vite の開発サーバーでは meta 要素が無いので、環境名は `local`、Sentry は使わない）。

e2e（`make test-e2e`）は、開発サーバーと別に API（ポート 3100）と Web（ポート 5273）を起動し、次の値を上書きする: `PORT=3100`、`BETTER_AUTH_URL=http://localhost:5273`、`TRUSTED_ORIGINS=http://localhost:5273`、`DATABASE_URL` は `DATABASE_URL_TEST` の値、`MAIL_TRANSPORT=console`、`LOG_LEVEL=info`（`e2e/playwright.config.ts` の `webServer`）。この API のログは `.data/e2e/api.log` に書き、テストは送ったメール（招待とパスワード再設定のリンク）をそこから読む。PWA の検査（10章）は、`make build-web` の結果を `WEB_DIST_DIR` で渡した API（ポート 3200。`NODE_ENV=production`、`BETTER_AUTH_URL`・`TRUSTED_ORIGINS` は `http://localhost:3200`、`WEB_SENTRY_DSN` は偽の `https://e2e@sentry.invalid/1`、`DATABASE_URL`・`MAIL_TRANSPORT`・`LOG_LEVEL` は 3100 の API と同じ。ログは `.data/e2e/api-pwa.log`）に対して行う。偽の DSN で、ビルドは staging・production と同じく Sentry を始める。`.invalid` の名前は引けない（RFC 6761）ので、テストが Playwright の `page.route` で受けないイベントはどこにも届かない。テストが `sw.js` を書き換えて新しい版を作るので、この API に渡すのはビルドを `.data/e2e/web` に写したもの。

**CI（GitHub Actions）のシークレットと変数**: 環境ごとに値が違うものは GitHub の環境（`staging` / `production` / `production-backup` / `staging-db-cleanup` / `production-db-cleanup`）に、環境をまたいで同じものはリポジトリに置く。

| 名前 | 置き場所 | 用途 |
|---|---|---|
| `GCP_WORKLOAD_IDENTITY_PROVIDER` / `GCP_DEPLOY_SERVICE_ACCOUNT`（変数） | リポジトリ | Workload Identity Federation で Google Cloud に入る（鍵を置かない。`main` で動くワークフローだけが入れる。ADR-027）。`build.yml` のイメージの push、各環境のデプロイとデプロイの記録の書き込み（ADR-016）、`db-backup.yml` のバックアップのバケットへの書き込みが使う |
| `SENTRY_AUTH_TOKEN`（シークレット） | リポジトリ | ソースマップのアップロード（Web と API。`make build-api-image` が上げる。04_deployment-procedure.md 2章） |
| `DATABASE_URL_DIRECT`（シークレット） | `staging` / `production`（マイグレーション）、`production-backup`（バックアップと KPI の集計。production の読み取り専用のロール `moonx_backup_ro` の接続文字列）、`staging-db-cleanup` / `production-db-cleanup`（期限の切れた行の削除。その環境のブランチのロール `moonx_cleanup` の接続文字列） | マイグレーション、バックアップ、KPI の集計（11章）、期限の切れた行の削除（ADR-032） |

### make ターゲット

| ターゲット | 内容 |
|---|---|
| `install` | 依存の取得だけ（`bun install --frozen-lockfile`）。CI が使う |
| `setup` | `install`、`env-file`、`db-up`、`db-migrate`、`db-seed`、`tokens`、Playwright のブラウザの取得、Git のフックの配線（`git config core.hooksPath .githooks`） |
| `env-file` | `.env` が無ければ `.env.example` をコピーし、`BETTER_AUTH_SECRET` が空なら乱数を入れる（すでにある `.env` のほかの値は変えない）。`setup` と CI（`ci.yml`・`build.yml`）が使う |
| `dev` | API と Web を同時に起動（`dev-api` と `dev-web`） |
| `dev-api` / `dev-web` | それぞれを単独で起動 |
| `build` | 全パッケージの型チェックとビルド |
| `build-web SHA=...` | Web をビルドする。環境ごとの値は入れないので、1回のビルドを両方の環境で使う。入れるのは Sentry の `release` に使う版（SHA。省くと `dev`）だけ。`build-api-image` が使う。ルートごとの分割を検査し、殻の画面（`_shell.html`）から `/login` のルートの分の読み込みを外す（7.3）。Sentry に上げるソースマップも作る（どのファイルもソースマップを指さない）。`assets/` のスクリプトには、Sentry がソースマップを中身で引き当てるための debug ID を入れる（`sentry-cli sourcemaps inject`。テストもこのスクリプトで動く） |
| `build-api-image SHA=...` | `build-web` の結果と API を1つの Docker イメージ（`apps/api/Dockerfile`。linux/amd64。手元のタグは `moonx-api:<SHA>`）にまとめ、Web と API のソースマップを Sentry の `moonx-web`・`moonx-api` に上げ（`release` = SHA。ソースマップはイメージに入れない）、イメージを `docker save` でファイル（`.data/api-image.tar`）に書く。API は1つのファイルにバンドルし（`make build` と同じ。debug ID を入れる）、バンドルに入れられない sharp（ネイティブのライブラリ）と react-pdf（中の pdfkit が標準の書体を実行時に自分のパッケージから読む）と React は、イメージに入れた API の本番の依存から読む。Google Cloud を使わない。`SENTRY_AUTH_TOKEN` が無ければイメージを作る前に止まる。`build.yml` のイメージのジョブ（Google Cloud のトークンを作れない）が `make test` の後に使う（04_deployment-procedure.md 2章） |
| `push-api-image SHA=...` | `build-api-image` が書いたファイルのイメージを読み込み（`docker load`）、Artifact Registry の名前（「環境と命名」）を付けて上げる（push の前に、Docker に Artifact Registry の認証を設定する。`gcloud auth configure-docker`）。その前に Artifact Registry の API（`gcloud auth print-access-token` のトークンを curl の見出しで渡す）にその SHA のタグを尋ね、無い（404）ときだけ上げる。タグがもうある（200）ときと、ほかの答えのときは、上書きせずに失敗する（SHA のイメージは1回だけ上げる。ADR-016）。`SHA` が完全な SHA でなければ、何も尋ねずに止まる。Docker・gcloud・curl だけを使い、Bun と依存のコードを動かさない。ソースマップは `build-api-image` が先に上げているので、ソースマップの無いイメージは上がらない。`build.yml` の push のジョブ（Google Cloud に入る）が使う |
| `test` | `test-domain`・`test-api`・`test-web` をまとめて実行 |
| `test-domain` / `test-api` / `test-web` | 単体・結合テスト。`test-domain` は `packages/domain`・`packages/schemas`・`packages/i18n`・`packages/ui-tokens`（生成スクリプトと検査のテスト）・`scripts/`（画面の検査・`db-check`・`promote`・`promote-check`・ワークフローとイメージの版の検査）、`test-api` は `apps/api` と `packages/db`（どちらも `DATABASE_URL_TEST` の DB を作り直し、マイグレーションを当てて使う）、`test-web` は `apps/web`・`packages/ui-web` |
| `test-e2e` | Playwright（Web。`DATABASE_URL_TEST` の DB で API と Web を起動して。DB は実行のたびに作り直してデモデータを入れる（`e2e/global-setup.ts`）。PWA の検査（`e2e/pwa.spec.ts`）と API の本番用の分岐の検査（`e2e/production.spec.ts`）は、先に `build-web SHA=dev` でビルドした Web を、`NODE_ENV=production` の API から返す形で起動する）。ブラウザ（Chromium）が無ければ先に取得する（CI でも動くように） |
| `coverage` | 10章のカバレッジの目標を測って比べる。`test-domain` と `test-api` を Bun のカバレッジを付けて動かし（lcov を `coverage/` に書く）、`apps/web` の Vitest を `--coverage` で動かし、`scripts/coverage-check.ts` で `packages/domain/src` と `apps/api/src` のファイルの行と関数を合計して目標と比べる（どのテストも読み込まないファイルがあれば失敗。テストが別のプロセスで動かす入口と再エクスポートだけのファイルは除く）。Web はファイルごとの下限を Vitest が比べる（`apps/web/vitest.config.ts`）。どれかが目標に届かなければ、届かない層と、どのテストも読み込まないファイルを出して失敗する。CI は動かさない |
| `first-paint` | 7.3「Web の最初の表示」を手元で見積もる（10章）。ブラウザ（Chromium）が無ければ先に取得し、`build-web SHA=dev` でビルドし、Playwright で `e2e/first-paint.spec.ts` を、`test-e2e` の PWA の検査と同じ形（ビルドを `WEB_DIST_DIR` で返すポート 3200 の API だけを起動する）で動かし、ページごとに LCP の中央値を出す。テスト用の DB を作り直してデモデータを入れるのは `test-e2e` と同じ。CPU を手元の機械の4分の1の速さにして測るので、結果は機械で変わる。CI は動かさない |
| `lint` / `format` / `typecheck` | Biome の検査・整形（`lint` は画面の検査スクリプト `scripts/check-screens.ts` と、GitHub Actions のワークフローの検査（本家の actionlint を、digest で固定した Docker のイメージで動かす。`concurrency` の `queue` を誤りとする文だけを外す。ADR-022）も動かす）、TypeScript の型チェック |
| `db-up` / `db-down` | ローカルの PostgreSQL（Docker Compose）の起動・停止 |
| `db-generate` | Drizzle のスキーマからマイグレーションを作る |
| `db-check BASE=...` | マイグレーションが足すだけになっているかを、`BASE` から `HEAD` までの差分で検査する。`packages/db/migrations/` の既にあるファイルと `meta/_journal.json` の既にある行を変えていない・消していないこと、足した行の `when` が整数で、`BASE` のどの行よりも大きく、足した行どうしでも増えていくこと（同じ値も失敗）、足した行の `tag` がほかの行と重ならず、`BASE` の後に足した同じ名前の `.sql` のファイルを指すことを確かめる。`BASE` の journal に `when` が整数でない行があれば、比べられないので失敗する。`BASE` に journal が無ければ（最初のマイグレーション）、`when` は `BASE` と比べず、足した行どうしで増えていくことを確かめる（ADR-009）。`ci.yml` が使う（`BASE` は `promote-check` と同じ） |
| `db-migrate` | マイグレーションを適用する（`DATABASE_URL_DIRECT` か `DATABASE_URL`）。`deploy.yml` は、`deploy-migrate` のコンテナ（Google Cloud のトークンに届かない）の中で、その SHA のこのターゲットを使う（04_deployment-procedure.md 2章） |
| `db-seed` / `db-reset` | 全テーブルの中身を消してデモデータを入れる（design-spec 8章。テンプレートは `data/templates/bcdx/` のファイルを AD10 と同じ取り込みの処理で入れて公開する。`APP_ENV=local` のときだけ動く。何度動かしても行の id は変わらない。6.5）/ DB を作り直してシードまで |
| `db-studio` | Drizzle Studio |
| `tokens` | `docs/06_design-tokens.json` から `packages/ui-tokens` を生成する（テーマと、PWA のアイコン・マニフェスト。ADR-018・ADR-031） |
| `openapi` | API の OpenAPI 仕様を `apps/api/openapi.json` に書き出す。API を変えたら作り直してコミットする。CI（`ci.yml`）が作り直して差分が無いことを確かめる（`tokens` と同じ扱い。04_deployment-procedure.md 2章） |
| `kpi ENV=...` | `packages/db/queries/kpi.sql`（件数だけを数え、回答の中身は読まない）を `DATABASE_URL_DIRECT` の DB に流し、件数の表を出す（CI では実行の要約に書く）。書き込まないので、読み取り専用の接続で足りる。`kpi.yml` が production の読み取り専用のロールの接続で使う（11章「KPI の数え方」）。接続のパスワードは psql の引数に出さない（コマンドの引数は、同じ機械のほかの利用者からも見える）: `DATABASE_URL_DIRECT` の `user:password@` からパスワードを外した URL を渡し、パスワードは libpq の環境変数 `PGPASSWORD` で渡す（パーセントエンコードを戻した値。`DATABASE_URL_DIRECT` がすでに環境変数にあるので、環境に出る範囲は変わらない）。`postgres://`・`postgresql://` の URL でない接続文字列（key=value の形）と、パスワードがほかの所に残る URL（`password` のパラメーターを持つ。名前をパーセントエンコードしたものも同じ。パスワードの `/`・`?`・`#`・`@` をエンコードしていないので `user:password@` が外れない）では止まる |
| `db-cleanup ENV=...` | 期限（5.4「セッション」）の切れた `sessions` の行と、最後のリクエストから1日を過ぎた `rate_limits` の行を、`DATABASE_URL_DIRECT` の DB のビュー `expired_sessions`・`stale_rate_limits`（6.3）から消し、消した件数を出す（psql が消す文を1つずつ出し、それぞれの後に `DELETE <件数>` を出す）。`ENV` は `staging` か `production` で、確かめるだけに使う（`kpi` と同じ）。`db-cleanup.yml` が、その環境のブランチのロール `moonx_cleanup`（2つのビューの行を消せるだけで、何も読めない。03_dev-setup.md 5.4 K）の接続で毎日使う（ADR-032）。接続のパスワードは psql の引数に出さない（`kpi` と同じ。URL の形でない接続文字列と、パスワードがほかの所に残る URL では止まる）。psql だけを使い、Bun と依存のコードを動かさない（`scripts/workflows.test.ts` が、`db-cleanup.yml` のジョブとこのターゲットのコマンドを確かめる） |
| `doc-lint` | ドキュメントと実体の食い違いを検査する（`scripts/doc-lint.sh --docs`: ドキュメントが参照する make ターゲットの実在・`docs/README.md` のリンク切れ・`docs/features/` の命名）。コミットの前の検査（`--staged`）は `.githooks/pre-commit` が動かす |
| `admin-create EMAIL=...` | 最初の運営者を作るための招待（ワークスペースなし、`grants_admin = true`）を発行し、リンクを表示する。同じメールあての有効な招待があれば、新しいリンクで作り直す。接続先は `DATABASE_URL`、リンクの基準は `BETTER_AUTH_URL`（staging / production では、この2つを上書きして手元から実行する。03_dev-setup.md） |
| `account-redelete IDS_FILE=...` | DB を過去の時点に戻した後に、その時点より後のアカウントの削除（5.4 U7）を当て直す（design-spec 6.16。手順は 05_operation-runbook.md 5章「戻した後にアカウントの削除を当て直す」）。`IDS_FILE` は1行に1つの id を書いたファイルで、id はアカウント（`users`）の id か、U7 がメールを消した招待（`invitations`）の id（空の行は飛ばし、大文字と小文字を区別せずに同じ id は1回にする）。UUID でない行があればその行の番号を、id が1つも無ければそのことを出し、DB に繋ぐ前に止まる。id ごとに1つのトランザクションで、次のどれかを行う。アカウントの id: 状態が `deleted` なら何も変えない。そうでなければ（`active`・`suspended`）、U7 と同じ処理をユーザーの lock から同じ順に行う。U7 と違うのは、`active` でないアカウントも消すことと、ほかにメンバーのいるワークスペースの最後の Owner でも止めず、そのワークスペースを Owner のいないまま残すこと。変更履歴の `client` は `unknown`（5.1「クライアントの種類」）。写真のファイルは消さない（戻した DB が指していた写真は、05 3.18 の手順で、どのアカウントも指していないファイルとして消す）。招待の id: メールが残っていれば、U7 が本人あての招待に書くのと同じく、メールを null にし `pending` を `revoked` にする（戻した時点より後に作って削除したアカウントは、戻した DB に行が無いので、本人あての招待を U7 と同じ処理では見つけられない）。ただし、削除済みでないアカウントが受諾した招待は変えない（戻した招待のリンクから、当て直す前に登録し直した人のもので、メールはそのアカウントのもの）。メールが無ければ何も変えない。どちらでもない id は何も変えない。接続先は `DATABASE_URL`（`admin-create` と同じく、staging / production では上書きして手元から実行する）。`postgres://`・`postgresql://` の URL でないとき、パスワードの `/`・`?`・`#`・`@` をエンコードしていないとき（ホストの後に `@` が残る）は、値を出さずに DB に繋ぐ前に止まる。最初に接続先のホストと DB の名前（資格情報は出さない）を出し、id ごとに結果（消し直した・Owner のいないまま残したワークスペースの id・削除済みで何も変えなかった・招待のメールを消し直した・招待のメールはもう無い・削除済みでないアカウントが受諾した招待なので変えなかった・どちらでもない）を1行で、最後に件数を出す。出すのは id だけで、メールと名前は出さない。途中の id で失敗したら、その id と、8.3 の失敗のログと同じ項目（エラーの名前とメッセージ。DB のエラーはメッセージを出さず、コードと制約の名前だけ。SQL とパラメーターは出さない）を出して止まる（それより前の id は済んでいて、同じファイルでもう一度動かしてよい） |
| `infra-plan ENV=...` / `infra-apply ENV=...` | Terraform の plan / apply（`ENV` は `shared` / `staging` / `production`） |
| `deploy-api ENV=... SHA=...` | Cloud Run に新しいリビジョンを出す（イメージに Web も入っているので、Web もこれで出る）。マイグレーションは含まない（`deploy.yml` は先に `deploy-migrate` を動かす。04_deployment-procedure.md 2章）。gcloud だけを使い、Bun と依存のコードを動かさない。戻すときは戻し先の古い版の `db-migrate` とこのターゲットが動くので、引数と、読む環境変数・シークレットの名前を変えるときは、戻せる版でも動くように段階を分ける（04_deployment-procedure.md 4.1）。マイグレーションをこのターゲットから外したのはどの環境にも出す前なので、戻せる版はどれもこの形 |
| `deploy-record ENV=... SHA=... WRITE=... KIND=...` | `make promote` が読むデプロイの記録（ADR-016）を、バケット `{GCP_PROJECT_ID}-moonx-deploys` に1つ書く。`KIND` は `migrating`（マイグレーション中）か `deployed`（出した）、`WRITE` は書き込み。書き込みと、それぞれの記録をいつ書くかは 04_deployment-procedure.md 2章「デプロイの記録」。`SHA` と `WRITE` は完全な SHA でなければ止まる（シェルには一重引用符で囲んだ1語で渡し、シェルは中にあるものを動かさずに確かめる）。記録は中身の無いオブジェクトで、名前が `{env}/{SHA}/{WRITE}/<日時>-{KIND}`（日時は UTC の秒まで。`2026-11-05T181703Z` の形）。`db-backup` と同じく Cloud Storage の JSON API に1回で上げ（`gcloud auth print-access-token` のトークン）、同じ名前のオブジェクトがあれば上げずに失敗する（`ifGenerationMatch=0`）。書き込むアカウントは作成しかできない。記録は消さず（05_operation-runbook.md 3.17 の手順で、`deploy.yml` が書いたものでないと確かめた記録を消すときを除く）、`make promote` はこれまでに書かれたすべての名前を読むので、名前の形を変えるときは古い形も読めるようにする。上げた後に、書いた記録の名前を1行で出す（`Recorded <名前>`。`deploy.yml` の実行のログで、どの記録をどの実行が書いたかを確かめるため。05 3.17）。gcloud・curl だけを使い、Bun と依存のコードを動かさない |
| `deploy-migrate SOURCE=... SHA=...` | `deploy.yml` のデプロイのジョブ（Google Cloud のトークンを作れる）で、その SHA の `make install` と `make db-migrate` を、トークンに届かない Docker のコンテナで動かす（04_deployment-procedure.md 2章「マイグレーションのコンテナ」）。`SOURCE` はその SHA を含む Git のチェックアウト。コンテナに渡すのは、その SHA のコミットのファイル（`git archive` を標準入力から。作業ツリーのほかのファイルと変更は入らない）と、環境変数 `DATABASE_URL_DIRECT`（名前だけを `docker run --env` に渡し、値は引数に出さない）だけ。ボリューム・ほかの環境変数・ネットワークの設定は渡さない。イメージは、その SHA の `apps/api/Dockerfile` の最初の `FROM` のイメージ（その SHA の Bun。`oven/bun:<版>-slim@sha256:<digest>` の形でなければ止まる。`scripts/image-versions.test.ts` が `packageManager` と同じ版であることを確かめる）で、戻すときも戻し先の版の Bun と依存で動く。戻せる版の Dockerfile は、どれもこの形の `FROM` で始める。イメージに make が無いので、コンテナの中で apt から入れてから動かす。`DATABASE_URL_DIRECT` は apt と `make install` には渡さず、`make db-migrate` だけに渡す。`SHA` が完全な SHA でない・`DATABASE_URL_DIRECT` が空のときは、Docker を動かさずに止まる。ランナーの上では Git・awk・Docker だけを使い、Bun と依存のコードを動かさない |
| `promote ENV=... [SHA=...]` | 昇格の PR（戻すときも同じ。ADR-016）を手元から作る。まず `git fetch origin` し、作業ツリーに変更（追跡していないファイルを含む）が無く、今のブランチが `main` で、`main` が `origin/main` と同じことを確かめる。`SHA` は短い形でもよく、完全な SHA に直して使う。省くと、staging は `deploy/` 以外を変えた `main` の最新のコミット、production は今の `deploy/staging/version`。省いた SHA が、今の版より古い（戻すことになる）か、その環境で前に戻した版（その環境の履歴にあって、今の版より新しい）なら、止めて `SHA` の指定を求める。確かめること: SHA が今の版と違う。その SHA のイメージが Artifact Registry にある（gcloud。イメージを上げるのは `build.yml` の push のジョブだけで、テストが通った後に上げるので、`build.yml` が成功したこともこれで確かめる。ADR-016）。production なら、その SHA を `deploy/staging/version` に書いたいちばん新しいコミットに、出した記録がある（下のデプロイの記録）。そのあとブランチ `promote/{env}-<SHA の先頭7文字>` を作り（同じ名前のブランチが手元か origin に残っていれば、それを使う PR が開いているときは止め、そうでなければ消してから作る）、`deploy/{env}/version` を書いて（無ければ作る）コミットし、`promote-check BASE=origin/main` が通ったら push して PR を開く（gh）。件名は 03_dev-setup.md 9章「コミットメッセージ」の形（進めるときは promote、戻すときは roll back）。本文には、今の版と出す版の SHA・コミットの一覧・マイグレーションの一覧・戻し方（今の版の SHA で `promote` を動かす）を入れる。デプロイの記録: `deploy.yml` が `deploy-record` で書いた記録（ADR-016）を、人の gcloud で読む（`gcloud storage objects list`。環境ごとに1回）。記録は、書き込みごとの「マイグレーション中」（`migrating`）と「出した」（`deployed`）（04_deployment-procedure.md 2章「デプロイの記録」）。gcloud が読めないとき、`deploy-record` の名前の形でないもの・ほかの環境のもの・その環境の `deploy/{env}/version` を `origin/main` で書いていないコミットのもの・そのコミットが書いたのと違う SHA のものがあるときは止まる（どの書き込みのものか分からない記録は、マイグレーションが当たった印かもしれないため）。一覧の範囲は、いちばん先まで出した版（04_deployment-procedure.md 4.1）で決める。出す版がそれより新しいときは、コミットは今の版から出す版まで、マイグレーションはいちばん先まで出した版より後のもの（この昇格で新しく当たるもの）。古いときは、どちらも出す版から、いちばん先まで出した版まで（DB に当たっていて出す版に無いもの）とし、出す版が直前の版（同 4.1）かどうかも書く。いちばん先まで出した版が無ければ「なし」と書き、マイグレーションの一覧は出す版にあるすべてとする。マイグレーションが当たったかもしれない版（同 4.1）があり、出す版がそれより古いときは、どちらの一覧の終わりもその版にし（出す版がいちばん先まで出した版より古くなくても、出す版からその版までのマイグレーションを出し、04 5.1 の 3 を確かめるよう書く）、その版のマイグレーションは始まったが当たったか分からないこと（マイグレーション中の記録があり、出した記録が無い）を本文の先頭に書く（出す版がその版より新しいときも、この昇格で当たる一覧にその版のマイグレーションが入るので書く）。このときマイグレーションの一覧は、いちばん先まで出した版までのもの（出した記録があるので当たっている）と、その次からその版までのもの（当たったか分からない）を別の一覧に分ける（出す版がいちばん先まで出した版より新しければ、後者は「当たっていなければこの昇格で当たるもの」、その版より新しい分は「この昇格で新しく当たるもの」）。今の版の書き込みに出した記録が無い（マイグレーション中の記録だけがある・どちらの記録も無い）なら、本文の先頭にそう書き、Cloud Run で動いている版の SHA も出す（gcloud。読めなければ、読めなかったことを書く）。このとき、Cloud Run がすべてのトラフィックを1つの版に流していれば、コミットの一覧と戻し方は今の版ではなくその版から出す（流し先が分かれている・読めないときは、今の版から出したことを書く）。最初の昇格（今の版が無い）では、今の版は「なし」とし、コミットの一覧は省き、マイグレーションはすべて出す（その環境の記録は読まない）（04_deployment-procedure.md 4.2・5.1） |
| `promote-check BASE=...` | `BASE` から `HEAD` までの差分のうち `deploy/` を検査する。`deploy/` を変えていなければ何もしない。変えていれば、次をすべて満たさないと失敗する: 変えたファイルは `deploy/staging/version` か `deploy/production/version` のどちらか1つだけで、ほかのファイルを一緒に変えていない（消してもいない）。中身は完全な SHA が1行で、`BASE` の時点の `main` にあるコミット。その SHA が `BASE` の時点のその環境の版と違う（最後の改行だけを変えたものなど、SHA の変わらない変更は、`deploy.yml` がもう一度デプロイし、`make promote` が書き込みとして数えない記録を残すため）。その SHA が `BASE` の時点のその環境の版より古い（戻す）なら、その環境の `deploy/{env}/version` に `BASE` までに書かれたことがある（`BASE` にその環境のファイルが無ければ、この条件は無い）。production なら、`deploy/staging/version` に `BASE` までに書かれたことがある。`ci.yml`（`BASE` は、PR を検査するマージのコミットの1つ目の親）・`deploy.yml`（`BASE` は push の前のコミット）・`promote` が使う（04_deployment-procedure.md 2章）。Bun と Node の組み込みの機能だけを使うので、`make install` の前（`ci.yml`）と、依存を入れないジョブ（`deploy.yml` の検査のジョブ）で動く。`bun --no-install` で動かし、読み込めないものがあれば Bun に取ってこさせずに止まる |
| `db-backup ENV=...` | `pg_dump -Fc` を取り、`gs://{GCP_PROJECT_ID}-moonx-backups/{env}/<日時>.dump`（日時は UTC の秒まで。`2026-11-05T181703Z` の形）に上げる（バケットは30日で自動削除。定期実行の GitHub Actions が使う。05_operation-runbook.md）。ダンプはいったんファイルに書き、取れたときだけ、Cloud Storage の JSON API に1回で上げる（`gcloud auth print-access-token` のトークン）。同じ名前のオブジェクトがあれば上げない（`ifGenerationMatch=0`。書き込むアカウントは作成しかできない。ADR-028）。`gcloud storage cp` は上げる前に宛先のオブジェクトを読むので、読む権限を持たないサービスアカウント（ADR-028）では使えない。接続のパスワードは pg_dump の引数に出さない（`kpi` と同じ） |

Google Cloud を使うターゲット（`push-api-image`・`deploy-api`・`deploy-record`・`infra-plan`・`infra-apply`・`db-backup`・`promote`）は、プロジェクトを `gcloud config` のプロジェクトから取る（`GCP_PROJECT_ID=...` で上書きできる）。空なら動かずに止まる。Terraform のプロジェクト ID は各 `envs` の変数に書き（03_dev-setup.md 5.4）、make はこの値を tfstate のバケットの名前（`{GCP_PROJECT_ID}-tfstate`）にだけ使う（backend は変数を読めないため）。

---

## 3. 技術選定と判断理由（ADR）

技術スタックは Phase 3 でユーザーと決めた（2026-10-01）。ユーザーが指定・選択したものは、見出しと下の表に「（ユーザー指定）」と書く。

各 ADR は「状態・日付 / 決定 / 理由 / 捨てた案 / トレードオフ」の欄で書く。状態は「採用」「廃止」「保留」。保留は、決めた内容を今の範囲では使わず、のちの feature で使うもの。保留の ADR は、保つ前提（のちの feature でもそのまま使う決定）と、feature で設計し直すものを分けて書く。決定を変えたときは、状態・日付に変えた日と前の決定を書く。比べた候補の記録が無いものは「比較の記録なし」と書き、後から理由を作らない。

| # | 領域 | 決定 |
|---|---|---|
| ADR-001 | クライアントの構成（ユーザー指定） | Web と共有パッケージは採用、ネイティブの部分は**保留**（PRD 6章）。今の範囲は Web だけ。計算・入力チェック・型・文言・トークンは共有パッケージに置き、Web と API が使う。のちのネイティブアプリは Web と別のコードで作り、同じパッケージを使う |
| ADR-002 | Web（ユーザー指定） | **TanStack Start**（SPA モード）＋ TanStack Form |
| ADR-003 | スマホ（ユーザー指定） | **保留**（PRD 6章）。Expo（React Native）＋ Expo Router で作ることは保つ。配り方などの詳細は feature で設計する |
| ADR-004 | Web の配信 | **`/*` は静的ファイル、`/api/*` は API** の形に固定し、API と同じ Cloud Run のサービスから配る。独自ドメインは Cloud Run のドメインマッピング |
| ADR-005 | API（ユーザー指定） | **ElysiaJS**（Bun） |
| ADR-006 | 通信方式（ユーザー指定） | **REST**。クライアントは **Eden Treaty**、仕様書は OpenAPI。常時接続は使わない |
| ADR-007 | API の実行環境（ユーザー指定） | **Cloud Run**（asia-southeast1、0〜3台） |
| ADR-008 | DB（ユーザー指定） | **Neon の PostgreSQL** を、Neon 独自の機能を使わない標準の PostgreSQL として使う |
| ADR-009 | ORM・入力チェック | **Drizzle ORM**（postgres.js。0.45 系に固定し、マイグレーションは足すだけ。`make db-check`）＋ **Zod v4** |
| ADR-010 | 認証（ユーザー指定） | **Better Auth**（メール＋パスワード、**Google ログイン**）。招待制はサーバーで強制する |
| ADR-011 | キャッシュ | サーバー側のキャッシュは置かない。クライアントは **TanStack Query** |
| ADR-012 | Pitch Deck の PDF | API サーバーで **react-pdf** を使って作る |
| ADR-013 | メール・ドメイン | **Resend** ＋ 既存の `dwnfrc.app` のサブドメイン（DNS は Vercel） |
| ADR-014 | 期限の通知 | 期限の通知と、それを作る定期実行（Cloud Scheduler・`/internal/cron`）を持たない（2026-10-03 のユーザーの決定） |
| ADR-015 | IaC（ユーザー指定） | **Terraform**（Google Cloud の資源とドメインマッピング）。DNS のレコードは Vercel で手で入れる。コンソールで管理するものは2章「インフラ管理」 |
| ADR-016 | 環境とリリース（ユーザー指定） | **staging ＋ production**。`deploy/{env}/version` による昇格（戻すときも戻し先の SHA を書く）。Web と API を1つのイメージにし、同じイメージを両方の環境に出す |
| ADR-017 | モノレポ | **Bun workspaces** ＋ Makefile |
| ADR-018 | デザインシステムとトークン（ユーザー指定） | **Adobe Spectrum の仕組み**を取り入れ、見た目は月相（design-spec 4.4）。06_design-tokens.json から Web（vanilla-extract）・PDF のテーマと PWA のアイコンを生成する。アイコンは Lucide |
| ADR-019 | 同時編集 | 項目単位の楽観ロック（`lock_version`）。衝突は 409 で返し、利用者に選ばせる |
| ADR-020 | 変更履歴の記録 | アプリのコードで、本体の更新と同じトランザクションの中で `change_history` に書く。同じ人が続けて手で直した変更は1行にまとめる |
| ADR-021 | 保存できなかった入力の再送 | ページを開いている間だけ、メモリに持った最新の値を再送する。端末には残さない。オフラインのときは入力を止める |
| ADR-022 | テスト・リント | Bun test・Vitest・Playwright・axe・Biome |
| ADR-023 | 監視・ログ | Sentry ＋ Cloud Logging（構造化 JSON・リクエスト ID）＋ Cloud Monitoring の稼働時間チェック |
| ADR-024 | 画像の保存 | プロフィール写真は Cloud Storage |
| ADR-025 | 部品の作り方（ユーザー指定） | **Tailwind を使わない**。Web は振る舞いを **React Aria Components**、見た目を **vanilla-extract** で部品の中にだけ書き、画面にはスタイルを書かない。スマホの部品は**保留**（ネイティブは PRD 6章のとおり、Web のデザインが固まったあとの feature） |
| ADR-026 | i18n | **i18next**（英語だけで始め、多言語にできる作り）。書式は en-PH |
| ADR-027 | CI/CD とシークレット | **GitHub Actions** ＋ Workload Identity Federation（`main` で動くワークフローだけ）。シークレットは Secret Manager と GitHub（環境・リポジトリ）に置く |
| ADR-028 | DB のバックアップ | 毎日 **`pg_dump`** を Cloud Storage に30日残す |
| ADR-029 | API の回数制限 | Better Auth の設定 ＋ API の入口のプラグイン（同じ `rate_limits` テーブル）の2段 |
| ADR-030 | 言語（ユーザー指定） | **TypeScript**（アプリ・パッケージ・スクリプトのすべて） |
| ADR-031 | PWA | Web を **PWA** にする。Service Worker がキャッシュするのは画面の外側だけで、`/api/*` はキャッシュしない |
| ADR-032 | 期限の切れたセッションと古い回数制限の行 | 毎日の定期実行の GitHub Actions が、2つのビューの行を消せるだけのロールで消す（2026-11-18。期限の切れたセッションを消すことはユーザーの決定。2026-11-28 に回数制限の行を足した） |

### ADR-001: Web とスマホを別々に作り、ロジックを共有する（ユーザー指定）

**状態・日付:** 採用（Web と共有パッケージの部分）。ネイティブの部分は保留（2026-10-11。ネイティブは PRD 6章のとおり、Web のデザインが固まったあとの feature で作る。ユーザーの決定）。前の決定（2026-10-01。2026-10-03 にスマホの E2E を Maestro にする決定を足した）は、最初の範囲で Web とスマホのネイティブアプリを別々のコードで作る、だった。

**決定:** 今の範囲は Web（`apps/web`）だけ。計算と判定（`domain`）、API の入出力とフォームの入力チェック（`schemas`）、API の型（Eden Treaty が `apps/api` の型を読む）、文言と書式（`i18n`）、デザイントークン（`ui-tokens`）は `packages/` に置き、Web と API が使う。スマホからは Web を PWA として使う（ADR-031）。のちのネイティブアプリのために、次の前提を保つ: Web と別のコードで作る、同じパッケージと同じ API（`/api/v1`）を使う、画面のパスを Web と同じにする（4章）、部品は Web と同じ名前と props にする（ADR-025）。ネイティブの詳細（前の決定）は、タグ `prototype-2026-10-11` の `docs/02-01_system-design-doc.md` の ADR-001・ADR-003・ADR-025 にある。

**理由:** ユーザーが「Web とスマホを別々に作る」を選んだ（2026-10-01）。その後、Web のデザインを固めてからネイティブを作ると決めた（2026-10-11）。ロジックを1か所に置けば、あとからネイティブを足しても計算と判定の結果が食い違わない。

**捨てた案:** Expo で Web も出す（Web の表やワークシートが作りにくい）、Web を Capacitor で包む（Apple の審査で「Web を包んだだけ」と判断される危険）。

**トレードオフ:** ネイティブを足すときに、画面をもう一度作る。それまでのスマホでの使い勝手は PWA の範囲に限られる（ADR-031）。

### ADR-002: Web は TanStack Start の SPA モード（ユーザー指定）

**状態・日付:** 採用（2026-10-01）

**決定:** `apps/web` は TanStack Start（React・TanStack Router・Vite）を **SPA モード**で使い、静的ファイルとして出力する。ランディング（1）と、プライバシーポリシー・サポート（29・30）だけはビルド時に HTML を作る（プリレンダー）。データはすべて API（Eden Treaty ＋ TanStack Query）から取る。TanStack Start のサーバー関数・サーバー描画は使わない。フォームは TanStack Form（Zod のスキーマをそのまま使う）。画面の部品は `packages/ui-web`（ADR-025）だけを使う。

**理由:** ユーザーが Next.js 以外として TanStack Start を選んだ。ログイン後の画面がほぼすべてで、検索エンジン向けのサーバー描画は要らない。データの取得口を Elysia の API 1つにまとめれば、のちのネイティブアプリも同じ API を使える。ルートの型安全（パスと検索パラメータ）が、画面数の多いアプリで効く。TanStack Form は Zod のスキーマ（Standard Schema）をそのまま検査に使え、React Native でも同じ書き方で動く。TanStack Query はキャッシュと再取得・楽観的更新をまとめて扱える（ADR-011。保存の再送は ADR-021 の仕組みで行い、TanStack Query の一時停止した変更の再開には頼らない）。

**捨てた案:** Next.js（ユーザーが候補から外した。比べた理由の記録なし）、フォームの React Hook Form（利用者が多いが、型の推論と Standard Schema の扱いで TanStack Form の方がそろえやすい）。

**トレードオフ:** TanStack Start は比較的新しく、情報が Next.js より少ない。サーバー描画を使わないので最初の表示は JS の読み込み待ちになる（ランディングはプリレンダーで補う）。将来サーバー描画が要るようになったら、TanStack Start のまま SSR モードに切り替えられる（そのときは同じ Cloud Run のサービスで描く。ADR-004 の「`/api/*` は API」の形は変わらない）。

### ADR-003: スマホのネイティブアプリは Expo（ユーザー指定）

**状態・日付:** 保留（2026-10-11。ネイティブは PRD 6章のとおり Web のデザインが固まったあとの feature で作る。Expo で作ることと配り方は保つ。ユーザーの決定）。前の決定（2026-10-01。2026-10-03 に配り方を変えた）は、最初の範囲で Expo（React Native）＋ Expo Router のアプリを作り、身内の間はストアに公開せず、Android は EAS の内部配布、iOS は TestFlight で配る、だった。

**決定:** ネイティブアプリは PRD 6章のとおり、Web のデザインが固まったあとの feature で作る。保つ前提: Expo（React Native）＋ Expo Router で作る（ユーザー指定）。配り方・開発中の確かめ方・Apple Developer Program の登録の時期・アプリの ID の案は PRD 6章にある。feature で設計し直すもの: 開発ビルド・EAS の設定・Universal Links・Apple の審査基準 4.8 の扱いなどの詳細。前の設計は、タグ `prototype-2026-10-11` の `docs/02-01_system-design-doc.md` の ADR-003 にあり、feature の設計で読み直して決める。

**理由:** ユーザーが「ネイティブアプリ」「iOS と Android の両方」を選び、Expo を指定した（2026-10-01）。Web のデザインの改修が固まってから、その内容でネイティブを作ると決めた（2026-10-11）。

**捨てた案:** 比較の記録なし（ユーザー指定。Web を包む案は ADR-001）。

**トレードオフ:** ネイティブができるまで、スマホでは PWA で使う。iPhone ではホーム画面に追加した Web と Safari でログインが別になる（ADR-031）。

### ADR-004: Web は「静的ファイル＋/api」の形で、API と同じ Cloud Run のサービスから配る

**状態・日付:** 採用（2026-10-03 に置き換えた。ユーザーの決定。ドキュメントへの反映は 2026-10-11。2026-10-29 にテキストの圧縮を足した。Cloud Run が圧縮せず、初回の表示で約 2.9 MB をそのまま送っていたため。実装のエージェントの判断）。前の決定（2026-10-01）は、Cloudflare の Worker の静的アセットで Web を配り、`/api/*` を Cloud Run へ転送し、Cloud Run を共有シークレットで守る、だった。

**決定:**

- 配信の形は「`/*` は静的ファイル、`/api/*` は API」に固定する（前と同じ）。
- 置き場所は API と同じ Cloud Run のサービス `moonx-api-{env}`。イメージに Web のビルドの出力を入れ（ADR-016）、API が `WEB_DIST_DIR` のファイルを返す。返し方: `/` はビルド時に作るランディング（`index.html`。ADR-002）、`/privacy`・`/support` はビルド時に作る HTML、ビルドの出力にあるファイルはそのまま、それ以外の GET の画面のパス（`/api/` で始まらず、ファイルの置き場所でもないもの）は SPA の殻の `_shell.html`（200）。ファイルの置き場所は、ビルドがファイルを置く所（`/assets/`・`/icons/` の下と、トップの階層の拡張子の付いた名前。`/sw.js` など）で、そこで見つからないファイルは 404（本文は API の 404 と同じ 8.1 の形の `NOT_FOUND`、キャッシュの見出しは API の応答と同じ `no-store`）。それより下の階層の拡張子では見分けない（画面のパスの下の階層にはテンプレートが自由に決めるセクションのキーが入り、`.` を含みうるため。5.13）。`WEB_DIST_DIR` の無い local では静的ファイルを返さない（Web は Vite の開発サーバーが返し、`/api` を API へ転送する）。
- キャッシュの見出し: ファイル名にハッシュの付いたアセットは `Cache-Control: public, max-age=31536000, immutable`。HTML・マニフェスト・Service Worker のファイルは `no-cache`（ADR-031）。アイコンなどハッシュの無いファイルは `public, max-age=86400`。API の応答は `no-store`（ADR-011）。
- 圧縮: Cloud Run は応答を圧縮しないので、API が圧縮する。テキストのファイル（HTML・JS・CSS・マニフェスト・SVG・テキスト）には `Vary: Accept-Encoding` を付け、`Accept-Encoding` の Brotli と gzip のうち重み（`q`）の大きい方で返す（同じなら Brotli。`q=0` と、`*;q=0` で外れたものは受け入れないとみなす）。どちらも受け入れないとき、圧縮しても小さくならないときは、そのまま返す。画像とフォントは圧縮済みなので、そのまま返し `Vary` も付けない。各ファイルは、プロセスで最初に求められたときに圧縮して持っておく。HTML 以外のファイルは、ディスクのファイルが変わったら（更新時刻か大きさ）圧縮し直す（HTML は起動のときに読んだものを返す）。API の応答は圧縮しない（7.3 の目安は小さい応答で届いていて、利用者のデータと入力を含む応答の圧縮は BREACH のような攻撃の手がかりになりうる）。
- 環境ごとに違う値はイメージに焼き込まない（staging で確かめたイメージをそのまま production に出すため。ADR-016）。API は起動のときに HTML のファイルを読み、`<head>` に `<meta name="moonx-app-env" content="{APP_ENV}">` と `<meta name="moonx-sentry-dsn" content="{WEB_SENTRY_DSN}">` を入れて返す。Web はこの2つを読んで環境名と Sentry を決める。インラインのスクリプトを使わないので、CSP の `script-src 'self'` を保てる（7.2）。TanStack Start がプリレンダーした HTML に書くスクリプト（スクロールの復元とルーターの起動）は、`build-web` が `assets/` の下のファイル（ハッシュ付きの名前）に移し、同じ位置の `<script src>` で読ませる。Web のビルドの Zod は、パーサーを `new Function` で作れるかを試さない設定（`jitless`）で動かす（試すと CSP が拒んで違反を報告する。拒まれても解析の結果は同じ。API は CSP の外なので作る）。
- セキュリティヘッダー（CSP・HSTS など）は API が付ける（7.2）。
- 独自ドメインは Cloud Run のドメインマッピングで付ける（production は `{DOMAIN}`、staging は `stg.{DOMAIN}`）。DNS は Vercel にあり、CNAME（`ghs.googlehosted.com`）を手で入れる（2章「インフラ管理」）。ドメインマッピングを作る Google のアカウントは、Search Console で `dwnfrc.app` の所有を確認しておく。
- Cloud Run は IAM の認証をかけない（誰でも呼べる設定）。Cloud Run の起動元の IAM チェックを無効にする（Terraform の `invoker_iam_disabled`）。`allUsers` に `roles/run.invoker` を付ける方法は使わない（`{GCP_PROJECT_ID}` が属する組織のポリシーが、組織の外のアカウントにロールを付けることを禁じている。2章「インフラ管理」）。前段のプロキシが無いので、共有シークレットは持たない。

**理由:** ユーザーが、管理するサービスを増やすほどの利点が無いとして、クラウドを Google Cloud にまとめると決めた（2026-10-03）。Web と API が同じオリジンになるので、ログインの Cookie が第三者 Cookie にならず、Safari でも動き、CORS も要らない（前と同じ）。配信の形を「静的ファイル＋`/api`」に限っているので、あとでロードバランサや別の配信先に移っても、アプリのコードは変わらない。

**捨てた案:**

- Cloudflare Workers（前の決定）: `dwnfrc.app` の DNS が Vercel にあるままでは、Worker に独自ドメインを付けられない。
- Cloudflare Pages: Vercel の DNS に CNAME を足せば付けられるが、管理するサービスが1つ増える。
- Firebase Hosting: Cloud Run へ転送するときに `__session` という名前以外の Cookie を落とすため、Better Auth のセッションと Google ログインの状態の Cookie が届かず使えない（2026-10-01 に分かった）。
- Google Cloud のロードバランサ＋Cloud CDN: 月 $18（約 ¥2,700）程度かかり、予算（月 ¥750・¥1,500 のアラート。11章）を超える。

**トレードオフ:**

- Cloud Run のドメインマッピングは Preview の機能で、Google は遅延の問題から本番向けではないとしている。ユーザーはこれを承知で選んだ。問題が出たら、外部アプリケーション ロードバランサ（サーバーレス NEG）に乗り換える。配信の形は同じなので、アプリのコードは変わらない。
- Cloud Run が0台のときは、最初の画面の表示も API の起動を待つ（数秒。7.3）。最小の台数は ADR-007 のまま（0台）で、遅く感じたら ADR-007 の手順で1台にする。
- CDN を通さないので、静的ファイルも asia-southeast1 から返る（利用者はフィリピンにいるので遅れは小さい）。静的ファイルのリクエストも Cloud Run の無料枠に数えられる。2回目からはブラウザと Service Worker のキャッシュから出る（ADR-031）。
- 圧縮はリクエストの中で同期で行うので、新しいインスタンスで各ファイルが最初に求められたときだけ、その分（いちばん大きいチャンクで手元で約 25 ms）応答が遅れ、その間ほかのリクエストも待つ。ビルドの時に圧縮したファイルを作る案（`build-web` に手順とスクリプトが増え、Brotli の最高の品質でも1割ほどしか小さくならない）と、起動の時にすべて圧縮する案（0台からの起動が延びる。7.3）は採らなかった。
- Cloud Run の URL（`*.run.app`）も公開のまま残る。ドメインの外から呼ばれても、認証・認可・回数制限は同じにかかり、ログインの Cookie は `{DOMAIN}` にしか送られない。

### ADR-005: API は ElysiaJS（Bun）（ユーザー指定）

**状態・日付:** 採用（2026-10-01）

**決定:** `apps/api` は ElysiaJS を Bun で動かす。ルートはドメイン（ワークスペース・アイデア・検証・プランなど）ごとのプラグインに分け、認証と権限の確認はプラグインの `derive` / `beforeHandle` でまとめて行う。各ルートは、誰が呼べるかをルートのオプション（`open` / `signedIn` / `operator` / `scoped` / `located`）で宣言し、宣言の無いルートがあれば API は起動しない（7.1 の表は表駆動の結合テストで確かめる）。入出力のスキーマは Zod v4（Standard Schema として Elysia に渡す）。Better Auth はハンドラーを `/api/auth/*` にマウントする。

**理由:** ユーザーが ElysiaJS を指定し、「Elysia の仕組み」（Eden Treaty の型共有）を使いたいとした。Bun で速く起動するので、Cloud Run の0台からの立ち上がりが短い。

**捨てた案:** 比較の記録なし（ユーザー指定。Express・Hono は下のトレードオフで利用者の数を比べただけ）。

**トレードオフ:** Bun 前提なので、Node.js 前提のライブラリで動かないものがまれにある（導入時に確かめる）。Express や Hono より利用者が少なく、情報も少ない。Zod を Standard Schema で使う機能は新しいため、OpenAPI の出力に問題があれば、API の境界だけ Elysia の `t`（TypeBox）に切り替える（共有の Zod スキーマとは変換で合わせる）。

### ADR-006: 通信は REST、クライアントは Eden Treaty（ユーザー指定）

**状態・日付:** 採用（2026-10-01。2026-10-15 に、仕様書を読む画面を API が返す Swagger UI にした）

**決定:** API は `/api/v1` の下の REST（JSON、項目名は camelCase）。Web は Eden Treaty（`treaty<App>()`）で型付きで呼ぶ（のちのネイティブアプリも同じ）。仕様書は `@elysiajs/openapi` で作り、staging だけ `/api/docs` で読める（production は出さない）。読む画面は、API が返す Swagger UI（`swagger-ui-dist` のファイル）と、それを始めるスクリプトのファイルにする。`@elysiajs/openapi` が用意する画面は CDN のスクリプトとインラインのスクリプトを使い、7.2 の CSP（`script-src 'self'`）で動かないため使わない。`make openapi` は、staging が `/api/docs/json` で返すのと同じ文書を `apps/api/openapi.json` に書き出す。常時接続（WebSocket・SSE）は使わず、通知の未読数は取りに行く（2章 通信フロー 6）。

**理由:** Web と、のちのネイティブアプリが同じ API を使うので、言語に依存しない REST にし、型は Eden で共有する。ユーザーが Elysia の仕組み（Eden）を使いたいとした。

**捨てた案:** 常時接続（WebSocket・SSE。共同編集の即時反映は Non-Goal なので、運用コストに見合わない）。REST 以外の方式は比較の記録なし（ユーザー指定）。

**トレードオフ:** Eden の型は `apps/api` の `App` 型に依存するため、API の変更でクライアントの型エラーがすぐ出る（利点でもある）。Web は最新の版を読み込むが、Service Worker の更新を待っている間（ADR-031）と、のちのネイティブアプリの古い版が残る間は、API の互換性を壊せない。壊す変更は `/api/v2` を作るか、項目の追加だけにする（受け取る側は知らない項目を無視する）。

### ADR-007: API は Cloud Run（asia-southeast1）（ユーザー指定）

**状態・日付:** 採用（2026-10-01）

**決定:** API のコンテナ（`oven/bun` の公式イメージがベース）を Cloud Run で動かす。リージョンは asia-southeast1（シンガポール。利用者のいるフィリピンと Neon に近い）。最小0台・最大3台、1 vCPU・1 GiB（PDF の作成に余裕を持たせる）、同時リクエスト 40、タイムアウト 60秒、CPU はリクエストの間だけ割り当てる。イメージは Artifact Registry（最新の30個と、90日以内のものを残し、それより古いものを自動で消す）。

**理由:** ユーザーが Cloud Run を選んだ。コンテナなので Bun と PDF のライブラリが制約なく動き、無料枠（月200万リクエスト、CPU 18万秒）に試運転は十分収まる。

**捨てた案:** 比較の記録なし（ユーザー指定）。

**トレードオフ:** 0台から起動するときに数秒待つ（コールドスタート）。最初の利用者が遅く感じたら、Terraform の `min_instance_count` を1にする（常に1台。月数ドルかかるので、予算と相談して決める。時間帯での自動の切り替えは作らない）。Secret Manager は無料枠（有効な版6つ）を超えるため、月 $1 程度かかる。ロールバック（戻し先の SHA の昇格の PR。ADR-016）で戻せるのは、イメージが残っている範囲（最新の30個か90日以内）まで。

### ADR-008: DB は Neon。ただし標準の PostgreSQL として使う（ユーザー指定）

**状態・日付:** 採用（2026-10-01）

**決定:** Neon（PostgreSQL 17、リージョン AWS ap-southeast-1）の無料プランを使う。プロジェクト `moonx` の中に `production` と `staging` のブランチを作る。local は Docker Compose の PostgreSQL 17（`make db-up`）で、テストは同じサーバーの別の DB（`DATABASE_URL_TEST`）を作り直して使う。**Neon 独自の機能は使わない**（専用のサーバーレスドライバ、Data API、Neon Auth）。接続は標準の PostgreSQL プロトコル（postgres.js）で、API は Neon のプール接続（PgBouncer。`prepare: false`）を使い、マイグレーションはプールを通さない接続を使う。

**理由:** 無料で、使われないときは休むので $0 で運用できる。ユーザーが「Neon を後から変えられるようにしたい」とした。接続文字列（`DATABASE_URL`）以外に Neon への依存を作らなければ、Cloud SQL・Supabase・自前の PostgreSQL へ、データを書き出して移し `DATABASE_URL` を変えるだけで乗り換えられる。

**捨てた案:** 比較の記録なし（ユーザー指定。Cloud SQL・Supabase・自前の PostgreSQL は乗り換え先として挙げたもので、比べて捨てたものではない）。

**トレードオフ:** しばらく使われないと DB が休み、最初の応答が1秒ほど遅れる。無料プランの容量（0.5 GB）と計算時間の枠は**プロジェクト単位**で、staging のブランチと分け合う。変更履歴（`change_history`）が増え続けると足りなくなる可能性がある（05_operation-runbook.md で容量を監視する。超えそうなら Neon の有料プランか、別の PostgreSQL へ移る）。ブランチは Neon の機能だが、staging 用の別 DB で代わりがきくので、乗り換えの妨げにはならない。local を Docker にするのは、オフラインで開発でき、Neon の無料枠を使わず、テストの DB を何度でも作り直せるため（Docker が要る。Neon のプール接続（PgBouncer・`prepare: false`）の挙動は local では再現できないので staging で確かめる）。

### ADR-009: ORM は Drizzle、入力チェックは Zod v4

**状態・日付:** 採用（2026-10-01。2026-10-12 にマイグレーションの検査を足した。ユーザーの決定）

**決定:** `packages/db` に Drizzle のスキーマ（6章のコード）を置き、drizzle-kit でマイグレーションの SQL を作る。ドライバは postgres.js。drizzle-orm は安定版の 0.45 系（drizzle-kit はそれに合う版）に固定する。マイグレーションは足すだけにし、CI が `make db-check` で確かめる（下のトレードオフ）。入力チェックは Zod v4 で `packages/schemas` に置き、API（Elysia）と Web のフォーム（TanStack Form）が同じスキーマを使う。DB の中身を手で見るときは Drizzle Studio（`make db-studio`）を使う。

**理由:** Drizzle は TypeScript でスキーマを書け、生成する SQL が素直で読める（乗り換えのときも普通の SQL として持ち出せる）。Better Auth に Drizzle 用のアダプターがある。Zod は Web と API（のちのネイティブも）で同じ入力チェックを使える。

**捨てた案:** 比較の記録なし（Prisma は下のトレードオフで抽象度を比べただけ。Zod と postgres.js の代わりの候補も記録なし）。

**トレードオフ:** Prisma より抽象度が低く、複雑な集計は SQL に近い書き方になる。Drizzle の破壊的な変更に追従する必要がある（バージョンを固定し、上げるときは差分を確かめる）。0.45 系は、DB に当たっている最新のマイグレーションより `when`（タイムスタンプ）が古いマイグレーションを、エラーを出さずに飛ばす（並行したブランチのマイグレーションが後からマージされたときに起きる）。名前で照合する v1 は 2026-10 時点で RC なので使わず、`make db-check` で古いタイムスタンプと既にあるマイグレーションの書き換えを止める。

### ADR-010: 認証は Better Auth。Google ログインを最初から入れ、招待制をサーバーで強制する（ユーザー指定）

**状態・日付:** 採用（2026-10-01。2026-10-11 にスマホのセッションの Expo プラグインを外した。ネイティブの feature で足す）

**決定:** Better Auth を API に組み込む（Drizzle アダプター、テーブルは6章）。ログインはメール＋パスワードと Google。プラグインは使わない。回数制限は本体の設定（`rateLimit`）で有効にする（保存先は DB。ADR-029）。呼び出し元の IP は、入口のプラグインが決めた値だけを読ませる（7.2「呼び出し元の IP」）。招待制は次のとおりサーバーで強制する:

- メール＋パスワードの新規登録は、Better Auth の公開エンドポイント（`sign-up/email`）に `emailAndPassword.disableSignUp` で断らせ、moonx の `POST /api/v1/invitations/by-token/{token}/sign-up`（5章 U5）だけから作る。メールは招待のメールに固定する。U5 は Better Auth のアダプターを通さず、招待の確認・ユーザーと個人用ワークスペースの作成を自前のトランザクションで行う（下の2つのフックは U5 では動かない）。
- Google の新規登録は、招待の画面からだけ `requestSignUp` 付きで始める（`disableImplicitSignUp`）。さらにユーザーを作る直前のフック（`databaseHooks.user.create.before`）で、**始めた画面の招待が有効で、そのメールあてであること**を確かめ、そうでなければ拒否する（有効 = pending・期限内。確かめ方は 5.4「新規登録の制限」）。
- Google の新規登録では、ユーザーを作った直後のフック（`databaseHooks.user.create.after`）で個人用ワークスペースを作る（design-spec 5章。U5 と同じ処理）。
- 運営者は `make admin-create EMAIL=...` が発行する招待（`invitations.grants_admin = true`。ワークスペースなし）から登録・受諾した人と、local のシードのデモの運営者だけがなる（`is_admin`）。AD9 のワークスペースなしの招待は `grants_admin = false` で、登録した人は個人用ワークスペースだけを持つ一般の利用者になる。同じメールあての有効なワークスペースなしの招待が AD9 で出ている状態で `make admin-create` を再実行すると、その招待に `grants_admin = true` を付けて新しいリンクを出す（前のリンクは無効になる）。`grants_admin` を付ける API は無い。
- 停止したユーザー（`status = suspended`）はセッションを消し、ログインのフックで拒否する。

**理由:** ユーザーが Better Auth で最初から Google ログインを入れると指定した。ライブラリなので $0 で、ユーザー情報は自分の DB に残り、乗り換えの妨げにならない。招待制のような独自の決まりを、フックで確実に組み込める。

**捨てた案:** 比較の記録なし（ユーザー指定）。

**トレードオフ:** 認証の画面（ログイン・新規登録・パスワード再設定）は自分で作る（design-spec 2 の仕様どおり）。Google の OAuth クライアントを環境ごとに作り、同意画面を設定する（03_dev-setup.md）。Better Auth の更新でセキュリティ修正が出たら速やかに上げる。

### ADR-011: サーバー側のキャッシュは置かない

**状態・日付:** 採用（2026-10-01。2026-10-11 に、M9 でログインし直したときはキャッシュを残すと変えた）

**決定:** Redis などのサーバー側のキャッシュは置かない。クライアントは TanStack Query でデータを持ち（画面の移動ではキャッシュを先に出し、裏で取り直す。一覧をいつ取り直すかは 7.3「クライアントのデータ」。保存したら関係するキーを無効にする。ログインの画面へ移るとき（401 で M9 を開かないときと、M9 から移るとき）、ログアウト、ログイン・新規登録・パスワードの再設定で別のセッションに入ったときは、キャッシュをすべて捨てる。キャッシュは1人の利用者のデータなので、次の人に見せない。M9 で同じアカウントにログインし直したときは残す（8.2。2026-10-11 に変えた））、API の応答は `Cache-Control: no-store`（個人のデータのため）。静的アセットは、ファイル名にハッシュを付けて長期キャッシュの見出しで返し（ADR-004）、ブラウザと Service Worker（ADR-031）が持つ。Better Auth の回数制限は DB に記録する。

**理由:** 利用者は BCDX の数人で、データ量も小さい。複数人が同じアイデアを編集するので、サーバー側のキャッシュは古い内容を見せる危険の方が大きい。重く見える計算（損益分岐・確認項目）は純粋関数で一瞬で終わる。

**捨てた案:** マネージドの Redis（Memorystore。月 $30 を超えて予算に合わない）。

**トレードオフ:** DB が休んでいた後の最初の応答の遅れ（ADR-008）は、キャッシュでは解決しない。**入れる条件**: ダッシュボード（5）の応答が p95 で 1秒を超えるようになったら、まず SQL とインデックスを見直し、それでも足りなければ Upstash Redis の無料枠で集計結果を短時間（30秒程度）キャッシュする。

### ADR-012: Pitch Deck の PDF は API サーバーで作る

**状態・日付:** 採用（2026-10-01）

**決定:** `GET /api/v1/plans/{planId}/pitch-deck.pdf` で、API サーバーが react-pdf（`@react-pdf/renderer`）を使って PDF を作って返す。スライドの中身は `packages/domain` の `buildPitchDeck()`（プランと検証からスライドの素材を組み立てる関数）が作り、画面の表示（Web）と PDF が同じ素材を使う。フォントは 06_design-tokens.json の PDF 用のフォント（`semantic.print`。日本語を含む代替フォントを含む）をコンテナに入れ、使った文字だけを PDF に埋め込む。PDF は常にライトの配色（design-spec 6.14）。フォントは npm の `@expo-google-fonts/{ibm-plex-sans,ibm-plex-mono,ibm-plex-sans-jp}`（SIL OFL 1.1。TTF）を API の依存に含めてコンテナに入れる（PDF には書体と太さごとに1つのファイルが要る。Web 用の `@fontsource` の日本語の書体は字の範囲ごとに分かれているので、PDF には使わない。ADR-018）。表・指標・金額の数字は、画面と同じく等幅の書体（`semantic.print.font.mono`）で書く（design-spec 4.4）（API の結合テストが PDF の字送りで確かめる。10章）。スライドに収める計算（design-spec 6.14 の文字を小さくする・切る）は `packages/domain` の `fitPitchDeck()` が行い、文字の幅は API が同じフォントのファイルを `fontkit`（react-pdf が使うフォントの解析のライブラリ）で測って渡す。P12 はその結果を返すので、画面のスライドも同じ大きさと同じ切り方で出せる。プランのテンプレートを公開する前の検査（5.13 AD6 の `pitch_deck_overflow`）も同じ測り方を使うので、`packages/db` の公開の関数は API から測り方を受け取る（シードの公開には、API の側にある `make db-seed` の入口が渡す）。画面のスライド（`packages/ui-web` の Slide）は、P12 の収めた結果を `packages/domain` の `pitchSizes()` の大きさで描き、数字の列は P12 の `figureColumns`（API が同じフォントのファイルで測った `figureColumns()` の組み方）の幅のまま並べる（`fittedFigureColumns()`）。画面では文字の幅を測らない（ブラウザの書体と測り方では、列の幅が PDF と変わりうるため）。フッターの文は画面と PDF のどちらも `packages/domain` の `pitchFooterText()` で作る。

**理由:** どのクライアント（のちのネイティブを含む）からも同じ PDF を作るには、作る場所を1つにするのが確実。react-pdf は Chromium を使わないので、コンテナが軽く、0台からの起動も遅くならない。

**捨てた案:** クライアントで PDF を作る（クライアントごとに作り直すことになり、日本語のフォントの埋め込みとスライドの寸法（`semantic.print.slide`）の再現がそろわない）、Chromium で HTML から PDF を作る（コンテナが重くなり、0台からの起動が遅くなる）。

**トレードオフ:** 画面のスライド（React）と PDF（react-pdf）で描画のコードが2つになる。見た目のずれは、素材とレイアウトの数値をトークンにまとめて減らす。PDF の作成は API の CPU を使うので、同時に大量に作られると遅くなる（利用者が少ないうちは問題にならない）。

### ADR-013: メールは Resend、ドメインは既存の dwnfrc.app のサブドメイン

**状態・日付:** 採用（2026-10-01。2026-10-03 にドメインの決定を変えた。ユーザーの決定。前は「独自ドメイン `{DOMAIN}` を Cloudflare Registrar で新しく取り、DNS も Cloudflare に置く」）

**決定:** 招待とパスワード再設定のメールは Resend の HTTP API で送る（無料枠: 月3,000通）。ドメインは新しく取らず、既存の `dwnfrc.app`（Vercel で登録し、DNS も Vercel）のサブドメインを使う: production は `{DOMAIN}` = `bcdx.dwnfrc.app`、staging は `stg.{DOMAIN}`。送信元は `no-reply@{DOMAIN}`。Resend のドメインの確認のレコード（Resend が出す CNAME 2つ（`send.{DOMAIN}`・`rsend.{DOMAIN}`）と DKIM の TXT）と、DMARC の TXT は、Vercel の DNS に手で入れる（2章「インフラ管理」。03_dev-setup.md）。Resend のリージョンは、利用者に近い Tokyo（ap-northeast-1。あとから変えられない）にする。メールのリンクを Resend を通る形に書き換えるクリックの計測と、開封の計測は使わない（招待とパスワードの再設定のトークンが Resend を通るため。7.2「個人情報」）（2026-12-15）。DMARC は `p=none` で、集計の報告（`rua`）は受け取らない（2026-12-15 のユーザーの決定。03_dev-setup.md 5.4 F）。staging は `MAIL_ALLOWLIST` に入っているメールにだけ送る（空なら誰にも送らない）。許可リストに無い宛先は、送らずに送ったものとして扱う: 招待は作って成功を返し、API のログに「許可リストに無いので送らなかった」とだけ書く（宛先は書かない。7.2「個人情報」）。staging で確かめるときは、受け取る人のメールを先に許可リストに入れる（05_operation-runbook.md）。

**理由:** 招待制のアプリなので、任意のメールアドレスに確実に届く必要がある。Resend は独自ドメインを確認しないと任意の宛先に送れない。ユーザーがすでに持っている `dwnfrc.app` のサブドメインなら、新しいドメインの費用も、別の DNS の管理も要らない。

**捨てた案:** Amazon SES（安いが AWS のアカウントと送信制限の解除の申請が増える）、SendGrid・Postmark（無料枠が小さいか無い）。新しいドメインを取る（前の決定。既存のドメインのサブドメインで足りる）。

**トレードオフ:** `dwnfrc.app` の更新を忘れるとメールもアプリも止まる（Vercel で自動更新を有効にする）。DNS のレコードを手で入れるので、入れ間違いは 03_dev-setup.md の `dig` での確かめ方で見つける。Resend の無料枠は1日100通までなので、一般公開で招待が増えたら有料プランを検討する。

### ADR-014: 期限の通知と、そのための定期実行を持たない

**状態・日付:** 採用（2026-10-03。ユーザーの決定。前の決定（2026-10-01）は「Cloud Scheduler のジョブが1時間ごとに API の内部エンドポイント `/internal/cron/due-notifications` を OIDC トークン付きで呼び、実行管理の項目の期限の3日前・当日・期限切れの通知を作る」で、この日に置き換えた）

**決定:** 実行管理の項目の期限の通知を持たない。それを作るための定期実行（Cloud Scheduler のジョブと、API の `/internal/cron`）も持たない。範囲はこの通知だけで、DB のバックアップの定期実行（ADR-028）と期限の切れた行を消す定期実行（ADR-032）は別の決定。

**理由:** プランは北極星として使うもので、進捗の管理には使わない（ユーザーの判断）。担当・期限・状態は項目に残し、期限切れは画面の「Overdue」とダッシュボードの Due soon で見せる。通知で期限を追わせない。

**捨てた案:** 期限の通知を残す（前の決定。上の理由で外した）。

**トレードオフ:** 期限が近いことや過ぎたことには、22 実行管理か 5 ダッシュボードを開いたときにしか気づけない。

### ADR-015: IaC は Terraform（ユーザー指定）

**状態・日付:** 採用（2026-10-01。2026-10-03 に Cloudflare の設定を外し、Cloud Run のドメインマッピングを足した。ユーザーの決定）

**決定:** Google Cloud の資源を Terraform で管理する（`infra/terraform/modules/` と `envs/{shared,staging,production}/`。状態は Cloud Storage のバケット `{GCP_PROJECT_ID}-tfstate`）。`shared` は環境をまたぐ資源（Artifact Registry・Workload Identity Federation・バックアップのバケット・デプロイの記録のバケット・予算アラート）、`staging` / `production` は環境ごとの資源で、Cloud Run のドメインマッピング（production は `{DOMAIN}`、staging は `stg.{DOMAIN}`）もここに含む（2章「インフラ管理」）。Cloud Run のイメージは CI が出し、緊急時はトラフィックを人が CLI で前のリビジョンに向ける（04_deployment-procedure.md 5.2）ので、Terraform は `image` と `traffic` の変更を無視する（`lifecycle.ignore_changes`。無視しないと、緊急で戻したあとの apply がトラフィックを悪い版に戻す）。`make deploy-api` の `gcloud run deploy` がサービスに書く `client`・`client_version` と、新しいリビジョンに付ける nonce のラベル（`client.knative.dev/nonce`）も無視する（Terraform はリビジョンのラベルを持たないので、リビジョンのラベルはすべて無視する。無視しないと、apply のたびにラベルを消した新しいリビジョンができる）。無視するものを足すときは、この段落にも理由と一緒に書く（足した分は、月1回のずれの確認（05_operation-runbook.md 6.1）でも見えなくなる）。初回は、イメージとシークレットの値がまだ無いので、環境ごとに変数 `bootstrap` で apply を2回に分ける。1回目（`bootstrap = true`）はシークレットの入れ物・サービスアカウント・写真のバケット（タグと公開の読み取り、書き込む独自のロールを含む）を作り、Cloud Run とドメインマッピングは作らない。2回目（`bootstrap = false` と、最初のイメージを入れた変数 `api_image`）で Cloud Run とドメインマッピングと、リクエストを数えるログベースの指標（11章）を作り、API のサービスアカウントに写真のバケットへ書き込む独自のロールを付ける（独自のロールは作った直後にはバケットの IAM で使えず、同じ apply で付けると止まる。写真を書き込むのは2回目で作る Cloud Run だけなので、1回目に付けておく必要は無い）。最初のイメージも `build.yml` が作る（手元では作らない。05_operation-runbook.md）。手順は 03_dev-setup.md 5.4 の G〜I。DNS のレコードは Terraform で持たず、Vercel の画面で手で入れる（Vercel のトークンはチームの全プロジェクトを触れるので、Terraform にも手元にも持たせない）。ドメインマッピングを作るには、`make infra-apply` を動かすアカウントが Search Console で `dwnfrc.app` の所有を確認している必要がある。コンソールで管理するもの（Terraform の外）は2章「インフラ管理」の表が正。

**理由:** ユーザーが Terraform を選んだ。環境を作り直せて、設定の変更をレビューできる。

**捨てた案:** 比較の記録なし（ユーザー指定）。Vercel の DNS を Terraform で持つ案は、上のトークンの理由で採らない。

**トレードオフ:** Terraform の学習コストがある。コンソールと Vercel の画面で管理するものは Terraform の外に残るので、手順を 03_dev-setup.md に書いて補う。ドメインマッピングの証明書は、DNS のレコードを入れてから作られるまで時間がかかる。最初のデプロイでドメインに届くのを確かめるのは、証明書ができてからにする（03_dev-setup.md 5.4）。

### ADR-016: staging と production の2環境。バージョン宣言ファイルで昇格する（ユーザー指定）

**状態・日付:** 採用（2026-10-01。2026-10-03 に Web を API と同じイメージに入れた。ユーザーの決定。2026-10-11 にスマホの昇格を外した。2026-10-12 に、戻し方を revert から戻し先の SHA の昇格の PR に変え、production に書ける SHA を絞り、GitHub の環境と Google Cloud への入口を `main` に限り、昇格の PR を `make promote` で作るようにした。ユーザーの決定。2026-11-05 に、`make promote` が読むビルドとデプロイの記録を、期限で消える GitHub の実行の記録から、Artifact Registry のイメージと Cloud Storage のデプロイの記録に替えた。同じ日に、マイグレーション中の記録を承認の後に書くようにし（ADR-027 で production の承認を1回に戻したため）、イメージのタグを上書きできるまま（Artifact Registry の immutable tags を使わない）にした。どれもユーザーの決定）

**決定:** 環境は staging と production（2章「環境と命名」）。環境ごとのブランチは作らない。ブランチは GitHub Flow で、マージは常に squash（ブランチの運用は 03_dev-setup.md 9章）。`main` に入ると CI がテストし、Web と API を入れたイメージ（タグはコミット SHA。両方の環境で同じイメージを使う）を作る。デプロイは `deploy/{env}/version` にコミット SHA を書いた PR（昇格の PR。`make promote` で作る）をマージしたときに GitHub Actions が行う（順番とワークフローの中身は 04_deployment-procedure.md 2章）。

- production に書けるのは、`main` の `deploy/staging/version` に書かれたことのある SHA（staging に出したもの）だけ。昇格の PR の CI が `make promote-check` で確かめ、通らなければマージできない。`make promote` は、その SHA の staging へのデプロイが成功したことも確かめる。
- GitHub の環境はどれも `main` からだけ使え、Google Cloud への入口（Workload Identity Federation）も `main` で動くワークフローに限る（ADR-027）。CI がデプロイする経路は、昇格の PR のマージだけにする（緊急時に人が CLI で戻す手順は 04_deployment-procedure.md 5.2）。
- 戻すときも、戻し先の SHA を書いた昇格の PR を出す（revert はしない）。戻せるのは、その環境に書かれたことのある版（CI が確かめる）。直前の版（04_deployment-procedure.md 4.1）でない古い版を出すときは、出す版に無いマイグレーションに contract が無いことを人が確かめる（同 5.1）。直前の版でも、マイグレーションが当たったかもしれない版（同 4.1）があれば、当たったか分からないものを同じく確かめる。
- `make promote` が確かめることと PR の本文に書くことは、期限で消えない記録から決める。ビルド: 出す SHA のイメージが Artifact Registry にあること。デプロイ: `deploy.yml` が Cloud Storage のバケット `{GCP_PROJECT_ID}-moonx-deploys` に書く記録（`make deploy-record`。2章「make ターゲット」）。記録は、書き込みごとに「マイグレーション中」と「出した」の2種類ある（再実行すると同じ種類が増える。書き込みと、記録を書くジョブと順番は 04_deployment-procedure.md 2章「デプロイの記録」）。書くのは Google Cloud のトークンを持つジョブで、依存のコードはトークンに届かない（ADR-027）。書くアカウントは作成しかできず（消せない・上書きできない）、記録は自動では消さない（SHA と時刻だけで、個人情報を持たない）。`make promote` は人の gcloud で読み、読めないとき・どの書き込みのものか分からない記録があるときは止まる。記録を書き始めたのはどの環境にも出す前なので、GitHub の実行の記録から移すものは無く、記録の無い書き込みはどれも、記録を書く `deploy.yml` より前に出たものではない。

Web は環境ごとの値をビルドに入れず、API が HTML の meta 要素で渡す（ADR-004）ので、staging で確かめたイメージをそのまま production に出せる。

**理由:** ユーザーが staging ＋ production を選び、環境をブランチではなく昇格の PR のマージで切り替えると決めた。BCDX の実データに触れずに確かめられる。どの環境にどの版が出ているかが、リポジトリのファイルで分かる。戻し先の SHA を書くと、戻し先が PR にそのまま見え、2つ以上前の版にも1回で戻れる。production の SHA を CI で確かめるのは、staging を通っていない版を書き間違いで出さないため。staging に出したことがあればよいので、production を戻すときに staging を先に戻さなくてよい。`make promote` が読む記録を消えないものにするのは、2026-10-01 から GitHub が workflow run・check・status を Actions の保持期間（公開のリポジトリは最大90日）で消すため。GitHub の実行の記録に頼ると、90日より前にビルドした版に戻せず、staging への書き込みが90日より古い版を production に出せず（上の「staging を先に戻さなくてよい」と食い違う）、90日昇格しなかった環境では、いちばん先まで出した版が分からなくなる。替えた記録で、前に読んでいた GitHub の実行の記録と同じ強さで確かめられる: イメージを上げるのは `build.yml` の push のジョブだけで（人は Artifact Registry に手で上げない。push のジョブも、その SHA のタグがもうあれば上げない）、テストが通った後に上げるので、イメージがあることは `build.yml` が成功したことと同じ（ADR-007 でイメージが消えた SHA は、前と同じく出せない）。出した記録は、デプロイのジョブが確認まで成功したときにだけ書かれ（デプロイのジョブが成功したことと同じ）、後の昇格に追い越されてデプロイを飛ばしたジョブは書かない。マイグレーションが成功した後にしかデプロイしないので、出した記録のある書き込みはマイグレーションが当たっている。マイグレーション中の記録は、承認の後、マイグレーションを始める直前に書き、書けなければ始めないので、その記録の無い書き込みはマイグレーションを始めていない（マイグレーションの段が動いた実行を数えていた前と同じか、多めに数える）。記録は消えないので、記録が消えて分からない版は無い。Google Cloud への入口も `main` に限るのは、GitHub の環境が守るのは環境のシークレットだけで、入口がリポジトリ全体に開いていると、作業ブランチのワークフローからでもデプロイできるため。マージを常に squash にするのは、`main` の1コミットが1つの PR になり、昇格の履歴（`deploy/{env}/version` の変更）をコミット1つの単位で読めるため。

**捨てた案:**

- 環境ごとのブランチ: ユーザーが選ばなかった。
- 昇格の PR の revert で戻す（2026-10-12 まで）: 戻れるのはその PR の直前の版だけで、戻し先が PR に見えない。
- production の SHA を今の staging の SHA に限る: production を戻すたびに、先に staging を戻す PR が要る。
- 昇格の PR をワークフローで作る: ワークフローの `GITHUB_TOKEN` で作った PR は、PR ごとに「Approve workflows to run」を押すまで `ci.yml` が動かない。押さずに済ませるには、GitHub App かアクセストークンをシークレットに置いて管理することになる。手元の `make promote` なら、どちらも要らない（ユーザーの決定）。
- `make promote` が GitHub の実行の記録（`build.yml` と `deploy.yml` の実行とジョブ）を読む（2026-11-05 まで）: 2026-10-01 から、保持期間を過ぎると消える（上の理由）。
- リポジトリを非公開にして保持期間を延ばす: GitHub の環境とそのシークレットに Pro か Team 以上、承認に Enterprise のプランが要り（03_dev-setup.md 5.4 H）、延ばしても期限は残る（ユーザーが選ばなかった）。
- 90日より古い記録に頼る昇格（古い版への戻し・90日昇格しなかった環境）を制限として書く: 戻せる範囲と確かめられることが減り、仕様を弱める（ユーザーが選ばなかった）。
- GitHub の Deployments（環境のデプロイの記録）: 保持期間で消えるものに入るかが、GitHub の changelog に書かれていない。
- Cloud Run のリビジョンの履歴: マイグレーションの後で失敗したデプロイ（リビジョンを作る前に止まったもの）が残らず、マイグレーションが当たったかもしれない版を決められない。
- Artifact Registry のリポジトリで immutable tags を有効にする: タグの付いたイメージを消せなくなり、ADR-007 の古いイメージを消す決まりが何も消さなくなる。消す決まりをやめると、保存の費用が main への取り込みのたびに増え続ける（ユーザーが選ばなかった）。
- production には、staging に出したときのイメージの digest で出す（タグを付け替えられても、staging で確かめたものだけが出る）: ワークフローと `make promote` をもう一度作り直すことになる（ユーザーが選ばなかった）。

**トレードオフ:**

- 昇格の PR の分だけ手順が増え、`make promote` を動かす人の手元に gh と gcloud のログインが要る（障害のときも手元から戻す）。
- DB のマイグレーションは戻せないので、「追加してから使い、使わなくなってから消す」を別々の昇格で出す（04_deployment-procedure.md 4.1）。
- 直前の版でない古い版を出せるか（出す版に無いマイグレーションに contract があるか）は、CI では確かめられず人が読む。
- Artifact Registry に書ける人（プロジェクトのオーナーなど）は、SHA のタグを手で別のイメージに付け替えられる。付け替えると、staging で確かめたイメージと production に出すイメージが違うものになりうる。これを止めるのは「人は Artifact Registry に手で上げない」の決まりだけで、リポジトリの設定（immutable tags）では止めない。有効にすると、タグの付いたイメージを消せなくなり、ADR-007 の古いイメージを消す決まりが動かなくなるため（2026-11-05 のユーザーの決定）。
- マイグレーション中の記録だけがある版は、マイグレーションが当たったか分からない（失敗した・取り消された・まだ動いている・当てた後のデプロイ・その確認・出した記録の書き込みで止まった、を記録では分けない）。DB は戻せないので、マイグレーションが当たったかもしれない版に数える（多めに数える）。PR の本文は、そのマイグレーションを、出した記録のある版までのもの（当たっている）と分けて出し、5.1 の 3 の確かめを求める（04_deployment-procedure.md 4.1）。
- `make promote` を動かす人の gcloud のアカウントに、デプロイの記録のバケットを一覧する権限が要る。記録は手で消さない（消すと、その版を出したこと・マイグレーションが当たったかもしれないことが分からなくなる。消したものは Cloud Storage の削除後の保持（soft delete）で7日のうちなら戻せる）。どの書き込みのものか分からない記録で `make promote` が止まったときだけ、`deploy.yml` が書いたものでないと確かめてから、運用の担当が自分のアカウントで消す（05_operation-runbook.md 3.17。デプロイのアカウントは消せない）。

### ADR-017: モノレポは Bun workspaces ＋ Makefile

**状態・日付:** 採用（2026-10-01。2026-10-11 に `bunfig.toml` の `linker = "hoisted"` を外した。Expo の Metro と jest-expo のための指定で、ネイティブを範囲から外したため。ネイティブの feature で要るか確かめ直す）

**決定:** Bun workspaces で `apps/*` と `packages/*` をまとめる。パッケージ名は `@moonx/*`。タスクの実行は Makefile に集め（2章「make ターゲット」）、CI もデプロイを含めて Makefile のターゲットを呼ぶ（GitHub Actions のワークフローの一覧と中身は 04_deployment-procedure.md 2章）。

**理由:** API が Bun で動くので、パッケージ管理も Bun にそろえる。Vite も Bun のワークスペースで動く。Makefile を正にすれば、ドキュメント・CI・CLAUDE.md がターゲット名だけを参照できる。

**捨てた案:** 比較の記録なし（パッケージ管理の pnpm・npm など）。Turborepo は捨てずに保留している（下のトレードオフ）。

**トレードオフ:** Turborepo のような差分ビルドのキャッシュは無い。ビルドが遅くなったら導入を考える。

### ADR-018: デザインシステムは Adobe Spectrum の仕組み、見た目は月相（ユーザー指定）

**状態・日付:** 採用（2026-10-01。2026-10-11 にスマホのテーマの生成を外し、PWA のアイコンとマニフェストの生成を足した。2026-10-12 に見た目を Hermes Teal から月相に替え、06 からネイティブ向けの値を外し、書体の読み込みを決めた。2026-10-17 に値を `docs/mockups` に合わせ、文字の大きさを画面の幅で切り替えるようにした。2026-10-18 にタッチの端末の入力欄の文字の下限と、モックアップと並べて確かめる範囲を足した。2026-10-29 にテーマの契約を `.css.ts` のファイルに移した（7.3。実装のエージェントの判断））

**決定:**

- **参考にするもの**: Adobe Spectrum（Spectrum 2）の仕組みを取り入れ（ユーザーと合意、2026-10-01）、見た目は design-spec 4.4 の月相にする（2026-10-12 にユーザーと決めた）。取り入れる範囲は design-spec 4.4「デザインシステムの参考」、部品の一覧は design-spec 4.5 が正。この ADR は、それを実装する方法（トークンの階層・生成・ライト / ダーク）を決める。
- **トークン**: 正は `docs/06_design-tokens.json`（DTCG 形式）。Spectrum の3つの階層を、DRAFT の2層に次のように対応させる: Spectrum の global → `primitive`、alias（用途の名前）→ `semantic`、component（部品ごとの寸法）→ `semantic.scale.{medium,large}.component`。実装が参照してよいのは `semantic` だけ。`semantic` の値はエイリアスだけで、たどると必ず `primitive` に着く（密度は `semantic.scale.medium` を参照し、生成のときに large へ差し替える。書体のスタイルと入力欄の文字は `semantic.font-size.wide` を参照し、生成のときに narrow へ差し替える）。06 は、`docs/mockups`（2026-10-11 にユーザーと合意した見た目）から取った値を持ち、モックアップが示さないものは Spectrum 2 の値を持つ（取り方は design-spec 4.5）。画面を作るときと直すときは、06 から作った画面をモックアップと並べて確かめる（`docs/mockups/README.md`）。モックアップは見た目のイメージで、ピクセル単位では合わせず、並べて見れば測らなくても分かる違いを残さない（2026-10-18 のユーザーの決定。合わせるものと追わないものは design-spec 4.5）。
- **生成**: `make tokens` が `packages/ui-tokens` に次を生成する（変換は自前の小さなスクリプト。Style Dictionary は使わない）。
  - Web: vanilla-extract のテーマ（`createGlobalThemeContract` の型付きの契約と、ライト / ダーク・medium / large・wide / narrow の値。CSS 変数として出る。1つの変数はこの3つの切り替えのうち1つでだけ値が変わる）。契約（`vars`）も `.css.ts` のファイルに置き、Web のビルドの時に実行して値だけを残す（ブラウザは `@vanilla-extract/css` を読まない。読むのは `recipe()` と `createSprinkles()` の小さな実行時の関数だけ。7.3）。画面のスライド表示（Slide）は `semantic.print`（ライト固定）を参照する
  - PDF: react-pdf 用の定数（常にライト。`semantic.print`）
  - PWA: アイコン（SVG と PNG）とマニフェスト（ADR-031）
  - 06 はネイティブ向けの値を持たない（2026-10-12 に外した。ネイティブの feature で要るものを足す）
- **ライト / ダーク**: セマンティック層の `light` / `dark` で切り替える。Web は 4 アカウント設定の System / Light / Dark に従い、Light と Dark は `<html data-theme="light|dark">` で固定し、System は属性を置かずに `prefers-color-scheme` に従う。
- **スケール（Web）**: 既定は `medium`。タッチ操作が主の端末（`@media (pointer: coarse)`）は `large` にする。`<html data-scale="medium|large">` で固定でき、固定が優先される。タッチパネル付きのノート PC も `pointer: coarse` に当たるときは `large` になる。large が変えるのは押せる部品の高さと target-min だけで、文字の大きさは変えない（2026-10-17 のユーザーの決定）。唯一の例外は入力欄の文字の下限で、large では入力欄の文字を幅によらず 06 `component.field.font-size-min` 以上にする（2026-10-18 のユーザーの決定。iOS は 16px より小さい入力欄を押すと画面を拡大し、入力のあとも拡大したままになるので、下限はその 16px。横向きのスマホは `semantic.breakpoint.tablet` より広く、narrow の入力欄の文字が効かない。タッチの端末の入力欄は、モックアップの入力欄の文字より大きくなる（M と L は 1〜2px、S は 3px）。design-spec 4.3）。
- **文字の幅（Web）**: 文字の大きさは画面の幅で切り替える。既定は `wide`、`semantic.breakpoint.tablet` より狭い幅（`@media not all and (min-width: …)`）は `narrow`（`semantic.font-size.narrow`。design-spec 4.3）。ランディングの題は `semantic.fluid-type` の clamp() で幅に合わせて滑らかに変える。
- **書体**: 書体の名前の正は 06 の `primitive.font.family`（self-host する書体はどれも SIL OFL 1.1。並びの残りは配らない OS の書体）。Web は npm の `@fontsource/ibm-plex-sans`・`@fontsource/ibm-plex-mono`・`@fontsource/ibm-plex-sans-jp` を依存に入れて self-host する（外部の CDN からは読まない）。読み込むのは 06 の `primitive.font.weight` の太さだけで、ファイルは woff2 だけを使う（Vite は小さなファイルもデータ URL に埋め込まず、ファイルのまま出す。CSP の `font-src 'self'` がデータ URL を拒むため。7.2）。日本語の書体は字の範囲（`unicode-range`）ごとに分かれたファイルのまま使い、画面に出た字のファイルだけをブラウザが読む。Service Worker でのキャッシュの仕方は ADR-031、PDF の書体は ADR-012。
- **アイコン**: Lucide（`lucide-react`）にそろえる。大きさは `semantic.scale.{medium,large}.component.icon.size`、線の太さは `semantic.icon` のトークン。

**理由:** ユーザーがデザインシステムの参考に Adobe Spectrum を指定し、見た目は moonx 独自のもの（2026-10-12 に月相に決めた）にすることを選んだ。Spectrum は部品・大きさ・スケール・密度・アクセシビリティの決まりが体系化されていて、のちのネイティブでも同じ考え方を使える。React Aria（ADR-025）は Spectrum を作っている Adobe の headless の部品なので、振る舞いの決まりがそのまま合う。スケールと密度の考え方で、design-spec 4.4 の「画面で密度を使い分け、スマホは押せる部品を一段高く」をそのまま表せる。文字の大きさをスケールでなく幅で切り替えるのは、合意したモックアップがスマホの幅で本文を 15px から 16px にするだけで、タッチの端末のタブレットでは文字を大きくしないため（2026-10-17）。入力欄の文字の下限だけをスケールで決めるのは、iOS の拡大が画面の幅ではなくタッチの端末で起きるため（2026-10-18）。Lucide はネイティブ（`lucide-react-native`）にも同じ絵柄の版があり、線の太さと大きさを props で変えられる。変換を自前のスクリプトにするのは、出力が限られ（vanilla-extract・react-pdf・PWA のアイコン）、Spectrum の階層（scale・density・light/dark）の差し替えを素直に書けるため。

**捨てた案:** Spectrum の部品をそのまま使う（React Spectrum S2。配色と書体をほぼ変えられず、月相の見た目にできない）、Spectrum の Workflow アイコン（使わないとユーザーと合意した）、Style Dictionary（設定と拡張の方が大きくなる）。

**トレードオフ:** S2 をそのまま使う案に比べ、部品の見た目を自分で作る手間がかかる。アイコンの体系は Spectrum とずれる。生成スクリプトを保守する必要がある。生成物はコミットし、`make tokens` の実行忘れを CI で検出する（生成し直して差分が出たら失敗）。

### ADR-019: 同時編集は項目単位の楽観ロック

**状態・日付:** 採用（2026-10-01。2026-10-29 に、上書きした保存を ADR-020 の行をまとめる対象にしないことを足した。前は、上書きされた版が残ることを ADR-020 の行の書き方がそのまま満たしていた）

**決定:** 保存の単位の項目（回答・行・数字・アイデアの概要・プランのヘッダ）は `lock_version` を持つ。更新の API は、クライアントが持っている `lockVersion` を受け取り、DB の値と違えば **409 `CONFLICT`** と相手の内容（値・保存した人・日時）を返す。利用者が「自分の内容で上書きする」を選ぶと、クライアントは `force: true` で送り直す。どちらの内容も変更履歴に残る（design-spec 6.0.2。上書きした保存は、上書きされた版が自分のものでも、ADR-020 の行をまとめる対象にしない）。

まとめて反映する操作（AI 取り込みの X3）は、1つでも古い `lockVersion` があれば何も変えずに **409 `CONFLICT_MULTI`** と衝突した項目の一覧を返す（全部反映するか、何もしない）。

この決まりの例外（キーで決まる項目を同時に作られて負けたときは `force` でも 409、H2 は衝突を確かめない、並べ替えの V17・P11 と V3 の「Mark as reviewed」は版を上げない、など）は 5.1「同時編集」と各 API の表が正。

**理由:** 共同編集の即時反映は Non-Goal。項目が細かいので衝突はまれで、衝突したときだけ利用者に選ばせれば足りる。

**捨てた案:** 比較の記録なし。

**トレードオフ:** 同じ欄を同時に打っている2人には、後から保存した側にだけ衝突が出る。

### ADR-020: 変更履歴はアプリのコードで、同じトランザクションの中で書く

**状態・日付:** 採用（2026-10-01。2026-10-29 に、同じ人が続けて手で直した変更を1行にまとめる決まりを足した。ユーザーの決定。前の決定は、保存ごとに1行を書く、だった。2026-12-20 に、検証の数字と費用の行を、回答が数字を見た時刻をまたいでまとめない決まりを足した。ユーザーの決定。ほかの案は、数字と費用の行に値の変わった時刻の列を足す、数字と費用の行はまとめない、だった）

**決定:** 変更履歴の対象（design-spec 6.0.5）を更新する API は、本体の更新と `change_history` への書き込みを1つのトランザクションで行う。書き込みは共通の関数 `withHistory` だけを通す。`withHistory` は、書き込む画面（`container`）・変えた人・変更の種類（`source`）・1回の操作のまとまり（`batchId`）と、本体を変える処理を受け取る。本体を変える処理は変える前と後の値を返し、前と後が等しければ履歴を書かない（値を変えない保存は版も上げない）。変更履歴の値（`packages/db/src/history-values.ts`）に入らない列だけを変える書き込みは、変更履歴の対象の更新にあたらないので履歴を書かず、版と `updated_at` も変えない（V17・P11 の並べ替えの `sort_order`、V3 の「Mark as reviewed」の `numbers_seen_at`。5.1・5.7）。`change_history` の各列をどこから決めるかは 6.3 の末尾。例外は作らない（作成の取り消しも `withHistory` で取り消しの行を書く。5.11）。

同じ人が同じ項目を続けて手で直している間は、新しい行を書かずに、その項目の最新の行を1件のまま更新する（2026-10-29 のユーザーの決定。自動保存（design-spec 6.0.2）は入力が止まるたびに保存するので、保存ごとの行で履歴が埋まっていた）。
- まとめる条件: 変更が手入力（`source = manual`・`batch_id` が null）の更新（`action = update`）で、その項目（`target_type`・`target_id`・`target_key`）の最新の行（`changed_at` の新しい順、同じなら `id` の降順の最初）が同じ人の手入力の追加か更新（`action` が `create` か `update`。回答や数字の最初の保存と、リストの行の追加は `create`）で、その行の `changed_at` から `HISTORY_MERGE_WINDOW_MS`（10分。`packages/db/src/history-merge.ts`）以内であること。最新の行が、ほかの人の変更・元に戻す（`revert`）・AI 取り込み・テンプレートの移行・複製・下書き作成・作成の取り消しの行ならまとめない。追加（`create`）はそれ自体は新しい行で、その後に続く更新をまとめる先になる。削除・削除の取り消し（`action` が `delete`・`restore`）は、その変更もまとめず、その行にもまとめない。上書き（`force: true` で、読んだ版と違う版に保存する。ADR-019）もまとめない（上書きされた版を履歴に残して戻せるようにする。上書きされた版が同じ人の別のタブのものでも同じ）。検証の数字（`economics_input`）と費用の行（`cost_item`）は、最新の行の `changed_at` 以後に、主要指標を参照する設問の回答が数字を見た（`numbers_seen_at` がそれ以後。5.7「数字が変わった」）ときもまとめない（まとめると行がその時刻をまたぎ、回答が見た後に値が変わったかを知らせが判断できない）
- まとめた行: `action` と `before`（最初の変更の前の値）はそのまま（追加の行は `create` で `before` は null）、`after` は最新の値、`changed_at` は最新の変更の時刻、`client` は最新の変更のもの、`first_changed_at` は最初の変更の時刻。差分（design-spec 6.0.5）は `before` と `after` で出すので、どれかの変更で変わって元に戻った欄は出ない。更新の行は、`after` が `before` と等しくなったら（すべての欄が元に戻ったら）消す（値を変えない保存が履歴を書かないのと同じ）。追加の行は、値が空に戻っても、追加したときの値に戻っても消さない（行を作ったことを残す。リストの行は空でも一覧に残る）。H2 は、まとめた行（追加の行も更新の行も）では `after`（最新の値）へ戻す。まとめた途中の状態には戻せない
- 同時に来た保存: まとめる行の読み書きは本体の更新と同じトランザクションで行う。本体の更新が項目の行のロックを取ったあとに、最新の行を `FOR UPDATE` で読み、その行がまだ最新である（同じ `id`・`changed_at` で、それより新しい行も同じ時刻の行も無く、それを指す `reverted_from_id` も無い）ことを条件に更新する。条件に合わなければ、まとめずに新しい行を書く（同じ時刻の行どうしには順が無く、どれが最後か分からないため）。H2 は、戻す行を書き込みのロックの中で読み直す（まとめられて変わった・消えた行を、読んだときのままで戻さない。消えていれば `404 NOT_FOUND`）

**理由:** 変更の種類（手入力・AI 取り込み・元に戻す・テンプレートの移行・複製・下書き作成）と、誰が変えたかはアプリしか知らない。

**捨てた案:** DB のトリガー（乗り換えのときに DB 側のロジックを持ち出す必要が出る）。行をまとめる決まりは、比較の記録なし（自動保存の間隔は変えない。2026-10-29 のユーザーの決定）。

**トレードオフ:** 履歴を書き忘れる API を作る危険がある。対象のテーブルを更新するリポジトリ関数を `withHistory` 経由に限り、結合テストで、まとめない変更では履歴が1件増え、まとめる変更では行の数が変わらずにその行の中身が更新され、更新の行はすべての欄が元に戻ると消え、追加の行は残ることを確かめる。同じ人が続けて手で直した変更の途中の状態は履歴に残らず、戻せない。

### ADR-021: 保存できなかった入力は、ページを開いている間だけ再送する

**状態・日付:** 採用（2026-10-11 に置き換えた。ユーザーの決定）。前の決定（2026-10-01）は、保存できなかった入力を端末の送信待ちの列（Web は IndexedDB、スマホは expo-sqlite）に残し、再接続したら送る、だった。PWA にすると決めたときに「入力には接続が要る（オフラインで入力して後で送る仕組みは作らない）」と決めたので（ADR-031）、それに合わせた。

**決定:**

- 自動保存（design-spec 6.0.2）は、項目ごとに、まだ保存できていない最新の値を1つだけメモリに持つ。端末の保存先（IndexedDB・localStorage など）には書かない。持つのはページ（タブ）を開いている間で、アプリの中で画面を移っても消えない。
- 一時的な失敗（通信の断と `UPSTREAM_UNAVAILABLE`。8.2）と、ほかの 5xx は、間隔を伸ばしながら自動で再送する（回数の上限（429）は待ち時間の後に送る）。再送は持っている `lockVersion` で送り、衝突したら ADR-019 の選択を出す。
- オフラインになったら（ブラウザが `offline` を知らせたとき、または通信の失敗が続いたとき）、入力欄を読み取り専用にして入力を止める。戻ったら、持っている値を送ってから入力を戻す。表示と文言は design-spec 6.0.2・6.0.6 に従う。
- 恒久的な失敗（アーカイブ済み・権限がない・対象が無い）は、再送しても結果が同じなので自動では再送しない。Retry を押したときだけ送り直す。表示は design-spec 6.0.2 に従う。
- まだ保存できていない値があるまま、ページを閉じる・再読み込みする・アプリの外へ移るときは、ブラウザの離脱の確認（`beforeunload`）を出す。
- セッションが切れた（401）ときは、持っている値を捨てずに画面に残し、design-spec M9 でその場でログインし直させる。同じアカウントでログインし直したら送る。ログインの画面へ移る（401 で M9 を開かないとき、M9 から 2 へ移るとき。Google でのログイン・「Sign in on the login page」・アカウントの停止）・ログアウトしたときは捨てる（ログアウトの前の確認は design-spec 5章「共通ナビ」）（8.2。2026-10-11 のユーザーの決定。プロトタイプは端末に残して、同じ人がログインし直したら送っていた）。

**理由:** 入力には接続が要るという PWA の決定に合わせる。回答の内容を端末に残さずに済み、再接続したときに古い値を送って衝突させる扱いも要らない。通信の一瞬の途切れで入力が消えないことは、メモリの再送で足りる。

**捨てた案:** 前の決定（IndexedDB の送信待ちの列。ページを閉じても残るが、端末に回答が残り、再接続のときの衝突の扱いが増える）、TanStack Query の一時停止した変更の再開（保存先を足さない限りページを閉じると消え、項目ごとに最新の値だけを送る決まりを表しにくい）。

**トレードオフ:** 電波の弱い場所では入力が止まる。保存できていない値は、離脱の確認を無視してタブを閉じると消える。

### ADR-022: テストとリントのツール

**状態・日付:** 採用（2026-10-01。2026-10-11 にスマホのテスト（Jest（jest-expo）＋ React Native Testing Library、E2E の Maestro。Maestro は 2026-10-03 のユーザーの決定）を外した。ネイティブの feature で足す。2026-11-04 にワークフローの検査（actionlint）を足し、同じ日に個人のフォークから本家の Docker のイメージに替えた。ユーザーの決定）

**決定:** Biome（リントと整形）、TypeScript の型チェック、`packages/domain`・`packages/schemas`・`packages/i18n`・`packages/ui-tokens`・`scripts/`・`packages/db`・`apps/api` は Bun test（`packages/db` と API は実際の PostgreSQL に対する結合テスト）、`apps/web` と `packages/ui-web` は Vitest ＋ Testing Library（部品は `@react-aria/test-utils` も）、E2E は Playwright、アクセシビリティの検査は axe（`@axe-core/playwright`。Playwright の E2E の中だけで使い、部品のテストでは使わない）。画面にスタイルを書かない決まり（ADR-025）は Biome の `noRestrictedImports`、JSX の中の生の文字列（9章）は Biome の規則で足りない分を CI の小さな検査スクリプトで見つける。GitHub Actions のワークフローは本家の actionlint（rhysd/actionlint）で `make lint` が検査する。本家が配る Docker のイメージ `rhysd/actionlint` を、版と digest で固定して動かす（Makefile の `ACTIONLINT_IMAGE`。`run:` のスクリプトを検査する ShellCheck もイメージに入っている。03_dev-setup.md 10章）。本家の 1.7.12 は `concurrency` の `queue`（`deploy.yml` が使う）を知らず、キーを誤りと報告するので、その文だけに当たる `-ignore` で外す。`queue` の値は actionlint が見なくなるので、テストが確かめる: `deploy.yml` のデプロイのジョブの `concurrency`（group と `queue: max`）も、どのワークフローでも `concurrency` のキーが知られたものだけで `queue` が `max` であることは `scripts/workflows.test.ts`。本家が `queue` を知る版を出したら、版を上げて `-ignore` を外す（上げる機会は 05_operation-runbook.md 6.1 の依存の更新。本家の Issue #654）。詳細は10章。

**理由:** 実行環境（Bun・Vite）ごとに標準のツールを使うのが、一番つまずきが少ない。Biome は1つのツールで速い。

**捨てた案:** 比較の記録なし。actionlint の個人のフォーク `@kjanat/actionlint`（2026-11-04 まで使った。`queue` を知っているが、保守する人が1人で、本家より使う人が少ない。本家に替えるのはユーザーの決定）。ほかのフォーク（jdx/jactionlint など）は、本家の課題のスレッドで挙がっていた `@kjanat/actionlint` より検査の範囲を広げたもので、ここでは要らない。本家を npm やバイナリで入れる案（ShellCheck を別に入れることになり、PATH に無い手元では `run:` のスクリプトの検査が抜ける）。

**トレードオフ:** テストのツールが Bun test と Vitest の2つになる。テストの書き方の違いは各パッケージの README で補う。`make lint` に Docker が要る（ローカルの PostgreSQL のために、もともと全員が入れている。03_dev-setup.md 1章）。`-ignore` で外している間、actionlint はどのワークフローの `concurrency` の `queue` のキーも見ないので、その値は上のテストだけが守る。イメージの版は Dependabot が見ないので、05_operation-runbook.md 6.1 の月1回の依存の更新で上げる。

### ADR-023: 監視とログは Sentry と Cloud Logging

**状態・日付:** 採用（2026-10-01。2026-10-03 に Cloudflare の Workers Logs を外した。2026-10-11 にスマホの Sentry のプロジェクトを外した。2026-11-06 に Cloud Run のリクエストのログを保存しないことにした（ユーザーの決定）。2026-11-18 に、エラー率をそのログを数えるログベースの指標のまま数え、その指標を staging にも作ることにした（ユーザーの決定））

**決定:** エラーは Sentry（無料枠。プロジェクトは `moonx-web` と `moonx-api`）に送る。API のログは1行1つの JSON（`severity`・`message`・`requestId`・`userId`・`route`・`status`・`latencyMs`・`client`・`clientIp`）で標準出力に書き、Cloud Logging が集める。リクエスト ID は API が入口で作り（8.3）、エラーの応答と Sentry にも入れる。Cloud Run が書くリクエストのログは保存しない（URL をクエリ文字列ごと書くため。7.2「個人情報」）。死活確認は Cloud Monitoring の稼働時間チェック（`/api/health`）。詳細は11章。

**理由:** どれも無料枠で足りる。リクエスト ID で、利用者が見たエラーとログ・Sentry をつなげられる。

**捨てた案:** Google Cloud の Error Reporting（無料だが、Web のエラーとソースマップを扱えず、API だけになる）。Cloud Run のリクエストのログを保存したまま、検索と絞り込みの語とトークンを URL から外す（画面の URL・API・メールのリンクの作りが変わる）か、URL が残ると 7.2 と 29 の本文に書く（7.2 の約束を弱める）。どちらも 2026-11-06 にユーザーが選ばなかった。エラー率を Cloud Run の組み込みの指標 `run.googleapis.com/request_count` で数える（インスタンスに届かずに Cloud Run が返した 5xx を数えない）。2026-11-06 にリクエストのログを保存しないことと一緒にユーザーが選んだ案だったが、それを実装した Step 42b（無人ループ）は、ユーザーが定義したログベースの指標は除外したログも数えるので替えずに残し、2026-11-18 にユーザーがログベースの指標のままにすると決めた。

**トレードオフ:** Sentry の無料枠（月5,000件）を超えると届かなくなる。同じエラーが大量に出たら Sentry の側で間引く。アプリのログが出ない失敗（起動の失敗・タイムアウト・メモリ不足）は、URL を1件ずつ追えない（起動の失敗とメモリ不足は Cloud Run の system のログに出る。件数とステータスは、両方の環境で、リクエストのログを数えるログベースの指標に出る。11章）。

### ADR-024: プロフィール写真は Cloud Storage

**状態・日付:** 採用（2026-10-01）

**決定:** 4 アカウント設定の写真は、API が受け取って sharp（libvips）で 512×512 の WebP に縮め、Cloud Storage のバケット `{GCP_PROJECT_ID}-moonx-{env}-avatars`（公開読み取り、ファイル名は推測できない乱数）に置く。URL を `users.avatar_url` に入れる。API は Cloud Storage の JSON API を直接呼び、Cloud Run のサービスアカウントのトークン（メタデータサーバーから取る）で写真を書き込み、消す（Google のクライアントライブラリは使わない。呼ぶのは2つだけのため）。そのため、このバケットでは API のサービスアカウントにオブジェクトの作成と削除だけを許し（その2つの権限の独自のロール）、公開読み取りは `allUsers` にオブジェクトの閲覧だけを許す（`roles/storage.legacyObjectReader`。`roles/storage.objectViewer` は一覧も許し、誰でも乱数のファイル名を知れてしまう）。組織のポリシーが組織の外のアカウントにロールを付けることを禁じているので、このバケットにはタグ `allUsersIngress=True` を付け、タグの付いた資源だけを例外にする（2章「インフラ管理」。2026-12-15 のユーザーの決定）。消した写真はすぐに消えるよう、Cloud Storage の削除後の保持（soft delete。消したオブジェクトを既定で7日残す Cloud Storage の機能で、6.5 の論理削除とは別のもの）は使わない。local はバケットを使わず、ディスク（`./.data/avatars`。API の作業ディレクトリから数える）に置いて、API が `GET /api/avatars/{name}`（U9。公開）で返す。

**理由:** 写真は任意で小さいので、費用は月 $0.1 未満（Cloud Storage の無料枠は米国の3リージョンだけなので、asia-southeast1 のバケットには少しかかる）。バケット名は全体で一意なので、ほかのバケットと同じくプロジェクト ID を前に付ける。

**捨てた案:** Cloudflare R2（無料枠はあるが、API から書き込む鍵を Cloud Run に置き、もう1つの保存先を管理することになる）、クライアントだけで縮める（のちのネイティブでもう一度作ることになる）。組織のポリシーの例外を、バケットではなくプロジェクトに付ける（プロジェクトの中のどの資源にも、組織の外のアカウントのロールを付けられるようになる）。バケットを非公開にして API が写真を返す（U9 を staging・production にも置くことになり、写真を開くたびに Cloud Run が動く）。

**トレードオフ:** 公開読み取りなので、URL を知っていれば誰でも見られる（プロフィール写真なので許容する。乱数のファイル名で推測を防ぐ）。バケットのタグで組織のポリシーの例外を作れることは、Google のドキュメントの間で食い違っている（ドメインで制限された共有の説明はバケットを条件にできると書き、タグでの条件の説明は、この制約（タグを条件にできない古い種類の制約として Google のドキュメントが挙げるもの）はバケットなどのタグを条件にできないと書く）。2026-12-15 に `{GCP_PROJECT_ID}` で試し、タグの付いたバケットだけで `allUsers` を付けられ、タグの無いバケットでは断られることを確かめた。Google が後者の説明どおりに動きを変えると、写真のバケットの apply が 412 で止まる。そのときはタグをプロジェクトに付ける（捨てた案）かを決め直す。sharp はネイティブのライブラリで、バンドルに入れられない（`make build-api-image` は sharp を API の本番の依存としてイメージに入れる。2章「make ターゲット」）。Bun で動くことはプロトタイプのテストで、`oven/bun` のイメージ（`apps/api/Dockerfile` の linux/amd64）の中で 512×512 の WebP に変換できることは、手元で作ったイメージで確かめた（2026-11-04）。

### ADR-025: 部品は headless の部品＋自前のスタイル。Tailwind は使わない（ユーザー指定）

**状態・日付:** 採用（2026-10-01。Web の部分）。スマホの部分は保留（2026-10-11。ネイティブはPRD 6章のとおり Web のデザインが固まったあとの featureで作る。前の決定は @rn-primitives・@gorhom/bottom-sheet・react-native-unistyles。詳細はタグ `prototype-2026-10-11` の `docs/02-01_system-design-doc.md` の ADR-025）。

**決定:**

- **Web（`packages/ui-web`）**: 振る舞いとアクセシビリティは **React Aria Components**（キーボード操作・フォーカスの管理・ARIA・国際化された数値と日付の入力）。見た目は **vanilla-extract**（`*.css.ts` に型付きで書き、ビルド時に静的な CSS になる。実行時の処理なし）。大きさや種類の出し分けは `@vanilla-extract/recipes` の `recipe()`（例: `size: S | M | L | XL`、`variant: primary | secondary | negative`）。React Aria の状態は `data-*` 属性（`[data-hovered]`・`[data-pressed]`・`[data-focus-visible]`・`[data-disabled]` など）で書く。Popover と Tray の切り替えは、幅がトークンの `semantic.breakpoint.tablet` より狭いときに Tray（下からのシート）にする共通の部品で行う。
- **部品の名前と API**: design-spec 4.5 の Spectrum の名前にそろえる（例: `<Button variant="primary" size="M">`、`<StatusLight variant="partial">`）。のちのネイティブの部品も同じ名前と props にする。props の型は `packages/ui-web` で定義し、共通の部分（`size`・`variant` などの値の型）は `packages/ui-tokens` に手で書いて置く（`packages/ui-tokens/src/generated/` が `make tokens` の生成物、`src/types.ts` などそれ以外は手で書くファイル）。
- **画面にスタイルを書かない**: `apps/web` の画面は、部品と、レイアウトの部品（`Flex`・`Grid`。間隔はトークンの名前だけを受け取る。例: `gap="space-300"`）の組み合わせで作る。画面で vanilla-extract のパッケージ（`@vanilla-extract/css`・`@vanilla-extract/recipes` など `@vanilla-extract/` で始まるもの）を直接使うこと、`style` 属性に値を書くことは、Biome の `noRestrictedImports` と CI の検査で禁止する。必要な見た目が無ければ、design-spec 4.5 に部品を足してから `packages/ui-web` に作る。
- **スマホ（保留）**: ネイティブの feature で決める。部品の名前と props を Web にそろえる決まりは保つ。

**理由:** ユーザーが「Tailwind のクラスを画面に直接書かない」「React Aria などの headless の部品を使う」と指定した。振る舞いを実績のある部品に任せると、ダイアログのフォーカスの閉じ込め・キーボード操作・スクリーンリーダー対応を自分で作らずに済む（design-spec 4.1 の設問フォームのキーボード操作、6.0.6 のモーダルの決まり）。見た目を部品の中に閉じ込めると、画面ごとのばらつきが出ず、Spectrum を参考にしたデザインシステム（ADR-018）を守りやすい。vanilla-extract はトークンを型として扱えるので、`semantic` 以外の値を使うと型エラーになる。

**捨てた案:** Tailwind・NativeWind（ユーザーが、画面にクラスを直接書く形を使わないと指定した）、CSS-in-JS の実行時ライブラリ（比較の記録なし。vanilla-extract はビルド時に静的な CSS になり、実行時の処理が無い）。

**トレードオフ:** 部品のライブラリを最初に作る手間がかかり、画面を作る前に主要な部品（Button・TextField・TextArea・NumberField・Dialog / Tray・StatusLight・TableView など）をそろえる必要がある。vanilla-extract の Vite プラグインを TanStack Start のビルドに組み込む（動かない場合は、部品の CSS を `packages/ui-web` で事前にビルドして読み込む）。React Aria はネイティブでは動かないので、ネイティブを足すときは振る舞いの部品を別に選ぶ。

### ADR-026: i18n は i18next。英語だけで始め、多言語にできる作りにする

**状態・日付:** 採用（2026-10-01。2026-10-11 にスマホ（Hermes の `Intl` の確かめ）を外した。ネイティブの feature で確かめる）

**決定:** i18next ＋ react-i18next を Web で使い、API も同じカタログ（`packages/i18n`）を使う（通知の文・PDF の見出し・AI 書き出しの見出し・メール）。UI は英語だけで始め、文言はすべてカタログに置く。日付・数値・金額の書式は `Intl` を使う `packages/i18n` の関数に集め、初期は en-PH に固定する。詳細は9章。

**理由:** design-spec 1.2 で「UI は英語のみ。ただし多言語化できる作りは残す」と決めた。後から文言をカタログへ移すのは手間が大きいので、最初から分けておく。i18next は Web とサーバー（のちの React Native も）で同じライブラリとカタログを使え、複数形の規則も持つ。

**捨てた案:** FormatJS（react-intl。ICU の書式は強いが、サーバーとスマホでの使い方がそろえにくい）、Lingui（コンパイルの手順が増える）。

**トレードオフ:** 英語だけのうちは、カタログのキーを引く手間が増えるだけに見える。

### ADR-027: CI/CD は GitHub Actions、Google Cloud へは Workload Identity Federation

**状態・日付:** 採用（2026-10-01。2026-10-03 に Worker のシークレットを外し、2026-10-11 に EAS を外した。2026-10-12 に Workload Identity Federation と GitHub の環境を `main` に限った。2026-11-04 に、Google Cloud のトークンを作れるジョブで依存のコードを動かさない決まりを足した。2026-11-05 に、production の承認を1回に戻すため、マイグレーションをデプロイのジョブの中の、トークンに届かないコンテナに移した。どちらもユーザーの決定）

**決定:** CI/CD は GitHub Actions（ワークフローは 04_deployment-procedure.md 2章）。Google Cloud へは Workload Identity Federation で入り、サービスアカウントの鍵を作らない。WIF のプロバイダの条件は、このリポジトリの `main` で動くワークフロー（OIDC トークンの `repository` が `<org>/moonx` で、`ref` が `refs/heads/main`）に限る。Google Cloud を使うワークフロー（`build.yml`・`deploy.yml`・`db-backup.yml`）はどれも `main` で動き、PR の `ci.yml` は Google Cloud を使わない。`pull_request_target` と `workflow_run` で動くワークフローは作らない（PR から始まっても `ref` が `main` になり、この条件を通ってしまうため）。Google Cloud のトークンを作れるジョブ（`id-token: write`）では、リポジトリの依存のコード（`make install` が入れるもの）をトークンに届かせない。ランナーの上では Bun も依存のコードも動かさず、依存を動かすのは、トークンを作る値も認証のファイルも渡さないコンテナの中だけにする（`deploy.yml` のマイグレーション）。`id-token: write` はジョブのどのステップからでもトークンを作れ、デプロイ用のサービスアカウントは1つで production にも出せるので、依存に紛れた悪いコード（Actions のキャッシュの Bun を差し替えたものも）にトークンを作らせないため。依存と Bun を動かすほかの作業（テスト・ビルド・`promote-check`）はトークンの無いジョブに分ける（どのジョブがトークンを持ち、何を動かしてよいかは 04_deployment-procedure.md 2章。`scripts/workflows.test.ts` が確かめる）。GitHub の環境は `staging`・`production`（デプロイに承認を要する）・`production-backup`（バックアップと KPI の集計に使う読み取り専用の接続だけを持つ。承認なし）・`staging-db-cleanup` と `production-db-cleanup`（期限の切れた行を消すロールの接続だけを持つ。承認なし。ADR-032）で、どれも `main` からだけ使える（ADR-016）。依存の脆弱性は Dependabot のアラートで知る。シークレットの置き場所は次の2つに分ける: Cloud Run が使うものは Secret Manager、CI が使うものは GitHub の環境かリポジトリ（2章「CI のシークレットと変数」）。

**理由:** コードが GitHub にあり、PR・レビュー・昇格の PR とそのまま組み合わせられる。Workload Identity Federation なら、漏れると困る長期の鍵をどこにも置かない。シークレットは、それを使う実行環境のそばに置くのが一番漏れにくい。

**捨てた案:** Cloud Build（Google Cloud の中で完結するが、PR との連携が GitHub Actions より手間）。マイグレーションを、環境を使う別のジョブ（トークンなし）にする（2026-11-05 まで）: 承認が2回要り、2回目を待つ間はマイグレーションを当てた DB で前の版が動き、マイグレーションの前の記録を承認の前に書くので、承認しなかった版まで当たったかもしれない版に数えた。デプロイのジョブを環境の外に置いて承認を1回にする: そのジョブだけを再実行すると承認なしで production に出せる（04_deployment-procedure.md 2章「production の承認」）。

**トレードオフ:** 非公開のリポジトリでは GitHub Actions の無料の実行時間に上限がある。シークレットの置き場所が2つに分かれるので、ローテーションの手順を 05_operation-runbook.md にまとめる。トークンを作れるジョブを分けたので、ジョブが増える: `build.yml` はイメージをファイルにしてワークフローの成果物（1日で消える）で push のジョブに渡す。`deploy.yml` は、GitHub が環境を使うジョブごとに承認を求めるので、環境を使うジョブをデプロイのジョブ1つにして、production の昇格の承認を1回にし、マイグレーションはそのジョブの中のコンテナで動かす（04_deployment-procedure.md 2章「マイグレーションのコンテナ」）。コンテナの中で apt から make を入れるので、Debian のパッケージの配布に届かないとマイグレーションの前で止まる（記録はマイグレーション中のまま。再実行で直る）。

### ADR-028: DB のバックアップは毎日の pg_dump

**状態・日付:** 採用（2026-10-01。2026-11-04 に、書き込むアカウントの権限を作成だけにし、名前に時刻を入れた。ユーザーの決定）

**決定:** 定期実行の GitHub Actions（`db-backup.yml`。環境 `production-backup`）が毎日1回、production の DB を読み取り専用のロール `moonx_backup_ro` で `pg_dump -Fc` し、`gs://{GCP_PROJECT_ID}-moonx-backups/production/<日時>.dump`（日時は UTC の秒まで。`2026-11-05T181703Z` の形）に上げる（`make db-backup ENV=production`）。バケットは30日で自動削除する（Cloud Storage の削除後の保持（soft delete。消したオブジェクトを残す Cloud Storage の機能で、6.5 の論理削除とは別のもの）は使わない。使うと消したファイルが既定で7日残り、7.2「個人情報」の30日を超える）。書き込みに使うサービスアカウント（`build.yml` などと同じ。2章「CI のシークレットと変数」）には、オブジェクトの作成だけを許す。名前に時刻を入れるので、同じ日に取り直しても別のファイルになり、上書きも削除も要らない。上げるときに同じ名前のファイルがあれば断る（`ifGenerationMatch=0`）。書き込むアカウントはバックアップを消せず、読めない（読む権限は運用の担当だけが持つ。05_operation-runbook.md 6.2）。戻し方と、戻す練習（頻度を含む）は 05_operation-runbook.md。

**理由:** 標準の `pg_dump` なら、DB を乗り換えても同じ方法で取れて戻せる（ADR-008）。

**捨てた案:** Neon の履歴からの復元だけに頼る（無料プランでは戻せる期間が短い）。

**トレードオフ:** 失うかもしれないのは最大で約1日分。GitHub Actions の定期実行は遅れることがある。バックアップの取得で Neon の計算時間を使う。削除したアカウントの情報は、バックアップから消えるまで最大30日残る（7.2）。

### ADR-029: API の回数制限は2段にする

**状態・日付:** 採用（2026-10-03 に3段から2段にした。ドキュメントへの反映は 2026-10-11）。前の決定（2026-10-01）の③（外側の守りとして Cloudflare の無料のレート制限ルール1つを `/api/auth/*` にかける）は、Cloudflare をやめたので無くなった（ADR-004。ユーザー承知）。

**決定:** 回数は、API の入口のプラグイン（以下「入口のプラグイン」）と Better Auth の2つが、同じ DB のテーブル `rate_limits` に記録して数える。

- ① **Better Auth の回数制限**（本体の `rateLimit` 設定。IP ごと）: 秘密を受け取らない認証のパス（`get-session` など）にかける。キーは Better Auth が決める（接頭辞 `app:` を使わない）。
- ② **入口のプラグイン**（Elysia のプラグイン）: すべてのリクエスト（`/api/*` と静的ファイル）の前に入り、呼び出し元の IP（7.2）とリクエスト ID（8.3）を決め、アクセスログを書く。`/api/auth/*` の本体の大きさ（1MB。超えたら 413 `PAYLOAD_TOO_LARGE`）も確かめる。回数を数えるのは、下に挙げるパスだけ。キーは接頭辞 `app:` で始め、Better Auth のキーとぶつからない。
  - IP ごと: 秘密を受け取る認証のパス（Better Auth の6つのパス。5.4）と U5（招待からの新規登録）を、パスをまたいで1つの枠で数える（キー `app:ip:auth:<IP>`）。Better Auth はパスごとにしか数えられないので、これらのパスでは Better Auth の数え方を止める（5.4）。DB の死活確認（Z2）も IP ごとに数える（キー `app:ip:health-db:<IP>`）。
  - ユーザーごと: 招待の送信・再送（W4・W5・AD9）、PDF の作成、AI 書き出し・取り込み、アカウントの削除のパスワード確認（キー `app:user:<上限の名前>:<userId>`）。
  - 上限の回数と時間の幅は 7.2「レート制限」に書く。どの時間の幅も、毎日の削除が古い行とみなすまでの1日（ADR-032）より短くする。
- IP は、入口のプラグインがリクエストごとに1回だけ決めた値（7.2「呼び出し元の IP」）を、① と ② の両方が使う。キーの `<IP>` には、IPv6 なら先頭の /64 にまとめた値を入れる（7.2「レート制限」）。

**理由:** Better Auth の回数制限は Better Auth のエンドポイントにしか効かない。アプリの API の上限は「誰が」で数える必要があり（Resend の1日100通や PDF の CPU を守る）、ログインの後にしか分からないので API の中で数える。DB に記録すれば、Cloud Run が複数台でも数がそろい、Redis が要らない（ADR-011）。

**捨てた案:** 比較の記録なし（前の決定の③は、上の「状態・日付」のとおり Cloudflare をやめたので外した）。

**トレードオフ:** 回数の記録のたびに DB への書き込みが増える（上限をかけるのは重い操作と秘密を受け取るパスだけにして抑える）。前段で数える守りが無いので、大量のリクエストは Cloud Run まで届く（台数の上限は3台。ADR-007）。

### ADR-030: 言語は TypeScript（ユーザー指定）

**状態・日付:** 採用（2026-10-01。この ADR を書いたのは 2026-10-11。それまでは他の ADR の前提としてだけ書かれていた）

**決定:** アプリ（`apps/*`）・共有パッケージ（`packages/*`）・スクリプト（`scripts/`）は TypeScript で書く。例外は `scripts/doc-lint.sh` と `.githooks/pre-commit`（DRAFT が配る検出点）と `scripts/draft-loop.sh`（DRAFT の無人ループの駆動スクリプト）で、シェルのまま使う。型チェックは `make typecheck`。

**理由:** ユーザーの希望（design-spec 9.3）。Eden Treaty の型の共有（ADR-006）、Drizzle のスキーマ（ADR-009）、トークンの型（ADR-025）も、どれも TypeScript を前提にしている。

**捨てた案:** 比較の記録なし（ユーザー指定）。

**トレードオフ:** 型チェックの時間が CI にかかる。

### ADR-031: Web を PWA にする

**状態・日付:** 採用（2026-10-11。ユーザーの決定）

**決定:**

- **マニフェスト**（`/manifest.webmanifest`）: `name` と `short_name` は下の「名前」、`display` は `standalone`、`start_url` と `scope` は `/`、`theme_color` と `background_color` はトークン（`semantic` の地の色）から作る。`make tokens` が生成する（ADR-018）。
- **アイコン**: 形と色は design-spec 4.4「アプリのアイコン」に従う。ここは作り方だけを持つ: `make tokens` がトークンから SVG を作り、PNG（favicon 32、`apple-touch-icon` 180、192、512、maskable 512）は SVG から sharp で作る。生成物（`packages/ui-tokens/src/generated/pwa/`）は手で直さず、Web のビルドが `/icons/` に出す。
- **Service Worker**（`/sw.js`。`apps/web` の Service Worker のソースに、ビルドしたアセットの一覧を vite-plugin-pwa の `injectManifest` で埋め込む）:
  - キャッシュするのは画面の外側だけ: `_shell.html`、ビルドしたアセット、フォント、アイコン。ランディング（`index.html`）と 29・30 の HTML はキャッシュしない。フォントのうち事前にキャッシュする（インストールのときに取る）のは欧文と等幅の書体の woff2 だけ。日本語の書体の字の範囲ごとのファイル（1つの太さで100を超える）は事前にキャッシュせず、使われたときに実行時にキャッシュする（CacheFirst。ADR-018）。新しい版が切り替わったら、そのビルドに無い日本語の書体のファイルをキャッシュから消す。
  - `/api/*` はキャッシュせず、必ずネットワークに出す（オフラインでも代わりの応答を返さない）。
  - 画面のパスへのナビゲーションはネットワークを先に使い、オフラインのときだけキャッシュした `_shell.html` を返す（API が meta を入れた最新の HTML を使うため）。
  - 入力をオフラインで受けて後で送る仕組みは作らない（入力には接続が要る。ADR-021）。
  - 新しい版の Service Worker が待っているときは、design-spec の表示で再読み込みを促し、利用者が選んだときだけ切り替える（`skipWaiting` を自動では呼ばない）。選んだら、待っている版に切り替えてから画面を読み込み直す。表示を出すとき（別のタブで切り替わったときと、離脱の確認で留まったときを含む）は design-spec 6.0.6。
  - 開いている画面は、表に戻ったときと1時間ごとに新しい版を問い合わせる（画面の移動ではページを読み込まないので、ブラウザ任せでは開いたままの画面が新しい版を見つけない）。
  - 登録は本番のビルドだけで行い、Vite の開発サーバーでは登録しない。
- **パスと見出し**（API が返す。ADR-004）:

  | パス | Content-Type | Cache-Control |
  |---|---|---|
  | `/manifest.webmanifest` | `application/manifest+json` | `no-cache` |
  | `/sw.js` | `text/javascript; charset=utf-8` | `no-cache`（新しい版をすぐ見つけるため） |
  | `/icons/icon-192.png`・`/icons/icon-512.png`・`/icons/icon-maskable-512.png`・`/icons/apple-touch-icon.png`・`/icons/favicon.png`・`/icons/icon.svg` | `image/png`・`image/svg+xml` | `public, max-age=86400` |

- **iPhone の案内**: iPhone の Safari で開いたときだけ、「ホーム画面に追加」の手順を案内する（閉じられる。場所と文面は design-spec）。iPhone はインストールを勧める表示を自動では出さないため。
- **名前**: マニフェストの `name` と `short_name` はサービス名（design-spec 1.2「配り方と名前」）。

**理由:** 最初に公開するのは Web だけで、スマホではホーム画面に追加して使う（2026-10-11 のユーザーの決定）。画面の外側だけをキャッシュすれば、起動が速くなり、オフラインでも「オフライン」と出せる。データをキャッシュしないので、古い内容や他の人のデータを見せる危険が無い（ADR-011）。

**捨てた案:** データもキャッシュしてオフラインで読めるようにする（古い内容を見せる危険と、キャッシュを人ごとに分ける手間が大きい）、Service Worker を置かずマニフェストだけにする（ホーム画面に追加はできるが、オフラインのときに何も出せない）。Service Worker の作り方の vite-plugin-pwa の `generateSW` は、比較の記録なし（`/api/*` を必ずネットワークに出す決まりを自前のコードで書くため、`injectManifest` にした）。

**トレードオフ:** iPhone では、メールの招待のリンクはホーム画面のアプリではなく Safari で開く。ホーム画面のアプリと Safari ではログインが別になる（ユーザー承知）。Service Worker の更新を利用者が選ぶまで、古い版の画面が残る。

### ADR-032: 期限の切れたセッションと古い回数制限の行は毎日の定期実行で消す

**状態・日付:** 採用（2026-11-18。期限の切れたセッションを消すことはユーザーの決定。どこで動かすかは Step 42d で、下の制約から決めた）。2026-11-28（Step 42e）に、回数制限の行も同じ扱いで消すことにし（2026-11-18 の決定と同じ扱いにすることは Step 42e の点検で決めた）、消せる行を2つのビューに絞り（テーブルに権限を付けた形から）、名前を変えた（セッションのほかの行も消すため。どの環境にもまだ作っていなかった）: ワークフローとターゲットを `session-cleanup` から `db-cleanup` に、GitHub の環境を `{env}-session-cleanup` から `{env}-db-cleanup` に、ロールを `moonx_session_cleanup` から `moonx_cleanup` に。

**決定:** 定期実行の GitHub Actions（`db-cleanup.yml`）が毎日1回、staging と production のそれぞれで、次の2つを消す（`make db-cleanup ENV=...`）。

- `sessions` の、期限（`expires_at`）が切れた行。期限は最後に期限を延ばした時から30日で、使ったときに前に延ばしてから1日以上たっていれば延びる（5.4「セッション」の「有効期限30日、毎日更新」。Better Auth の `expiresIn` と `updateAge`）ので、最後に使ってから29〜30日で切れる
- `rate_limits` の、最後のリクエスト（`last_request`）から1日（`packages/db` の `RATE_LIMIT_STALE_AFTER_MS`）を過ぎた行。どの上限の時間の幅（7.2「レート制限」。今は長くて1時間）もこれより短いので、時間の幅を過ぎた行と同じく無い行と同じに数え、消してもどの判定も変わらない。時間の幅を1日以上にするときは、`RATE_LIMIT_STALE_AFTER_MS` をその幅より長くする（ビューを作り直すマイグレーションが要る。マイグレーションは API より先に当たるので、同じ昇格でよい）。`RATE_LIMIT_STALE_AFTER_MS` を短くするときは、それ以上の長さの時間の幅を無くした版を先に出し、次の昇格で短くする（同じ昇格だと、マイグレーションの後もしばらく動く今の版の上限の行を、時間の幅の中で消してしまう。04_deployment-procedure.md 4.1 の expand / contract と同じ考え方）。API は、これより短くない時間の幅（入口のプラグインの上限と、Better Auth の設定と規則）を数えずにエラーにするので、そういう上限を足すと、その上限を数えるテストが落ちる（Better Auth の設定は API の起動のときに落ちる。`apps/api/src/rate-limit.ts`）

消すのは、2つのビュー `expired_sessions`（`sessions` の期限の切れた行）と `stale_rate_limits`（`rate_limits` の古い行）からだけ（6.3。`security_barrier`）。環境ごとに1つのジョブで、GitHub の環境 `staging-db-cleanup`・`production-db-cleanup`（承認なし。`main` からだけ使える）を使う。その環境が持つのは、その環境のブランチのロール `moonx_cleanup` の接続文字列（`DATABASE_URL_DIRECT`）だけで、このロールが持つ権限は2つのビューの `DELETE` だけ。ビューを通した削除は、ビューの持ち主の権限で元のテーブルの行を消し、消せるのはビューの条件に合う行だけになる（PostgreSQL の文書の CREATE VIEW「Updatable Views」）。どの列も読めないので、トークン・IP・User-Agent・回数制限のキーを読めず、列を読む条件を足して消す行を選ぶこともできない。ほかのテーブルは読めも変えもできない（作り方は 03_dev-setup.md 5.4 K）。ジョブは Google Cloud に入らず（`id-token: write` を持たない）、ランナーに PostgreSQL 17 のクライアントを apt で入れてから（`kpi.yml` と同じ）、make と psql だけを動かす（リポジトリの依存のコードも Bun も動かさない。`scripts/workflows.test.ts` が確かめる）。

ビューは、バックアップ・6.2 の戻し方・API を変えない。`pg_dump` はビューの定義だけを書き、行を読まない（バックアップのロールの権限は変わらない。`make test-api` のバックアップのテストは、ビューのある DB を 03 5.4 E と同じ権限のロールで取れることと、取ったものを `pg_restore --no-owner --no-privileges` で戻した DB のスキーマ（ビューを含む）が元と同じであることを確かめる）。`pg_restore --no-privileges` で戻すとビューは戻り、`moonx_cleanup` の権限だけが戻らないので付け直す（下のトレードオフ）。API はビューを使わず、テーブルの持ち主のロールのまま動く。

**理由:** 期限が切れた後に Cookie を送られない行は、だれも読まないので消えず、IP と User-Agent ごとアカウントの削除まで残っていた（7.2「個人情報」）。回数制限の行（キーに IP かユーザーの id を含む）も、API が消すのは同じ上限のリクエスト（Better Auth の行は、Better Auth が数えるどれかのリクエスト）が次に来たときだけ（7.2「レート制限」）なので、利用者のいない日が続くと残り続けていた。利用者のいない日が続いても消えるように、利用者のリクエストに頼らない定期実行にする。DB のロールには要る権限だけを渡す（ADR-028 の読み取り専用のロールと同じ考え方）。ビューに絞ると、接続が漏れても、期限内のセッションを消して利用者をログアウトさせることも、回数制限の行を消して数え直させる（パスワードを試す回数の上限を外す）こともできない。

**捨てた案:**

- API の中で消す（リクエストのついでや、インスタンスのタイマー）: Cloud Run は既定でリクエストの間だけ CPU を割り当て、リクエストが無いと0台になるので、利用者のいない日が続くと消えない。API の接続（所有者のロール）で消すので、要る権限だけにできない
- Cloud Scheduler から API の内部のエンドポイントか Cloud Run のジョブを呼ぶ: 呼ぶためのサービスアカウントと内部のエンドポイントの認証（Cloud Run のジョブならデプロイのたびの版の更新）が増える。ADR-014 で持たないことにした形（Cloud Scheduler と `/internal/cron`）でもある
- `db-backup.yml` のジョブで消す: そのジョブは Google Cloud のトークンを作れ、環境 `production-backup` は読み取り専用の接続だけを持つ（ADR-028）ので、消せる接続を足せない。staging の分も消せない
- PostgreSQL の拡張（pg_cron）の定期実行: Neon の設定に頼る（ADR-008）
- テーブルに権限を付ける（`sessions` の `expires_at` の `SELECT` と行の `DELETE`。Step 42d の形。`rate_limits` も同じく `last_request` の `SELECT` と行の `DELETE`）: 消す条件を Makefile の SQL が持つので、接続が漏れると、期限内のセッション（全員がログアウトする）と時間の幅の中の回数制限の行（回数が数え直しになる）も消せる。ビューにしても、作る手間と付け直す手間は変わらない
- 行単位のセキュリティ（このロールだけに効くポリシー）: `pg_dump` は既定で `row_security` を off にし、行単位のセキュリティがかかる表を、それを越えられないロールで取るとエラーで止まる（PostgreSQL の文書の pg_dump `--enable-row-security`）。テーブルの持ち主ではなく `BYPASSRLS` も持たないバックアップのロール `moonx_backup_ro`（ADR-028）では、6.2 のバックアップが取れなくなる。`--enable-row-security` を付けて取ると、ポリシーが見せる行だけのバックアップになる。バックアップのロールに全部の行を見せるポリシーを足してこれで取る形は、ポリシーが欠けたり違ったりすると、エラーにならずに一部の行だけのバックアップになる。バックアップのロールに `BYPASSRLS` を付ける形は、読み取り専用のロールに行単位のセキュリティを越える力を足す（ビューならバックアップのロールに何も足さない）
- `SECURITY DEFINER` の関数で消す（ロールにはその関数の `EXECUTE` だけを渡す）: テーブルとビューに権限を持たないので、下のトレードオフのロックはかけられない。ただ、6.2 の戻し方（`pg_restore --no-privileges`）では権限が戻らず、関数は既定で PUBLIC が `EXECUTE` できる（PostgreSQL の文書の「Privileges」）ので、戻した後はバックアップのロールを含むだれでも呼べ、29 の本文（How we protect it）の、バックアップのジョブは読み取り専用のアカウント（read-only account）で読むという説明が、付け直すまで成り立たない（ビューは既定で PUBLIC に何も許さない）。関数は Drizzle のスキーマ（6.3）に書けないので、`schema.ts` の外で定義を持つことにもなる

**トレードオフ:** 期限が切れてから消えるまで、最大で約1日残る（回数制限の行は最後のリクエストから最大で約2日。GitHub Actions の定期実行が遅れると、その分長くなる）。`moonx_cleanup` の接続が漏れると、ビューに `LOCK` をかけて元のテーブル（`sessions`・`rate_limits`）ごとロックし、トランザクションを開いたままにして、ログインしている人のリクエストと回数を数えるリクエストを止められる（`DELETE` の権限があればどのロックもかけられ、ビューのロックは定義の中のテーブルにも及ぶ。PostgreSQL の文書の LOCK。テーブルに権限を付ける形でも同じ）。権限では防げないので、漏れたら 05_operation-runbook.md 3.14 でパスワードを替え、そのロールの接続を切る。GitHub Actions の定期実行が止まると（失敗、公開のリポジトリで60日のあいだ活動が無いときの自動の無効化）消えなくなるので、05_operation-runbook.md 6.1 で毎週確かめる。人が行う初期設定（ロール・GitHub の環境・シークレット）が環境ごとに増える（03_dev-setup.md 5.4 H・K）。権限はビューに付けるので、ビューを作り直すマイグレーション（`sessions`・`rate_limits` のテーブルか、ビューが読む列を作り直すときも、先にビューを消すので作り直しになる）の後と、DB を戻した後は付け直す（04_deployment-procedure.md 4.1・05_operation-runbook.md 5章・6.2）。消す条件（`RATE_LIMIT_STALE_AFTER_MS` を含む）を変えるには、ビューを作り直すマイグレーションが要る。staging のブランチを毎日起こすので、Neon の計算時間を少し使う。

---

## 4. ルーティング

画面の存在・目的・レイアウト・認証要否は design-spec 3章が正。ここはルートと画面の対応だけを持つ。Web は TanStack Router のファイルルート。のちのネイティブアプリも**同じパス**にする（招待やパスワード再設定のメールのリンク、通知のリンクを同じパスで開けるように。ADR-001）。

- `$workspaceId` などは URL のパラメータ。ワークスペースに属する画面は `/w/$workspaceId/` の下に置き、他のワークスペースの URL を開いたら design-spec 6.0.6 の「権限がない」を出す。アイデアの画面で、アイデアが URL のワークスペースに属さないとき（両方に所属する人が、別のワークスペースのパスにアイデアの id を付けて開いたとき）も「権限がない」を出す（URL のワークスペースのロールで、別のワークスペースのアイデアを出さないため）。
- 自己分析（10・11）は本人のもので、どのワークスペースのパスから開いても中身は同じ。Viewer として開いているワークスペースの `/w/$workspaceId/self-analysis...` を開いたら、自分の個人用ワークスペースの同じパスへ移す（design-spec 6.11）。
- 作成の取り消し（5.11）で論理削除したアイデア・プランのパスは、無いものとして design-spec 6.0.6「見つからない」を出す。
- モーダル（M1〜M8）とパネル（PNL-1・PNL-2）はルートを作らず、検索パラメータで開く: `?modal=new-idea|evidence|save-version|go-no-go|create-plan|share|switch-workspace|update-template`、`?panel=comments|history&target=<targetType>:<targetId>[:<targetKey>]`。モーダルを開くと履歴に1つ足し、ブラウザの戻る（スマホの戻るの操作）でモーダルが閉じる。閉じる操作（×・Esc・Cancel など）は、その画面で開いたモーダルなら足した1つを戻り、URL から直接開いたモーダルなら今の履歴の項目から `modal` を外す（どちらも、閉じた後の戻るで同じモーダルが開き直さない）。パネルも同じく、閉じた状態から開くと履歴に1つ足し、閉じるとその1つを戻る（URL から開いたパネルは `panel`・`target` を外す）。開いたまま別のパネルや別の対象に替えるときは、今の履歴の項目を書き換える。画面の中の移動（一覧の項目を選ぶ・絞り込みを変える）は、開いているパネルの `panel`・`target` を引き継ぐ。開いた後に画面の中で移ってから閉じるときは、戻らずに今の履歴の項目から `panel`・`target` を外す（戻ると移動まで取り消すため。移る前の履歴の項目は、パネルを開いた状態のまま残る）。
- 検索パラメータで開くモーダルは、開ける人と状態だけに出す（どのモーダルを誰がどの状態で開けるかは design-spec 3.8・6.x）。開けない人・状態の画面で `?modal=` を開いたら、何も出さず、判断に要るデータを読み終えた時点で、今の履歴の項目から `modal` と `about` を外す（置き換える。履歴は足さない）。URL に残すと、後で開ける状態に変わったとき（Restore、ほかの人が記録した Proceed の読み直し、Viewer からの役割の変更など）に、押していないモーダルが開くため。読み込み中には外さない。キャッシュにある古いデータを読み直している間も読み込み中とみなす（読み終えると開けるモーダルを消さないため。例: 19 で Proceed を記録した後の 13 の `?modal=create-plan`）。開いた後は、開いている間に開けなくなっても URL から外さない（閉じるまで残すことと、送ったときに断られた理由を出すことは design-spec 6.0.6 のモーダルの決まり）。画面そのものを出さないとき（「権限がない」「見つからない」、25 を Viewer として開いたなど）は、モーダルの判断をしないので URL から外さない（出ていたモーダルが画面と一緒に消えることは design-spec 6.0.6）。役割の変更で別のワークスペースの同じ画面へ移ったとき（10・11 と自己分析の 24・25。design-spec 2.2・6.11）は、移った先で判断し直す。design-spec 3.8・6.x がモーダルごとに別の決まりを持つときは、そちらに従う。検索パラメータで開く入力（14・16 の `new=1` と 14 の `presetSupports`）と、履歴の項目の state で開く入力（15 の New competitor）も、モーダルと同じく扱う（新しい行を足せない人・状態では開かずに URL か state から外し、開いた後は閉じるまで残す）。
- M9（ログインし直し）は 401 のときにだけ開くので、ルートも検索パラメータも持たない（8.2）。
- `target` の書式は2つ。項目は `<targetType>:<targetId>[:<targetKey>]`（`targetKey` に `:` を含んでもよい）で、その項目のコメントのスレッド（C1）と項目の履歴（H1 の `targetType`・`targetId`・`targetKey`）に使う。画面全体は `container:<containerType>:<containerId>[:<sectionKey>,...]`（`containerType` は `self_analysis` / `validation` / `business_plan` / `idea`。`sectionKey` は画面が持つ節のキーで、複数ならカンマでつなぐ。21 の `execution:{種類}` のように `:` を含んでもよい。画面と節の対応は 6.3 の末尾）で、画面全体の履歴（H1）と、画面のコメントの一覧（C1）に使う。画面のコメントの一覧は、その画面の項目のスレッドと、アイデアの中の画面ではアイデアへのコメント（対象 `idea:<ideaId>`）をまとめて出す（ヘッダーの 💬。design-spec 6.0.1・6.0.4）。どちらにも当てはまらない値は、パネルを開かない。
- モーダルが対象の項目を持つとき（M2 の根拠シート）は `?modal=evidence&about=<targetType>:<targetId>[:<targetKey>]` とする。`about` の書式は `target` の項目と同じで、パネルの `target` と同時に使える（パネルを開いたまま根拠シートを開ける）。M2 を Fact のボタンから開いたこと（付けた根拠で Fact にする。design-spec 6.0.3）は、URL ではなく、開いたときに足した履歴の項目の state に持つ（戻る・進む・再読み込みでも保たれる。URL から開いた M2 は Fact から開いたものとして扱わない）。
- M8 は `?modal=update-template&about=<templateKind>:<targetId>`（`templateKind` は `self_analysis` / `validation` / `business_plan`、`targetId` は自己分析・検証・プランの id）で開く。`about` が無いとき、画面の対象と食い違うとき、操作できない人が開いたとき、アーカイブ済みのアイデア・案と、保存した版を開いている 20（どちらも読み取り専用。design-spec 6.0.7）では開けない。開けないときと開いた後の扱いは、上の検索パラメータで開くモーダルの決まりのとおり（何も出さずに URL から外し、Restore で開き直さない。開いた後の M8 は design-spec 6.0.6・6.0.7）。
- 認証が要るルートで未ログインなら `/login?next=<元のパス>` へ移る。
- `/dev/components` は部品の確認用ページ。開発サーバー（`import.meta.env.DEV`）だけで開き、本番のビルドには入らず、開くと Not Found になる。

| ルート | 画面（design-spec 参照） | 補足 |
|---|---|---|
| `/` | 1 ランディング | ビルド時に HTML を作る |
| `/privacy` | 29 プライバシーポリシー | 公開。ビルド時に HTML を作る。本文は9章「規約のページの本文」 |
| `/support` | 30 サポート | 同上 |
| `/login` | 2 ログイン / 新規登録（ログイン） | `?next=<戻る先のパス>&error=<エラーコード>&requestId=<…>`（`error` は 2 に出す状態。例: `ACCOUNT_SUSPENDED`、Google のログインの失敗。`requestId` は、Google のログインの失敗の転送に API が付ける、その転送の応答のリクエスト ID（8.3）。想定外のエラーの `Ref` に使う。5.4） |
| `/forgot-password` | 2（パスワード再設定のメールを送る） | |
| `/reset-password` | 2（新しいパスワードを決める） | `?token=`（メールのリンク） |
| `/invite/$token` | 2（新規登録）、または 3 の ①（ログイン済み） | 出し分けは design-spec 6.16 |
| `/welcome` | 3 オンボーディング | `?step=invite|profile|done&token=&new=1`（`new=1` は招待から登録した直後の人。① の後に ② ③ を出す（ワークスペースなしの招待は登録で受諾済みなので ② ③ だけ）。付かなければ ① だけ（既存のアカウント）か、`token` も無ければ ② ③。6.16） |
| `/account` | 4 アカウント設定 | |
| `/notifications` | 8 通知 | `?filter=unread` |
| `/w/$workspaceId` | 5 ダッシュボード | |
| `/w/$workspaceId/ideas` | 6 アイデア一覧 | `?stage=&decision=&proposer=&archived=&sort=&q=&selected=` |
| `/w/$workspaceId/decisions` | 7 決定ログ | `?kind=&idea=&recordedBy=&from=&to=&selected=` |
| `/w/$workspaceId/settings` | 9 ワークスペース設定 | |
| `/w/$workspaceId/self-analysis` | 10 自己分析ホーム | |
| `/w/$workspaceId/self-analysis/$sectionKey` | 11 設問フォーム（自己分析） | `?q=<設問 ID>`（フォーカスする設問） |
| `/w/$workspaceId/team` | 12 メンバーの自己分析 | `/w/$workspaceId/team/$userId` で選んだ人を開く |
| `/w/$workspaceId/ideas/$ideaId` | 13 検証ホーム | |
| `/w/$workspaceId/ideas/$ideaId/questions/$sectionKey` | 11 設問フォーム（検証の 01 / 02 / 10） | `?q=` |
| `/w/$workspaceId/ideas/$ideaId/research` | 14 調査ログ | `?supports=&source=&entry=<research_log_entry の id>&new=1&presetSupports=`（`new=1` で新しい調査ログの入力を開き、`presetSupports` の確認項目のタグを付けておく（`SupportsCheck` をカンマでつなぐ。例: `local_price,permits`）。`supports` は一覧の絞り込み） |
| `/w/$workspaceId/ideas/$ideaId/competitors` | 15 競合・代替 | `?view=cards|table&q=V.04.SURVIVOR_PATTERNS&row=<competitor の id>`（`q` はその設問を開いてフォーカスし、`row` はその競合の Dialog を開く。design-spec 6.10） |
| `/w/$workspaceId/ideas/$ideaId/assumptions` | 16 前提・リスク | `?tab=assumptions|risks&row=<assumption か risk の id>&new=1`（`new=1` で今のタブの新しい行の入力を開く。14 と同じ） |
| `/w/$workspaceId/ideas/$ideaId/costs` | 17 費用 | `?row=<cost_item の id か template_key>&tab=initial|monthly_fixed|variable`（`row` はその行を見える位置へ出して金額の欄を開き（スマホは行のシートを開く）、`tab` はその表を見える位置へ出す） |
| `/w/$workspaceId/ideas/$ideaId/economics` | 18 損益・シナリオ | `?field=<EconomicsField>&q=V.08.WORTH`（`field` はその数字の欄を開き（スマホはその行のシートを開く）、`q` はその設問を開いてフォーカスする。15 と同じ） |
| `/w/$workspaceId/ideas/$ideaId/decide` | 19 判定 | |
| `/w/$workspaceId/ideas/$ideaId/plans/$planId` | 20 プランホーム | `?version=<plan_version の id>`（版の読み取り専用表示） |
| `/w/$workspaceId/ideas/$ideaId/plans/$planId/items/$itemNo` | 21 プラン項目の編集 | `$itemNo` は 1〜30。`?q=&version=<plan_version の id>`（P4 の `versionId`。版の読み取り専用表示から項目を開くとき） |
| `/w/$workspaceId/ideas/$ideaId/plans/$planId/execution` | 22 実行管理 | `?tab=milestones|launch|kpis|questions|actions&item=&assignee=me|<user の id>&assigneeName=&status=`（`item` は詳細に出す execution_item の id。`tab` が無ければ `item` の種類のタブ、どちらも無ければ milestones。`assignee`・`assigneeName`・`status` は Next Actions の絞り込みで、`assigneeName` は名前を書いた担当（大文字と小文字を区別しない。1〜60文字。`assignee` と一緒には持たず、両方あれば `assigneeName` を読まない）、`status` は todo / doing / done） |
| `/w/$workspaceId/ideas/$ideaId/plans/$planId/pitch` | 23 Pitch Deck | `?variant=one|five&version=`（`variant` を省くと1分版、`version` を省くと今のプラン。design-spec 6.14） |
| `/w/$workspaceId/ai/export` | 24 AI 書き出し | `?source=self_analysis|validation|business_plan&id=&scope=&returnTo=`（`id` は検証かプランの id で、自己分析には付けない。`scope` は範囲の初期値で、書き出しのヘッダーの `scope:` と同じ書き方（`all`・`part:a`・`part:b`、またはセクションのキーを `,` でつなぐ。検証は 13 のセクションのキー（`06-08` など）、プランの項目は2桁のキー。design-spec 6.6 規則）。X2 の `sections` に無いキーは捨て、何も残らなければ全体。`returnTo` は 24 を開いた画面のパスで、同じワークスペースの `/w/$workspaceId` の下のパスだけを受け付け、ほかは無いものとして扱う。自己分析の 24・25 を Viewer として開いているワークスペースで開いたら、10・11 と同じく自分の個人用ワークスペースの同じ画面へ移す） |
| `/w/$workspaceId/ai/import` | 25 AI 取り込み | `?target=self_analysis|validation|business_plan&id=&scope=&returnTo=`（`id`・`scope`・`returnTo` の書き方は 24 と同じ。`scope` は振り分けの範囲（design-spec 6.7「取り込み先」）。`returnTo` は反映の後と Cancel・Close で戻る画面で、無いときは取り込み先のホーム（13・20・10）） |
| `/admin/templates` | 26 管理: テンプレート一覧 | `?kind=` |
| `/admin/templates/versions/$versionId` | 27 管理: テンプレート編集 | `?node=<section か question の id>`、または設定のノード `name`（どの種類も） / `ai-prompt`（自己分析のテンプレートだけ。ほかの版で指定されたら何も選ばない） / `cost-defaults` / `check-rules` / `execution-presets` |
| `/admin/users` | 28 管理: ユーザーとワークスペース | `?tab=users|workspaces|invitations` |

API のルートは5章。API が返す Web の静的なファイルのうち、画面でないもの: `/robots.txt`（`apps/web/public/`。`/`・`/privacy`・`/support` だけを許し、ほかはクロールさせない）、`/manifest.webmanifest`・`/sw.js`・`/icons/*`（ADR-031）。返し方とキャッシュの見出しは ADR-004。

## 5. API設計

### 5.1 共通の決まり

| 項目 | 決まり |
|---|---|
| 基準のパス | アプリの API は `/api/v1`、Better Auth は `/api/auth`、死活確認は `/api/health`、API の仕様書は `/api/docs`（staging だけ。文書の JSON は `/api/docs/json`。ADR-006） |
| 値の正 | API が検査する入力の値（必須・文字数・範囲・形式・ファイルの種類と大きさ）の正は design-spec 6.0.8「入力の規則」。この章の API の表と 6.3 の check 制約は値を書かずに 6.0.8 を参照する（check 制約が値を持つときは 6.0.8 と同じ値にする）。期限（招待・パスワード再設定のリンク・再認証）と、画面に出す件数の正も design-spec（6.16・各画面）。変えるときは design-spec を先に直す |
| 認証 | Better Auth のセッション（HttpOnly Cookie）。公開と書いたもの以外はログインが要る（未ログインは 401 `UNAUTHENTICATED`） |
| 形式 | JSON（UTF-8）。項目名は camelCase。ID は UUID の文字列。日付だけの値は `"2026-10-01"`、日時は UTC の ISO 8601 で、ミリ秒の3桁と `Z` を付ける（`"2026-10-01T02:00:00.000Z"`。表示はクライアントが利用者のタイムゾーンで行う） |
| 金額・率 | 金額は number（ワークスペースの通貨。自己分析は自己分析の通貨）。率は 0〜1 の小数（35% は `0.35`）。DB は numeric、API で number に変換する |
| 部分更新 | 1つの項目は `PATCH`（送った項目だけ変える）、キーで決まる項目（回答・数字）は `PUT .../{key}` で作るか更新する |
| 同時編集 | 項目を更新するリクエストは、読んだときの `lockVersion` を送る。違えば 409 `CONFLICT` と相手の内容を返す。「自分の内容で上書きする」は同じ内容に `force: true` を付けて送る（ADR-019）。まだ行が無い項目（未回答の設問など）の `lockVersion` は `0`。一覧に出る行（調査ログ・競合・費用行など）は作成時の `lockVersion` が 0、キーで決まる項目（回答・数字）は最初の保存で 1 になる。何も変えないリクエストは `lockVersion` を上げず、履歴も書かない。版が食い違う保存は、保存されている内容と照らして決まる 422（保存されている値の無い項目を Fact か Assumption にする送信、保存されている入力方式で使わない値など）より先に 409 `CONFLICT` を返す（本体だけで決まる 422 はそれより先に返す）。キーで決まる項目を同時に作られて負けたときは、`force: true` でも 409 `CONFLICT`（`current` を読んでからやり直す。`lockVersion` 0 の保存が、すでにある行に当たったとき）。ただし、送った内容が保存されている内容と同じ更新は、版が食い違っても、`lockVersion` 0 の保存がすでにある行に当たっても 409 にせず、何も書かずに 200 で通す（両方が同じ内容のときに衝突の確認を出さないため。I2 PATCH・V3・V7 PATCH・V9 PATCH・V11 PATCH・V14 PATCH・V16・S3・P2 PATCH・P5・P10 PATCH・X3 のすべて。V4・V5 は根拠を必ず付けるか外すので、内容が同じ更新にならない）。V4・V5 は根拠の付け外しのたびに、対象の項目の `lockVersion` を上げる。V3 の「Mark as reviewed」（5.7）は回答の数字を見た時刻だけを変え、`lockVersion`・`updated_at`・変更履歴を変えない（V17・P11 の並べ替えと同じ。ADR-020）。版が食い違えば `force: true` でも 409 `CONFLICT` を返す |
| 一覧 | `?cursor=&limit=`（既定50、上限200）。応答は `{ items, nextCursor }`。`cursor` は並べ替えた結果へのオフセット（上限 1,000,000）で、読めない値は 422 `VALIDATION_FAILED`（`details[0].path` は `cursor`）。件数の少ない一覧（競合・費用行など）はページに分けず `{ items }` |
| 権限 | 下の表の記号。O = Owner、M = Member、V = Viewer（いずれもその資源が属するワークスペースのロール）、本人 = 自分のもの（自己分析は持ち主、アカウントと通知は自分）、書いた人 = そのコメントを書いた人、対象を読める人 = その項目を読めるロール（自己分析は本人と、共有先のワークスペースの O・M）、コメントできる人 = その対象に C1 の POST ができる人（7.1）、Admin = 運営者、ログイン = ログインしていれば誰でも、公開 = ログイン不要。足りなければ 403 `FORBIDDEN`、ワークスペースに所属していなければ 403 `NO_ACCESS`、無ければ 404 `NOT_FOUND`。権限の対応の全体は 7.1 |
| アーカイブ | アーカイブしたアイデア・プランの中身を変えるリクエスト（コメントを書く・元に戻すを含む）は、ロールにかかわらず 409 `ARCHIVED`（design-spec 6.8） |
| エラー | 8章の形式（`{ "error": { "code", "message", "requestId", ... } }`） |
| 論理削除したアイデア・プラン | 作成の取り消し（5.11）で論理削除したアイデア・プラン（`deleted_at` がある）は、どの API でも無いものとして扱う（読む・書く・一覧・計算のすべて。404 `NOT_FOUND`） |
| 計算 | 損益分岐・シナリオ・確認項目・F/A/U の内訳・工程は `packages/domain` の関数で計算して返す（保存しない）。クライアントは入力中は同じ関数で自分で計算し、保存の応答では計算結果を返さない（画面を開いたときと、保存の後に必要な画面だけ取り直す） |
| 変更履歴 | 変更履歴の対象（design-spec 6.0.5）を変える API は、すべて `change_history` に書く（ADR-020）。下の「履歴」列に書いた `source` を付ける。V17・P11 の並べ替えと V3 の「Mark as reviewed」は変更履歴の値を変えないので書かない |
| キャッシュ | 応答はすべて `Cache-Control: no-store`（ADR-011） |
| クライアントの種類 | Web は、保存のたびに `X-Moonx-Client` を付ける（アプリの API（`/api/v1`）の、保存を含めて状態を変えるリクエスト（GET・HEAD 以外）のすべてに付ける）。そのときの画面の幅がトークンの `semantic.breakpoint.tablet` より狭ければ `web_mobile`、それ以外は `web`。API は変更履歴の `client` とログに記録する（PRD の K-08・K-16「スマホの幅の画面からの入力の割合」の集計に使う）。値が無い・知らない値なら `unknown` と記録し、拒否はしない。ネイティブの値（`ios`・`android`）は、ネイティブの feature で足す |

**対象の指し方（TargetRef）**: コメント・変更履歴・根拠は、同じ形で項目を指す。

| `type` | `id` | `key` |
|---|---|---|
| `self_analysis_answer` | 自己分析の id | 設問 ID（例: `SA.WHY.1`） |
| `validation_answer` | 検証の id | 設問 ID（例: `V.01.WHO`、`V.08.WORTH`） |
| `economics_input` | 検証の id | `field_key`（例: `selling_price`） |
| `plan_answer` | プランの id | 設問 ID（例: `P.01.1`） |
| `pitch_slide` | プランの id | `{版の種類}.{スライドのキー}`（例: `five.market`） |
| `idea` | アイデアの id | なし（アイデアの概要） |
| `business_plan` | プランの id | なし（プランのヘッダ。変更履歴だけ） |
| `template_version` | 自己分析・検証・プランの id | `self_analysis` / `validation` / `business_plan`（固定している版。テンプレートの移行の履歴だけ） |
| `research_log_entry` / `competitor` / `assumption` / `risk` / `cost_item` / `execution_item` | 行の id | なし |

キーで決まる項目は、まだ行が無くても（未回答でも）指せる。

### 5.2 共通の型

```ts
// ---- 基本 ----
type UUID = string;
type DateOnly = string;   // "2026-10-01"
type DateTime = string;   // "2026-10-01T02:00:00.000Z"
type Role = "owner" | "member" | "viewer";
type Fau = "fact" | "assumption" | "unknown";
type FauState = "empty" | "unclassified" | "fact" | "fact_no_evidence" | "assumption" | "unknown"; // design-spec 6.0.3
type Confidence = "low" | "medium" | "high";
type DecisionValue = "proceed" | "hold" | "drop";
type GoNoGoValue = "launch" | "delay" | "stop";
type Stage = "validation" | "planning" | "launch_prep";
type CheckKey = "competitors" | "local_price" | "costs" | "break_even" | "permits" | "demand_signal";
type CheckState = "not_started" | "partial" | "done";
type SupportsCheck = "local_price" | "permits" | "demand_signal";
type SourceType = "google_maps_reviews" | "website" | "social_media" | "public_data" | "news_report" | "store_observation" | "price_check" | "other";
type CostCategory = "initial" | "monthly_fixed" | "variable";
type EconomicsField = "selling_price" | "operating_days" | "target_margin" | "units_conservative" | "units_expected" | "units_strong" | "units_capacity"
  | "reachable_customers_month" | "purchases_per_customer_month";  // 18 の入力（V15・V16）。DB の economics_field
type ExecutionType = "milestone" | "launch" | "kpi" | "open_question" | "next_action";
type ExecutionStatus = "todo" | "doing" | "done" | "open" | "resolved";
type LaunchTiming = "t_minus_30" | "t_minus_7" | "launch_day" | "first_30" | "days_31_90" | "other";
type TemplateKind = "self_analysis" | "validation" | "business_plan";
type AnswerType = "long_text" | "short_text" | "choice" | "amount_with_reason" | "table" | "linked_metric" | "execution_view";
type HistorySource = "manual" | "ai_import" | "revert" | "template_migration" | "duplicate" | "plan_draft";
type TargetType = "self_analysis_answer" | "validation_answer" | "economics_input" | "plan_answer" | "pitch_slide" | "idea"
  | "research_log_entry" | "competitor" | "assumption" | "risk" | "cost_item" | "execution_item"
  | "business_plan"       // プランのヘッダ（案の名前・Business Name・Prepared By）。変更履歴だけ
  | "template_version";   // 自己分析・検証・プランが固定しているテンプレートの版。テンプレートの移行の履歴だけ

interface TargetRef { type: TargetType; id: UUID; key?: string | null; }
interface Page<T> { items: T[]; nextCursor: string | null; }

interface UserRef {
  id: UUID; displayName: string; avatarUrl: string | null;
  badge: null | "former_member" | "suspended" | "deleted";   // 名前に添える表示（design-spec 6.16・6.17）。deleted のとき displayName は "Deleted user"（U7 が書いたカタログの `app:userBadge.deleted` の文。Web の UserName は deleted なら displayName でなく、カタログのこの文を出す）。重なれば deleted、former_member（そのワークスペースにもういない）、suspended の順に1つ。表示がワークスペースに属さないとき（自己分析の変更履歴と衝突の相手、運営者の画面）は former_member を付けない
}

interface Versioned { lockVersion: number; updatedAt: DateTime | null; updatedBy: UserRef | null; }

// 画面の移動先。クライアントが4章のルートに変換する
interface LinkTarget {
  screen: number;                 // design-spec の画面番号
  workspaceId?: UUID; ideaId?: UUID; planId?: UUID; userId?: UUID;
  sectionKey?: string; questionKey?: string; rowId?: UUID; field?: EconomicsField;
  tab?: string; itemNo?: number; panel?: "comments" | "history"; target?: TargetRef;
  newEntry?: boolean; presetSupports?: SupportsCheck[];   // 14 の新しい調査ログの入力を開き、裏付ける確認項目のタグを付けておく（Next steps の「Check permits」など）
}

// ---- F/A/U と根拠 ----
interface Evidence {
  id: UUID;                                   // evidence_links.id
  kind: "research_log" | "url";
  researchLog: { id: UUID; observedOn: DateOnly | null; topic: string; sourceType: SourceType | null; deleted: boolean } | null;
  url: string | null;
  note: string | null;
}
interface Classification {
  fau: Fau | null;
  confidence: Confidence | null;              // fau = "assumption" のときだけ
  state: FauState;                            // 値の有無・fau・有効な根拠の数から決まる
  evidence: Evidence[];                       // 削除済みの調査ログを指すものも含む（deleted: true）
}
interface ClassificationInput { fau: Fau | null; confidence?: Confidence | null; }
interface FauBreakdown {
  fact: number; factNoEvidence: number;        // factNoEvidence は fact の内数
  assumption: { total: number; low: number; medium: number; high: number };
  unknown: number; unclassified: number; empty: number;
}

// ---- テンプレート ----
interface TemplateQuestion {
  key: string;                    // 設問 ID（design-spec 6.6）
  sectionKey: string;
  title: string; prompt: string; example: string | null; hint: string | null;
  answerType: AnswerType;
  options: QuestionOptions | null;
  displayCondition: Record<string, string[]> | null;  // 例: { "V.02.OCEAN": ["Red", "Mixed"] }
  hasFau: boolean;
  usesMetrics: string[];          // 設問の reference の metrics の指定のキー（design-spec 6.4 の主要指標。形は 6.3 の末尾）。検証の設問は横にその値を出し、材料が回答の後に変わったら知らせる（5.7「数字が変わった」）。持たない設問は []
}
type QuestionOptions =
  | { kind: "choice"; choices: string[] }                                   // 例: ["Red", "Blue", "Mixed"]
  | { kind: "table"; columns: { key: string; label: string; type: "text" | "number" | "percent" | "money" }[] }   // percent は 0〜1 の小数で持つ（5.1）。money はワークスペースの通貨の金額
  | { kind: "linked_metric"; metricKeys: string[] }                         // design-spec 6.4 の主要指標のキーのうち 21 が出せるもの（5.13 AD6 の unknown_metric_key）
  | { kind: "execution_view"; executionType: ExecutionType };
interface TemplateSection {
  key: string; part: "a" | "b" | null; title: string;
  subtitle: string | null;        // 見出しの横の短い言い換え（自己分析の「Why do I want this?」など。design-spec 6.2・9.3）
  guidance: string | null; questions: TemplateQuestion[];
}
interface TemplateRef { versionId: UUID; versionNumber: number; newerVersion: { versionId: UUID; versionNumber: number } | null; }

// ---- 計算結果（packages/domain。design-spec 6.4 の計算仕様） ----
type MetricReason = "needs_price" | "needs_monthly_costs" | "needs_expected_sales" | "needs_startup_costs"
  | "margin_not_positive" | "target_margin_unreachable" | "not_recovered"
  | "empty" | "unknown"                        // unknown は、入力そのものを出す主要指標（selling_price・capacity_units_day・cost_row:*）の入力が Unknown のとき
  | "needs_reachable_customers" | "needs_purchases_per_customer";  // 到達できる顧客数・1人の月の購入回数の入力が無いときの理由。保存済みのスナップショットにも入る
interface MetricValue {
  value: number | null;                       // 丸める前の値。計算できなければ null
  bound: "exact" | "lower" | "upper" | "approximate";   // lower = 「+」、upper = 「≤」（費用に未入力・Unknown の行があるとき）、approximate = 「≈」（どちらにずれるか決まらないとき。design-spec 6.4 の損失の ROI）
  reason: MetricReason | null;                // value が null の理由。value も reason も null は、売上 0 の営業利益率で、ダッシュ記号で表示する
}
interface CostTotal { amount: number | null; isLowerBound: boolean; unknownRows: number; emptyRows: number; }
interface ScenarioColumn {
  key: "break_even" | "conservative" | "expected" | "strong" | "capacity";
  unitsPerDay: MetricValue; unitsPerMonth: MetricValue; revenue: MetricValue;
  variableCostTotal: MetricValue; operatingProfit: MetricValue; operatingMargin: MetricValue;
  exceedsCapacity: boolean;
}
interface EconomicsResult {
  variableCostPerUnit: MetricValue; contributionMargin: MetricValue; contributionMarginRate: MetricValue;
  breakEvenUnitsMonth: MetricValue; breakEvenUnitsDay: MetricValue; breakEvenRevenue: MetricValue;
  targetMarginUnitsMonth: MetricValue; targetMarginUnitsDay: MetricValue;
  scenarios: ScenarioColumn[];                 // 5列
  paybackMonths: MetricValue; simpleRoi: MetricValue;
  totals: { initial: CostTotal; monthlyFixed: CostTotal; variablePerUnit: CostTotal };
  defaultsUsed: { operatingDays: boolean; targetMargin: boolean };
  warnings: ("margin_not_positive" | "target_margin_unreachable" | "break_even_above_capacity"
    | "conservative_exceeds_capacity" | "expected_exceeds_capacity" | "strong_exceeds_capacity" | "costs_incomplete")[];
}
type KeyMetrics = Record<string, MetricValue>;   // キーは design-spec 6.4「主要指標」の1つの値のもの（initial_cost_total・reachable_units_month など。packages/domain の KEY_METRIC_KEYS と、費用行の初期値ごとの cost_row:{キー}）。scenario_table と scenario:* は表の形なので EconomicsResult.scenarios から読む

// ---- 確認項目と Next steps（design-spec 6.1） ----
interface CheckResult {
  key: CheckKey; state: CheckState;
  count: number | null;                        // 競合の件数・シグナルの件数など
  params: Record<string, number>;              // テンプレートの基準値。competitors は { min, max }（min はテンプレートの基準値。max は目安の上限で、テンプレートに持たず常に 5 を返す。design-spec 6.1）、local_price は { pricedCompetitors, researchLogs }、permits と demand_signal は { researchLogs }、costs と break_even は {}（例: 競合 { min: 3, max: 5 }）
  detail: { emptyRows?: number; missing?: ("price" | "monthly_costs" | "initial_amount" | "monthly_amount")[] } | null;
  link: LinkTarget | null;        // NextStep.link と同じく、呼んだ人が入れない行き先は null（design-spec 6.1）
}
interface NextStep {
  kind: "add_evidence" | "classify" | "start_customer_problem" | "check" | "start_section" | "check_unknowns" | "ready_to_decide" | "review_numbers";
  count: number | null; checkKey: CheckKey | null; sectionKey: string | null;   // count は、add_evidence・classify・check_unknowns・review_numbers では該当の件数（review_numbers は数字が変わった回答の数。5.7 V1）、check では costs の未入力の行数（0 のときは null）と competitors の基準値 min、それ以外は null
  link: LinkTarget | null;        // 呼んだ人が入れない行き先（Viewer の 19、14 の新しい調査ログの入力）は null。クライアントはリンクにせず文として出す（design-spec 6.1）
}

// ---- 衝突（409 CONFLICT の error.current） ----
interface ConflictCurrent { value: unknown; lockVersion: number; updatedAt: DateTime; updatedBy: UserRef | null; }   // value は保存されている項目の中身で、変更履歴の before / after と同じ形（回答なら { text, fau, confidence, evidenceIds }。形の正は packages/db/src/history-values.ts）
```

### 5.3 エンドポイント一覧

| # | メソッド | パス | 権限 | 画面 |
|---|---|---|---|---|
| 認証（Better Auth。5.4） | | | | |
| A1 | POST | `/api/auth/sign-in/email` | 公開 | 2 |
| A2 | POST | `/api/auth/sign-in/social` | 公開 | 2 |
| A3 | GET | `/api/auth/callback/google` | 公開 | — |
| A4 | POST | `/api/auth/sign-out` | ログイン | 共通ナビ・4 |
| A5 | GET | `/api/auth/get-session` | ログイン | 共通 |
| A6 | POST | `/api/auth/request-password-reset` | 公開 | 2 |
| A7 | POST | `/api/auth/reset-password` | 公開（トークン） | 2 |
| A8 | POST | `/api/auth/change-password` | ログイン（パスワードがある人） | 4 |
| U8 | POST | `/api/v1/me/password` | ログイン（パスワードが無い人） | 4 |
| アカウントと招待（5.4） | | | | |
| U1 | GET | `/api/v1/me` | ログイン | 共通・4 |
| U2 | PATCH | `/api/v1/me` | ログイン | 3・4 |
| U3 | PUT / DELETE | `/api/v1/me/avatar` | ログイン | 3・4 |
| U9 | GET | `/api/avatars/{name}` | 公開（local だけ。staging・production は Cloud Storage の URL を直接開く） | 3・4 |
| U4 | GET | `/api/v1/invitations/by-token/{token}` | 公開 | 2・3 |
| U5 | POST | `/api/v1/invitations/by-token/{token}/sign-up` | 公開 | 2 |
| U6 | POST | `/api/v1/invitations/by-token/{token}/accept` | ログイン | 3 |
| U7 | POST | `/api/v1/me/delete` | ログイン（本人） | 4 |
| ワークスペース（5.5） | | | | |
| W0 | POST | `/api/v1/workspaces` | ログイン | M7 |
| W1 | GET / PATCH | `/api/v1/workspaces/{workspaceId}` | O,M,V / O | 9・M7 |
| W2 | GET | `/api/v1/workspaces/{workspaceId}/members` | O,M,V | 9・20・21・22 |
| W3 | PATCH / DELETE | `/api/v1/workspaces/{workspaceId}/members/{userId}` | O（DELETE は本人も。`userId` に `me`） | 4・9 |
| W4 | GET / POST | `/api/v1/workspaces/{workspaceId}/invitations` | O | 9 |
| W5 | POST | `/api/v1/invitations/{invitationId}/resend` | O・Admin | 9・28 |
| W7 | DELETE | `/api/v1/invitations/{invitationId}` | O・Admin | 9・28 |
| W8 | GET | `/api/v1/workspaces/{workspaceId}/mention-candidates` | O,M,V（自己分析の対象は O,M だけ） | PNL-1 |
| ダッシュボードとアイデア（5.6） | | | | |
| D1 | GET | `/api/v1/workspaces/{workspaceId}/dashboard/ideas` | O,M,V | 5 |
| D2 | GET | `/api/v1/workspaces/{workspaceId}/dashboard/self-analyses` | O,M | 5 |
| D3 | GET | `/api/v1/workspaces/{workspaceId}/dashboard/due-soon` | O,M,V | 5 |
| D4 | GET | `/api/v1/workspaces/{workspaceId}/dashboard/activity` | O,M,V | 5 |
| I1 | GET / POST | `/api/v1/workspaces/{workspaceId}/ideas` | O,M,V / O,M | 6・M1 |
| I2 | GET / PATCH | `/api/v1/ideas/{ideaId}` | O,M,V / O,M | 6・13 |
| I3 | POST | `/api/v1/ideas/{ideaId}/duplicate` | O,M | 6・13 |
| I4 | POST | `/api/v1/ideas/{ideaId}/archive`・`/restore` | O,M | 6・13 |
| 検証（5.7） | | | | |
| V1 | GET | `/api/v1/ideas/{ideaId}/validation` | O,M,V | 13 |
| V2 | GET | `/api/v1/validations/{validationId}/questions/{sectionKey}` | O,M,V | 11 |
| V3 | PUT | `/api/v1/validations/{validationId}/answers/{questionKey}` | O,M | 11・15・18 |
| V4 | POST | `/api/v1/validations/{validationId}/evidence` | O,M | M2 |
| V5 | DELETE | `/api/v1/evidence/{evidenceId}` | O,M | M2 |
| V6 | GET / POST | `/api/v1/validations/{validationId}/research-log` | O,M,V / O,M | 14・M2 |
| V7 | GET / PATCH / DELETE | `/api/v1/research-log/{entryId}` | O,M,V / O,M / O,M | 14 |
| V8 | GET / POST | `/api/v1/validations/{validationId}/competitors` | O,M,V / O,M | 15 |
| V9 | PATCH / DELETE | `/api/v1/competitors/{competitorId}` | O,M | 15 |
| V10 | GET / POST | `/api/v1/validations/{validationId}/assumptions`・`/risks` | O,M,V / O,M | 16 |
| V11 | PATCH / DELETE | `/api/v1/assumptions/{id}`・`/api/v1/risks/{id}` | O,M | 16 |
| V12 | GET | `/api/v1/validations/{validationId}/costs` | O,M,V | 17 |
| V13 | POST | `/api/v1/validations/{validationId}/cost-items` | O,M | 17 |
| V14 | PATCH / DELETE | `/api/v1/cost-items/{costItemId}` | O,M | 17 |
| V15 | GET | `/api/v1/validations/{validationId}/economics` | O,M,V | 18 |
| V16 | PUT | `/api/v1/validations/{validationId}/economics/{fieldKey}` | O,M | 18 |
| V17 | PUT | `/api/v1/validations/{validationId}/{list}/order`（`list` = `competitors` / `assumptions` / `risks` / `cost-items`） | O,M | 15・16・17 |
| V18 | GET | `/api/v1/ideas/{ideaId}/decision-context` | O,M | 19 |
| V19 | POST | `/api/v1/ideas/{ideaId}/decisions` | O,M | 19 |
| 自己分析（5.8） | | | | |
| S1 | GET / PATCH | `/api/v1/me/self-analysis` | 本人 | 10 |
| S2 | GET | `/api/v1/me/self-analysis/sections/{sectionKey}` | 本人 | 11 |
| S3 | PUT | `/api/v1/me/self-analysis/answers/{questionKey}` | 本人 | 11 |
| S4 | POST | `/api/v1/me/self-analysis/complete`・`/reopen` | 本人 | 10 |
| S5 | PUT | `/api/v1/me/self-analysis/shares` | 本人 | M6 |
| S6 | GET | `/api/v1/workspaces/{workspaceId}/self-analyses` | O,M | 12 |
| S7 | GET | `/api/v1/workspaces/{workspaceId}/self-analyses/{userId}` | O,M（共有済みのみ） | 12 |
| プラン（5.9） | | | | |
| P1 | GET / POST | `/api/v1/ideas/{ideaId}/plans` | O,M,V / O,M | 13・20・M5 |
| P2 | GET / PATCH | `/api/v1/plans/{planId}` | O,M,V / O,M | 20 |
| P3 | POST | `/api/v1/plans/{planId}/archive`・`/restore` | O,M | 20 |
| P4 | GET | `/api/v1/plans/{planId}/items/{itemNo}` | O,M,V | 20・21 |
| P5 | PUT | `/api/v1/plans/{planId}/answers/{questionKey}` | O,M | 21 |
| P6 | GET / POST | `/api/v1/plans/{planId}/versions` | O,M,V / O,M | 20・M3 |
| P7 | GET | `/api/v1/plans/{planId}/go-no-go-context` | O,M | M4 |
| P8 | POST | `/api/v1/plans/{planId}/go-no-go` | O,M | M4 |
| P9 | GET / POST | `/api/v1/plans/{planId}/execution-items` | O,M,V / O,M | 20・21・22 |
| P10 | PATCH / DELETE | `/api/v1/execution-items/{itemId}` | O,M | 21・22 |
| P11 | PUT | `/api/v1/plans/{planId}/execution-items/order` | O,M | 22 |
| P12 | GET | `/api/v1/plans/{planId}/pitch-deck` | O,M,V | 23 |
| P13 | GET | `/api/v1/plans/{planId}/pitch-deck.pdf` | O,M,V | 23 |
| AI 往復（5.10） | | | | |
| X1 | GET | `/api/v1/ai/export` | O,M（自己分析は本人） | 24 |
| X2 | GET | `/api/v1/ai/import/context` | O,M（自己分析は本人） | 24・25 |
| X3 | POST | `/api/v1/ai/import/apply` | O,M（自己分析は本人） | 25 |
| 決定ログ・コメント・履歴・通知（5.11） | | | | |
| L1 | GET | `/api/v1/workspaces/{workspaceId}/decision-log` | O,M,V | 7・13 |
| L2 | GET | `/api/v1/decision-log/{entryId}` | O,M,V | 7 |
| C1 | GET / POST | `/api/v1/comments` | 対象を読める人 | PNL-1 |
| C2 | PATCH / DELETE | `/api/v1/comments/{commentId}` | 書いた人 | PNL-1 |
| C3 | POST / DELETE | `/api/v1/comments/{commentId}/resolve` | コメントできる人（自己分析へのコメントは Viewer を除く） | PNL-1 |
| H1 | GET | `/api/v1/history` | 対象を読める人（自己分析は本人だけ） | PNL-2 |
| H2 | POST | `/api/v1/history/{entryId}/revert` | O,M（自己分析は本人） | PNL-2 |
| H3 | POST | `/api/v1/history/batches/{batchId}/revert` | O,M（自己分析は本人） | PNL-2・M8 |
| N1 | GET | `/api/v1/notifications` | ログイン | 8 |
| N2 | GET | `/api/v1/notifications/unread-count` | ログイン | 共通ナビ |
| N3 | POST | `/api/v1/notifications/{id}/read`・`/api/v1/notifications/read-all` | ログイン | 8 |
| テンプレートの移行（5.12） | | | | |
| T1 | GET | `/api/v1/template-migrations/preview` | O,M（自己分析は本人） | M8 |
| T2 | POST | `/api/v1/template-migrations` | O,M（自己分析は本人） | M8 |
| 運営者（5.13） | | | | |
| AD1 | GET | `/api/v1/admin/templates` | Admin | 26 |
| AD2 | POST | `/api/v1/admin/template-versions/{versionId}/draft` | Admin | 26 |
| AD3 | GET / PATCH | `/api/v1/admin/template-versions/{versionId}` | Admin | 27 |
| AD4 | POST / PATCH / DELETE | `/api/v1/admin/template-versions/{versionId}/sections`、`/api/v1/admin/template-sections/{id}`、`/api/v1/admin/template-sections/{id}/questions`、`/api/v1/admin/template-questions/{id}` | Admin | 27 |
| AD5 | PUT | `/api/v1/admin/template-versions/{versionId}/order`・`/cost-defaults`・`/check-rules`・`/execution-presets` | Admin | 27 |
| AD6 | POST | `/api/v1/admin/template-versions/{versionId}/validate`・`/publish` | Admin | 27 |
| AD7 | GET | `/api/v1/admin/users`・`/api/v1/admin/workspaces`・`/api/v1/admin/invitations` | Admin | 28 |
| AD8 | POST | `/api/v1/admin/users/{userId}/suspend`・`/reactivate` | Admin | 28 |
| AD9 | POST | `/api/v1/admin/invitations` | Admin | 28 |
| AD10 | POST | `/api/v1/admin/templates/import` | Admin | 26 |
| 内部 | | | | |
| Z1 | GET | `/api/health` | 公開（DB に触れない） | 監視 |
| Z2 | GET | `/api/health/db` | 公開（IP ごとの回数制限。7.2） | デプロイ後の確認 |
| Z3 | GET | `/api/docs`・`/api/docs/*`（文書の JSON `/api/docs/json` と、画面のファイル） | 公開（staging だけ。production は出さない。ADR-006） | 開発 |

### 5.4 認証・アカウント・招待

**Better Auth のエンドポイント（A1〜A8）**: 本体と応答の形は Better Auth が決める（版で名前が変わることがあるので、実装時は使う版のドキュメントに合わせる）。moonx の設定は次のとおり。

| 項目 | 設定 |
|---|---|
| メール＋パスワード | 有効。`disableSignUp: true`（新規登録は U5 だけ）。パスワードの規則は design-spec 6.0.8。Better Auth は長さを UTF-16 の単位で数え、6.0.8 は文字で数えるので、Better Auth の `minPasswordLength` は 8、`maxPasswordLength` は 256（128文字の倍）にして規則に合うパスワードを拒まない幅にし、新しいパスワード（A7・A8 の `newPassword`）は `hooks.before` で 6.0.8 の規則（`packages/schemas` の `passwordSchema`）で確かめる（合わなければ 422 `VALIDATION_FAILED`。Better Auth の形）。パスワード再設定のリンクの期限は design-spec 6.16。リンクは `BETTER_AUTH_URL` の `/reset-password?token=…`（4章）で、メールの文面は design-spec 6.16。メールが送れなくても A6 の応答は変えず（登録の有無を明かさないため。送るのは登録のあるメールだけなので、応答を変えると分かってしまう）、API のログに `error` で書く。同じ理由で、A6 は登録の有無にかかわらず、受け取ってから2秒たってから答える（送信を待つ時間で登録の有無が分からないように）。送信はその2秒の中で終える（Cloud Run は応答の後に CPU を割り当てないので、応答の後に続けた送信は止まりうる。ADR-007）。2秒で終わらなければ送信をやめ、送れなかったときと同じく API のログに `error` で書く（Resend が受け取っていれば届く）。Google だけで登録した人も、A6・A7 でパスワードを作れる（メールを受け取れることで本人を確かめる。U8 の再認証の時間は、ログイン中の端末から作るときの決まり）。再設定すると他のセッションを消し、`hooks.after`（`/reset-password`）でそのユーザーの新しいセッションを作って Cookie を返す（ログインした状態で 5 へ。design-spec 6.16） |
| Google | 有効。`disableImplicitSignUp: true`。新規登録は招待の画面（`/invite/$token`）からだけ `requestSignUp: true` と `additionalData: { invitationToken: <その画面のトークン> }` で始め、`callbackURL` を `/welcome?step=invite&token=…&new=1`、`errorCallbackURL` を `/login?error=…` にする。4 の [Log in again]（design-spec 6.16。U7・U8 の再認証の時間のためのログインのやり直し）は、`callbackURL` を `/account`、`errorCallbackURL` を `/login?next=/account` にする。2 からのログインは、`callbackURL` を `next` の値（無ければ `/`。最後に開いたワークスペースはログインの前には分からないので、ログイン済みの人をそこの 5 へ移す 1 を通る。design-spec 5章「認証」）にする。`errorCallbackURL` を持たない失敗（OAuth の state が期限切れ・偽物）も `onAPIError.errorURL` で `/login?error=…` へ送る（Better Auth のエラーのページを使わない）。Google のトークン（アクセス・リフレッシュ・ID）は持たない（ログインにしか使わないため。`accounts` の該当の列は空にし、ログインのたびに書き直す設定（`updateAccountOnSignIn`）も止める） |
| 新規登録の制限 | Google の新規登録だけで動く（U5 はアダプターを通さず、自分で招待を確かめる。ADR-010）。`databaseHooks.user.create.before`: 始めた画面の招待（`additionalData.invitationToken` のトークンの招待。クライアントが送る値なので、招待を引く鍵にだけ使う）が有効（`pending` かつ期限内）で、そのメールが Google のメールと同じ（大文字小文字を区別しない）でなければ、またメールが確認済みでなければ（Google が `email_verified` を返さない）`INVITATION_REQUIRED` で拒否する（design-spec 6.16 の「招待のメールと同じメールの Google アカウントだけ」）。招待は、Google のプロフィールを受け取ったとき（Google の設定の `mapProfileToUser`。ユーザーを作るトランザクションの前）に引いて確かめ、`databaseHooks.user.create.before` はその結果で拒否する。このフックは Better Auth がユーザーを作るトランザクションの中で動くので、そこで DB を読むと、そのトランザクションの接続とは別の接続が要り、同時の登録がプールの接続（5本。7.3）を使い切って止まる。トークンを持たないので、ID トークンでの新規登録（A2 の `idToken`）はできない。表示名は Google の名前の前後の空白を除いて60文字（design-spec 6.0.8）までに、文字の切れ目で切る。名前が無ければメールの `@` の前を使う（3 の ② で本人が直せる）。Google の写真は使わない（写真は U3 で上げたものだけ。ADR-024） |
| 登録の後 | Google の新規登録だけで動く（U5 は同じ処理を自前のトランザクションで行う）。`databaseHooks.user.create.after`: 個人用ワークスペース（名前と通貨は design-spec 5章「登録時」。本人が Owner）を作り、`last_workspace_id` に入れる。そのメールあてのワークスペースなしの招待があれば、その招待を受諾済みにし（3 の ① を飛ばすため、U6 は呼ばれない）、`grants_admin` が true のときだけ運営者にする。この処理は1つのトランザクションで行う。このフックは `users` の行を書いたトランザクションのコミットの後に動くので、失敗したとき（途中でインスタンスが止まったときも）は、ワークスペースの無い `users` の行が残る（Google の転送は `/login?error=unable_to_create_user`）。そのため、セッションを作る前（下の「ログインの制限」のフック）にも、個人用ワークスペースが無ければ同じ処理を行い、次のログインで整える（ユーザーの行をロックして確かめるので、同時のログインでも1つしか作らない） |
| ログインの制限 | `databaseHooks.session.create.before`: `users.status` が `active` 以外（停止・削除）なら `ACCOUNT_SUSPENDED` で拒否する。続けて、上の「登録の後」の処理を、個人用ワークスペースが無いときだけ行う。A7 も、`hooks.before` でリンクのトークンのユーザーを引き、`active` 以外なら、パスワードを変えずに（トークンも使わずに）`ACCOUNT_SUSPENDED` で拒否する（停止の間にパスワードが変わらないように。再開で元どおりになる。design-spec 6.17「停止の効果」）。A6 は応答を変えられないので、停止したユーザーにもメールを送る |
| セッション | 有効期限30日、毎日更新。期限の切れた行（Cookie が送られないまま期限を過ぎたもの）は、`db-cleanup.yml` が毎日1回、両方の環境で消す（ADR-032）。Cookie は `__Secure-` 接頭辞・HttpOnly・Secure・SameSite=Lax（local は Secure なし。staging・production は `useSecureCookies` で必ず Secure にする）。Cookie の名前の接頭辞は `moonx`（`moonx.session_token`。localhost の Cookie はポートをまたいで共有されるので、Better Auth の既定の名前のままだと、同じ手元で動くほかのアプリの Cookie とぶつかる）。`change-password` はクライアントの指定にかかわらず他のセッションを消す（`revokeOtherSessions`）。セッションが無いとき（Cookie が無い・偽物・期限切れ・消されたセッション）、A4・A5・A8 は本体にかかわらず 401 `UNAUTHENTICATED`（Better Auth の形 `{ code, message }`。7.1）を返す。Better Auth のままでは A4 は何もせずに 200、A5 は 200 の `null`、A8 は本体を先に検査し、セッションが無ければ `code` が `UNAUTHORIZED` の 401 を返すので、`/api/auth/*` のルートで直す（A4・A8 は先にセッションの有無を確かめる。A4 は無くても Better Auth のサインアウトを動かして古い Cookie を消してから 401 にする）。`/api/v1` のセッションの確認（`auth.api.getSession`。5.13）が期限を延ばしたときや、期限切れのセッションの Cookie を消したときは、その応答も `Set-Cookie` を返す（返さないと、ブラウザの Cookie がログインから30日で切れる）。`/api/auth/*` は A1〜A8 と、断るだけの `sign-up/email` だけを開け、Better Auth のほかのパス（`update-user`・`delete-user`・`change-email`・`verify-password`・`unlink-account`・`list-sessions` など）は閉じて 404 `NOT_FOUND`（Better Auth の形）を返す（プロフィールと削除は U2・U3・U7 だけから行う。`verify-password` はパスワードを試す入口になる）。サーバーの中から呼ぶ `auth.api` は閉じない（ただし A6・A7 は、2秒の応答と再設定の後のログインに `/api/auth/*` のリクエストが要るので、`/api/auth/*` からだけ動き、`auth.api` からは拒否する） |
| 回数制限 | 有効。保存先は DB（`rate_limits`）。秘密を受け取るパス（`sign-in/email`・`sign-in/social`・`sign-up/email`・`request-password-reset`・`reset-password`・`change-password`）と U5 は、パスをまたいで IP ごとに1つの枠で1分10回。入口のプラグイン（ADR-029）が数え、Better Auth 側ではこれらのパスの `customRules` を `false` にしてパスごとの数え方を止める。それ以外のパス（`get-session` など）は Better Auth が IP とパスごとに1分100回（本体の設定の `window`・`max`。1.7 の既定は10秒100回なので、設定で変える）。Better Auth の回数の保存先は、Better Auth の DB の保存先（`storage: "database"`）ではなく、入口のプラグインと同じ数え方で `rate_limits` に書く `customStorage` にする。Better Auth の DB の保存先は、自分の最も長い時間の幅（60秒）を過ぎた行を、接頭辞を問わず消すので、`app:` の1時間の枠（7.2）を数え直させてしまう。Better Auth の 429 は `code` を持たないので、`{ code: "RATE_LIMITED", message }` に直して返す（`X-Retry-After` はそのまま） |
| 信頼するオリジン | `TRUSTED_ORIGINS`（2章） |
| IP の取得 | 入口のプラグインが決めた値だけを読ませる（7.2「呼び出し元の IP」。Better Auth の IP のヘッダーの設定は、入口のプラグインが付け直す `X-Moonx-Client-Ip` だけにする） |

エラーの対応（文言は design-spec 6.16「状態とエラー」）:

| Better Auth の応答 | design-spec 6.16 の状態 |
|---|---|
| メールかパスワードが違う | 2 の認証の失敗。M9 では M9 の「Password is incorrect」 |
| 回数の上限（429） | 2 と M9 の回数の上限（design-spec 6.0.6。M9 は開いたまま、値を持ち続ける） |
| `ACCOUNT_SUSPENDED` | 2 の停止されたユーザー。M9 で返ったときも、保存できていない値とキャッシュを捨てて 2 へ移り、同じ文言を出す |
| `INVITATION_REQUIRED`（Google の新規登録） | 2 の招待リンクが無効・期限切れ |
| `signup_disabled`（Google の転送の `error`。アカウントの無い Google でログインした・新規登録で `requestSignUp` が無い） | 2 の招待なしに Google で新規登録しようとした（招待リンクが無効・期限切れと同じ文言） |
| `INVALID_TOKEN`（A7） | 2 の再設定のリンクが期限切れ・使用済み・無効 |
| Google の転送のほかの `error`（`unable_to_create_user`・`state_mismatch` など） | design-spec 6.0.6 の想定外のエラー。`Ref` は転送の URL の `requestId`（4章 `/login`）の先頭8文字。API は Better Auth の転送のうち `error` を持つものに、その応答のリクエスト ID を `requestId` として付ける |

**U1 `GET /api/v1/me`** → `200 Me`

```ts
interface Me {
  id: UUID; email: string; displayName: string; avatarUrl: string | null;
  timezone: string;                 // IANA 名
  theme: "system" | "light" | "dark";
  isAdmin: boolean;
  hasPassword: boolean;             // Google だけで登録した人は false（4 では「パスワードを設定する」に変わる）
  lastWorkspaceId: UUID | null;
  memberships: { workspace: { id: UUID; name: string; isPersonal: boolean; currency: string }; role: Role }[];   // 所属した順（登録時に作る個人用ワークスペースが先頭）
}
```

**U2 `PATCH /api/v1/me`** 本体 `{ displayName?: string (design-spec 6.0.8); timezone?: string; theme?: "system" | "light" | "dark"; lastWorkspaceId?: UUID }` → `200 Me`。`lastWorkspaceId` は所属するワークスペースだけ（違えば 422 `VALIDATION_FAILED`）。

**U3 `PUT /api/v1/me/avatar`** 本体は `multipart/form-data` の `file`（受け付ける形式と大きさは design-spec 6.0.8）→ `200 { avatarUrl: string }`。512×512 の WebP に縮めて保存する（ADR-024）。ファイルの中身が受け付ける形式の画像でなければ `422 VALIDATION_FAILED`（`details` の `path` は `file`）、大きさの上限を超えれば `413 PAYLOAD_TOO_LARGE`、Cloud Storage に届かなければ `503 UPSTREAM_UNAVAILABLE`。古い写真のファイルは新しい写真を保存してから消す。`DELETE` → `204`。

**U9 `GET /api/avatars/{name}`**（公開。local だけ）: 保存したファイルを返す。名前は32桁の16進＋`.webp`（それ以外は `404 NOT_FOUND`）。staging・production には無く、写真は Cloud Storage の URL を直接開く（ADR-024）。

**U4 `GET /api/v1/invitations/by-token/{token}`**（公開）→ `200 InvitationPreview`。トークンが見つからない・取り消し・期限切れは `410 INVITATION_INVALID`。期限切れは受諾していない招待だけで、受諾済みの招待は期限を過ぎても `status: "accepted"` で返す（U6 も期限を見ずに `409 INVITATION_ALREADY_ACCEPTED`）。ただし、メールを消した受諾済みの招待（送った相手がアカウントを削除した。U7）は、見せる相手も受諾できる人もいないので `410 INVITATION_INVALID` を返す（U6 も同じ）。

```ts
interface InvitationPreview {
  status: "pending" | "accepted";
  email: string;
  workspace: { id: UUID; name: string } | null;   // ワークスペースなしの招待は null
  role: Role | null;
  invitedBy: { displayName: string } | null;       // `make admin-create` の招待は null（運営者が出した招待を作り直したものも）。招待した人がアカウントを削除した招待も null（招待のメールと同じ。design-spec 6.16）
  expiresAt: DateTime;
  accountExists: boolean;                          // そのメールのアカウントがあればログインへ案内する
}
```

**U5**（公開）`POST /api/v1/invitations/by-token/{token}/sign-up`。本体 `{ displayName: string; password: string; timezone: string }` → `201 { me: Me }` と、ログインした状態のセッション Cookie。メールは招待のメールに固定し、小文字にして保存する（Better Auth はメールを小文字にしてから完全一致で引くので、大文字が残るとログインできない。Google の新規登録も Better Auth が小文字にする）。1つのトランザクションで `users`・`accounts`（credential）・個人用ワークスペースを作ってから Better Auth の `signInEmail` でセッションを作る。同じ招待からの同時の登録は、招待の行をロックして1つだけを通す。`users.email_verified` は true にする（招待のメールのリンクから登録したので、メールは確かめてある。Better Auth は、メールが確認済みのアカウントにだけ、同じメールの Google のログインを連携させる）。ワークスペースのある招待はまだ受諾しない（3 の ① で U6）。ワークスペースなしの招待は、登録の時点で受諾済みにする。`grants_admin` が true なら運営者にもする（上の「登録の後」）。エラー: `410 INVITATION_INVALID`（受諾済みの招待も）、`409 EMAIL_TAKEN`（「ログインしてから招待を開く」へ案内）、`422 VALIDATION_FAILED`。

**U6** `POST /api/v1/invitations/by-token/{token}/accept`。本体なし → `200 { workspaceId: UUID | null; alreadyMember: boolean }`。所属を作り（すでにメンバーならロールを変えない）、招待を `accepted` にする。所属を作ったときは、ワークスペースの最終利用日（`last_active_at`）も更新する。ワークスペースなしの招待は、`grants_admin` が true のときだけ受諾した人を運営者にする。エラー（確かめる順）: `410 INVITATION_INVALID`、`403 INVITATION_EMAIL_MISMATCH`（`error.invitedEmail` を付ける。「This invitation was sent to {email}. Log in with that email.」）、`409 INVITATION_ALREADY_ACCEPTED`。

**U8 `POST /api/v1/me/password`**（Set password。design-spec 6.16）本体 `{ newPassword: string }` → `204`。Google だけで登録した人（`hasPassword: false`）がパスワードを足す。パスワードがある人は `409 PASSWORD_ALREADY_SET`（A8 で変える）。新しいパスワードの規則は design-spec 6.0.8。セッションが design-spec 6.16 の再認証の時間の中で作られたものでなければ `403 REAUTH_REQUIRED`。パスワードは Better Auth の `setPassword` と同じ形（credential の `accounts` の行。ハッシュは Better Auth の設定のハッシュ関数）で作り、この要求のセッション以外を消す。この2つは、7.1「停止・削除したユーザー」のユーザーごとの lock を排他で取った1つのトランザクションで行う（Better Auth の `setPassword` は API のトランザクションの外で書くので、同時の2つの U8 がどちらもパスワードの無いことを確かめて通ってしまう）。同時の U8 は1つだけが通り、ほかは `409 PASSWORD_ALREADY_SET`（同時の A7 が先にパスワードを作ったときも同じ）。

**U7 `POST /api/v1/me/delete`**（アカウントの削除。design-spec 6.16）本体 `{ confirmEmail: string; password?: string }` → `204`（セッションの Cookie を消す）。
- `confirmEmail` が自分のメールと違えば `422 CONFIRMATION_MISMATCH`。パスワードがある人は `password` が必須で、違えば `403 INVALID_PASSWORD`（ユーザーごとに10分5回まで。超えたら `429 RATE_LIMITED`）。パスワードが無い人（Google だけ）は、セッションが design-spec 6.16 の再認証の時間の中で作られたものでなければ `403 REAUTH_REQUIRED`。
- ほかにメンバーのいるワークスペースで最後の Owner なら `409 LAST_OWNER`（`error.workspaces: { id; name }[]`）。ロールは、W3 と同じメンバーの lock（5.5 W3）を取ってから読む（待つあいだにほかの Owner が変えたロールで決める）。
- 何を消し何を残すかは design-spec 6.16 の表のとおり。1つのトランザクションで行い、この文書に固有の扱いは次のとおり（中身ごと消す個人用ワークスペースは、7.1「実装」の順にアイデア、プランの行をロックしてから消す。ワークスペースの行を先に押さえると、中身への書き込みとデッドロックする）: `users` の行は残して列を置き換える（`email` を `deleted+{id}@deleted.invalid`、`display_name` をカタログの `app:userBadge.deleted` の文（`Deleted user`）、`avatar_url` と `last_workspace_id` を null、`status` を `deleted`）。`sessions`・`accounts`・パスワード再設定のトークン（`verifications`）は行を消す。本人あての招待（`invitations.email` が、置き換える前のメールと大文字小文字を区別せずに同じもの。ワークスペースのある招待もない招待も）は、行を残して `email` を null にし、`pending` のもの（期限内も期限切れも）を `revoked` にする（受諾済みと取り消し済みは状態を変えない）。この招待の行は、メンバーの lock より前に、本人が送った有効な招待と、本人の個人用ワークスペースへの招待（中身ごと消すと一緒に消えるため）と合わせて id の順にロックしてから書く（U6 は招待の行の後にメンバーの lock を取るので、逆の順ではデッドロックする。互いに招待し合った2人の U7 も、同じ id の順に取るのでデッドロックしない。書くのはロックした行だけで、ロックの後に送られた招待は、削除の後に送られた招待としてメールを持ったまま残す。U5 と Google の新規登録も、そのメールあての有効な招待を同じ id の順にロックし、ロックした行だけを書く。U5 は、リンクの招待が有効でなければロックを取らずに断る）。置き換える前のメールは、`users` の行をロックせずに読む（メールを変えるのは U7 と `make account-redelete`（2章）だけで、どちらも先にユーザーごとの lock を取るので、同じ人のもう1つはそこで待つ。`users` の行は W3 と同じくメンバーの lock の後でロックする）。所属を外す処理は W3 DELETE と同じで、担当を置き換える名前の自由記述（design-spec 6.16）も `display_name` と同じカタログの文にする。置き換えた後の担当は、人が書いた名前と同じ自由記述として扱う（書いた文のまま返し、P9 の `assigneeName` もその文で当てる。UserRef と違い、Web はカタログの文に置き換えない）。トランザクションをコミットしてから、保存した写真を消す（Cloud Storage または local のディスク）。DB を過去の時点に戻した後に削除を当て直す `make account-redelete`（2章）も同じ処理を使う（写真のファイル・`active` でないアカウント・最後の Owner の扱いが違う。2章）。
- Better Auth の `deleteUser`（行ごと消す）は使わない（チームの記録が `users` を参照しているため）。

### 5.5 ワークスペース・メンバー・招待

```ts
interface Workspace { id: UUID; name: string; currency: string; isPersonal: boolean; myRole: Role; memberCount: number; }
interface Member { user: UserRef; email: string | null /* Owner にだけ返す */; role: Role; joinedAt: DateTime; isPersonalOwner: boolean /* 個人用ワークスペースの持ち主。ほかの Owner は降格も削除もできない（W3） */ }
interface Invitation {
  id: UUID; email: string | null /* 送った相手がアカウントを削除した招待は null（U7。design-spec 6.16）。null の招待は受諾済みか取り消し済みで、W4 GET・AD7 の一覧に出る */; role: Role | null;
  workspace: { id: UUID; name: string } | null;
  status: "pending" | "accepted" | "revoked" | "expired";
  invitedBy: UserRef | null; createdAt: DateTime; expiresAt: DateTime; acceptedAt: DateTime | null;
}   // invitedBy は招待のワークスペースから見た UserRef（抜けた人は former_member）。招待した人が運営者なら、ワークスペースに属さない表示にして former_member を付けない（メンバーでない運営者も AD9 で招待を出せるため）
```

| API | 本体 | 応答 | エラーと副作用 |
|---|---|---|---|
| W0 | `{ name: string (design-spec 6.0.8); currency?: string (ISO 4217。既定 PHP) }` | `201 Workspace` | 作った人を Owner にし、`last_workspace_id` を新しいワークスペースにする（`is_personal = false`） |
| W1 GET | — | `200 Workspace` | |
| W1 PATCH | `{ name?: string (design-spec 6.0.8); currency?: string (ISO 4217) }` | `200 Workspace` | 通貨を変えても金額は換算しない |
| W2 GET | — | `200 { items: Member[] }` | 所属した順 |
| W3 PATCH | `{ role: Role }` | `200 Member` | `409 PERSONAL_OWNER`（個人用ワークスペースの持ち主は、本人もほかの Owner も降格できない。持ち主は `is_personal` のワークスペースの `created_by_id`）、`409 LAST_OWNER`（最後の Owner を降格できない）の順に確かめる。メンバーの変更（W3・U6・U7）は、ワークスペースの id で取る advisory lock で直列にする。W3 は、その中で呼び出した人がまだ Owner かを確かめる（待つあいだにほかの Owner が降格・削除していれば `403 FORBIDDEN`・`403 NO_ACCESS`）。Viewer に降格したら design-spec 6.16 の表のとおり処理する（自己分析の共有を解除、担当を名前に置き換え。担当の置き換えは実行管理の項目の変更履歴 `manual` に残す）。`userId` は UUID だけを受け付ける。対象がメンバーでなければ `404 NOT_FOUND`、ロールが同じなら何も変えず 200 |
| W3 DELETE | — | `204` | `userId` は UUID か `me`（自分の id も `me` と同じく Leave。それ以外は `422 VALIDATION_FAILED`）。`409 CANNOT_LEAVE_PERSONAL`（本人が個人用ワークスペースから Leave する）・`409 PERSONAL_OWNER`（ほかの Owner が個人用ワークスペースの持ち主を外す）、`409 LAST_OWNER` の順に確かめる。ほかの人を外すときは、W3 PATCH と同じく lock の中で呼び出した人がまだ Owner かを確かめる。外れたときの処理は design-spec 6.16 の表（担当の置き換えは W3 PATCH と同じ。`last_workspace_id` が外れたワークスペースなら個人用ワークスペースに戻す） |
| W4 GET | `?status=pending|all` | `200 { items: Invitation[] }` | 新しい順。`status` の既定は `pending`: 受諾できるものだけ（期限切れは含まない）。`all` は受諾・取り消し・期限切れも返す。期限を過ぎた `pending` は `status: "expired"` として返す |
| W4 POST | `{ email: string; role: Role }`（メールの形式は design-spec 6.0.8） | `201 { invitation: Invitation }` | 招待のメールを送る。招待のリンクは応答に含めない（招待した人が相手のメールで先にアカウントを作れてしまうため。リンクは招待されたメールにだけ届く。local は API のログ）。`409 ALREADY_MEMBER`、`409 INVITATION_PENDING`（同じメールの有効な招待がある。`error.invitationId` に付ける id の招待を W5 で再送する）。メールの送信は招待を作るトランザクションの中で行い、Resend に届かなければ招待も作らず `503 UPSTREAM_UNAVAILABLE` を返す（利用者は再試行する）。同じワークスペースへの招待は、ワークスペースの id で取る advisory lock（`pg_advisory_xact_lock`。トランザクションの終わりで外れる）で直列にする。トランザクションが Resend の応答を待つので、ワークスペースの行を `FOR UPDATE` で押さえると、そのあいだ中身の書き込みがすべて止まる。W5・AD9 と合わせて1時間20回まで（7.2。超えたら `429 RATE_LIMITED`）。招待の発行・再送・取り消し（W4・W5・W7）は、ワークスペースの最終利用日（7.1「実装」）を変えない（メンバーが変わるのは受諾の U6） |
| W5 | — | `200 { invitation: Invitation }` | トークンを作り直してメールを再送する（前のリンクは無効。リンクは応答に含めない）。期限は再送した時点から数え直す（期限の長さは design-spec 6.16）。期限切れの招待も再送できる。受諾済みは `409 INVITATION_ALREADY_ACCEPTED`、取り消し済みは `410 INVITATION_INVALID`（W7 も同じ）。招待のワークスペースに所属しない人は `403 NO_ACCESS`、所属していても Owner でなければ `403 FORBIDDEN`（Admin は除く）。ワークスペースなしの招待は Admin だけで、ほかの人は `403 FORBIDDEN`。W4 POST と同じく、`409 ALREADY_MEMBER`（招待のメールの人がすでにそのワークスペースのメンバー）・`409 INVITATION_PENDING`（同じメールあての、同じワークスペース（またはワークスペースなし）のほかの有効な招待がある。`error.invitationId` はその招待。期限切れの招待を再送して、有効な招待が2つにならないようにする）を返し、同じ advisory lock を取る。Resend に届かなければトークンも期限も変えずに `503 UPSTREAM_UNAVAILABLE`（前のリンクはそのまま使える）。メールに書く招待した人は、再送した人ではなく招待を出した人（design-spec 6.16「招待のメール」） |
| W7 | — | `204` | `revoked` にする |
| W8 | `?targetType=&targetId=&targetKey=`（対象の TargetRef。`targetType` は C1 がコメントを受け付ける種類だけで、`business_plan`・`template_version` は `422 VALIDATION_FAILED`。`targetKey` は自己分析の回答の設問 ID） | `200 { items: UserRef[] }` | 表示名の順。ワークスペースの中の対象は、そのワークスペースのメンバー全員（Viewer を含む）。対象（`targetType`・`targetId`）がこのワークスペースに無ければ `404 NOT_FOUND`（無い・画面で削除した行・作成を取り消したアイデアとプラン・ほかのワークスペースのもの。コメントを書く C1 と同じ）。候補は対象によらない。自己分析への対象は、そのワークスペースの Owner / Member だけが呼べる（Viewer は `403 FORBIDDEN`。自己分析へのコメントを書けないため。design-spec 6.0.4）。候補も、その自己分析を読める Owner / Member だけ。その自己分析がこのワークスペースに共有されていなければ `403 NOT_SHARED`、`targetKey` が無いか、その設問が無ければ `404 NOT_FOUND` |

招待のリンクは `https://{DOMAIN}/invite/{token}`。トークンは32バイトの乱数（base64url の43文字）で、DB には SHA-256 のハッシュだけを持つ。リンクを API の応答で返すのは、運営者の AD9 と `make admin-create` だけ（運営者はサービスの管理者で、信頼する前提。2026-10-03 のユーザーの決定。7.1）。W4・W5・招待の一覧（W4 GET・AD7）はリンクもトークンも返さない。リンクのコピー用の API（旧 W6）は無い。

### 5.6 ダッシュボードとアイデア

```ts
interface IdeaSummary {
  id: UUID; name: string; oneLineConcept: string;
  proposer: UserRef; stage: Stage; latestDecision: DecisionValue | null; archived: boolean;
  checks: { key: CheckKey; state: CheckState; params: Record<string, number> }[];   // 6つ。合計や点数は返さない。params は CheckResult（5.2）と同じ基準値（一覧が競合の範囲「Competitors (3–5)」を出すため）
  keyMetrics: Pick<KeyMetrics, "initial_cost_total" | "break_even_units_day" | "expected_operating_profit" | "payback_months">;
  plans: { id: UUID; name: string; latestVersionName: string | null; latestGoNoGo: GoNoGoValue | null }[];   // アーカイブしていない案を作った順に
  lastActivityAt: DateTime; createdAt: DateTime;
}
interface IdeaDetail extends IdeaSummary, Versioned {
  workspaceId: UUID; validationId: UUID; proposedSolution: string | null;
  duplicatedFrom: { id: UUID; name: string } | null;
}
interface DueItem {
  id: UUID; type: ExecutionType; title: string; dueDate: DateOnly; overdue: boolean;
  assignee: { user: UserRef } | { name: string } | null; isMine: boolean;
  idea: { id: UUID; name: string }; plan: { id: UUID; name: string };
}
interface Activity {
  kind: "change" | "comment" | "decision" | "go_no_go" | "version_saved";
  actor: UserRef; at: DateTime; summary: string /* 動きの対象のラベル。change・comment は項目のラベル（"01 WHO"・"Costs · Rent"。決め方は 5.11 HistoryEntry の label）か、複数の項目にまたがる操作ではアイデア名（プランの中ならプラン名）、decision・go_no_go は記録した値（"hold" など）、version_saved は版の名前。文はクライアントが kind・actor・summary から組み立てる */;
  idea: { id: UUID; name: string } | null; plan: { id: UUID; name: string } | null; link: LinkTarget;
}
```

| API | 本体・クエリ | 応答 | 補足 |
|---|---|---|---|
| D1 | — | `200 { items: IdeaSummary[]; droppedCount: number }` | アーカイブ・Drop を除く。更新順。`droppedCount` はアーカイブしていない Drop の件数 |
| D2 | — | `200 { items: { user: UserRef; shared: boolean; status: "not_started" | "in_progress" | "done" | null }[] }` | Owner / Member の一覧（表示名の順）。共有していない人の `status` は null（進み具合を見せない） |
| D3 | — | `200 { items: DueItem[] }` | 対象の期間は design-spec 6.9（Due soon）。期限（`due_date`）のある実行管理の項目（milestone・launch・open_question・next_action。kpi は期限を持たない）から、Done / Resolved のもの、アーカイブ・論理削除したものを除く。自分の担当を先、次に期限順（同じ期限は項目名の順）。「今日」は利用者の `users.timezone` の日付で、`overdue` と期間もそれで決める |
| D4 | — | `200 { items: Activity[] }` | 件数は design-spec 6.9。自己分析に関わる動きは除く。変更・コメント・決定ログを合わせて新しい順に並べる。`batch_id` のある変更は1回の操作を1件にまとめる（複製は新しいアイデアの行で示す）。`batch_id` の無い変更も、1回の要求で書いた行（同じ人・同じ時刻・同じアイデア。I1 POST のアイデアと費用の初期行、V4 の調査ログと根拠を付けた項目など）は1件にまとめる。同じ時刻かは各行の `changed_at` で見る（同じ人が続けて手で直した変更をまとめた行（ADR-020）は、最後の変更をした要求の行として数える。1回の要求で書いた行の1つに、あとから同じ人の手入力がまとまると、その行はその要求の1件から外れる）。1つの項目だけを変えた操作は、同じ人が同じ項目を続けて変えたものなら、design-spec 6.9 の時間の幅の中で1件にまとめ、最後の時刻で出す（前の変更からの間が時間の幅を超えたら別の1件。同じ人が続けて手で直した変更をまとめた行（ADR-020）は、`first_changed_at` から `changed_at` までの変更として間を測る。そうした変更は変更履歴でも1行だが、上書きの保存（ADR-019 の `force`）・元に戻す（H2）・削除と削除の取り消しのように、変更履歴では別の行になるものもここで1件にする）。`link`: 1つの項目の変更はその項目を出す画面（コメントの通知と同じ行き先で、パネルは開かない）、コメントはその行き先に `panel: "comments"` と `target` を付けたもの、複数の項目にまたがる操作・判定は 13、プランの中の操作・Go / No-Go・版の保存は 20。削除した行へのコメントと、削除したコメントは除く |
| I1 GET | `?stage=&decision=not_dropped|all|undecided|proceed|hold|drop&proposerId=&includeArchived=true&sort=updated|created|name&q=&cursor=&limit=` | `200 Page<IdeaSummary> & { hiddenDroppedCount: number }` | `decision` の既定は `not_dropped`。`q` は名前と一行コンセプトの部分一致（大文字小文字を区別しない。空白だけなら絞り込まない）。`sort` の既定は `updated`: `updated` は最終活動（`lastActivityAt`）の新しい順、`created` は作成の新しい順、`name` は名前の順（大文字小文字を区別しない）。`q` は短文の上限（design-spec 6.0.8）まで。`hiddenDroppedCount` は `decision=not_dropped` のときだけ、ほかの条件（工程・提案者・アーカイブ・`q`）に合う Drop のアイデアを数え、他は 0 |
| I1 POST | `{ name: string; oneLineConcept: string; proposedSolution?: string }`（値は design-spec 6.0.8） | `201 IdeaDetail` | 最新の公開済みの検証のテンプレートの版で検証を作り、費用の初期行を Empty で作る（履歴は作成の記録だけ: アイデアの作成と、費用の初期行それぞれの作成を1行ずつ。`manual`）。公開済みの版が無ければ `409 TEMPLATE_NOT_PUBLISHED`（運営者がまだテンプレートを取り込んでいない。AD10）。`proposedSolution` は空白だけなら null |
| I2 GET | — | `200 IdeaDetail` | |
| I2 PATCH | `{ name?; oneLineConcept?; proposedSolution?; lockVersion: number; force?: boolean }` | `200 IdeaDetail` | 履歴 `manual`（対象 `idea`） |
| I3 | `{ name?: string }`（既定「{元の名前} (copy)」） | `201 IdeaDetail & { batchId: UUID }`（トーストの「Undo」が H3 に渡す） | design-spec 6.8 の複製。履歴 `duplicate`: 新しいアイデアの作成と、コピーした記録対象の項目（回答・数字・調査ログ・競合・前提・リスク・費用行）それぞれの作成を、同じ `batchId` で1行ずつ残す（履歴で1回の操作としてまとめて見せるため。H3 で作成ごと取り消せる。条件と扱いは H3）。既定の名前は名前の上限（design-spec 6.0.8）に収める。コピーした行の並び順はそのまま（作成の時刻で並べる調査ログ・リスク・根拠の紐づけは、元の順に作成の時刻を 1 ミリ秒ずつずらす）、版はキーで決まる項目（回答・数字）が 1、一覧に出る行が 0。コピーした回答の `numbers_seen_at` は複製の時刻（5.7「数字を見た時刻」）。コピーした調査ログの記録者（`created_by_id`）は元の調査ログのまま。論理削除した行・削除した調査ログを指す根拠・外した根拠はコピーしない |
| I4 | — | `200 IdeaDetail` | すでにその状態なら何もせず 200。履歴は書かず、`updatedAt` と `updatedBy` も変えない（`lastActivityAt` だけ更新する） |

### 5.7 検証

```ts
interface ValidationHome {
  validationId: UUID; idea: IdeaDetail; template: TemplateRef;
  summary: { customer: string | null; problem: string | null; solution: string | null; marketType: string | null };
  keyMetrics: Pick<KeyMetrics, "initial_cost_total" | "break_even_units_day" | "expected_operating_profit" | "payback_months">;
  economicsWarnings: EconomicsResult["warnings"];
  nextSteps: NextStep[];                     // 件数は design-spec 6.1
  checks: CheckResult[];                     // 6つ
  fau: FauBreakdown;
  sections: {
    key: "01" | "02" | "03" | "04" | "05" | "06-08" | "09" | "10";
    title: string;
    answered: number | null; total: number | null;   // 03 / 04 / 09 は null（件数だけ）
    count: number | null;                             // 03 / 04 / 09 の件数（09 は前提とリスクの2つ: countB）
    countB?: number | null;
    fau: FauBreakdown | null;                        // 13 の画面では使わない（design-spec 6.1。2026-10-12）
  }[];
  decisions: DecisionLogSummary[];           // 新しい順。件数は design-spec 6.1
  plans: PlanSummary[];                      // アーカイブした案を除く
  archivedPlanCount: number;                 // アーカイブした案の数（13 の「n archived plans · Show」。Show で P1 GET `?includeArchived=true` を呼ぶ）
  canAddPlan: boolean;                       // 最新の判定が Proceed で、アーカイブしていない
}
interface ValidationAnswer extends Versioned {
  questionKey: string; text: string | null;
  classification: Classification;
  hidden: boolean;                           // 02 OCEAN の出し分け・テンプレートの移行で隠れている
  commentCount: number;
  numbersChanged: boolean;                   // 設問の使う主要指標の材料が、本文を書いた後に変わった（下の「数字が変わった」）
  numbersChangedAt: DateTime | null;         // その変更のうち最も新しい時刻。「Mark as reviewed」（V3）が送り返す
}
interface ConditionAnswer { questionKey: string; text: string | null; }   // 表示条件が読む回答（本文だけ。未回答は null）。V2・S2・P4 の conditionAnswers
interface ResearchLogInput {
  observedOn?: DateOnly | null; topic: string; observation?: string | null;
  sourceType?: SourceType | null; sourceUrl?: string | null;
  supportsChecks?: SupportsCheck[]; supportsNote?: string | null;
}
interface ResearchLogEntry extends Versioned {
  id: UUID; validationId: UUID;                      // validationId は記録した検証（V7 は id だけで引くので、画面が自分のアイデアのものかを確かめる）
  observedOn: DateOnly | null; topic: string; observation: string | null;
  sourceType: SourceType | null; sourceUrl: string | null;
  supportsChecks: SupportsCheck[]; supportsNote: string | null;
  createdBy: UserRef; usedAsEvidenceCount: number; commentCount: number;   // usedAsEvidenceCount は V7 の usages の件数
}
interface EvidenceUsage { target: TargetRef; label: string; link: LinkTarget; isOnlyEvidenceOfFact: boolean; }   // isOnlyEvidenceOfFact は、Fact で、数える根拠（6.0.3）がすべてこの調査ログのもの
interface Competitor extends Versioned {
  id: UUID; name: string; type: "direct" | "indirect" | "substitute" | null;
  targetCustomer: string | null; offering: string | null;
  typicalPrice: number | null; priceNote: string | null;
  strength: string | null; weakness: string | null; whyChosen: string | null; whySurvive: string | null;
  evidence: Evidence[];                              // 付けた順。削除した調査ログを指す根拠は除く（F/A/U を持たない行。design-spec 6.0.3）。Assumption も同じ
  sortOrder: number; commentCount: number;
  unresolvedThreadCount: number;                     // 解決していないスレッドの数（数え方は C1 の unresolvedCount と同じ）。15 のカードの 💬（design-spec 6.10）
}
interface Assumption extends Versioned {
  id: UUID; statement: string; whyBelieve: string | null;
  evidence: Evidence[]; evidenceNote: string | null;
  confidence: Confidence | null; disproveCondition: string | null; nextCheck: string | null;
  sortOrder: number; commentCount: number;
}
interface Risk extends Versioned {
  id: UUID; statement: string; probability: Confidence | null; impact: Confidence | null;
  whyMatters: string | null; mitigation: string | null; howToValidate: string | null;
  sortOrder: number | null; commentCount: number;   // null = 自動の並び（Impact → Probability の高い順）
}
interface CostItem extends Versioned {
  id: UUID; category: CostCategory; templateKey: string | null; name: string;
  inputMode: "amount" | "percent_of_price";          // percent_of_price は variable だけ
  amount: number | null; percent: number | null;      // percent は 0〜1
  isLumpSum: boolean; whyNeeded: string | null; canReduce: "yes" | "partly" | "no" | null; notes: string | null;
  classification: Classification; sortOrder: number; commentCount: number;
}
interface EconomicsInput extends Versioned {
  fieldKey: EconomicsField; value: number | null; classification: Classification; commentCount: number;
}
```

| API | 本体・クエリ | 応答 | エラー・副作用 |
|---|---|---|---|
| V1 | — | `200 ValidationHome` | 確認項目・Next steps・F/A/U・主要指標は `packages/domain` で計算する。`summary` は 01 WHO・01 PROBLEM・アイデアの提案する解決策・02 OCEAN（空白だけ・固定している版に無い・出し分けで隠れている回答は null）。`decisions` は判定（`validation_decision`）だけ。`plans` は作った順。`sections[].title` は番号を含む名前。出どころの決まりは design-spec 6.1（設問のセクションはテンプレートの版の題、画面のセクションはカタログ `validation:sections.<key>` の固定のラベル）。Next steps の `review_numbers` は、表示中の設問の回答のうち数字が変わったもの（下の「数字が変わった」）を数える: `count` はその数、`sectionKey` は最初の回答（テンプレートの順）の 13 のセクション（`08` は `06-08`）、`link` はその回答の画面（11・15・18）と `questionKey`。並びは design-spec 6.1（`review_numbers` があれば `ready_to_decide` は出さない） |
| V2 | — | `200 { section: TemplateSection; answers: ValidationAnswer[]; metrics: Record<string, MetricValue>; conditionAnswers: ConditionAnswer[]; decidesElsewhere: string[] }` | `metrics` は、このセクションの設問の `usesMetrics` のキーごとの今の値（`packages/domain` で計算する。11 が設問の横に出す。design-spec 6.2。V8・V15 の `metrics` も同じで、それぞれの画面の設問の分）。`sectionKey` は `01` / `02` / `10`（`04` のパターンと `08` は V8・V15 が返す。それ以外の値は `404 NOT_FOUND`）。設問ごとに必ず1件返す（未回答は `text: null`, `lockVersion: 0`。出し分けで隠れる設問も `hidden: true` で返す）。`conditionAnswers` は、このセクションの設問の表示条件が名指す、ほかのセクションの設問の回答（名指された設問ごとに1件、テンプレートの順。未回答も `text: null` で返す）。11 はこのセクションの回答（打っている値）とこれで出し分けを決め、13 と同じに数える（design-spec 6.2）。`decidesElsewhere` は、ほかのセクションの設問の表示条件が名指す、このセクションの設問 ID（テンプレートの順。11 はその設問にも「Answer {タイトル} to see the next questions」を出す）。`classification.evidence` は付けた順。`commentCount` はその項目の削除していないコメント（返信を含む）の数（ほかの型の `commentCount` も同じ） |
| V3 | `{ text?: string | null; classification?: ClassificationInput; lockVersion: number; force?: boolean }`。「Mark as reviewed」は `{ numbersSeenThrough: DateTime; lockVersion: number }` | `200 ValidationAnswer` | `422 FACT_REQUIRES_EVIDENCE`（有効な根拠が無いのに `fact`。Fact は V4 の `setFact` で付ける）、`422 CONFIDENCE_REQUIRED`、`422 INVALID_CHOICE`（選択の設問）、`422 QUESTION_NOT_FOUND`（テンプレートの版に無い設問 ID。`V.04.SURVIVOR_PATTERNS`・`V.04.FAILURE_PATTERNS`・`V.08.WORTH` も V3 で答える）。`text` の長さは design-spec 6.0.8（超えたら `422 VALIDATION_FAILED`。短文の型の上限は設問を引いてから確かめる）。`text` を null か空白にすると F/A/U も外す（`unknown` を除く）。`FACT_REQUIRES_EVIDENCE` は Fact にするときだけ確かめる（すでに Fact の回答は、根拠の調査ログが削除されていても保存できる。6.5）。F/A/U を持たない設問への `fau`、Assumption 以外への `confidence`、値の無い回答を Fact か Assumption にする送信は `422 VALIDATION_FAILED`（`details[0].path` は `classification.fau` / `classification.confidence`）。長文・短文・選択以外の型の設問は `422 NOT_EDITABLE`。答えの行を作るときの `lockVersion` は 0 で、作られた行は 1 から始まる。`text` が変わる保存は「数字を見た時刻」を保存の時刻にする（F/A/U だけの保存では変えない）。履歴 `manual`。「Mark as reviewed」（design-spec 6.2。`numbersSeenThrough` は知らせに出した `numbersChangedAt`）: 数字を見た時刻を、今の値（null なら `updated_at`）と `numbersSeenThrough` の遅い方にする（その時刻より後の変更の知らせは残る。今より後の時刻は今の時刻にする）。ほかは何も変えない（本文・F/A/U・版・`updated_at`・変更履歴。5.1）。`text` か `classification` を一緒に送ると `422 VALIDATION_FAILED`（`details[0].path` は `numbersSeenThrough`）、回答の行が無ければ `404 NOT_FOUND`。版が食い違えば、`force: true` でも `409 CONFLICT`（読んだ後にほかの人が保存した回答の知らせを、見ないまま消さないため） |
| V4 | `{ target: TargetRef; researchLogEntryId?: UUID; newResearchLog?: ResearchLogInput; url?: string; note?: string; setFact?: boolean; lockVersion: number; force?: boolean }` | `201 { evidence: Evidence; classification: Classification; lockVersion: number }` | `researchLogEntryId` / `newResearchLog` / `url` のどれか1つ。`setFact: true` なら対象を Fact にする（Fact のボタンから開いた M2 で根拠を付けたとき。design-spec 6.0.3）。対象は `validation_answer` / `economics_input` / `cost_item` / `competitor` / `assumption`（`lockVersion` は対象の項目の版）。同じ調査ログを同じ対象に2回付けると `422 VALIDATION_FAILED`。値の無い対象や F/A/U を持たない対象（競合・前提）への `setFact` も `422 VALIDATION_FAILED`（`details[0].path` は `setFact`）。`url` と `note` の値は design-spec 6.0.8。対象の版が食い違えば `409 CONFLICT`、`force: true` で上書きする（ADR-019）。対象がこの検証に無い・論理削除した行なら `404 NOT_FOUND`、回答の設問 ID が固定している版に無ければ `422 QUESTION_NOT_FOUND`、数字の `key` が `EconomicsField` でなければ `422 VALIDATION_FAILED`（`target.key`）。`researchLogEntryId` がこの検証の削除していない調査ログでなければ `422 VALIDATION_FAILED`（`researchLogEntryId`）。まだ行の無い回答・数字に付けると、その行を版 1 で作る（履歴は作成の1行）。応答の `lockVersion` は付けた後の版。F/A/U を持たない対象（競合・前提）の `classification` は `fau: null`・`state: "unclassified"`。履歴は対象の項目に1行（`newResearchLog` のときは調査ログの作成も1行）。`manual` |
| V5 | `?lockVersion=` | `200 { classification: Classification; lockVersion: number }` | Fact の最後の根拠を外すと未分類に戻す（クライアントは事前に確認を出す）。最後かどうかは数える根拠（削除した調査ログを指すものを除く）で決め、外した後に数える根拠が残らない Fact は未分類に戻す（「Fact（根拠なし）」の項目から、削除した調査ログを指す根拠を外したときも）。固定している版に無い設問の回答（移行で隠れたもの）の根拠も外せる。すでに外した根拠は `404 NOT_FOUND`。`?force=true` で版の食い違いを上書きする。履歴は対象の項目に1行（`manual`） |
| V6 GET | `?supports=&sourceType=&q=&cursor=&limit=` | `200 Page<ResearchLogEntry>` | 削除した調査ログは出さない。`observedOn` の新しい順（日付なしは末尾）、同じなら作成の新しい順。`supports` は `SupportsCheck` を1つ（そのタグを含むもの）、`sourceType` は `SourceType` を1つ。`q` は topic と observation の部分一致で、大文字と小文字を区別しない（短文。空白だけはすべてに一致） |
| V6 POST | `ResearchLogInput`（値は design-spec 6.0.8） | `201 ResearchLogEntry` | `observedOn` を送らなければ日付なしで保存する（「既定は今日」は入力欄の初期値。V4 の `newResearchLog` も同じ）。履歴 `manual` |
| V7 GET | — | `200 ResearchLogEntry & { usages: EvidenceUsage[]; hiddenUsageCount: number }` | `usages` は根拠を付けた順。数えるのは、外していない根拠で、削除していない行（6.5）・数字・固定している版にある設問の回答（02 OCEAN の出し分けで隠れている回答も含む。答えを変えればまた出るため）。`hiddenUsageCount` は、外していない根拠でこの調査ログを使っている、移行で隠れた回答（固定している版に無い設問の回答）の数。隠れた回答は画面に出さないので（design-spec 6.0.7）、削除の確認には数だけを出す（6.0.3）。削除した調査ログは V7 のどのメソッドでも `404 NOT_FOUND` |
| V7 PATCH | `Partial<ResearchLogInput> & { lockVersion; force? }` | `200 ResearchLogEntry` | 履歴 `manual` |
| V7 DELETE | — | `200 { affected: EvidenceUsage[]; hiddenAffectedCount: number }` | 論理削除（調査ログの `lockVersion` と `updated_at` は変えない。V9・V11・V14 の DELETE も同じ）。`affected` と `hiddenAffectedCount` は、削除する前の V7 GET の `usages` と `hiddenUsageCount` と同じもので、合わせてその調査ログを根拠にしているすべての項目になる（`isOnlyEvidenceOfFact` でそれが唯一の根拠かを示す。移行で隠れた回答は数だけ）。根拠の紐づけは残し、数えなくなる。その根拠しかなかった Fact は「Fact（根拠なし）」になる（design-spec 6.0.3）。クライアントは事前に V7 GET の `usages` と `hiddenUsageCount` で確認を出す。履歴 `manual`（`delete`） |
| V8 GET | — | `200 { items: Competitor[]; patterns: { question: TemplateQuestion; answer: ValidationAnswer }[]; guidance: { min: number; max: number }; metrics: Record<string, MetricValue> }` | `patterns` は `V.04.SURVIVOR_PATTERNS` と `V.04.FAILURE_PATTERNS` の設問（問い・EXAMPLE・ヒント。15 に出す。design-spec 6.10）と回答（更新は V3）。固定している版に無い設問は `patterns` に入れない（design-spec 6.0.7）。`items` は `sortOrder` の順 |
| V8 POST | `{ name: string; type?; targetCustomer?; offering?; typicalPrice?: number; priceNote?; strength?; weakness?; whyChosen?; whySurvive? }`（値は design-spec 6.0.8） | `201 Competitor` | 新しい行は末尾に付く（削除していない行の最大の `sortOrder` の次。V10・V13 も同じ）。履歴 `manual` |
| V9 PATCH | 上の項目の一部 ＋ `{ lockVersion; force? }`（値は design-spec 6.0.8） | `200 Competitor` | 履歴 `manual` |
| V9 DELETE | — | `204` | 論理削除（行へのコメントも隠れる）。削除済みの行は、V9・V11・V14 のどのメソッドでも `404 NOT_FOUND`。履歴 `manual`（`delete`） |
| V10 GET | — | `200 { items: Assumption[] }` / `200 { items: Risk[] }` | Assumptions は `sortOrder` の順。Risks は並び順を適用済み: 手の並び（`sort_order`）のある行が先で、無い行は Impact → Probability の高い順（未設定は Low より下。同順位は作成順）。手の並びのある一覧に足したリスクは末尾に付く |
| V10 POST | 前提: `{ statement; whyBelieve?; evidenceNote?; confidence?; disproveCondition?; nextCheck? }`。リスク: `{ statement; probability?; impact?; whyMatters?; mitigation?; howToValidate? }` | `201 Assumption` / `201 Risk` | 新しい行は末尾に付く（リスクは手の並びのときだけ末尾に付き、そうでなければ `sortOrder` は null）。必須の `statement` が空白だけなら `422 VALIDATION_FAILED`。任意の文章の項目は、空白だけなら null で保存する（V11 も同じ）。値は design-spec 6.0.8。履歴 `manual` |
| V11 | PATCH: 上の項目の一部 ＋ `{ lockVersion; force? }`。DELETE: なし | `200 Assumption` / `200 Risk` / `204` | 履歴 `manual` |
| V12 | — | `200 { items: CostItem[]; result: EconomicsResult; economicsInputs: EconomicsInput[] }` | `items` は表ごと（初期費用・月額固定費・変動費）に、それぞれ `sortOrder` の順。`result` は Totals と 18 の損益分岐の表示用。`economicsInputs` はクライアントがその場で計算し直すために返す（V15 の `inputs` と同じく9つすべて） |
| V13 | `{ category: CostCategory; name: string (空も可。上限は design-spec 6.0.8) }` | `201 CostItem` | 表の末尾に Empty の行を作る（名前は空でよい。「+ Add row」は空の名前で呼ぶ）。履歴 `manual` |
| V14 PATCH | `{ name? (空も可); inputMode?; amount?: number | null; percent?: number | null (0〜1 の小数。5.1); isLumpSum?; whyNeeded?; canReduce?; notes?; classification?; lockVersion; force? }`（値の範囲は design-spec 6.0.8） | `200 CostItem` | `422 PERCENT_ONLY_FOR_VARIABLE`（変動費でない行に `percent_of_price` か null でない `percent` を送った）、`422 OUT_OF_RANGE`（`amount`・`percent` が範囲か小数の桁を外れた。`details[0].path` は `amount` / `percent`）、F/A/U の決まりは V3 と同じ。`unknown` にすると金額と % を null にする（Unknown の数字に値を入れると未分類になる。同じリクエストで null でない値と `unknown` を送ると `422 VALIDATION_FAILED`（`details[0].path` は `amount` / `percent`））。使わない入力方式の値を送ると `422 VALIDATION_FAILED`（`details[0].path` は `amount` / `percent`）、`inputMode` を切り替えると使わなくなった側の値を null にする（値が無くなるので Fact・Assumption も外れる）。履歴 `manual` |
| V14 DELETE | — | `204` | 論理削除。履歴 `manual`（`delete`） |
| V15 | — | `200 { inputs: EconomicsInput[]; worth: ValidationAnswer; worthQuestion: TemplateQuestion | null; metrics: Record<string, MetricValue>; result: EconomicsResult; costItems: CostItem[] }` | `inputs` は9つすべて（`EconomicsField` の順。未入力は `value: null`、`lockVersion: 0`）。`worth` は `V.08.WORTH`（更新は V3。固定している版に無ければ `hidden: true`）。`worthQuestion` はその設問（問い・EXAMPLE・ヒント。18 に出す。design-spec 6.4）で、固定している版に無ければ null。`costItems` は V12 の `items` と同じ |
| V16 | `{ value: number | null; classification?: ClassificationInput; lockVersion; force? }` | `200 EconomicsInput` | 範囲は design-spec 6.0.8（項目ごと。整数・小数の桁を含む）。外れたら `422 OUT_OF_RANGE`（`details[0].path` は `value`）。`fieldKey` が `EconomicsField` でなければ `422 VALIDATION_FAILED`（`details[0].path` は `fieldKey`）。F/A/U と Unknown の決まりは V14 と同じ。キーで決まる項目で、最初の保存で版 1 になる（5.1）。値も F/A/U も変わらないリクエストは行を作らず、履歴も書かない。履歴 `manual` |
| V17 | `{ ids: UUID[]; category?: CostCategory }`（費用行は表ごと） | `204` | `category` は費用行には必須で、ほかの一覧には送らない（どちらも違えば `422 VALIDATION_FAILED`、`details[0].path` は `category`）。`ids` はその一覧の（論理削除を除く）全件を1回ずつ並べたものであること（違えば `422 VALIDATION_FAILED`、`details[0].path` は `ids`。UUID でない要素は本体の型の誤りで、`details[0].path` は `ids.<n>`）。`sort_order` を 0 から振り直す（リスクは手の並びに切り替わる）。履歴は残さず、`lockVersion` と `updated_at` も変えない（並べ替えは対象外で、開いている編集と衝突させない）。並びが変わったときは、ワークスペースの中の変更として最終利用日を更新する（7.1「実装」） |
| V18 | — | `200 DecisionContext` | アーカイブ済みのアイデアでも Owner / Member には返す（19 は判断材料を出す。design-spec 6.5）。`summary` の回答の扱いは V1 と同じ。`lastDecision` は判定（`validation_decision`）の最新 |
| V19 | `{ value: DecisionValue; reason: string; basedOnDecisionId: UUID | null; confirmNewer?: boolean }`（`reason` の長さは design-spec 6.0.8） | `201 { entry: DecisionLogEntry; latestDecision: DecisionValue; canCreatePlan: boolean }` | 画面を開いた後に別の判定が記録されていて `confirmNewer` が無ければ `409 DECISION_CHANGED`（`error.latest: DecisionLogSummary`）。決定ログに記録し、`ideas.latest_decision` を変え、ワークスペースの他のメンバー（停止・削除したユーザーを除く Owner / Member / Viewer）に通知（`decision`）を作る。通知の開き先は 13（`{ screen: 13, workspaceId, ideaId }`。Go / No-Go は 20）。`recordedAt` は idea の行を押さえた後に決め、先に確定した記録より後になるようにする（API のインスタンスの時計がずれていても、最新の判定の `recordedAt` の 1 ミリ秒後より前にしない）。「別の判定が記録されていて」は、最新の判定が `basedOnDecisionId` と違うこと（`basedOnDecisionId` が null で判定があるときも）。`basedOnDecisionId` がこのアイデアの判定でなければ `422 VALIDATION_FAILED`（`basedOnDecisionId`）。スナップショットは記録するトランザクションの中で計算する。アイデアの概要の版（`lockVersion`・`updatedAt`）は変えない |

```ts
interface DecisionContext {
  summary: { oneLineConcept: string; customer: string | null; problem: string | null; solution: string | null;
             marketType: string | null; biggestOpportunity: string | null; biggestRisk: string | null; biggestUnknown: string | null };
  keyMetrics: Pick<KeyMetrics, "initial_cost_total" | "break_even_units_day" | "expected_operating_profit" | "payback_months" | "simple_roi">;
  missingChecks: CheckResult[];          // 達成していないものだけ
  fau: FauBreakdown;
  lastDecision: DecisionLogSummary | null;
}
```

数字を見た時刻（`validation_answers.numbers_seen_at`）: 回答の本文が、その時点の数字（18 の入力と 17 の費用行）を取り込んだ時刻。本文の変わる保存（V3・X3・H2・H3）と、I3 の複製でコピーした回答が、その操作の時刻（同じ操作の変更履歴の `changed_at` と同じ値）を入れる。同じ操作で変えた数字の変更履歴も同じ時刻なので、数字と回答を一緒に取り込んだ直後には知らせが出ない。「Mark as reviewed」も時刻を進める（V3）。F/A/U だけの変更とテンプレートの移行（T2）では変えない。列より前に保存した回答は null で、読む側は `updated_at` を使う。変更履歴の値には入れない（ADR-020）。

数字が変わった（`ValidationAnswer.numbersChanged`・`numbersChangedAt`）: 本文のある回答で、設問の `usesMetrics` の主要指標の材料に、数字を見た時刻より後（`changed_at` が後）の変更履歴があるとき true。材料は、主要指標ごとに `packages/domain` の `METRIC_INPUTS` が決める 18 の入力（`economics_input` のキー）と 17 の表（費用行の区分。削除した行も、その行の区分の変更として数える）。数える変更履歴は、値に効くもの（数字の値、費用行の金額・%・入力方式・区分、行の追加・削除・削除の取り消し）だけで、F/A/U だけの変更は数えない。変更元（`source`）は問わない。`numbersChangedAt` は数えた変更のうち最も新しい `changed_at`（無ければ null）。V2・V3・V8・V15 の回答と、V1 の Next steps の `review_numbers` が同じ関数（`apps/api` の `numbersChangedOf()`）で求める。

### 5.8 自己分析

```ts
interface SelfAnalysisHome {
  id: UUID; status: "not_started" | "in_progress" | "done"; completedAt: DateTime | null;
  currency: string; template: TemplateRef;
  answered: number; total: number;   // 数え方は design-spec 6.11（固定している版の設問だけを数える）。packages/domain で数える
  sections: { key: string; title: string; answered: number; total: number }[];
  firstUnanswered: { sectionKey: string; questionKey: string } | null;   // テンプレートの順で最初の未回答。すべて回答済みなら null
  shares: { workspace: { id: UUID; name: string }; sharedAt: DateTime }[];   // 共有した順（同じ S5 で足したものはワークスペースの id の順。外してから足し直したものは、足し直した時点の順で `sharedAt` もその時点）
  shareableWorkspaces: { id: UUID; name: string }[];   // 自分が Owner / Member の、個人用以外のワークスペース（他人の個人用ワークスペースも含めない）。所属した順（U1 と同じ）
}
interface SelfAnalysisAnswer extends Versioned {
  questionKey: string; text: string | null; amount: number | null;   // amount は金額＋理由の設問だけ
  commentCounts: { workspaceId: UUID; workspaceName: string; count: number }[];  // 本人には共有先ごとの件数。今の共有先ごとに1件（0 件も返す。shares の順）。共有をやめたワークスペースのコメントは数えない（design-spec 6.0.4）
}
```

| API | 本体 | 応答 | エラー・副作用 |
|---|---|---|---|
| S1 GET | — | `200 SelfAnalysisHome` | 初めて開いたときに自己分析を作る（最新の公開済みの版、`not_started`）。運営者も同じ（design-spec 2.1）。公開済みの版が無ければ `409 TEMPLATE_NOT_PUBLISHED`。自己分析を作るのは S1 GET だけで、作る前の S1 PATCH・S2〜S5 は `404 NOT_FOUND`（10 も 11 も、開いたときに先に S1 GET を呼ぶ。design-spec 6.11） |
| S1 PATCH | `{ currency: string }` | `200 SelfAnalysisHome` | 換算しない。通貨は設定なので履歴を書かない（design-spec 6.0.5） |
| S2 | — | `200 { section: TemplateSection; answers: SelfAnalysisAnswer[]; conditionAnswers: ConditionAnswer[]; decidesElsewhere: string[] }` | 固定している版に無いセクションは `404 NOT_FOUND`。設問ごとに必ず1件返す（未回答は `text: null`・`amount: null`・`lockVersion: 0`）。`conditionAnswers`・`decidesElsewhere` は V2 と同じ（`ConditionAnswer.text` は金額＋理由の設問なら理由）。11 は 10 と同じに数える（design-spec 6.11） |
| S3 | `{ text?: string | null; amount?: number | null; lockVersion; force? }`（値は design-spec 6.0.8） | `200 SelfAnalysisAnswer` | 最初の回答で `not_started` を `in_progress` にする（下の段落）。金額を送れるのは金額＋理由の設問だけ（それ以外の設問に null でない `amount` を送ると `422 VALIDATION_FAILED`、`details[0].path` は `amount`）。金額＋理由の `text` は理由。存在しない設問（固定している版に無い設問）は `422 QUESTION_NOT_FOUND`。設問の型の決まりは V3 と同じ（長文・短文・選択・金額＋理由以外は `422 NOT_EDITABLE`、選択は `422 INVALID_CHOICE`、短文の上限は設問を引いてから確かめる）。キーで決まる項目で、最初の保存で版 1 になる（5.1）。値の変わらない保存は版を上げず、履歴も書かない。履歴 `manual`（本人だけが見られる）。409 の `current.value` と履歴の値は `{ text, amount }` |
| S4 complete | `{ confirmEmpty?: boolean }`（本体が無い（API は null として読む）ときは `{}` と同じ） | `200 SelfAnalysisHome` | 未回答があり `confirmEmpty` が true でなければ `409 HAS_EMPTY_QUESTIONS`（`error.emptyCount` は未回答の数。数え方は design-spec 6.11）。すでに `done` なら何も変えずに返す（`completedAt` も変えない） |
| S4 reopen | — | `200 SelfAnalysisHome` | `in_progress` に戻し、`completedAt` を null にする。共有は続く。`done` でなければ何も変えずに返す |
| S5 | `{ workspaceIds: UUID[] }`（共有先の全体。同じ id を2回入れると `422 VALIDATION_FAILED`。大文字と小文字は区別しない） | `200 SelfAnalysisHome` | 新しく足すのは `done` のときだけ（`422 MUST_BE_DONE_TO_SHARE`）。外すのはいつでも。Owner / Member でないワークスペース（無いワークスペースを含む）と、個人用ワークスペース（自分のものも他人のものも）は `422 NOT_SHAREABLE`（design-spec 6.11）で、`MUST_BE_DONE_TO_SHARE` より先に確かめる。共有先にできるかは lock を取る前に確かめ（送った数だけ lock を取らないため）、送ったワークスペースのメンバーの変更の lock（W3・U6・U7 と同じ）を取ってからもう一度確かめる（確かめてから足すまでに降格・削除が割り込まないようにする）。共有を足した・外したワークスペースの最終利用日（`last_active_at`）を更新する（共有の行はそのワークスペースに属する。自己分析の回答と状態はワークスペースに属さないので、S3・S4 では更新しない。7.1「実装」の「ワークスペースの中の何かが変わったとき」）。外しても、そのワークスペースのコメントは消さない（共有し直すと戻る。design-spec 6.0.4）。履歴は書かない（design-spec 6.0.5） |
| S6 | — | `200 { items: { user: UserRef; shared: boolean; status: "not_started" | "in_progress" | "done" | null }[] }` | 今のワークスペースの Owner / Member。D2 と同じ形と並び（表示名の順）。`status` は今のワークスペースに共有しているときだけで、そうでなければ null |
| S7 | — | `200 { id: UUID; user: UserRef; status; currency: string; sections: (TemplateSection & { answers: { questionKey: string; text: string | null; amount: number | null; commentCount: number }[] })[] }` | `id` は自己分析の ID で、回答へのコメント（C1）の `targetId` に使う。`commentCount` はこのワークスペースのコメントの数。今のワークスペースに共有済みでなければ `403 NOT_SHARED`（自己分析がまだ無いとき、ユーザーが無いときも同じにして、ワークスペースの外のユーザーの有無を答えない）。`userId` が UUID でなければ `404 NOT_FOUND`（`resolveScope` と同じ。ワークスペースの権限（`NO_ACCESS`・`FORBIDDEN`）を確かめた後）。共有の確認と回答は同じ時点の内容で読む（読んでいる間に共有をやめても、やめた後に書いた回答を返さない）。変更履歴は返さない |

自己分析への書き込み（S1 PATCH・S3〜S5 と、自己分析を対象にした X3・H2・H3・T2）は、`lockActiveCaller`（7.1「停止・削除したユーザー」）の後に（S5 は、続けて送ったワークスペースのメンバーの lock を id の順に取った後に）自己分析の行をロックしてから書く（同じ自己分析への書き込みを1つずつにする。Reopen と共有の追加が行き違わず、保存の途中で固定している版が変わらず、最初の回答で状態が1回だけ変わる）。回答を書く処理（S3・X3・H2・H3）と、固定している版を替える T2 は、書いた後に design-spec 6.11 の回答済みの設問が1つ以上あり（表示条件で隠れる設問は数えないので、隠れる設問だけに書いても進めない）、状態が `not_started` なら `in_progress` にする。`done` はそのまま。回答をすべて消しても `not_started` には戻さない。

### 5.9 プラン

```ts
interface PlanSummary {
  id: UUID; name: string; archived: boolean;
  latestVersion: { id: UUID; name: string; savedAt: DateTime } | null;
  hasChangesSinceVersion: boolean;
  latestGoNoGo: { value: GoNoGoValue; recordedAt: DateTime; recordedBy: UserRef } | null;
}
interface PlanHome extends PlanSummary, Versioned {   // Versioned はヘッダ（名前・Business Name・Prepared By）
  ideaId: UUID; workspaceId: UUID; template: TemplateRef;
  businessName: string; preparedBy: string;   // 版の表示中はスナップショットのもの
  date: DateTime;                              // 最終更新日（ヘッダ・回答・実行管理の項目の最後の変更。版の表示中は保存日）
  latestDecision: DecisionValue | null;
  ideaArchived: boolean;                       // アイデアがアーカイブ済み。20〜23 を読み取り専用にする
  draftOnly: boolean;                          // 回答がすべて下書き作成時のコピーのままで（作った後に保存した回答が無い）、実行管理の初期行も未変更（初期行の編集・削除と、行の追加のどれも無い）。20 の「Start with…」の表示に使う。版の表示中も今の内容で決める
  viewingVersion: { id: UUID; name: string; savedAt: DateTime } | null;   // ?versionId= のとき
  keyMetrics: Pick<KeyMetrics, "initial_cost_total" | "break_even_units_day" | "expected_operating_profit" | "payback_months">;
  versions: PlanVersionSummary[];              // 新しい順
  execution: { dueSoon: number; overdue: number };   // Done / Resolved でない項目のうち、期限が今日から7日以内（dueSoon）と今日より前（overdue）の数。「今日」は D3 と同じく利用者の users.timezone の日付。版の表示中も今の実行管理から数える
  parts: { part: "a" | "b"; completeItems: number; totalItems: number;
           items: { itemNo: number; title: string; marks: ("V" | "S")[]; filled: number; total: number; commentCount: number }[] }[];
  // filled / total は design-spec 6.12「項目の状態」（版の表示中はスナップショットから数える）。commentCount はその項目の回答と、その項目の実行管理の小項目が出す項目へのコメントの数（返信を含む。版の表示中はスナップショットの項目のうち、今も論理削除していないもの。C1 は削除した行へのコメントを返さないため）。marks の S は Viewer には付けない（Viewer には自己分析の参照を返さないため）
}
interface PlanVersionSummary { id: UUID; versionNumber: number; name: string; savedBy: UserRef; savedAt: DateTime; }
interface PlanAnswer extends Versioned {
  questionKey: string;
  text: string | null;
  rows: Record<string, string | number | null>[] | null;   // 表の小項目（§11・§13・§21・§22）。列のキーはテンプレートの options.columns（移行で消えた列の値も残る）
  copiedFrom: { source: string; copiedAt: DateTime } | null;   // 下書きで写した回答に付く（その後に直しても残る）
  commentCount: number;
}
interface PlanReference {
  kind: "validation_answers" | "competitors" | "cost_rows" | "research_log" | "decision_log"
      | "self_analysis" | "metrics" | "assumptions" | "risks" | "go_no_go_history" | "totals";
  title: string;           // 英語の見出し（カタログ common:planReference）
  data: unknown;           // kind ごとの形（下）
  link: LinkTarget | null; // 全体を出す画面。self_analysis（メンバーごとに 12）と totals は null
}
// PlanReference.data の形（packages/schemas の planReferenceSchema が型を持つ）:
// validation_answers: { questionKey; title; text }[]（表示条件で隠れた設問は除く。空の回答は text: null）
// competitors: { id; name; type; typicalPrice; strength; weakness }[]（15 の順の上位 limit 件）
// cost_rows: { id; category; templateKey; name; inputMode; amount; percent; value: MetricValue }[]（CostItem の一部と、計算した金額。keys の順。value は主要指標 cost_row:{key}）。検証にそのキーの行が無い（削除した・検証のテンプレートの版に無い）キーは、id・inputMode・amount・percent を null にした1件にし、name と category は、そのキーを持つ公開済みの検証のテンプレートの版のうち最新のものの初期行から入れる（どの版にも無ければ null）。21 はこの行に「Not in validation」を出す（design-spec 6.0.7）
// research_log: { id; observedOn; topic; observation; sourceType; sourceUrl }[]（14 の順）
// decision_log・go_no_go_history: DecisionLogSummary[]（新しい順。アイデアの全件、プランの Go / No-Go）
// self_analysis: { selfAnalysisId; user: UserRef; currency; sections: { key; part; title; subtitle; guidance; answers: { questionKey; title; text; amount }[] }[] }[]（このワークスペースに共有された自己分析を持ち主の名前の順。sections は指定のセクション。answers は、その自己分析のすべての回答で読んだ表示条件で隠れた設問を除く（12 と同じ。design-spec 6.2））
// metrics: { key; value: MetricValue }[]
// assumptions: { id; statement; whyBelieve; evidence; confidence; disproveCondition }[]（evidence は §21 に写すときと同じ文。6.3 末尾の copy_from）
// risks: { id; statement; probability; impact; mitigation }[]（16 の順）
// totals: { ownership: number; capital: number }（表の % の列と金額の列の合計。表示中の行から数える）
interface PlanItem {
  itemNo: number; title: string; guidance: string | null; readOnly: boolean;   // 版の表示中・アーカイブ・Viewer
  prompts: TemplateQuestion[];
  answers: PlanAnswer[];                        // 回答を持つ小項目（文章・選択・表）ごとに1つ。未回答は lockVersion 0。版の表示中はスナップショットの値で、lockVersion 0・updatedAt と updatedBy と copiedFrom は null
  conditionAnswers: ConditionAnswer[];          // 小項目の表示条件が名指す、ほかの項目の小項目の回答（5.7。名指された小項目ごとに1件、テンプレートの順。版の表示中はスナップショットの回答）。21 は項目の回答とこれで出し分けを決め、20 の P2 と同じに数える（design-spec 6.12「項目の状態」）
  metrics: KeyMetrics;                          // linked_metric の小項目が使う主要指標（scenario:* を除くキーだけ。版の表示中はスナップショットの値）。検証に無い費用行の cost_row:*（主要指標が持たないキー）は入れない（21 は「Not in validation」と出す。design-spec 6.4）
  costRowNames: Record<string, string | null>;  // linked_metric の小項目の cost_row:* の費用行の名前（キーはテンプレートのキー）。検証の行の名前（版の表示中も今の検証から。references と同じ）、検証に無ければ references の cost_rows と同じく、そのキーを持つ最新の公開済みの検証のテンプレートの初期行の名前。どちらも無ければ null
  scenarios: ScenarioColumn[];                  // `scenario:*` の小項目が使うシナリオ表の列（metrics は1つの値だけを持つため。同上）
  execution: ExecutionItem[];                   // execution_view の小項目の種類の項目（P9 GET の順。版の表示中はスナップショットの項目で、lockVersion 0）
  references: PlanReference[];                  // 小項目の reference を順に1つずつ。版の表示中も今の検証から作る。[S] の自己分析は Owner / Member にだけ返す
}
interface ExecutionItem extends Versioned {
  id: UUID; type: ExecutionType; title: string;
  assignee: { user: UserRef } | { name: string } | null;
  dueDate: DateOnly | null; status: ExecutionStatus | null; overdue: boolean;
  goal: string | null; exitCondition: string | null;                       // milestone
  launchTiming: LaunchTiming | null; actions: string | null; completionCriteria: string | null;  // launch
  kpiArea: string | null; kpiTarget: string | null; kpiReviewFrequency: string | null;
  kpiActual: string | null; kpiActualUpdatedAt: DateTime | null;           // kpi
  whyItMatters: string | null; answer: string | null;                      // open_question
  fromPreset: boolean; completedAt: DateTime | null; sortOrder: number; commentCount: number;
}
interface ExecutionItemInput {
  title?: string; assigneeUserId?: UUID | null; assigneeName?: string | null;   // どちらか一方
  dueDate?: DateOnly | null; status?: ExecutionStatus | null;
  goal?; exitCondition?; launchTiming?: LaunchTiming; actions?; completionCriteria?;
  kpiArea?; kpiTarget?; kpiReviewFrequency?; kpiActual?; whyItMatters?; answer?;
}
interface PitchDeck {
  variant: "one" | "five";
  source: { kind: "latest" } | { kind: "version"; versionId: UUID; name: string; savedAt: DateTime };
  businessName: string; generatedAt: DateTime;
  footer: { businessName: string; versionLabel: string /* 版の名前か "Draft" */; date: DateOnly /* Latest はプランの最終更新日、版は保存日。利用者のタイムゾーンの日付 */ };
  speakerNotes: string | null;                 // §30 の One-minute / Five-minute explanation（PDF には入れない）
  slides: {
    key: string;                               // design-spec 6.14 のキー（title / problem / …）。5分版は 6.14 の表の14枚で、Economics（economics）の直後が Funding plan（funding）、Execution plan（execution）の直後が Launch plan（launch）
    type: "title" | "text" | "number" | "table";
    title: PitchText;                          // スライドの名前。表紙は Business Name（空なら empty）
    subtitle: PitchText | null;                // 表紙の §1 What is the business?。ほかは null
    bullets: { label: string; text: string; empty: boolean }[];   // label は素材の名前。文章スライドは素材ごとに1つ（Launch plan は Actions のある時期の区分ごとに1つで、label は区分の名前。Funding plan はテンプレートの §20 に文章の小項目が無ければ、label が Funding plan の1つ）、表紙は Prepared by / Date / Version、数字・表のスライドは注記
    numbers: { label: string; metricKey: string; value: MetricValue }[];   // 数字のスライドと Economics の数字
    figureColumns: { widths: number[] /* numbers の順の列の幅（pt。semantic.print.slide の寸法） */; fits: boolean /* false: 数字とラベルが1行で横に並びきらず、列を幅の比で分けて数字を折り返す */ } | null;   // fitPitchDeck() が収めた大きさで測った figureColumns() の組み方（API が PDF と同じフォントのファイルで測る。画面はこのまま並べる。ADR-012）。数字の無いスライドは null
    table: { columns: { label: string; numeric: boolean /* 等幅の書体で右寄せ */; width: number /* 表の幅に占める割合 */ }[];
             rows: (string | null)[][] /* 書式を当てたセル。null は空のセル。行が無ければ素材が空 */ } | null;
    emptySources: string[];                    // 「Not written yet」を出す素材の名前
    shrink: number;                            // 文字を `semantic.print.slide.shrink-step` 何段ぶん小さくしたか（それぞれ最小で止める）
    overflow: boolean;                         // 最小でも収まらなかった: 文を「…」で切った。どの文も1行（名前が「…」と合わせて1行に収まらない箇条書きは、名前と「…」の行数）まで切っても高さが足りないときも true（アプリの表示だけに注意を出す。高さが足りないスライドは本文の下端で切れる）。数字が入りきらず折り返しただけでは false（design-spec 6.14）
    editSource: { itemNo: number } | null; editInValidation: "costs" | "economics" | null;   // Viewer・版の表示中・アーカイブ済みのアイデアはどちらも null。アーカイブ済みのプランは editSource だけ null（design-spec 6.14）
    commentCount: number;                      // `pitch_slide` の `{variant}.{key}` へのコメントの数
  }[];
}
interface PitchText { text: string; empty: boolean }   // empty のとき text は "Not written yet"
```

| API | 本体・クエリ | 応答 | エラー・副作用 |
|---|---|---|---|
| P1 GET | `?includeArchived=true` | `200 { items: PlanSummary[] }` | 作った順。アーカイブした案は `includeArchived=true` のときだけ |
| P1 POST（M5） | `{ name: string }`（値は design-spec 6.0.8） | `201 PlanHome` | 最新の判定が Proceed でなければ `409 DECISION_NOT_PROCEED`。公開済みのプランのテンプレートが無ければ `409 TEMPLATE_NOT_PUBLISHED`。名前の重複は `409 NAME_TAKEN`（アーカイブした案の名前は数え、作成を取り消した案の名前は数えない）。テンプレートの `copy_from` で検証から文章をコピーし（文字数の上限を超えても切らない。検証が表示条件で隠している回答と、検証が固定している版に無い設問は写さない。`copiedFrom.source` は `copy_from` を「, 」でつないだ文字列。6.3 末尾）、実行管理の初期行を作る（初期行の状態は種類の最初の値、並びはテンプレートの順）。`created_from_decision_id` に最新の Proceed を入れる。履歴 `plan_draft`（1つの `batchId`。H3 で作成ごと取り消せる。条件と扱いは H3） |
| P2 GET | `?versionId=` | `200 PlanHome` | 版を指定したら、`parts`・`keyMetrics`・Business Name・Prepared By を版のスナップショットから作る（案の名前・ヘッダの `lockVersion`・`updatedAt`・`updatedBy`・`draftOnly`・`execution` は今のプランから。案の名前は案の切替と同じ名前で出し、版は読み取り専用なのでヘッダを版の値で保存させない）。そのプランの版でなければ `404 NOT_FOUND` |
| P2 PATCH | `{ name?; businessName?; preparedBy?; lockVersion; force? }`（値は design-spec 6.0.8） | `200 PlanHome` | 名前の重複は `409 NAME_TAKEN`（数え方は P1 POST と同じ）。履歴 `manual` |
| P3 | — | `200 PlanSummary` | |
| P4 | `?versionId=` | `200 PlanItem` | `itemNo` は 1〜30 |
| P5 | `{ text?: string | null; rows?: Record<string, string | number | null>[] | null; lockVersion; force? }`（文章と表のセルの値は design-spec 6.0.8） | `200 PlanAnswer` | 数字・実行管理の小項目は `422 NOT_EDITABLE`。存在しない設問は `422 QUESTION_NOT_FOUND`、選択肢にない値は `422 INVALID_CHOICE`。表の列にないキー（ただし、テンプレートの移行で消えた列のキーは、保存済みの行にあるときだけ、保存済みの値か null で受け付ける。P4 は消えた列の値も行に含めて返し、クライアントは表示せずにそのまま送り返す）・型の合わない値・表に `text`・表以外に `rows`・design-spec 6.0.8 の長さを超える文章は `422 VALIDATION_FAILED`。表の長さは、保存済みの値から変えたセルだけを検査する（下書きの作成で写して上限を超えたセルを残したまま、ほかのセルと行を保存できる。6.3 末尾）。上限を超えたセルと消えた列の値は、行の位置ではなく値で保存済みの行と照らす: その列（消えた列はそのキー）の保存済みの値と同じ値だけを受け付け、同じ値は保存済みの行が持つ数までしか使えない（残すことはできるが、ほかの行に増やすことはできない。行の追加・削除・並べ替えで位置がずれても通る）。消えた列のキーの null は、保存済みの行のどれかがそのキーを持つときに受け付ける。保存済みの内容と照らすこの検査は、版の食い違い（409）より後に行う。行の無い表は `rows: null` で返す。履歴 `manual` |
| P6 GET | — | `200 { items: PlanVersionSummary[] }` | |
| P6 POST（M3） | `{ name: string }`（値は design-spec 6.0.8） | `201 PlanVersionSummary` | スナップショット（中身は 6.3 の末尾）を保存し、決定ログに `version_saved` を記録して通知する |
| P7 | — | `200 { conditions: { launchIf: string | null; delayIf: string | null; stopIf: string | null }; keyMetrics: KeyMetrics; currentVersion: PlanVersionSummary | null; hasChangesSinceVersion: boolean; history: DecisionLogSummary[] }` | |
| P8（M4） | `{ value: GoNoGoValue; reason: string }`（`reason` の長さは design-spec 6.0.8） | `201 { entry: DecisionLogEntry; stage: Stage }` | 対象の版は最新の保存済みの版（無ければ null）。決定ログに `go_no_go` を記録して通知する |
| P9 GET | `?type=&assignee=me|<userId>&assigneeName=&status=` | `200 { items: ExecutionItem[] }` | `assigneeName` は名前を書いた担当がその名前の項目だけ（保存した名前と送った名前のどちらも前後の空白を除き、大文字と小文字を区別しない。1〜60文字で、外れれば `422 VALIDATION_FAILED`）。絞り込みはどれも重ねて当てる（`assignee` と `assigneeName` を両方送ると、担当は一方だけなので0件）。Next Actions は期限順（期限なしは最後）。それ以外の種類は `sortOrder` の順（P11 で並べ替えた順。ローンチは区分の中、KPI は Area の中。design-spec 6.13） |
| P9 POST | `ExecutionItemInput & { type: ExecutionType; title: string }` | `201 ExecutionItem` | `dueDate` は milestone・launch・open_question・next_action で任意（ローンチの行も日付を持てる。design-spec 6.13）。kpi に送ると `422 VALIDATION_FAILED`。新しい行はその種類の末尾に付く。担当のメンバーは Owner / Member だけ（`422 INVALID_ASSIGNEE`）。担当にメンバーを決める保存（P9 POST・P10 PATCH）は、メンバーの変更（W3・U6・U7）の advisory lock を共有で取ってから行う（メンバーの変更と直列になり、外れる人の担当を名前に置き換える処理が、その保存を見落とさない）。ローンチの行は `launchTiming` を省くと `other`。状態は種類ごとの値だけ（`422 INVALID_STATUS`。milestone / launch / next_action は todo・doing・done、open_question は open・resolved、kpi は null）。履歴 `manual` |
| P10 | PATCH: `ExecutionItemInput & { lockVersion; force? }`（値は design-spec 6.0.8。P9 POST も同じ）。DELETE: なし（ロックを持たない論理削除） | `200 ExecutionItem` / `204` | 種類に無い列を送ると `422 VALIDATION_FAILED`（項目の種類は変わらないので、版の食い違いより先に返す。担当は `assigneeUserId` と `assigneeName` の一方だけで、一方に値を送るともう一方を空にする）。`done` / `resolved` にしたら `completed_at` を入れ、ほかの状態に戻したら空にする。`kpiActual` を変えたら `kpi_actual_updated_at` を入れる（P9 POST も、`done` / `resolved` や `kpiActual` を付けて作るときは同じく入れる）。履歴 `manual` |
| P11 | `{ type: ExecutionType; ids: UUID[] }` | `204` | `type` は `milestone` / `launch` / `kpi` / `open_question`（Next Actions は期限順に並べるので並べ替えない。`next_action` は `422 VALIDATION_FAILED`。design-spec 6.13）。`ids` はその種類の（論理削除を除く）全件と一致すること（違えば `422 VALIDATION_FAILED`）。`sort_order` を振り直す。履歴は残さず、`lockVersion` と `updated_at` も変えない（V17 と同じ） |
| P12 | `?variant=one|five&versionId=`（`variant` は必須） | `200 PitchDeck` | `packages/domain` の `buildPitchDeck()` で組み立て、`fitPitchDeck()` でスライドに収め、数字の列の組み方（`figureColumns`）を付ける（文字の幅は PDF と同じフォントのファイルで測る。ADR-012）。そのプランの版でなければ `404 NOT_FOUND` |
| P13 | 同上 | `200 application/pdf`（`Content-Disposition: attachment; filename="{businessName}-{one|five}-{版の名前|draft}-{日付}.pdf"`。Business Name が空ならプランの名前。ファイル名に使えない文字（`\ / : * ? " < >`、縦線、制御文字）は `-`、続く空白は1つにする。`filename*` に UTF-8 の名前、`filename` に ASCII に落とした名前（RFC 6266。NFKD で分解して結合文字を除き、残る ASCII でない字は `_`、使えない文字はもう一度 `-`）。日付は `footer.date`） | ADR-012。P12 と同じスライドを PDF にする。常にライトの配色。回数制限は 7.2（超えたら `429 RATE_LIMITED`。数えるのは PDF を作る要求で、404・422 で断ったものは数えない。数えるのはスライドを組み立てる前） |

### 5.10 AI 往復

書き出しの Markdown と JSON の書式（自己分析は v1、検証とプランは v2）、設問 ID と行・数字の ID、書き出しに入れるアプリの指示、取り込みの振り分けと差分確認の決まりは design-spec 6.6・6.7 が正。書き出しは `packages/domain` の `buildAiExport()`（自己分析）と `buildAiExportV2()`（検証とプラン。アプリの指示の文も組み立てる。6.5）で作る。貼り付けた内容の解析と振り分けは、クライアントが `packages/domain` の関数で行い（自己分析は `parseAiReply()`・`matchBlocks()`、検証とプランは `parseAiReplyV2()`・`matchBlocksV2()`。検証とプランの③の差分は `reviewDrafts()`、X3 の本体は `applyBody()` で作る。貼り付けた全文をサーバーに送らない）、反映（X3）でサーバーがもう一度検査する。検証とプランの取り込みは、`version: 1` の返信（回答だけ）も読む。

| API | 本体・クエリ | 応答 | エラー・副作用 |
|---|---|---|---|
| X1 | `?source=self_analysis|validation|business_plan&id=<検証かプランの id。自己分析は省く>&sections=01,06-08&items=1,3&part=a|b&includeEmpty=true&includeExamples=true&includeReference=true` | `200 { markdown: string; json: object; fileBaseName: string; questionCount: number; itemCount: number; allEmpty: boolean }` | `json` は design-spec 6.6 の `moonx-export`（自己分析は v1、検証とプランは v2）。`sections` は自己分析と検証、`items` と `part` はプランだけが受け付け、`items` と `part` は同時に送れず、自己分析は `id` を送らない（違えば `422 VALIDATION_FAILED`）。`sections` のキーは、自己分析はテンプレートのセクションのキー、検証は 13 のセクションのキー（`01`・`02`・`03`・`04`・`05`・`06-08`・`09`・`10`。X2 の `sections` と同じ）。範囲の指定が無いときは全体。`include*` の既定は true（効き方は design-spec 6.6）。そのどれでもないセクションとテンプレートに無い項目は `422 VALIDATION_FAILED`（`details[0].path` は `sections` か `items`）。範囲に取り込める物が無い（`sections=` のような空の一覧を含む）なら `422 EMPTY_SCOPE`（取り込める物は、自己分析は取り込める型の設問、検証とプランは設問・行・数字・表・実行管理の項目）。`questionCount` は書き出した設問の数、`itemCount` は範囲の取り込める物の数（空の物も数える。自己分析は `questionCount` と同じ）、`allEmpty` は範囲の取り込める物がすべて空。書き出しの行と数字の ID は X2 の `shortId` と同じ。自己分析を S1 GET が作る前は `404 NOT_FOUND`（X2・X3 も同じ）。記録しない。回数制限は 7.2（超えたら `429 RATE_LIMITED`） |
| X2 | `?target=self_analysis|validation|business_plan&id=` | `200 ImportContext` | アーカイブ中のアイデア・プランも読める（X1 も同じ）。`target.archived` で 24・25 が操作を止め、X3 は 409 `ARCHIVED`。`target.name` は自己分析なら持ち主の表示名、検証ならアイデア名、プランなら案の名前。移行で隠れた設問の定義は、同じテンプレートの公開済みの版のうち、その設問 ID を持つ最も新しい版のもの。行と数字の `shortId` は書き出しの ID（design-spec 6.6）で、X1 と同じ関数（`packages/domain` の `rowShortIds()`・`numberShortId()`）が、範囲によらず、その検証かプランの削除していない全行から作る。25 は返信の ID の16進の部分をこの行の UUID の先頭と照らして UUID に直し、X3 には UUID で送る（サーバーは短い ID を読まない。design-spec 6.7） |
| X3 | v2: `ImportApplyV2`（下。検証とプラン）。v1: `{ target: { type: TemplateKind; id?: UUID }; changes: ImportChange[] }`（自己分析。検証とプランの回答も受け付ける） | `200 { applied: number; added: number; needsClassification: number; batchId: UUID; sections: { key: string; updated: number; added: number }[] }` | 1つのトランザクションで全部反映するか、何もしない。回数制限は 7.2（超えたら `429 RATE_LIMITED`）。履歴 `ai_import`（1つの `batchId`。H3 で操作全体を戻せる）。`applied` は内容が変わった項目の数（変わらないものは数えない。v2 は足した行と、根拠を足しただけの項目も数える）。`added` は足した行の数。`sections` は変わった物のある 13 のセクション（検証。数字は `06-08`）か項目の番号（プラン。実行管理はその種類を出す項目）ごとの、更新と追加の数。v1 の本体では `added` は 0、`sections` は `[]`。`needsClassification` は反映した項目のうち、値があり F/A/U が未分類のもの（検証の F/A/U を持つ回答。v2 では数字と費用行も）の数。本文の変わった検証の回答は「数字を見た時刻」（5.7）を反映の時刻にする。v2 の確かめる順と反映は下の「X3 の v2」。v1: どれかの `baseLockVersion` が古ければ `409 CONFLICT_MULTI`（`error.conflicts: { questionKey; current: ConflictCurrent }[]`）。取り込めない設問・隠れた設問は `422 NOT_IMPORTABLE`、存在しない設問は `422 QUESTION_NOT_FOUND`、金額・選択の値が読めない・同じ設問が2回ある・回答の長さや金額の範囲が design-spec 6.0.8（11・21 の行）に合わなければ `422 VALIDATION_FAILED`。`conflicts[].current.value` は `{ text, amount }`。検証の回答で本文が変わったものは F/A/U を外して未分類にする（`classification` を送ったらそれを使う。`fact` は根拠が残っているときだけ）。自己分析への反映は、自己分析の行をロックしてから書き、状態を進める（5.8 の表の下の段落）。`changes` は1件以上。確かめる順（5.1「同時編集」）: 各変更をテンプレートで確かめ（`QUESTION_NOT_FOUND`、表・数字・実行管理の `NOT_IMPORTABLE`、値の `VALIDATION_FAILED` と `CONFIDENCE_REQUIRED`。最初に見つかった変更のエラーで、`details[0].path` は `changes.{i}.text` など）、次に版（衝突をまとめて `CONFLICT_MULTI`）、最後に保存されている内容による検査（02 OCEAN の回答や移行で隠れた設問の `NOT_IMPORTABLE`、`fact` は数える根拠が残っていなければ `422 FACT_REQUIRES_EVIDENCE`、本文の無い回答への Fact・Assumption は `422 VALIDATION_FAILED`）。金額＋理由は自己分析の設問だけが取り込める（design-spec 6.6）。内容の変わらない変更は、`baseLockVersion` が古くても通して数えない（V3 と同じ）。選択の値は大文字小文字を問わず、テンプレートの表記で保存する。`classification` は検証の F/A/U を持つ設問だけ（ほかは `422 VALIDATION_FAILED`） |

```ts
interface ImportContext {
  target: { type: TemplateKind; id: UUID; name: string; workspaceId: UUID | null; ideaId: UUID | null; currency: string | null; archived: boolean };  // workspaceId は検証・プランのワークスペース（24・25 は URL のワークスペースと食い違えば「You don't have access」を出す。自己分析は null）。ideaId は検証・プランの親のアイデア（取り込み後に開く画面）。currency は金額の表示用。archived はアイデアかプランがアーカイブ中（24・25 は書き出し・取り込みの操作を出さない）
  sections: { key: string; title: string; part: "a" | "b" | null; importable: boolean }[];  // 自己分析とプランはテンプレートの全セクション（順）。検証は 13 のセクション（X1 の sections のキーと順。title は番号を除いた名前で、01・02・10 は版の題、ほかは 13 の固定の名前。design-spec 6.1）。importable は取り込める物を1つ以上持つ（検証はどれも true。プランは取り込める型の小項目か実行管理の小項目を持つ）。24 の範囲の選択肢と 25 の範囲の判定に使う
  questions: {
    questionKey: string; title: string; prompt: string; sectionKey: string;   // prompt は設問の問い（25 ③ の頭の行に出す）
    answerType: AnswerType; options: QuestionOptions | null;
    importable: boolean;                   // 自己分析は長文・短文・選択・金額＋理由、検証は長文・短文・選択、プランはそれに表を足したもの。数字・実行管理の小項目は false
    hasFau: boolean;                       // 検証の F/A/U を持つ設問（25 ③ で付け直せる。自己分析とプランは false）
    hidden: boolean;                       // OCEAN の出し分け・移行で隠れている。移行で隠れた設問は、保存済みの回答がある取り込める型のものだけを、その設問を持っていた版の定義（sectionKey も）で載せる
    displayCondition: Record<string, string[]> | null;   // 25 は、返信の中の名指された設問への回答を当ててから出し分けを決め直す（design-spec 6.7）。移行で隠れた設問は null で、hidden のまま
    usesMetrics: string[];                 // TemplateQuestion と同じ（5.2）
    current: { text: string | null; amount: number | null; classification: Classification | null;
               rows: Record<string, string | number | null>[] | null } & Versioned;   // rows はプランの表の小項目の今の行（移行で消えた列の値も。P4 と同じ）
  }[];
  rows: {                                  // 検証とプランの取り込み先の行（自己分析は null）。検証は executionItems が空、プランはそれ以外が空。並びは 14〜17・22 と同じ
    researchLog: (ResearchLogEntry & { shortId: string })[];
    competitors: (Competitor & { shortId: string })[];
    assumptions: (Assumption & { shortId: string })[];
    risks: (Risk & { shortId: string })[];
    costItems: (CostItem & { shortId: string })[];
    executionItems: (ExecutionItem & { shortId: string })[];
  } | null;
  numbers: (EconomicsInput & { shortId: string })[] | null;   // 検証の 18 の入力（V15 の inputs と同じく9つすべて）。自己分析とプランは null
}
interface ImportChange {   // v1 の本体の1件
  questionKey: string;
  text?: string | null; amount?: number | null;            // 金額＋理由は amount と text（理由）。書き出しの JSON の `amount`・`reason`（design-spec 6.6）を、クライアントがこの形に変えて送る
  classification?: ClassificationInput;                      // 検証で差分確認のときに付け直したとき
  baseLockVersion: number;
}
interface ImportApplyV2 {
  version: 2;
  target: { type: "validation" | "business_plan"; id: UUID };
  answers: {                                         // 設問と、プランの文章・表の小項目
    questionKey: string;
    text?: string | null;                            // 長文・短文・選択
    rows?: Record<string, string | number | null>[]; // プランの表。今の行を位置のまま先に、足す行を末尾に置く（P5 と同じく、送り返さない値は消える）
    classification?: ClassificationInput;            // 検証の F/A/U を持つ設問だけ
    evidence?: EvidenceRef[];                        // 同上
    baseLockVersion: number;                         // まだ行の無い回答は 0
  }[];
  rows: {
    kind: "research_log_entry" | "competitor" | "assumption" | "risk" | "cost_item" | "execution_item";   // 検証は execution_item 以外、プランは execution_item だけ
    id?: UUID; baseLockVersion?: number;             // 既存の行（両方を送る）
    newRef?: string;                                 // 新しい行（"NEW_1"。kind の中で一意。根拠の newResearchLog が引く）
    category?: CostCategory;                         // 新しい cost_item に必須
    executionType?: ExecutionType;                   // 新しい execution_item に必須
    fields: Record<string, unknown>;                 // 変える欄だけ。名前と値はその行の API の入力と同じ（新しい行は V6 POST・V8 POST・V10 POST・V14 PATCH（name は必須）・P9 POST、既存の行は V7・V9・V11・V14・P10 の PATCH）
    classification?: ClassificationInput;            // cost_item だけ
    evidence?: EvidenceRef[];                        // cost_item・competitor・assumption だけ
  }[];
  numbers: { field: EconomicsField; value: number | null; classification?: ClassificationInput; evidence?: EvidenceRef[]; baseLockVersion: number }[];   // 検証だけ。行の無い入力は baseLockVersion 0
}
type EvidenceRef = { researchLogId: UUID } | { newResearchLog: string } | { url: string; note?: string | null };   // newResearchLog は rows の調査ログの newRef
```

**X3 の v2（検証とプラン）:** 行・数字・表・実行管理の各変更を、それぞれの API（V3・V4・V6〜V16・P5・P9・P10）と同じスキーマと決まりで確かめ、1つのトランザクションで書く。取り込み先のロックと、アーカイブ・論理削除の確かめ方は、ほかの書き込みと同じ（7.1「実装」の `writeInScope`）。

- 確かめる順（5.1「同時編集」）: どの段も最初に見つかったものを返し、422 は `details[0].path` で名指す。
  1. 本体だけで決まるもの: 3つの配列がどれも空（`422 VALIDATION_FAILED`、`answers`）。回答では、同じ設問が2回、表に `text`・表以外に `rows`、F/A/U を持たない設問（プランの小項目を含む）への `classification`・`evidence`、Assumption 以外の確信度、design-spec 6.0.8 の長さ（短文の上限は設問を引いてから）・選択肢に無い値、P5 と同じ表の列と値の検査（どれも `422 VALIDATION_FAILED`、`answers.{i}.…`）、固定している版に無い設問（`422 QUESTION_NOT_FOUND`。移行で隠れた設問で保存済みの回答があるものは3で断る）、取り込めない型（数字・実行管理の小項目。`422 NOT_IMPORTABLE`）、確信度の無い Assumption（`422 CONFIDENCE_REQUIRED`）。行では、取り込み先に無い種類（`rows.{i}.kind`）、`newRef` と `id`（`baseLockVersion` も）のどちらか一方でない、同じ種類の `newRef` の重複、新しい費用行の `category`・新しい実行管理の `executionType` が無い、人が決める欄（`assigneeUserId`・`assigneeName`・`status`・`kpiActual`。`rows.{i}.fields.{欄}`）、欄の名前と値がその行の API の入力に合わない（新しい行の必須の欄が無いときも。既存の費用行の `name` も。`rows.{i}.fields.…`）、新しい実行管理の種類に無い欄（`rows.{i}.fields.{欄}`）、既存の実行管理への `executionType`（`rows.{i}.executionType`）、費用行以外への `classification`、根拠を付けられない行（調査ログ・リスク・実行管理）への `evidence`（どれも `422 VALIDATION_FAILED`）。数字では、プランへの数字、同じ入力が2回、Unknown と値を一緒に送った（どれも `422 VALIDATION_FAILED`）、design-spec 6.0.8 の範囲（`422 OUT_OF_RANGE`）。根拠では、本体に無い `newResearchLog`、URL の形でない `url`、design-spec 6.0.8 の短文の上限を超える `note`（`422 VALIDATION_FAILED`、`….evidence.{j}`）
  2. 版: 内容が変わる回答・行・数字（根拠を足すだけのものを含む）のどれかの `baseLockVersion` が古ければ、衝突をまとめて `409 CONFLICT_MULTI`。`error.conflicts` は `{ target: TargetRef; current: ConflictCurrent }[]`（`current.value` は変更履歴の対象ごとの形。`packages/db/src/history-values.ts`）。内容の変わらない変更は、`baseLockVersion` が古くても通して数えない（V3 と同じ）
  3. 保存されている内容によるもの: 行が無い・削除済み・別の検証かプランの行（`rows.{i}.id`）、既存の実行管理の保存されている種類に無い欄（`rows.{i}.fields.{欄}`）、費用行の保存されている区分と入力方式で決まる V14 の検査（`422 PERCENT_ONLY_FOR_VARIABLE` と、使わない入力方式の値）、プランの表で保存済みの行より少ない（`answers.{i}.rows`）・保存済みの値と照らす P5 のセルの検査（上限を超えたセル・消えた列）、値の無い回答への Fact・Assumption（`answers.{i}.classification.fau`）（ここまで `422 VALIDATION_FAILED`）。出し分けは、この本体で、表示条件が名指す設問（検証の 02 OCEAN、プランの小項目の表示条件）への変更を当てた後の値で決め、隠れる設問への変更と、移行で隠れた設問への変更は `422 NOT_IMPORTABLE`（OCEAN が空の検証にも、OCEAN と、それで出る設問を1回で取り込める）。Fact にする回答・数字・費用行に数える根拠（既にある有効な根拠と、この本体で足す根拠）が無ければ `422 FACT_REQUIRES_EVIDENCE`。`researchLogId` がこの検証の削除していない調査ログでなければ `422 VALIDATION_FAILED`（`evidence`）
- 反映: 新しい調査ログを先に作り、根拠の `newResearchLog` はその行を指す。新しい行は、V8・V10・V13・P9 POST と同じく一覧の末尾に足す（リスクは手の並びのときだけ末尾。費用行は区分の末尾、実行管理は種類の末尾）。新しい実行管理の状態は種類の最初の値、担当は空、ローンチの時期は省くと `other`。既存の行は送った欄だけを変える
- 根拠: 足すだけで、同じ調査ログ・同じ URL がすでに付いていれば足さない（変更にも数えない）。同じ本体の中で同じものが2回あっても1回だけ足す。外すのは V5。根拠を足しただけの項目も版を上げる（V4 と同じ）
- F/A/U: 値の変わった回答・数字・費用行は、`classification` を送らなければ未分類にする。本文を空にした回答は Fact・Assumption を外す（V3 と同じ）
- 変更履歴: 項目ごとに1行。足した行は `create` で `before` が null（H3 で戻すと論理削除する）。プランの書き込みの時刻は、6.3 末尾「+ changes」のとおり最新の版の保存より後にする

### 5.11 決定ログ・コメント・変更履歴・通知

```ts
interface DecisionLogSummary {
  id: UUID; kind: "validation_decision" | "go_no_go" | "version_saved";
  value: DecisionValue | GoNoGoValue | null; versionName: string | null;
  idea: { id: UUID; name: string }; plan: { id: UUID; name: string } | null;
  reasonExcerpt: string | null;   // 理由の先頭 200 文字（切ったときは末尾の1文字を「…」にする。画面が1〜2行に収める。design-spec 6.15）
  recordedBy: UserRef; recordedAt: DateTime;
}
interface DecisionLogEntry extends DecisionLogSummary {
  reason: string | null;
  snapshot: {   // missingChecks の link は、書き込みの画面（19・14 の新しい入力）へ入れない人の見え方で求める（後で読む Viewer にも同じものを返すため）
    missingChecks: CheckResult[]; keyMetrics: KeyMetrics; fau: FauBreakdown;
    conditions?: { launchIf: string | null; delayIf: string | null; stopIf: string | null };  // go_no_go
    planVersion?: { id: UUID; name: string } | null;  // go_no_go・version_saved
  };
}
interface Comment {
  id: UUID; workspace: { id: UUID; name: string }; target: TargetRef;
  parentId: UUID | null; author: UserRef; body: string; mentions: UserRef[];
  resolvedAt: DateTime | null; resolvedBy: UserRef | null;
  editedAt: DateTime | null; deleted: boolean; createdAt: DateTime;
}
interface HistoryEntry {
  id: UUID; batchId: UUID | null; target: TargetRef; label: string;   // 例: "01 WHO"、"Costs · Rent"。設問の回答は「{節} {設問のタイトル}」（固定している版に無い設問は設問 ID の末尾）、数字は「Unit Economics · {入力の名前}」、行は「{一覧の名前} · {行の文}」（調査ログはトピック、競合と費用行は名前、前提とリスクは文、実行管理は1列目。80 文字を超える文は切って「…」、空なら「Untitled」）、アイデアとプランのヘッダは名前、Pitch Deck のスライドは「Pitch Deck」、テンプレートの版は「Template version」。英語の文言はカタログ `common:itemLabel`・`common:economicsField`
  action: "create" | "update" | "delete" | "restore";
  source: HistorySource;   // 作成の取り消しの行は source が revert、action が delete、target.type が idea か business_plan の組み合わせ。画面はこの組み合わせで「作成の取り消し」と出す（design-spec 6.0.5）
  before: unknown | null; after: unknown | null;   // 本文・数字・F/A/U・確信度・根拠の id の一覧など（差分の強調はクライアント）
  changedBy: UserRef; changedAt: DateTime;   // 同じ人が続けて手で直した変更をまとめた行（ADR-020。2026-10-29 のユーザーの決定）は、最後の変更の時刻
  revertible: boolean;   // 呼んだ人がこの行を戻せる（Viewer・アーカイブ済みは false）。`template_version` の行は H2 では戻せないが、H3 で操作全体を戻せるとき（その移行がまだ戻されていない、または戻したことが取り消されている）は true。`duplicate`・`plan_draft` の行は作成の取り消し（H3）の対象で、条件を満たすかは確かめずに true（呼んだ人の権限だけで決める）。作成の取り消しで書いた行（下の「作成の取り消し」）は false
}
interface Notification {
  id: UUID; kind: "mention" | "comment" | "decision";
  workspace: { id: UUID; name: string }; actor: UserRef | null;
  title: string;          // 表示用の短い文（英語。どこでを含める。例: "Paolo Gonzaga mentioned you on 01 WHO · Piaya Gift Box Delivery"）。下の「通知の文」
  excerpt: string | null; // コメント・メンションは本文の冒頭、判定・Go / No-Go は理由の冒頭（EXCERPT_MAX の 200 文字。切ったときは末尾の1文字を「…」）。今の本文から作り、削除したコメントは null。版の保存は null（design-spec 6.15）。accessible が false なら null
  link: LinkTarget;       // 判定は 13、Go / No-Go と版の保存は 20。コメント・メンションは、対象の項目を出す画面（6.3「画面と節の対応」。自己分析の回答は、持ち主には 11、それ以外の人には 12）を `panel: "comments"` と `target` を付けて開く
  accessible: boolean;    // 外れた・権限がなくなったら false（「You no longer have access」）。ワークスペースのメンバーでなくなったとき。自己分析へのコメントは、そのワークスペースへの共有が外れたとき（持ち主でも）と、持ち主以外が Owner / Member でなくなったとき
  readAt: DateTime | null; createdAt: DateTime;
}
interface RevertedItem {   // H2 の後の項目
  value: unknown | null;   // 変更履歴の before / after と同じ形（形の正は packages/db/src/history-values.ts）。削除した行は null
  deleted: boolean; lockVersion: number; updatedAt: DateTime | null; updatedBy: UserRef | null;
}
```

**通知の文（`Notification.title`）:** 英語の文言はカタログ `notifications`。「{行った人の表示名} mentioned you on {どこで}」「… commented on {どこで}」、判定と Go / No-Go は「… recorded {値} on {どこで}」、版の保存は「… saved the version “{版の名前}” of {どこで}」。どこでは、項目は「{項目の名前} · {アイデア名}」（項目の名前は `HistoryEntry.label` と同じ。プランの項目は「{項目の名前} · {案名} · {アイデア名}」）、アイデアへのコメントはアイデア名、自己分析の回答は「{項目の名前} · your self-analysis」（持ち主）か「{項目の名前} · {持ち主の表示名}'s self-analysis」、判定はアイデア名、Go / No-Go と版の保存は「{案名} · {アイデア名}」。名前は読んだ時点のもの。`accessible` が false の通知は、どこでと `excerpt` を出さず「{表示名} mentioned you」「… commented」「… recorded a decision」「… recorded a Go / No-Go」「… saved a version」だけにする（読めなくなった項目の今の名前や、編集した後の本文を見せない。7.1「実装」の「クエリは必ずそのワークスペースで絞る」）。

| API | 本体・クエリ | 応答 | エラー・副作用 |
|---|---|---|---|
| L1 | `?kind=&ideaId=&planId=&recordedBy=&from=&to=&cursor=&limit=` | `200 Page<DecisionLogSummary>` | 新しい順（記録した時刻、同じなら行を作った時刻の新しい順）。`from`・`to` は日付だけの値で、呼んだ人の `users.timezone` での記録の日付で絞り、両端を含む（7 の期間の絞り込み。表示の日付と同じ暦で選ぶため）。アーカイブしたアイデア・プランの行も返す |
| L2 | — | `200 DecisionLogEntry` | 更新・削除の API は無い |
| C1 GET | 項目: `?targetType=&targetId=&targetKey=&workspaceId=`。画面: `?containerType=&containerId=&sectionKeys=&workspaceId=`（`sectionKeys` はカンマ区切り。画面と節の対応は 6.3 の末尾） | `200 { threads: { root: Comment; replies: Comment[]; label: string }[]; unresolvedCount: number }` | `label` はスレッドの項目の名前で、5.11 の `HistoryEntry.label` と同じ作り方（「01 WHO」「Costs · Rent」、アイデアはその名前）。画面の一覧はスレッドの上にこれを出し、項目ごとに読み直さない（design-spec 6.0.4）。画面の指定では、その画面の項目のスレッドと、アイデアの中の画面ではアイデアへのコメント（対象 `idea`）をまとめて返す（ヘッダーの 💬 のパネル。`unresolvedCount` は解決していないスレッドの数で、💬 の件数に使う。design-spec 6.0.1・6.0.4）。自己分析の回答へのコメントは、共有先の Owner / Member には `workspaceId` のワークスペースの分だけ、本人には今の共有先の分を全部返す（共有をやめたワークスペースのコメントは、共有し直すまで返さない。design-spec 6.0.4。S2 の `commentCounts` と同じ範囲）。削除した行へのコメントと、テンプレートの移行で隠れた設問へのコメント（design-spec 6.0.7）は返さない。スレッドは最初のコメントの古い順、返信も古い順。削除したコメントは `deleted` として本文を空、`mentions` を空にして返す（すべて削除したスレッドも残し、解決していなければ `unresolvedCount` に数える）。項目の指定で、削除した行・隠れた設問・無い項目は `404 NOT_FOUND`（`targetKey` の決まりは C1 POST）。`workspaceId` は見ているワークスペースで、ワークスペースの中の項目がそのワークスペースのものでなければ `404 NOT_FOUND`。自己分析の持ち主以外は、W8 と同じ順に、Viewer は `403 FORBIDDEN`、`workspaceId` に共有されていなければ `403 NOT_SHARED` |
| C1 POST | `{ workspaceId: UUID; target: TargetRef; parentId?: UUID; body: string; mentionUserIds: UUID[] }`（`body` の長さは design-spec 6.0.8） | `201 Comment` | 返信は1段まで（`422 REPLY_DEPTH`）。メンションできない人は `422 INVALID_MENTION`。対象から画面（`container_type`・`container_id`・`section_key`）を決めて保存する。通知（`mention` / `comment`）を design-spec 6.15 の条件で作る（プランの項目へのコメントは、プランを作った人とアイデアを提案した人の両方。「自分がコメントしたスレッド」の人は、消したコメントの書き手も含む。受け取る人が重なれば1人に1件で、メンションされた人には `mention` の1件。対象の項目を読めない人と書いた本人には作らない）。`target.key` は回答・数字・スライド（`{版の種類}.{スライドのキー}`）で必須、行とアイデアは持たない（どちらも `422 VALIDATION_FAILED`。`business_plan`・`template_version` は対象にならない）。固定している版に無い設問、その版の種類に無いスライド、無い数字、削除した行は `404 NOT_FOUND`。本体の `workspaceId` が項目のワークスペースでなければ `404 NOT_FOUND`。`parentId` が同じ項目・同じワークスペースのコメントでなければ `422 VALIDATION_FAILED`（`details[0].path` は `parentId`）。`mentionUserIds` の重複は1人にまとめる。自己分析へのコメントは、そのワークスペースのメンバーの変更の lock を共有で取り、ロールと共有の行（`FOR SHARE`）を確かめ直してから書く（W3 の降格・S5 の共有の解除と行き違わない） |
| C2 PATCH | `{ body: string; mentionUserIds: UUID[] }` | `200 Comment` | 本文とメンションを置き換える（どちらも変わらなければ何もせず、`editedAt` も変えない）。新しくメンションした人にだけ通知する。削除したコメントは `404 NOT_FOUND` |
| C2 DELETE | — | `204` | 「deleted」として残す。本文を空にしてメンションを外す（消した本文を残さない）。削除済みをもう一度消しても `204`。C2 は、書いた人なら今のロールにかかわらずできる（7.1。自己分析へのコメントで、書いた後に Viewer になった人も）。自己分析へのコメントの C2・C3 は、C1 POST と同じくメンバーの変更の lock を共有で取り、所属（無ければ `403 NO_ACCESS`）と共有の行（`FOR SHARE`。無ければ `404 NOT_FOUND`）を確かめ直してから書く |
| C3 | — | `200 Comment` | スレッドの最初のコメントだけ（返信は `422 VALIDATION_FAILED`、`details[0].path` は `commentId`）。すでにその状態なら何も変えない。自己分析へのコメントは Viewer なら `403 FORBIDDEN`（ロックの後にも確かめる） |
| H1 | 項目: `?targetType=&targetId=&targetKey=&cursor=`。画面全体: `?containerType=self_analysis|validation|business_plan|idea&containerId=&sectionKeys=&cursor=`（`sectionKeys` はカンマ区切り。画面と節の対応は 6.3 の末尾。省くと画面全体） | `200 Page<HistoryEntry>` | 新しい順。`containerType=idea`（13）は、アイデア自身の行に加え、そのアイデアの検証のテンプレートの版の行（テンプレートの移行。design-spec 6.0.7）と、作成の取り消しの行も返す。項目の指定と `sectionKeys` の指定では、テンプレートの版の行を返さない（項目に `template_version` を指定すると空の一覧）。同じ時刻の行は id の降順。項目の指定は削除した行の履歴も返す（削除を取り消すため）。`limit` も受け付ける（5.1「一覧」）。自己分析の履歴は持ち主以外 `403 FORBIDDEN`（無い自己分析は `404 NOT_FOUND`） |
| H2 | — | `200 { entry: HistoryEntry | null; target: RevertedItem }` | その項目を、その変更の直後の状態に戻す（`delete` の行は削除を取り消す。同じ人が続けて手で直した変更をまとめた行（ADR-020。2026-10-29 のユーザーの決定）は最後の変更の直後の状態で、まとめた途中の状態には戻せない）。戻したことも履歴 `revert` で残す（`batchId` は持たず、`revertedFromId` は戻した元の行。削除した行を戻すと `action` は `restore` で `before` は null）。項目がすでにその状態なら何も書かず、`entry` は null（値を変えない保存と同じ。ADR-020）。衝突の検査はしない（戻すのは意図した上書き）。`template_version` の行は `422 VALIDATION_FAILED`（H3 で戻す）。作成の取り消しで書いた行も `422 VALIDATION_FAILED`（取り消したものは戻さない）。自己分析の回答を戻すときは、自己分析の行をロックしてから書き、状態を進める（5.8 の表の下の段落）。本文の変わる検証の回答は「数字を見た時刻」（5.7）を戻した時刻にする。案の名前がほかの案で使われていれば `409 NAME_TAKEN`（P2 PATCH と同じ）。実行管理の担当が今は Owner / Member でなければ、W3 と同じくその人の表示名に置き換えて戻す。行が無くなっていれば `404 NOT_FOUND` |
| H3 | — | `200 { reverted: number; batchId: UUID }` | AI 取り込み・テンプレートの移行・元に戻す操作を、1回の操作の単位でまとめて戻す。すでに戻した操作は、戻したことを取り消すまで `409 ALREADY_REVERTED`。複製（`duplicate`）と下書き作成（`plan_draft`）は、戻すのではなく作ったものを論理削除する「作成の取り消し」になる（下の「作成の取り消し」）。自己分析の操作を戻すときは、自己分析の行をロックしてから書き、状態を進める（5.8 の表の下の段落）。各項目は、その操作の最初の行の `before` の状態に戻す（`before` が null の行は、一覧の行なら論理削除、回答・数字なら空にする。テンプレートの版は `before` の版に戻す）。AI 取り込みを戻すと、取り込みで足した行（調査ログ・競合・前提・リスク・費用行・実行管理の項目）は論理削除し、プランの表の小項目は取り込みの前の行に、付けた根拠は取り込みの前の紐づけに戻る。本文の変わる検証の回答は「数字を見た時刻」（5.7）を戻した時刻にする。戻した操作は `revert` の新しい `batchId` で書く。応答の `reverted` は戻した項目の数（すでに操作の前の状態だった項目は数えない）、`batchId` はその新しい `batchId`（H3 でさらに戻せる）。戻す項目が無ければ何も書かず、`reverted` は 0（このとき `batchId` の行は無く、元の操作は戻していない扱いのまま） |
| N1 | `?filter=all|unread&cursor=&limit=` | `200 Page<Notification>` | ワークスペースをまたいで新しい順 |
| N2 | — | `200 { total: number }` | クライアントは画面を開いたとき・前面に戻ったとき・60秒ごとに呼ぶ |
| N3 | — | `204` | 自分の通知だけ。ほかの人の通知と無い id は `404 NOT_FOUND`（ほかの人の通知の有無を答えない）。既読をもう一度既読にしても `readAt` は変えない |

**作成の取り消し（H3 の `duplicate` と `plan_draft`）:** 複製したアイデア、または下書きのプランを、作った操作の単位で取り消す（2026-10-03 のユーザーの決定）。作ったものは論理削除し、変更履歴は消さずに残す（2026-10-11 のユーザーの決定）。一般の削除ではない（design-spec 6.8 の「アイデア・プランの削除は初期リリースでは作らない」は変えない）。
- 条件: 作ったあとに何も足されていないこと。次のどれかがあれば、何も変えずに `409 UNDO_BLOCKED` を返す（文言は design-spec 6.0.5）。(1) その操作の行以外の変更履歴（作ったアイデアなら `idea`・`validation` の画面、プランなら `business_plan` の画面。AI 取り込み・移行・元に戻すを含む）。(2) 作ったものの項目（アイデア・検証・各行、プラン・実行管理の項目）へのコメント（消したコメントを含む）。(3) 決定ログの行（アイデアの判定、プランの Go / No-Go と版の保存）。(4) 作ったアイデアに付いたプラン、作ったプランに保存した版。(5) 作ったアイデアを複製元にしたアイデア。作ったあとの仕事を巻き込んで隠さないための条件で、足されたものを個別に片づける処理は持たない。
- 論理削除するもの: 作ったアイデア（`ideas.deleted_at`）、または作ったプラン（`business_plans.deleted_at`）。子の行（検証・回答・調査ログ・競合・前提・リスク・費用行・数字・根拠の紐づけ、プランの回答・実行管理の項目）は変えずに残す。親が論理削除されたものは、どの API でも無いものとして扱う（5.1）。論理削除したアイデア・プランを戻す操作は作らない。
- 履歴の扱い: 取り消しは `withHistory` を通して書く（ADR-020 の例外を作らない）。書く先は元の側の画面で、複製はコピー元のアイデア、下書き作成はそのプランのアイデア（どちらも `containerType = idea`）。対象は作ったアイデア（`idea`）かプラン（`business_plan`）、`action` は `delete`、`source` は `revert`、`revertedFromId` は取り消した操作の作成の行。この行は `batchId` を持たず（H3 で戻せる操作ではない）、H2 でも戻せない（`revertible: false`）。その操作の `batchId` の行はそのまま残る。同じ `batchId` をもう一度呼ぶと `409 ALREADY_REVERTED`。
- 応答: `reverted` は取り消した操作の履歴の行の数（行は消さない）、`batchId` は取り消した操作の `batchId`。
- 実行: 1つのトランザクションで、`batchId` の advisory lock、アイデアの行（プランの取り消しはそのプランの行も）の `FOR UPDATE NOWAIT`（複製の取り消しは、取り消しを書くコピー元のアイデアの行も `FOR NO KEY UPDATE NOWAIT` で取る）、条件の確認、論理削除と履歴の書き込みの順に行う。ロックを持ったまま別のロックを待たないので、進行中の書き込みがデッドロックの犠牲になることはない。ほかの書き込みがその行を持っていれば、取り消しはすぐに `409 BUSY`（文言は design-spec 6.0.5）を返す。取り消しの完了を待っていた書き込みは、`resolveScope` と書き込みの最後の確認（アーカイブの確認と同じ場所。7.1）で親の `deleted_at` を見て `404 NOT_FOUND` になり、足されたものは残らない。履歴を書いた元の側のアイデアの `last_activity_at` と、ワークスペースの最終更新を更新する（7.1「実装」）。
- 権限: 戻す操作の `need` と同じ（Owner / Member。アーカイブ済みのアイデアの中身は `409 ARCHIVED`）。作ったアイデア自身がアーカイブ済みなら取り消せない。下書きの取り消しは、そのアイデアか下書きのプランのどちらかがアーカイブ済みなら `409 ARCHIVED` を返す（どちらがアーカイブ済みかは返さないので、画面はアイデアを読み直して見分ける。design-spec 6.0.5）。

### 5.12 テンプレートの移行（M8）

| API | 本体・クエリ | 応答 | エラー・副作用 |
|---|---|---|---|
| T1 | `?targetType=self_analysis|validation|business_plan&targetId=` | `200 { from: { versionNumber: number }; to: { versionId: UUID; versionNumber: number }; carried: number; hiddenQuestions: { questionKey: string; title: string; hasAnswer: boolean }[]; addedQuestions: number; addedCostRows: string[] }` | `to` は公開済みの最新の版。`carried` は、今の版の設問のうち新しい版にもあり、回答が入っているものの数。`hiddenQuestions` は今の版にあって新しい版に無い設問（今の版の順。`title` は今の版のもの）。回答が入っているとは、自己分析は文か金額があること（design-spec 6.11）、検証は空白でない文があるか Unknown であること、プランは空白でない文か表の行があること。`addedQuestions` は新しい版にだけある設問の数。`addedCostRows` は T2 が足す費用の初期行の名前（新しい版の順。検証だけで、ほかは `[]`）。アーカイブ済みでも読める（書き込まないため）。新しい版が無ければ `409 ALREADY_LATEST` |
| T2 | `{ targetType; targetId; toVersionId: UUID }` | `200 { batchId: UUID; template: TemplateRef }` | design-spec 6.0.7 の表のとおり移す。履歴 `template_migration`（1つの `batchId`。H3 で戻せる）。固定している版の行（`template_version`）の `before`・`after` は `{ versionId, versionNumber }`（形の正は `packages/db/src/history-values.ts` の `templateVersionContent`）。費用の初期行: 対象は、固定している版に無く新しい版にある初期行のキー（`template_key`）だけ。両方の版にあるキーは、そのキーの行が無くても足さない（複製は削除した行を写さないので、元で削除した行が移行で戻らないように。design-spec 6.0.7）。対象のキーの行が無ければ足す。対象のキーの行が論理削除されていて、その削除が移行を戻した操作（H3。`source = revert` で、`revertedFromId` が `template_migration` の行）によるものなら、新しい行として足し直す。利用者が消した行（`source = manual` の `delete`）しか無ければ足さない（design-spec 6.0.7）。キーの行がすべて論理削除されているときは、最後に論理削除された行の、最後の `delete` の履歴で決める（移行で足し直した行を利用者が消したら、もう足さない）。移行を H3 で戻すと、その移行で足した費用の行は論理削除する。足した行は、その区分の行（論理削除した行を含む）の後ろに、新しい版の順で並べる。自己分析の移行は、S3 などの保存と同じく `lockActiveCaller` の後に自己分析の行をロックしてから版を替え、状態を進める（5.8 の表の下の段落。保存の途中で固定している版が変わらないようにする。隠れていた設問の回答が新しい版で出ると、回答済みに入る）。検証とプランの移行は、ほかの書き込みと同じく `writeInScope` のロックの中で版を読み直してから替える（プランの履歴の時刻は 6.3 末尾「+ changes」のとおり最新の版の後にする）。確かめる順: 新しい版が無ければ（ほかの人が先に移行した）`409 ALREADY_LATEST`、`toVersionId` が同じテンプレートの、今の版より新しい公開済みの版でなければ `422 VALIDATION_FAILED`（`details[0].path` は `toVersionId`。最新でなくても、それより新しい公開済みの版なら移れる）。T1・T2 の `targetId` の自己分析がほかの人のものなら `403 FORBIDDEN`、無ければ `404 NOT_FOUND`（H1 と同じ） |

### 5.13 運営者

```ts
interface TemplateVersionDetail {
  id: UUID; kind: TemplateKind; versionNumber: number; status: "draft" | "published";
  aiPrompt: string;                   // AI 用プロンプト（運営者の指針。どの種類の版も持てる。6.5）
  name: string;                       // templates.name（テンプレートの名前。版ごとには持たない）
  sections: (Omit<TemplateSection, "questions"> & { id: UUID; sortOrder: number;
    questions: (TemplateQuestion & { id: UUID; sortOrder: number; copyFrom: string[] | null; reference: PlanReferenceSpec[] | null;
      isKeyPublished: boolean })[] })[];   // copyFrom はプランだけ、reference はプランと検証（検証は metrics の指定だけ）。形は 6.3 の末尾（PlanReferenceSpec は packages/schemas の型）。isKeyPublished は同じテンプレートの公開済みの版にこの設問 ID があるか（あれば ID を変えられない。AD4 PATCH）
  costDefaults: { id: UUID; category: CostCategory; key: string; name: string; sortOrder: number }[];
  costRows: { key: string; name: string }[];   // プランの版だけ（ほかは空）: 公開済みの検証のテンプレートの費用行の初期値（キーごとに1つ。名前はそのキーを持つ最新の版のもの。新しい版の並びから）。27 の数字の小項目の主要指標の選択肢と AD6 の unknown_metric_key が使う
  checkRules: { checkKey: CheckKey; params: Record<string, number> }[];
  executionPresets: { id: UUID; type: "milestone" | "launch" | "kpi"; title: string; area: string | null; launchTiming: LaunchTiming | null; sortOrder: number }[];
}
interface AdminUser { id: UUID; displayName: string; email: string; createdAt: DateTime; lastActiveAt: DateTime | null;
  workspaceCount: number; status: "active" | "suspended" | "deleted"; isAdmin: boolean; }   // deleted は一覧の末尾に「Deleted user」として出し、操作を出さない
interface AdminWorkspace { id: UUID; name: string; isPersonal: boolean; owners: UserRef[]; memberCount: number; ideaCount: number; lastActiveAt: DateTime | null; }
```

**テンプレートのファイル（AD10）:** 運営する組織のテンプレートは、アプリのコードと分けてファイルで持つ。BCDX のファイルは `data/templates/bcdx/{self-analysis,validation,plan}.json` に置く（中身は Drive の原本の写し `docs/drive-templates/` から転記する。design-spec 9.3）。staging・production には、リリースの手順で運営者が 26 から取り込み、27 で検査して公開する（04_deployment-procedure.md）。local は `make db-seed` が同じ取り込みの関数で入れて公開する（6.5）。形の検査は `packages/schemas` の Zod スキーマで、AD10 とシードが同じものを使う。

```ts
interface TemplateFile {
  format: "moonx-template"; formatVersion: 1;
  kind: TemplateKind;
  name: string;                       // templates.name。テンプレートがまだ無いときに使う
  aiPrompt: string;                   // AI 用プロンプト（運営者の指針。6.5）。空でもよい
  sections: {
    key: string; part: "a" | "b" | null; title: string; subtitle: string | null; guidance: string | null;
    questions: {
      key: string; title: string; prompt: string; example: string | null; hint: string | null;
      answerType: AnswerType; options: QuestionOptions | null;
      displayCondition: Record<string, string[]> | null; hasFau: boolean;
      copyFrom: string[] | null; reference: unknown[] | null;   // copyFrom はプランだけ、reference はプランと検証（検証は metrics の指定だけ）。形は 6.3 の末尾
    }[];
  }[];                                 // 並びはファイルの順
  costDefaults: { category: CostCategory; key: string; name: string }[];                     // 検証だけ（他は []）
  checkRules: { checkKey: CheckKey; params: Record<string, number> }[];                       // 検証だけ（他は []）
  executionPresets: { type: "milestone" | "launch" | "kpi"; title: string; area: string | null; launchTiming: LaunchTiming | null }[];   // プランだけ（他は []）。area は KPI だけ、launchTiming はローンチだけで必須
}
```

`AdminUser.lastActiveAt` は `users.last_active_at` で、ログイン中のユーザーの API 呼び出しが書く。書き込みは、前回の値から5分以上たっているときだけにする（呼び出しのたびに users を更新しないため）。表示は最大5分遅れる。書くのは Better Auth の `hooks.after` で、セッションを読むか作った呼び出しのたびに動く（ログイン・`get-session` など）。`/api/v1` は呼び出した人のセッションを Better Auth の `auth.api.getSession` で読み、このフックを通す。

| API | 本体・クエリ | 応答 | エラー・副作用 |
|---|---|---|---|
| AD1 | — | `200 { items: { kind: TemplateKind; name: string | null; versions: { id: UUID; versionNumber: number; status: "draft" | "published"; publishedAt: DateTime | null; publishedBy: UserRef | null; usageCount: number }[] }[] }` | 3つの種類を必ず返す（自己分析・検証・プランの順）。まだ取り込んでいない種類は `name: null`・`versions: []`（26 の空の状態。design-spec 6.17）。版は新しい順。`usageCount` はその版を固定している自己分析・検証・プランの数（作成を取り消したアイデア・プランは数えない。5.1） |
| AD2 | — | `201 { id: UUID }` | その版をコピーした下書きを作る。下書きがすでにあれば `409 DRAFT_EXISTS` |
| AD3 GET | — | `200 TemplateVersionDetail` | |
| AD3 PATCH | `{ aiPrompt?: string; name?: string }`（送った欄だけを変える。値は design-spec 6.0.8 の 27 の行） | `200 TemplateVersionDetail` | `aiPrompt`: どの種類の版も受け付ける（AI 書き出しの `# Prompt`。6.5・design-spec 6.17）。`name`: テンプレートの名前（`templates.name`）を変える。名前は版ごとに持たないので、26 の一覧（AD1）とほかの版にもすぐに出る（名前を読むのは運営者の 26・27 だけ）。公開済みの版は `409 PUBLISHED_READ_ONLY`（AD4・AD5・AD6 publish も同じ。AD6 validate は書き込まないので公開済みの版にも使える） |
| AD4 | セクション: `{ key; title; subtitle?; guidance?; part? }`。設問: `{ key; title; prompt; example?; hint?; answerType; options?; displayCondition?; hasFau?; copyFrom?; reference? }`（`reference` は 27 の画面からは送らない。変えるのは AD10 の取り込みだけ。design-spec 6.17。PATCH は一部。文字の値は design-spec 6.0.8） | POST は `201 TemplateVersionDetail`、PATCH は `200 TemplateVersionDetail`、DELETE は `204` | 設問 ID の形式（design-spec 6.6）を検査する（`422 INVALID_QUESTION_KEY`）。セクションのキーと設問 ID は版の中で重ならない（`422 VALIDATION_FAILED`、`details[0].path` は `key`）。テンプレートの種類で決まる値は `422 VALIDATION_FAILED`: `hasFau` を true にできるのは検証だけ、`copyFrom`・`reference` を送れるのはプランだけ、`displayCondition` のキーはその種類の設問 ID の形式。検証の設問の `reference`（`metrics` の指定）は AD10 の取り込みでだけ入り、PATCH は保存されている値をそのまま残す。足したセクションは版の最後に、足した設問はそのセクションの最後に置く。PATCH で `answerType` を変えて `options` を送らなければ、`options` を空にする（design-spec 6.17）。公開した版にある設問 ID は、その後の下書きでも変えられない（design-spec 6.6。下書きの設問の ID を変える PATCH は、その ID が同じテンプレートの公開済みの版にあれば `422 VALIDATION_FAILED`、`details[0].path` は `key`）。設問を消すことはでき、前の版から消えた ID は AD6 の警告 `removed_keys` に出る。セクションを消すと、その設問も消える。下書きの版の行をロックしてから書く（公開と行き違わない） |
| AD5 | order: `{ sections: { id: UUID; questionIds: UUID[] }[] }`。cost-defaults: `{ items: { category; key; name }[] }`。check-rules: `{ items: { checkKey; params }[] }`（基準値は design-spec 6.0.8）。execution-presets: `{ items: { type; title; area?; launchTiming? }[] }` | `200 TemplateVersionDetail` | 一覧ごと置き換える。order は版のすべてのセクションと設問をちょうど1回ずつ並べる（設問はほかのセクションへ移せる。そろっていなければ `422 VALIDATION_FAILED`）。cost-defaults と check-rules は検証だけ、execution-presets はプランだけが持ち、ほかの種類に空でない一覧を送ると `422 VALIDATION_FAILED`。費用の初期行のキーと確認項目は重ならない。検証の check-rules は基準値を持つ4つを必ず含む（design-spec 6.0.8） |
| AD6 validate | — | `200 { errors: { code: string; message: string; nodeId: UUID | null }[]; warnings: { code: "removed_keys"; keys: string[] }[] }` | 公開をふさぐエラー: 設問が0件（`no_questions`）、セクションの `part` の過不足（`invalid_part`。プランは A / B が必須、他は無し）、設問 ID の形式（`invalid_question_key`）・セクションとの不一致（`question_key_section_mismatch`）・重複（`duplicate_question_key`）、テンプレートの種類の回答が持てない回答の型（`answer_type_mismatch`。使える型は、自己分析が長文・短文・選択・金額＋理由（`self_analysis_answers` の `text`・`amount`）、検証が長文・短文・選択（`validation_answers` の `text`）、プランが長文・短文・選択・表（`plan_answers` の `text`・`rows`）と、回答を持たずに検証の数字と実行管理の項目を出す主要指標・実行管理（5.9 `PlanItem` の `metrics`・`execution`）。回答のテーブルは 6.3、11 の回答の型は design-spec 6.2）、`answerType` と `options` の食い違い（`options_mismatch`。選択肢・表の列・主要指標が空のときも）、`displayCondition` が存在しない設問を指す（`unknown_condition_key`）、プランの小項目が `copy_from` の写すものを持てない（`copy_from_mismatch`。条件は 6.3 末尾）、プランの数字の小項目（`linked_metric`）の `metricKeys` に、21 が出せる design-spec 6.4 の主要指標（1つの値のキー・`scenario:{conservative|expected|strong|capacity}`・公開済みの検証のテンプレートの費用行の初期値のキーの `cost_row:{キー}`）でないキーがあるか、小項目の参照（`reference` の `metrics`）の `keys` に、1つの値のキーと公開済みの検証のテンプレートの `cost_row:{キー}` でないキー（`scenario:*` を含む）があるか、検証の設問の参照（`reference` の `metrics`）の `keys` に、1つの値のキー（`packages/domain` の `KEY_METRIC_KEYS`）でないキー（`cost_row:*`・`scenario:*` を含む）がある（`unknown_metric_key`。キーごとに1つ。`nodeId` はその設問。打ち間違いと、表の形で 21 が出さない `scenario_table` もこれにあたる。取り込んだファイルのキーも同じ。同じ `metricKeys` の中で同じキーを繰り返すのは、AD4 と AD10 が `422 VALIDATION_FAILED` で断る。プランのテンプレートは、名前を出す費用行の初期値を持つ検証のテンプレートより後に公開する）、プランのテンプレートの Pitch Deck に、上限の件数の素材で本文の下端で切れるスライドがある（`pitch_deck_overflow`。design-spec 6.14。1分版と5分版のそれぞれで、スライドごとに1つ。`nodeId` はそのスライドの「Edit source」の移動先のセクションで、テンプレートにそのセクションが無ければ null。素材は、すべての文を最小の大きさで1行に収まる短い文にし（英語の文と日本語の文のそれぞれで組み、どちらかで切れれば出す）、リストは 6.14 の上限の件数、金額は 6.14 の折り返さない範囲の値にし、計算した指標（Break-even / day・Payback・ROI）は、6.14 で測ったときの値、6.14 の大きな表示（「99,999.9+」・「9,999.9+ months」・「≈ −9,999.9%」を同時に）、貢献利益が0以下のとき（貢献利益と貢献利益率が負で、3つとも「Contribution margin is zero or negative…」）、期待シナリオの営業利益が0以下のとき（Payback が「Not recovered: …」。ほかの2つは 6.14 で測ったときの値と、大きな表示の2通り）のそれぞれで組み（どれかで切れれば出す。変わるのは数字を出すスライドだけ。`packages/domain` の `PITCH_TEMPLATE_FIGURES`）、API の PDF のフォントで測る（ADR-012）。文を切れば収まるかを見るので、回答の長さではなく、テンプレートの文章の小項目の数と小項目のタイトルで決まる）。警告: 前の版から消えた ID |
| AD6 publish | — | `200 { versionNumber: number; publishedAt: DateTime }` | 検査のエラーがあれば `422 TEMPLATE_INVALID`。既存の回答は変わらない |
| AD7 users | `?q=&status=active|suspended|deleted&cursor=&limit=` | `200 Page<AdminUser>` | 中身（アイデア・回答）は返さない。削除したユーザーを最後に、ほかは表示名の順（大文字と小文字を区別しない）。`q` は表示名かメールに含まれる文字（大文字と小文字を区別しない） |
| AD7 workspaces | `?q=&cursor=&limit=` | `200 Page<AdminWorkspace>` | 名前の順（大文字と小文字を区別しない）。`q` は名前に含まれる文字（大文字と小文字を区別しない）。`ideaCount` はアーカイブしたアイデアを含み、作成を取り消したアイデアを含まない。`owners` は表示名の順 |
| AD7 invitations | `?status=pending|all&cursor=&limit=` | `200 Page<Invitation>` | すべてのワークスペースと、ワークスペースなしの招待。新しい順。`status` は W4 GET と同じ（既定は `pending`）。`invitedBy` に `former_member` を付けない（5.2 UserRef） |
| AD8 | — | `200 AdminUser` | 停止: セッションを全部消す。通知を作らない。再開で元どおり。自分自身は停止できない（`422 CANNOT_SUSPEND_SELF`）。停止済みの停止と、有効な人の再開は何も変えずに `200`。削除したユーザーは操作できない（`404 NOT_FOUND`。design-spec 6.17）。そのユーザーの lock（7.1「停止・削除したユーザー」の advisory lock）を排他で取り、ユーザーの行をロックしてから状態を変える（本人の書き込みとログインの後の処理と行き違わない） |
| AD9 | `{ email: string; workspaceId?: UUID; role?: Role }` | `201 { invitation: Invitation; link: string }` | `workspaceId` があれば `role` は必須で、無ければ `role` を送れない（どちらも `422 VALIDATION_FAILED`、`details[0].path` は `role`）。無いワークスペースは `404 NOT_FOUND`。`link` は招待のメールと同じリンク（5.5）。`workspaceId` なしの招待は `grantsAdmin = false`（受諾した人は運営者にならない）。招待のメールを送り、リンクは応答にも返す（運営者が直接渡せる。2026-10-03 のユーザーの決定。5.5）。期限・メールの送り方・エラー・回数制限は W4 POST と同じ: 期限は design-spec 6.16、`409 ALREADY_MEMBER`（`workspaceId` があり、すでにメンバー）、`409 INVITATION_PENDING`（同じメールあての、同じワークスペース（またはワークスペースなし）の有効な招待がある）、Resend に届かなければ招待も作らず `503 UPSTREAM_UNAVAILABLE`、運営者ごとに W4・W5 と合わせて1時間20回（7.2） |
| AD10 | `?kind=<TemplateKind>`（26 で選んだテンプレート）。本体は下の「テンプレートのファイル」（`Content-Type: application/json`。大きさは design-spec 6.0.8） | `201 { versionId: UUID; kind: TemplateKind; versionNumber: number }` | ファイルの中身で、そのテンプレートの下書きの版を作る（26 は作った下書きを 27 で開く）。テンプレートの行がまだ無ければ作る（名前はファイルの `name`）。版が1つも無ければ v1 の下書き、あれば次の番号の下書き。直したファイルの取り込み直しもできる: 下書きが無ければ、前の版から何もコピーせずにファイルの中身だけで新しい下書きを作る。下書きがすでにあれば `409 DRAFT_EXISTS`（下書きは1つのテンプレートに1つまで。その下書きを 27 で直して公開してからでないと取り込めない。design-spec 6.17）。ファイルの `kind` が `?kind=` と違う・形が違えば `422 VALIDATION_FAILED`（`details` に場所）。各値の長さと範囲は design-spec 6.0.8 の 27 の行で検査する。`aiPrompt` はどの種類も受け付け、`reference` はプランと検証の設問だけが持てる（検証は `metrics` の指定だけ。6.3 の末尾）。中身の検査と公開は AD6（検査のエラーがあれば公開できない） |

### 5.14 死活確認

| API | 本体 | 応答 | 補足 |
|---|---|---|---|
| Z1 `GET /api/health` | — | `200 { status: "ok"; version: string /* コミット SHA */; env: string }` | **DB に触れない**（監視のたびに Neon を起こさないため。ADR-008） |
| Z2 `GET /api/health/db` | — | `200 { status: "ok"; latencyMs: number }` / `503` | デプロイ後の確認に使う。`503` は 8.1 の形式で `UPSTREAM_UNAVAILABLE` |

## 6. データモデル

**データモデルの正はこの章。** Phase 2 の design-spec 7章（論理設計）を Phase 3 で引き継いだ。スキーマを変えるときはこの章と `packages/db/src/schema.ts` を一緒に更新し、`make db-generate` でマイグレーションを作る。`make test-api` が、6.3 のコードと `schema.ts` がコメントと整形を除いて同じであること、`make db-generate` が新しいマイグレーションを作らないこと、マイグレーションを当てた DB が `schema.ts` のとおりであることを確かめる（10章）。

### 6.1 ER図

```
users ─┬─ 1:N sessions / accounts（Better Auth）        verifications（Better Auth。単独）・rate_limits（Better Auth と入口のプラグインが共有。ADR-029。単独）
       │                                               ビュー: expired_sessions（sessions の期限の切れた行）・stale_rate_limits（rate_limits の古い行。どちらも ADR-032）
       ├─ N:M workspaces（中間: memberships。role = owner / member / viewer）
       ├─ 1:0..1 self_analyses ─┬─ 1:N self_analysis_answers
       │                        └─ N:M workspaces（中間: self_analysis_shares）
       └─ 1:N notifications ─┬─ N:1 workspaces
                             ├─ N:0..1 comments（コメント・メンションの通知）
                             └─ N:0..1 decision_log_entries（判定の通知）

workspaces ─┬─ 1:N invitations（ワークスペースなしの招待は workspace_id = null）
            ├─ 1:N ideas ─┬─ 1:1 validations ─┬─ 1:N validation_answers
            │             │                   ├─ 1:N research_log_entries
            │             │                   ├─ 1:N competitors
            │             │                   ├─ 1:N assumptions
            │             │                   ├─ 1:N risks
            │             │                   ├─ 1:N cost_items
            │             │                   ├─ 1:N economics_inputs（field_key で一意）
            │             │                   └─ 1:N evidence_links ─ N:1 research_log_entries（または URL）
            │             │                        （対象: validation_answer / cost_item / economics_input / competitor / assumption）
            │             ├─ 1:N business_plans ─┬─ 1:N plan_answers
            │             │                      ├─ 1:N plan_versions
            │             │                      ├─ 1:N execution_items
            │             │                      └─ N:0..1 decision_log_entries（created_from_decision_id: 下書きのもとの Proceed）
            │             └─ 0..1 ideas（duplicated_from: 複製元）
            ├─ 1:N decision_log_entries（idea・business_plan・plan_version を参照）
            ├─ 1:N comments ─ 1:N comment_mentions（画面の一覧のために container_type・container_id・section_key を持つ）
            └─ 1:N change_history（自己分析の履歴は workspace_id = null、owner_user_id = 本人）

templates ─ 1:N template_versions ─┬─ 1:N template_sections ─ 1:N template_questions
                                   ├─ 1:N template_cost_defaults（検証）
                                   ├─ 1:N template_check_rules（検証）
                                   └─ 1:N template_execution_presets（プラン）
self_analyses / validations / business_plans ─ N:1 template_versions（作成時の版に固定。移行で変わる）
```

### 6.2 Phase 2 の論理設計（移管前の design-spec 7章）からの変更

| 対象 | 変更 | 理由 |
|---|---|---|
| `users` | `password_hash` をやめ、パスワードは `accounts.password` に置く。`email_verified` を足す。`display_name` / `avatar_url` は Better Auth の `name` / `image` に対応させる。`status` に `deleted` を足す | Better Auth（ADR-010）。アカウントの削除（design-spec 6.16） |
| `sessions`・`accounts`・`verifications`・`rate_limits` | 追加 | Better Auth のテーブル（`rate_limits` は入口のプラグインも、キーの接頭辞 `app:` を分けて使う。ADR-029） |
| ビュー `expired_sessions`・`stale_rate_limits` | 追加 | 毎日の削除のロールが消せる行を、期限の切れたセッションと古い回数制限の行に絞る（ADR-032） |
| 版を持つ項目のテーブル | `updated_by_id` を足す | 衝突のときに「Paolo updated this answer…」を出す（design-spec 6.0.2） |
| `template_questions` | `template_version_id` を足す | 版の中で設問 ID を一意にする制約のため |
| `evidence_links` | `validation_id`・`target_key`・`deleted_at` を足す | 回答・数字を「検証の id ＋ キー」で指す（5.1 TargetRef）。根拠の付け外しを履歴から戻せるようにする |
| `change_history` | `container_type`・`container_id`・`section_key`・`batch_id`・`client`・`first_changed_at` を足す | 画面全体の履歴（design-spec 6.0.5）、1回の操作の単位で戻す（AI 取り込み・移行）、スマホの幅の画面からの入力の割合（PRD の K-08・K-16。5.1「クライアントの種類」）、同じ人が続けて手で直した変更をまとめた行の最初の時刻（ADR-020。D4 が最近の動きの間を測る） |
| `risks.sort_order` | null を許す | null は自動の並び（Impact → Probability） |
| `workspaces` | ユーザーが作るチームのワークスペースは `is_personal = false` | M7 の「New workspace」（Phase 3 で追加） |
| `ideas`・`business_plans` | `deleted_at` を足す | 作成の取り消し（5.11）で論理削除する。戻さない |
| `template_sections` | `subtitle` を足す | 自己分析の見出しの横の短い言い換え（design-spec 9.3）をガイダンスと分けて持つ |
| `comments` | `container_type`・`container_id`・`section_key` を足す | ヘッダーの 💬 で、画面のコメントをまとめて出す（design-spec 6.0.1） |
| `invitations.status` | `expired` を保存しない | 期限切れは `pending` と `expires_at` から決める（書き込む契機が無いため） |
| `invitations.email` | null を許す（`pending` の行は必ず持つ。check `invitations_pending_email`） | 送り先のアカウントを削除したら、その人あての招待からメールを消す（5.4 U7・design-spec 6.16） |

### 6.3 Drizzle のスキーマ（`packages/db/src/schema.ts`）

`drizzle.config.ts` と `drizzle()` の初期化で `casing: "snake_case"` を指定する（TypeScript の camelCase がそのまま snake_case の列名になる）。リレーションの定義（`relations()`）は `packages/db/src/relations.ts` に置く（外部キーと同じ対応なので省略する）。

```ts
// packages/db/src/schema.ts
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn, bigint, boolean, check, date, foreignKey, index, integer, jsonb, numeric,
  pgEnum, pgTable, pgView, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

// ---------- 共通の列 ----------
const pk = () => uuid().primaryKey().defaultRandom();
const ts = () => timestamp({ withTimezone: true });
// updated_at は、リポジトリの関数が内容を変えたときにだけ入れる（$onUpdate は使わない。
// 並べ替え（V17・P11）・アーカイブ（I4）など、内容でない更新で updated_at を変えないため）
const timestamps = () => ({
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
});
// 版を持つ項目（ADR-019）
const versioned = () => ({
  lockVersion: integer().notNull().default(0),
  updatedById: uuid().references((): AnyPgColumn => users.id, { onDelete: "set null" }),
});
// 金額。上限と桁数（小数第2位まで）は design-spec 6.0.8 で、API が検査する（この型はそれより大きい値まで持てるので、桁あふれの前に 422 になる）
const money = () => numeric({ precision: 15, scale: 2, mode: "number" });
// 率。0.3500 = 35%。% の入力は小数第2位まで（design-spec 6.0.8）なので、率は小数第4位までで丸めずに持てる
const ratio = () => numeric({ precision: 7, scale: 4, mode: "number" });
// 次の2種類の制約とインデックスには、下のコードで名前を付ける:
// - drizzle-kit が付ける名前が PostgreSQL の上限（63バイト）を超えるもの: 超えた名前は PostgreSQL が切り詰め、DB と
//   drizzle-kit のスナップショットが食い違う。外部キーは foreignKey() で名前を付ける
// - 2語以上の列の unique(): drizzle-orm は snake_case に直す前の列名で invitations_tokenHash_unique のように名前を付け、
//   DB の名前に大文字が混ざってほかの名前とそろわない

// ---------- enum ----------
export const userStatus = pgEnum("user_status", ["active", "suspended", "deleted"]);
export const themePref = pgEnum("theme_pref", ["system", "light", "dark"]);
export const workspaceRole = pgEnum("workspace_role", ["owner", "member", "viewer"]);
// 期限切れは保存しない。pending で expires_at を過ぎたものを API が "expired" として返す（W4 GET）
export const invitationStatus = pgEnum("invitation_status", ["pending", "accepted", "revoked"]);
export const templateKind = pgEnum("template_kind", ["self_analysis", "validation", "business_plan"]);
export const templateVersionStatus = pgEnum("template_version_status", ["draft", "published"]);
export const planPart = pgEnum("plan_part", ["a", "b"]);
export const answerType = pgEnum("answer_type", [
  "long_text", "short_text", "choice", "amount_with_reason", "table", "linked_metric", "execution_view",
]);
export const costCategory = pgEnum("cost_category", ["initial", "monthly_fixed", "variable"]);
export const checkKey = pgEnum("check_key", ["competitors", "local_price", "costs", "break_even", "permits", "demand_signal"]);
export const executionType = pgEnum("execution_type", ["milestone", "launch", "kpi", "open_question", "next_action"]);
export const presetType = pgEnum("preset_type", ["milestone", "launch", "kpi"]);
export const launchTiming = pgEnum("launch_timing", ["t_minus_30", "t_minus_7", "launch_day", "first_30", "days_31_90", "other"]);
export const selfAnalysisStatus = pgEnum("self_analysis_status", ["not_started", "in_progress", "done"]);
export const decisionValue = pgEnum("decision_value", ["proceed", "hold", "drop"]);
export const fau = pgEnum("fau", ["fact", "assumption", "unknown"]);
export const level = pgEnum("level", ["low", "medium", "high"]);          // 確信度・確率・影響
export const sourceType = pgEnum("source_type", [
  "google_maps_reviews", "website", "social_media", "public_data", "news_report", "store_observation", "price_check", "other",
]);
export const supportsCheck = pgEnum("supports_check", ["local_price", "permits", "demand_signal"]);
export const competitorType = pgEnum("competitor_type", ["direct", "indirect", "substitute"]);
export const canReduce = pgEnum("can_reduce", ["yes", "partly", "no"]);
export const costInputMode = pgEnum("cost_input_mode", ["amount", "percent_of_price"]);
export const economicsField = pgEnum("economics_field", [
  "selling_price", "operating_days", "target_margin",
  "units_conservative", "units_expected", "units_strong", "units_capacity",
  "reachable_customers_month", "purchases_per_customer_month",
]);
export const evidenceTargetType = pgEnum("evidence_target_type", [
  "validation_answer", "cost_item", "economics_input", "competitor", "assumption",
]);
export const executionStatus = pgEnum("execution_status", ["todo", "doing", "done", "open", "resolved"]);
export const decisionKind = pgEnum("decision_kind", ["validation_decision", "go_no_go", "version_saved"]);
export const decisionLogValue = pgEnum("decision_log_value", ["proceed", "hold", "drop", "launch", "delay", "stop"]);
export const commentTargetType = pgEnum("comment_target_type", [
  "self_analysis_answer", "validation_answer", "research_log_entry", "competitor", "assumption", "risk",
  "cost_item", "economics_input", "plan_answer", "execution_item", "pitch_slide", "idea",
]);
export const notificationKind = pgEnum("notification_kind", ["mention", "comment", "decision"]);
export const historyAction = pgEnum("history_action", ["create", "update", "delete", "restore"]);
export const historySource = pgEnum("history_source", [
  "manual", "ai_import", "revert", "template_migration", "duplicate", "plan_draft",
]);
export const historyContainer = pgEnum("history_container", ["self_analysis", "validation", "business_plan", "idea"]);   // 画面の単位。change_history と comments が使う
export const clientKind = pgEnum("client_kind", ["web", "web_mobile", "unknown"]);   // 5.1「クライアントの種類」。ネイティブの feature で ios・android を足す

// ---------- 認証（Better Auth。auth の設定で列名を対応させる） ----------
export const users = pgTable("users", {
  id: pk(),
  email: text().notNull(),
  emailVerified: boolean().notNull().default(false),
  displayName: text().notNull(),                  // Better Auth の name
  avatarUrl: text(),                              // Better Auth の image
  isAdmin: boolean().notNull().default(false),
  status: userStatus().notNull().default("active"),
  theme: themePref().notNull().default("system"),
  timezone: text().notNull().default("Asia/Manila"),   // IANA 名。登録時に端末から取る
  lastWorkspaceId: uuid().references((): AnyPgColumn => workspaces.id, { onDelete: "set null" }),
  lastActiveAt: ts(),
  ...timestamps(),
}, (t) => [uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`)]);

export const sessions = pgTable("sessions", {
  id: pk(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text().notNull().unique(),
  expiresAt: ts().notNull(),
  ipAddress: text(),
  userAgent: text(),
  ...timestamps(),
}, (t) => [index().on(t.userId)]);

export const accounts = pgTable("accounts", {
  id: pk(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text().notNull(),                    // プロバイダ側の ID
  providerId: text().notNull(),                   // "credential" | "google"
  accessToken: text(),
  refreshToken: text(),
  idToken: text(),
  accessTokenExpiresAt: ts(),
  refreshTokenExpiresAt: ts(),
  scope: text(),
  password: text(),                               // ハッシュ（credential のときだけ）
  ...timestamps(),
}, (t) => [uniqueIndex().on(t.providerId, t.accountId), index().on(t.userId)]);

export const verifications = pgTable("verifications", {
  id: pk(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: ts().notNull(),
  ...timestamps(),
}, (t) => [index().on(t.identifier)]);

export const rateLimits = pgTable("rate_limits", {   // Better Auth と入口のプラグインが共有する。入口のプラグインのキーは `app:` で始まる（ADR-029）
  id: pk(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: bigint({ mode: "number" }).notNull(),
});

// 毎日の削除（ADR-032）は、この2つのビューからだけ消す。そのロールはビューが見せる行を消せるだけで、
// 何も読めない（接続が漏れても、期限内のセッションを消したり、回数を数え直させたりできない）。
// security_barrier で、呼び出し側が足した条件より先にビューの条件を評価させる
export const RATE_LIMIT_STALE_AFTER_MS = 24 * 60 * 60 * 1000;   // 最後のリクエストからこれだけ過ぎた rate_limits の行は、どの窓も過ぎている（これ以上の長さの窓は API が断る。ADR-032）

export const expiredSessions = pgView("expired_sessions", {
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}).with({ securityBarrier: true })
  .as(sql`select ${sessions.expiresAt} from ${sessions} where ${sessions.expiresAt} < now()`);

export const staleRateLimits = pgView("stale_rate_limits", {
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
}).with({ securityBarrier: true })
  .as(sql`select ${rateLimits.lastRequest} from ${rateLimits} where ${rateLimits.lastRequest} <= (extract(epoch from now()) * 1000)::bigint - ${sql.raw(String(RATE_LIMIT_STALE_AFTER_MS))}`);

// ---------- ワークスペース ----------
export const workspaces = pgTable("workspaces", {
  id: pk(),
  name: text().notNull(),
  currency: text().notNull().default("PHP"),      // ISO 4217
  isPersonal: boolean().notNull().default(false),
  createdById: uuid().notNull().references((): AnyPgColumn => users.id),
  lastActiveAt: ts(),                             // 中の何かが最後に変わった日時（28）
  ...timestamps(),
});

export const memberships = pgTable("memberships", {
  id: pk(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  role: workspaceRole().notNull(),
  ...timestamps(),
}, (t) => [uniqueIndex().on(t.workspaceId, t.userId), index().on(t.userId)]);

export const invitations = pgTable("invitations", {
  id: pk(),
  workspaceId: uuid().references(() => workspaces.id, { onDelete: "cascade" }),   // null = ワークスペースなしの招待
  email: text(),                                  // null = 送り先のアカウントを削除したときに消した（5.4 U7）
  role: workspaceRole(),
  grantsAdmin: boolean().notNull().default(false),   // true = 受諾した人を運営者にする。`make admin-create` だけが付ける（ワークスペースなしのときだけ）
  tokenHash: text().notNull().unique("invitations_token_hash_unique"),   // SHA-256。トークンそのものは持たない
  invitedById: uuid().references(() => users.id),   // null = `make admin-create` の招待（運営者がまだ居ない）
  status: invitationStatus().notNull().default("pending"),
  expiresAt: ts().notNull(),                      // 発行（再送）から数える。長さは design-spec 6.16
  acceptedById: uuid().references(() => users.id),
  acceptedAt: ts(),
  ...timestamps(),
}, (t) => [
  index().on(t.workspaceId),
  index("invitations_email_lower_idx").on(sql`lower(${t.email})`),
  check("invitations_role_required", sql`${t.workspaceId} is null or ${t.role} is not null`),
  check("invitations_admin_without_workspace", sql`not ${t.grantsAdmin} or ${t.workspaceId} is null`),
  check("invitations_pending_email", sql`${t.status} <> 'pending' or ${t.email} is not null`),   // `pending` の招待（期限切れも）は必ずメールを持つ
]);

// ---------- テンプレート ----------
export const templates = pgTable("templates", {
  id: pk(),
  kind: templateKind().notNull().unique(),
  name: text().notNull(),
  ...timestamps(),
});

export const templateVersions = pgTable("template_versions", {
  id: pk(),
  templateId: uuid().notNull().references(() => templates.id),
  versionNumber: integer().notNull(),
  status: templateVersionStatus().notNull().default("draft"),
  aiPrompt: text().notNull().default(""),
  publishedAt: ts(),
  publishedById: uuid().references(() => users.id),
  ...timestamps(),
}, (t) => [
  uniqueIndex().on(t.templateId, t.versionNumber),
  uniqueIndex("template_versions_one_draft_uq").on(t.templateId).where(sql`${t.status} = 'draft'`),
]);

export const templateSections = pgTable("template_sections", {
  id: pk(),
  templateVersionId: uuid().notNull().references(() => templateVersions.id, { onDelete: "cascade" }),
  key: text().notNull(),                          // 例: "WHY"、"01"、プランは "01"〜"30"
  part: planPart(),                               // プランだけ
  title: text().notNull(),
  subtitle: text(),                               // 見出しの横の短い言い換え（自己分析の「Why do I want this?」など）
  guidance: text(),
  sortOrder: integer().notNull(),
  ...timestamps(),
}, (t) => [uniqueIndex().on(t.templateVersionId, t.key)]);

export const templateQuestions = pgTable("template_questions", {
  id: pk(),
  templateVersionId: uuid().notNull().references(() => templateVersions.id, { onDelete: "cascade" }),
  templateSectionId: uuid().notNull().references(() => templateSections.id, { onDelete: "cascade" }),
  questionKey: text().notNull(),                  // 設問 ID（design-spec 6.6）。公開後は変えない
  title: text().notNull(),
  prompt: text().notNull(),
  example: text(),
  hint: text(),
  answerType: answerType().notNull(),
  options: jsonb(),                               // 5.2 QuestionOptions
  displayCondition: jsonb(),                      // 例: { "V.02.OCEAN": ["Red", "Mixed"] }
  hasFau: boolean().notNull().default(false),
  copyFrom: jsonb(),                              // プラン: 下書きでコピーする元（文字列の配列。形は 6.3 の末尾）
  reference: jsonb(),                             // プラン: 参照に出すもの。検証: 設問が使う主要指標（形は 6.3 の末尾）
  sortOrder: integer().notNull(),
  ...timestamps(),
}, (t) => [uniqueIndex().on(t.templateVersionId, t.questionKey), index().on(t.templateSectionId)]);

export const templateCostDefaults = pgTable("template_cost_defaults", {
  id: pk(),
  templateVersionId: uuid().notNull(),            // 外部キーは末尾（63バイトに収まる名前を付ける）
  category: costCategory().notNull(),
  key: text().notNull(),                          // 例: "initial.permits"、"monthly.rent"
  name: text().notNull(),
  sortOrder: integer().notNull(),
  ...timestamps(),
}, (t) => [
  uniqueIndex().on(t.templateVersionId, t.key),
  foreignKey({ name: "template_cost_defaults_template_version_id_fk", columns: [t.templateVersionId], foreignColumns: [templateVersions.id] })
    .onDelete("cascade"),
]);

export const templateCheckRules = pgTable("template_check_rules", {
  id: pk(),
  templateVersionId: uuid().notNull(),            // 外部キーは末尾（63バイトに収まる名前を付ける）
  checkKey: checkKey().notNull(),
  params: jsonb().notNull(),                      // 基準値。例: competitors は { "min": 3 }（目安の上限 5 は持たない。5.2 の CheckResult）
  ...timestamps(),
}, (t) => [
  uniqueIndex().on(t.templateVersionId, t.checkKey),
  foreignKey({ name: "template_check_rules_template_version_id_fk", columns: [t.templateVersionId], foreignColumns: [templateVersions.id] })
    .onDelete("cascade"),
]);

export const templateExecutionPresets = pgTable("template_execution_presets", {
  id: pk(),
  templateVersionId: uuid().notNull(),            // 外部キーは末尾（63バイトに収まる名前を付ける）
  type: presetType().notNull(),
  title: text().notNull(),                        // 例: "Business decision"、"30 days before launch"、"Revenue"
  area: text(),                                   // KPI だけ（Financial / Customer / Operations）
  launchTiming: launchTiming(),                   // ローンチだけ
  sortOrder: integer().notNull(),
  ...timestamps(),
}, (t) => [
  foreignKey({ name: "template_execution_presets_template_version_id_fk", columns: [t.templateVersionId], foreignColumns: [templateVersions.id] })
    .onDelete("cascade"),
]);

// ---------- 自己分析 ----------
export const selfAnalyses = pgTable("self_analyses", {
  id: pk(),
  userId: uuid().notNull().unique("self_analyses_user_id_unique").references(() => users.id, { onDelete: "cascade" }),
  templateVersionId: uuid().notNull().references(() => templateVersions.id),
  currency: text().notNull().default("PHP"),
  status: selfAnalysisStatus().notNull().default("not_started"),
  completedAt: ts(),
  ...timestamps(),
});

export const selfAnalysisAnswers = pgTable("self_analysis_answers", {
  id: pk(),
  selfAnalysisId: uuid().notNull().references(() => selfAnalyses.id, { onDelete: "cascade" }),
  questionKey: text().notNull(),                  // 例: "SA.INCOME.1"
  text: text(),                                   // 金額＋理由の設問では理由
  amount: money(),                                // 金額＋理由の設問だけ
  ...versioned(),
  ...timestamps(),
}, (t) => [uniqueIndex().on(t.selfAnalysisId, t.questionKey)]);

export const selfAnalysisShares = pgTable("self_analysis_shares", {
  id: pk(),
  selfAnalysisId: uuid().notNull().references(() => selfAnalyses.id, { onDelete: "cascade" }),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  sharedAt: ts().notNull().defaultNow(),
  ...timestamps(),
}, (t) => [uniqueIndex().on(t.selfAnalysisId, t.workspaceId), index().on(t.workspaceId)]);

// ---------- アイデアと検証 ----------
export const ideas = pgTable("ideas", {
  id: pk(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text().notNull(),
  oneLineConcept: text().notNull(),
  proposedSolution: text(),
  proposerId: uuid().notNull().references(() => users.id),
  duplicatedFromId: uuid().references((): AnyPgColumn => ideas.id, { onDelete: "set null" }),
  latestDecision: decisionValue(),                // null = 未判定。決定ログの最新を写した値
  archivedAt: ts(),
  deletedAt: ts(),                                // 作成の取り消し（5.11）でだけ入れる。戻さない
  lastActivityAt: ts().notNull().defaultNow(),
  ...versioned(),                                 // 概要の同時編集
  ...timestamps(),
}, (t) => [index().on(t.workspaceId, t.lastActivityAt)]);
// 工程（stage）は保存しない（プランの有無と Go / No-Go から毎回決める）

export const validations = pgTable("validations", {
  id: pk(),
  ideaId: uuid().notNull().unique("validations_idea_id_unique").references(() => ideas.id, { onDelete: "cascade" }),
  templateVersionId: uuid().notNull().references(() => templateVersions.id),
  ...timestamps(),
});

const fauColumns = () => ({ fau: fau(), confidence: level() });   // fau = null は未分類か未入力
const fauCheck = (name: string, t: { fau: AnyPgColumn; confidence: AnyPgColumn }) =>
  check(name, sql`(coalesce(${t.fau}::text, '') = 'assumption') = (${t.confidence} is not null)`);

export const validationAnswers = pgTable("validation_answers", {
  id: pk(),
  validationId: uuid().notNull().references(() => validations.id, { onDelete: "cascade" }),
  questionKey: text().notNull(),                  // 例: "V.01.WHO"、"V.08.WORTH"
  text: text(),                                   // 選択の設問は選んだ値
  ...fauColumns(),
  numbersSeenAt: ts(),                            // 本文が数字を取り込んだ時刻（5.7「数字を見た時刻」）。列より前の回答は null で、updated_at を使う
  ...versioned(),
  ...timestamps(),
}, (t) => [uniqueIndex().on(t.validationId, t.questionKey), fauCheck("validation_answers_confidence", t)]);

export const researchLogEntries = pgTable("research_log_entries", {
  id: pk(),
  validationId: uuid().notNull().references(() => validations.id, { onDelete: "cascade" }),
  observedOn: date({ mode: "string" }),
  topic: text().notNull(),
  observation: text(),
  sourceType: sourceType(),
  sourceUrl: text(),
  supportsChecks: supportsCheck().array().notNull().default(sql`'{}'`),   // 裏付ける確認項目
  supportsNote: text(),                           // What It Supports（自由記述）
  createdById: uuid().notNull().references(() => users.id),
  deletedAt: ts(),
  ...versioned(),
  ...timestamps(),
}, (t) => [index().on(t.validationId, t.observedOn)]);

export const competitors = pgTable("competitors", {
  id: pk(),
  validationId: uuid().notNull().references(() => validations.id, { onDelete: "cascade" }),
  name: text().notNull(),
  type: competitorType(),
  targetCustomer: text(),
  offering: text(),
  typicalPrice: money(),
  priceNote: text(),                              // 例: "per box"
  strength: text(),
  weakness: text(),
  whyChosen: text(),
  whySurvive: text(),
  sortOrder: integer().notNull(),
  deletedAt: ts(),
  ...versioned(),
  ...timestamps(),
}, (t) => [index().on(t.validationId)]);

export const assumptions = pgTable("assumptions", {
  id: pk(),
  validationId: uuid().notNull().references(() => validations.id, { onDelete: "cascade" }),
  statement: text().notNull(),
  whyBelieve: text(),
  evidenceNote: text(),                           // 根拠（evidence_links）とは別の自由記述
  confidence: level(),
  disproveCondition: text(),
  nextCheck: text(),
  sortOrder: integer().notNull(),
  deletedAt: ts(),
  ...versioned(),
  ...timestamps(),
}, (t) => [index().on(t.validationId)]);

export const risks = pgTable("risks", {
  id: pk(),
  validationId: uuid().notNull().references(() => validations.id, { onDelete: "cascade" }),
  statement: text().notNull(),
  probability: level(),
  impact: level(),
  whyMatters: text(),
  mitigation: text(),
  howToValidate: text(),
  sortOrder: integer(),                           // null = 自動の並び（Impact → Probability の高い順）
  deletedAt: ts(),
  ...versioned(),
  ...timestamps(),
}, (t) => [index().on(t.validationId)]);

export const costItems = pgTable("cost_items", {
  id: pk(),
  validationId: uuid().notNull().references(() => validations.id, { onDelete: "cascade" }),
  category: costCategory().notNull(),
  templateKey: text(),                            // テンプレートの初期行のキー。追加した行は null
  name: text().notNull(),
  inputMode: costInputMode().notNull().default("amount"),
  amount: money(),
  percent: ratio(),                               // 0〜1
  isLumpSum: boolean().notNull().default(false),
  whyNeeded: text(),                              // initial
  canReduce: canReduce(),                         // initial
  notes: text(),
  ...fauColumns(),
  sortOrder: integer().notNull(),
  deletedAt: ts(),
  ...versioned(),
  ...timestamps(),
}, (t) => [
  index().on(t.validationId, t.category),
  fauCheck("cost_items_confidence", t),
  check("cost_items_percent_variable", sql`${t.inputMode} = 'amount' or ${t.category} = 'variable'`),
  check("cost_items_unknown_no_value", sql`coalesce(${t.fau}::text, '') <> 'unknown' or (${t.amount} is null and ${t.percent} is null)`),
  check("cost_items_ranges", sql`(${t.amount} is null or ${t.amount} >= 0) and (${t.percent} is null or (${t.percent} >= 0 and ${t.percent} <= 1))`),
]);

export const economicsInputs = pgTable("economics_inputs", {
  id: pk(),
  validationId: uuid().notNull().references(() => validations.id, { onDelete: "cascade" }),
  fieldKey: economicsField().notNull(),
  value: numeric({ precision: 17, scale: 4, mode: "number" }),   // null = 未入力。target_margin は 0.15 = 15%。価格・販売数は小数第2位まで（design-spec 6.0.8）
  ...fauColumns(),
  ...versioned(),
  ...timestamps(),
}, (t) => [
  uniqueIndex().on(t.validationId, t.fieldKey),
  fauCheck("economics_inputs_confidence", t),
  check("economics_inputs_unknown_no_value", sql`coalesce(${t.fau}::text, '') <> 'unknown' or ${t.value} is null`),
]);

export const evidenceLinks = pgTable("evidence_links", {
  id: pk(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  validationId: uuid().notNull().references(() => validations.id, { onDelete: "cascade" }),
  targetType: evidenceTargetType().notNull(),
  targetId: uuid().notNull(),                     // 回答・数字は検証の id、行は行の id（5.1 TargetRef）
  targetKey: text(),                              // 回答は設問 ID、数字は field_key
  researchLogEntryId: uuid().references(() => researchLogEntries.id),
  url: text(),
  note: text(),
  createdById: uuid().notNull().references(() => users.id),
  deletedAt: ts(),                                // 根拠を外したとき（履歴から戻せる）
  ...timestamps(),
}, (t) => [
  index().on(t.targetType, t.targetId, t.targetKey),
  index().on(t.researchLogEntryId),
  check("evidence_links_one_source", sql`(${t.researchLogEntryId} is not null) <> (${t.url} is not null)`),
]);

// ---------- プランと実行管理 ----------
export const businessPlans = pgTable("business_plans", {
  id: pk(),
  ideaId: uuid().notNull().references(() => ideas.id, { onDelete: "cascade" }),
  name: text().notNull(),                         // 案の名前（Plan A など）
  businessName: text().notNull(),
  preparedBy: text().notNull(),
  templateVersionId: uuid().notNull().references(() => templateVersions.id),
  createdFromDecisionId: uuid(),                  // 外部キーは末尾（63バイトに収まる名前を付ける）
  archivedAt: ts(),
  deletedAt: ts(),                                // 作成の取り消し（5.11）でだけ入れる。戻さない
  lastActivityAt: ts().notNull().defaultNow(),
  createdById: uuid().notNull().references(() => users.id),
  ...versioned(),                                 // ヘッダの同時編集
  ...timestamps(),
}, (t) => [
  // 作成を取り消した案の名前は、見えない名前とぶつからないように数えない（design-spec 6.0.8）
  uniqueIndex("business_plans_name_uq").on(t.ideaId, t.name).where(sql`${t.deletedAt} is null`),
  foreignKey({ name: "business_plans_created_from_decision_id_fk", columns: [t.createdFromDecisionId], foreignColumns: [decisionLogEntries.id] }),
]);

export const planAnswers = pgTable("plan_answers", {
  id: pk(),
  businessPlanId: uuid().notNull().references(() => businessPlans.id, { onDelete: "cascade" }),
  questionKey: text().notNull(),                  // 例: "P.01.1"
  text: text(),
  rows: jsonb(),                                  // 表の小項目（§11・§13・§21・§22）の行の配列
  copiedFrom: jsonb(),                            // { source, copiedAt }
  ...versioned(),
  ...timestamps(),
}, (t) => [uniqueIndex().on(t.businessPlanId, t.questionKey)]);

export const planVersions = pgTable("plan_versions", {
  id: pk(),
  businessPlanId: uuid().notNull().references(() => businessPlans.id, { onDelete: "cascade" }),
  versionNumber: integer().notNull(),
  name: text().notNull(),                         // 例: "v1 For advisors"
  snapshot: jsonb().notNull(),                    // 形は 6.3 の末尾
  savedById: uuid().notNull().references(() => users.id),
  savedAt: ts().notNull().defaultNow(),
  ...timestamps(),
}, (t) => [uniqueIndex().on(t.businessPlanId, t.versionNumber)]);

export const executionItems = pgTable("execution_items", {
  id: pk(),
  businessPlanId: uuid().notNull().references(() => businessPlans.id, { onDelete: "cascade" }),
  type: executionType().notNull(),
  title: text().notNull(),                        // Milestone / Timing / KPI / Open Question / Action の文言
  assigneeUserId: uuid().references(() => users.id, { onDelete: "set null" }),
  assigneeName: text(),                           // 担当を自由に書いたとき
  dueDate: date({ mode: "string" }),
  status: executionStatus(),                      // 種類ごとに使う値が決まる。KPI は null
  goal: text(),                                   // milestone
  exitCondition: text(),                          // milestone
  launchTiming: launchTiming(),                   // launch
  actions: text(),                                // launch
  completionCriteria: text(),                     // launch
  kpiArea: text(),                                // kpi
  kpiTarget: text(),                              // kpi（原本どおり文章）
  kpiReviewFrequency: text(),                     // kpi
  kpiActual: text(),                              // kpi（アプリで足した実績）
  kpiActualUpdatedAt: ts(),
  whyItMatters: text(),                           // open_question
  answer: text(),                                 // open_question
  fromPreset: boolean().notNull().default(false),
  completedAt: ts(),
  sortOrder: integer().notNull(),
  deletedAt: ts(),
  ...versioned(),
  ...timestamps(),
}, (t) => [
  index().on(t.businessPlanId, t.type),
  index("execution_items_due_idx").on(t.dueDate).where(sql`${t.dueDate} is not null and ${t.deletedAt} is null`),
  check("execution_items_one_assignee", sql`${t.assigneeUserId} is null or ${t.assigneeName} is null`),
]);

// ---------- 決定ログ・コメント・通知・変更履歴 ----------
export const decisionLogEntries = pgTable("decision_log_entries", {
  id: pk(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  ideaId: uuid().notNull().references(() => ideas.id, { onDelete: "cascade" }),
  businessPlanId: uuid().references((): AnyPgColumn => businessPlans.id, { onDelete: "cascade" }),
  planVersionId: uuid().references((): AnyPgColumn => planVersions.id),
  kind: decisionKind().notNull(),
  value: decisionLogValue(),                      // version_saved は null
  reason: text(),                                 // 判定と Go / No-Go は必須（API で検査）
  snapshot: jsonb().notNull(),                    // 不足項目・主要指標・F/A/U の内訳（Go / No-Go は §24 の条件も）
  recordedById: uuid().notNull().references(() => users.id),
  recordedAt: ts().notNull().defaultNow(),
  createdAt: ts().notNull().defaultNow(),         // 追記だけ（updatedAt を持たない）
}, (t) => [index().on(t.workspaceId, t.recordedAt), index().on(t.ideaId, t.recordedAt), index().on(t.businessPlanId)]);

export const comments = pgTable("comments", {
  id: pk(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),  // 自己分析へのコメントは共有先
  containerType: historyContainer().notNull(),    // 画面のコメントの一覧（C1 の画面の指定）を引くため。対象から決める
  containerId: uuid().notNull(),
  sectionKey: text(),                             // change_history.section_key と同じ値（下の「画面と節の対応」）
  targetType: commentTargetType().notNull(),
  targetId: uuid().notNull(),
  targetKey: text(),
  parentId: uuid().references((): AnyPgColumn => comments.id, { onDelete: "cascade" }),  // 返信（1段まで）
  authorId: uuid().notNull().references(() => users.id),
  body: text().notNull(),
  resolvedAt: ts(),
  resolvedById: uuid().references(() => users.id),
  editedAt: ts(),
  deletedAt: ts(),
  ...timestamps(),
}, (t) => [
  index().on(t.targetType, t.targetId, t.targetKey),
  index().on(t.containerType, t.containerId, t.sectionKey),
  index().on(t.workspaceId, t.createdAt),
]);

export const commentMentions = pgTable("comment_mentions", {
  id: pk(),
  commentId: uuid().notNull().references(() => comments.id, { onDelete: "cascade" }),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.commentId, t.userId)]);

export const notifications = pgTable("notifications", {
  id: pk(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),     // 受け取る人
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: notificationKind().notNull(),
  actorId: uuid().references(() => users.id),
  commentId: uuid().references(() => comments.id, { onDelete: "cascade" }),
  decisionLogEntryId: uuid().references(() => decisionLogEntries.id, { onDelete: "cascade" }),
  link: jsonb().notNull(),                        // 開く先（5.2 LinkTarget）
  readAt: ts(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index().on(t.userId, t.createdAt),
  index("notifications_unread_idx").on(t.userId).where(sql`${t.readAt} is null`),
]);

export const changeHistory = pgTable("change_history", {
  id: pk(),
  workspaceId: uuid().references(() => workspaces.id, { onDelete: "cascade" }),     // 自己分析の履歴は null
  ownerUserId: uuid().references(() => users.id, { onDelete: "cascade" }),          // 自己分析の履歴の持ち主
  containerType: historyContainer().notNull(),    // 画面全体の履歴を引くため
  containerId: uuid().notNull(),
  sectionKey: text(),                             // 値と画面との対応は下の「画面と節の対応」
  targetType: text().notNull(),                   // 5.1 TargetRef の type
  targetId: uuid().notNull(),
  targetKey: text(),
  action: historyAction().notNull(),
  before: jsonb(),
  after: jsonb(),
  source: historySource().notNull(),
  batchId: uuid(),                                // 1回の操作（AI 取り込み・移行・下書き作成・複製・それらを戻す操作）のまとまり
  client: clientKind().notNull().default("unknown"),   // 保存したときの画面の幅（5.1「クライアントの種類」。K-08・K-16）
  revertedFromId: uuid().references((): AnyPgColumn => changeHistory.id),
  changedById: uuid().notNull().references(() => users.id),
  changedAt: ts().notNull().defaultNow(),         // まとめた行（ADR-020）は最後の変更の時刻
  firstChangedAt: ts(),                           // まとめた行の最初の変更の時刻。1回の変更だけの行は null
}, (t) => [
  index("change_history_target_idx").on(t.targetType, t.targetId, t.targetKey, t.changedAt),
  index().on(t.containerType, t.containerId, t.changedAt),
  index().on(t.workspaceId, t.changedAt),
  index().on(t.batchId),
]);
```

`template_questions` の `copy_from` と `reference` の形（`copy_from` はプランの小項目だけ、`reference` はプランの小項目と検証の設問が持つ）:

- `copy_from`: 文字列の配列。要素は設問 ID（`V.01.WHO`）か疑似キー（`IDEA.ONE_LINE_CONCEPT`・`IDEA.PROPOSED_SOLUTION`・`LIST.ASSUMPTIONS`・`LIST.RISKS`）。要素が複数なら、書かれた順に空行でつないで1つの文章にする。`LIST.*` は表の小項目の `rows` にする（`LIST.RISKS` の Trigger / Indicator は null）。列のキーは、`LIST.ASSUMPTIONS` が `assumption`・`why_we_believe_it`・`evidence`・`what_would_disprove_it`、`LIST.RISKS` が `risk`・`probability`・`impact`・`mitigation`・`trigger_indicator`（正は `packages/schemas` の `PLAN_LIST_COLUMNS`）。行は 16 の順（リスクは自動の並び）。Evidence は、付けた順の根拠（URL は「{URL}」かメモ付きで「{URL} ({メモ})」、調査ログは「{日付} {トピック}」で日付が無ければトピックだけ、削除済みの調査ログは書かない）と自由記述を「; 」でつないだ文。Probability / Impact は原本の値（Low / Medium / High）。`LIST.*` を写す小項目は、その列のキーをすべて持つ表で、`copy_from` はその疑似キー1つだけ。文章を写す小項目は長文か短文の型（どちらも AD6 の検査 `copy_from_mismatch`）。空の回答は飛ばす。写した文章が design-spec 6.0.8 の上限を超えても切らずに保存する。その欄の P5 は、上限以内に短くした内容だけを受け付ける（超えたままなら `422 VALIDATION_FAILED`。同じ項目のほかの欄は保存でき、表は変えたセルだけを検査する）
- `reference`: 次の指定の配列。プランでは、項目の参照は、その項目の小項目の `reference` の和集合で、各指定は最も関係の深い小項目に置く。`kind` は 5.9 の `PlanReference.kind` と同じ。検証の設問は `{ kind: "metrics", keys }` だけを持ち（`keys` は design-spec 6.4 の1つの値の主要指標。AD6 の `unknown_metric_key`）、そのキーが設問の `usesMetrics`（5.2）になる（値を設問の横に出す（design-spec 6.2）。材料が回答の後に変わったら知らせる（5.7「数字が変わった」））。どちらも、変えるのは AD10 の取り込みだけ（5.13）

| 指定 | 内容 |
|---|---|
| `{ kind: "validation_answers", section?, keys? }` | 検証の回答。`section`（`"01"`）か `keys`（設問 ID の配列）のどちらか一方 |
| `{ kind: "competitors", limit }` | 検証の競合の上位 `limit` 件（1以上の整数。V17 で並べた `sortOrder` の順。Pitch Deck の競合のスライドも同じ順） |
| `{ kind: "cost_rows", keys }` | 費用行。`keys` はテンプレートの費用行のキー（`initial.permits`） |
| `{ kind: "research_log", tag }` | 調査ログのうち `tag`（`local_price` / `permits` / `demand_signal`）が付いたもの |
| `{ kind: "self_analysis", sections }` | 共有された自己分析のセクション（`WHY` など） |
| `{ kind: "metrics", keys }` | 主要指標（design-spec 6.4 のキー） |
| `{ kind: "decision_log" \| "go_no_go_history" \| "assumptions" \| "risks" \| "totals" }` | キーを持たない参照。`totals` は表の小項目の持分と出資の合計 |

`plan_versions.snapshot` の形: `{ header: { name, businessName, preparedBy }, answers: { questionKey, text, rows }[], keyMetrics, scenarios, execution: { id, type, title, status, dueDate, assigneeUserId, assigneeName, ..., fromPreset, completedAt, kpiActualUpdatedAt, sortOrder }[], competitors: { name, type, typicalPrice, strength, weakness }[] }`（`execution` の `...` は変更履歴と同じ項目の中身の列。形の正は `packages/db/src/history-values.ts` の `executionItemContent`。`id` は版の表示中もその項目へのコメントを数えるため）。`answers` は版を保存した時点の30項目の文章で、`keyMetrics` は `buildKeyMetrics()`、`scenarios` は `EconomicsResult.scenarios`、`competitors` は検証の上位5件（`sortOrder` の順）。スナップショットに何を持つかの正はここ（design-spec の M3 はここを参照する）。「+ changes」（5.9 `hasChangesSinceVersion`）は、版の保存より後に更新された回答・表・ヘッダ・実行管理の項目があるか（`updated_at`（削除は `deleted_at`）と `saved_at` の比較）で決める。版の保存と内容の書き込みはプランの行のロックで直列になるが、時刻はロックを待つ前に取り、インスタンスの時計もずれうる。比較が書き込みの順と合うように、ロックの中で時刻をそろえる: 版の `saved_at` は保存する内容の最後の更新と前の版の保存より後に、内容を変える書き込み（P2 PATCH・P5・P9・P10、担当の置き換え、のちの AI 取り込み・元に戻す・移行も）の時刻は最新の版の `saved_at` より後にする（1ミリ秒ずらす）。

**画面と節の対応**（`change_history.section_key`・`comments.section_key`。H1 と C1 の画面の指定で、`sectionKeys` に渡す値）:

| 画面 | `containerType` | `sectionKeys` |
|---|---|---|
| 10 自己分析ホーム | `self_analysis` | 省く（自己分析の全体） |
| 11 設問フォーム（自己分析）・12 メンバーの自己分析 | `self_analysis` | そのセクションのキー（`WHY` など。12 はコメントだけで、履歴は出さない） |
| 13 検証ホーム | `idea` | 省く（アイデアの概要・テンプレートの版・作成の取り消しの行と、アイデアへのコメント） |
| 11 設問フォーム（検証） | `validation` | `01` / `02` / `10` |
| 14 調査ログ | `validation` | `research_log` |
| 15 競合・代替 | `validation` | `04`,`competitors` |
| 16 前提・リスク | `validation` | `assumptions_risks` |
| 17 費用 | `validation` | `costs` |
| 18 損益・シナリオ | `validation` | `08`,`economics` |
| 20 プランホーム | `business_plan` | 省く（プランの全体） |
| 21 プラン項目の編集 | `business_plan` | 項目のセクションのキー（`01`〜`30`）。実行管理の小項目を持つ項目は、その種類ごとに `execution:{種類}`（`execution:milestone` など）を足す。`execution:{種類}` は、そのプランの実行管理の項目のうちその種類のもの（論理削除したものを含む）の行で、行の `section_key` は 22 と同じ `execution` のまま（21 は、その項目の小項目と、その種類の実行管理の項目を並べるため） |
| 22 実行管理 | `business_plan` | `execution` |
| 23 Pitch Deck | `business_plan` | `pitch`（スライドへのコメントだけ。変更履歴は無い） |

検証の回答の `section_key` は設問 ID の節（`V.04.SURVIVOR_PATTERNS` なら `04`）。

**`change_history` の列の決め方**（ADR-020 の `withHistory`）: `workspace_id` と `owner_user_id` は画面（`container`）から決める（自己分析は `workspace_id` が null で `owner_user_id` が持ち主、それ以外は `workspace_id` が画面のワークスペースで `owner_user_id` は null）。`container_type`・`container_id` は呼び出し元が画面として渡し、`withHistory` が対象と合うかを確かめる（対象の種類がその画面に出るか。回答・数字・プランのヘッダ・テンプレートの版は、対象の id が画面の id と同じか。アイデアの概要も同じだが、作成の取り消しの行（5.11）だけは元の側のアイデアの画面に書く。Pitch Deck は変更履歴を持たない）。`section_key` は対象から決める（上の表）。`action`（作成・更新・論理削除・削除の取り消し）・`source`・`batch_id`・`client`・`changed_by_id` は呼び出し元が渡す。`reverted_from_id` は H2・H3 だけが渡す（戻した元の行）。`before`・`after` は本体を変える処理が返した値。同じ人が続けて手で直した変更を最新の行にまとめるとき（ADR-020。2026-10-29 のユーザーの決定）は、`after`・`changed_at`・`client` を最新の変更のものにし、`action`・`before` はそのまま（追加の行は `create` のまま）、`first_changed_at` を最初の変更の時刻（まとめる前の `first_changed_at`、無ければ `changed_at`）にする。

### 6.4 保存しないもの（毎回計算・生成する）

- 損益分岐・シナリオ表・投資回収・ROI（design-spec 6.4）
- 確認項目の状態・Next steps・F/A/U の内訳（design-spec 6.1）
- アイデアの工程（プランの有無と、アーカイブしていない案の最新の Go / No-Go から決める）
- プランに表示する検証の数字（常に検証から読む）
- Pitch Deck（PDF を含む）
- 例外: 決定ログ（`decision_log_entries.snapshot`）と版（`plan_versions.snapshot`）には、その時点の値を残す

### 6.5 データのルール

- **数字の正は検証に置く。** プランは数字を持たず、検証を参照する。数字の違う案は「アイデアを複製」して別の検証にする。
- **テンプレートを改訂しても、既存の回答は作成時の版に固定する。** 最新版への移行は任意で、設問 ID が一致する回答を引き継ぐ（design-spec 6.0.7）。
- **変更はすべて履歴に残す。** 対象は自己分析・検証・プラン・実行管理。自己分析の履歴は本人だけが見られる（ADR-020）。
- **決定ログは追記だけ。** 更新・削除しない（API を作らない。アカウントの削除でも記録者は「Deleted user」として残す）。
- **Fact には根拠が必須**（Fact にするときに、有効な `evidence_links` が1件以上）。例外は、調査ログの削除で根拠が0件になった「Fact（根拠なし）」で、警告の状態として残す。Assumption にだけ確信度を付ける（DB の check 制約でも守る）。数字の Unknown は値を持たない（同上）。
- **論理削除**: `deleted_at` を持つテーブルは論理削除で、一覧・計算・確認項目の判定では数えない。履歴の対象の行は履歴から戻せる。例外: `comments` は履歴の対象外で、削除は「deleted」の表示として残る（戻さない）。`ideas`・`business_plans` の論理削除は作成の取り消し（5.11）でだけ起き、戻さない。
- **選択肢の値は原本を踏襲する。** 判定 Proceed / Hold / Drop、市場の種類 Red / Blue / Mixed、確信度 Low / Medium / High、Can Reduce? Yes / Partly / No、競合の種類 Direct / Indirect / Substitute、出典の種類（design-spec 6.10）。
- **ワークスペースの通貨を変えても金額は換算しない。**
- **アカウントの削除**: `users` の行は残して個人の情報を消す（5.4 U7）。外部キーは `users` を参照し続ける。
- **シード**: `make db-seed` は全テーブルを空にして design-spec 8章のデモデータを入れる（`APP_ENV=local` 以外では動かない）。行の id は名前から決まるので、何度動かしても同じ id の行になる（パスワードのハッシュは毎回変わり、日時はシードを動かした日からの相対になる）。テンプレートは、BCDX のテンプレートのファイル（`data/templates/bcdx/`。5.13）を AD10 と同じ取り込みの関数で入れて公開する。シードはテンプレートを staging・production に入れる手段ではない（そちらはリリースの手順で運営者が取り込む。04_deployment-procedure.md）。
- **AI 用プロンプト**: テンプレートの版はどの種類も AI 用プロンプト（`template_versions.ai_prompt`）を持てる。自己分析では外部の AI との対話の進め方、検証とプランでは調べ先などの運営者の指針で、AI 書き出しの `# Prompt` の節と `json.prompt` に入る（空のときは出さない）。検証とプランの書き出しには、これとは別に、アプリが作る指示（`# Instructions` の節と `json.instructions`。中身は design-spec 6.6）を必ず入れる。指示の文は、返す形と計算式を取り込みの読み方と一致させるため、`packages/domain` の `buildAiExportV2()` が `packages/i18n` のカタログの文言から組み立て、テンプレートには置かない（2026-12-16 のユーザーの決定。design-spec 6.6・8.4）。

---

## 7. セキュリティ・パフォーマンス

### 7.1 認可（権限マトリクス）

design-spec 2.1（ロール）・2.2（権限マトリクス）・3章（認証要否）と同じ内容を、API の単位で書く。実装後の独立レビュー（認可漏れの確認）はこの表と照らし合わせる。○ = できる、× = できない（未認証の列は 401 `UNAUTHENTICATED`、それ以外の列は 403）、本人 = 自分のものだけ。

| リソース / 操作（API） | 未認証 | Viewer | Member | Owner | Admin（運営者） |
|---|---|---|---|---|---|
| ログイン・パスワード再設定・招待の内容・招待からの新規登録（A1〜A3・A6・A7・U4・U5） | ○ | ○ | ○ | ○ | ○ |
| 死活確認（Z1）・local の写真の配信（U9）・API の仕様書（Z3。staging だけ）・Web のファイル（ADR-004。`WEB_DIST_DIR` があるときだけ） | ○ | ○ | ○ | ○ | ○ |
| 自分のアカウント（U1〜U3・U7・U8・A4・A5・A8）・招待の受諾（U6。招待のメールと同じ人だけ） | × | 本人 | 本人 | 本人 | 本人 |
| ワークスペースの作成（W0） | × | ○ | ○ | ○ | ○ |
| ワークスペースの閲覧・メンバー一覧（W1 GET・W2） | × | ○ | ○ | ○ | 所属していれば、そのロールのとおり |
| メンションの候補（W8） | × | ○（自己分析の対象は ×） | ○ | ○ | 所属していれば、そのロールのとおり |
| ワークスペースの設定・ロール変更・メンバーの削除・招待（W1 PATCH・W3・W4・W5・W7） | × | 自分の Leave だけ | 自分の Leave だけ | ○ | W5・W7 はすべての招待（運営者が出した招待を含む）。ほかは所属していれば、そのロールのとおり |
| ダッシュボード（D1・D3・D4） | × | ○ | ○ | ○ | 所属していれば |
| ダッシュボードの自己分析（D2）・メンバーの自己分析（S6・S7。S7 は共有済みのみ） | × | × | ○ | ○ | 所属していれば |
| アイデア・検証・プラン・実行管理・Pitch Deck・決定ログの閲覧（I1 GET・I2 GET・V1・V2・V6 GET・V7 GET・V8 GET・V10 GET・V12・V15・P1 GET・P2 GET・P4・P6 GET・P9 GET・P12・P13・L1・L2） | × | ○ | ○ | ○ | 所属していれば |
| アイデア・検証・プラン・実行管理の作成と編集（I1 POST・I2 PATCH・I3・I4・V3〜V17 の書き込み・P1 POST・P2 PATCH・P3・P5・P9 POST・P10・P11） | × | × | ○ | ○ | 所属していれば |
| 判定・版の保存・Go / No-Go（V18・V19・P6 POST・P7・P8） | × | × | ○ | ○ | 所属していれば |
| AI 往復・テンプレートの移行（検証・プラン）（X1〜X3・T1・T2） | × | × | ○ | ○ | 所属していれば |
| 自分の自己分析（S1〜S5、自己分析の X1〜X3・T1・T2・H1〜H3） | × | 本人 | 本人 | 本人 | 本人 |
| コメントを読む・書く・スレッドの解決（C1・C3。自己分析へのコメントを除く） | × | ○ | ○ | ○ | 所属していれば |
| 自己分析へのコメントとスレッドの解決（C1・C3） | × | × | ○（共有先のワークスペースで） | ○（同左） | 所属していれば |
| コメントの編集・削除（C2） | × | 本人 | 本人 | 本人 | 所属していれば、本人 |
| 変更履歴の閲覧（H1。自己分析の履歴は本人だけ） | × | ○ | ○ | ○ | 所属していれば |
| 変更履歴から戻す（H2・H3） | × | × | ○ | ○ | 所属していれば |
| 通知（N1〜N3） | × | 本人 | 本人 | 本人 | 本人 |
| テンプレート・ユーザー・ワークスペース・招待の管理（AD1〜AD10） | × | × | × | × | ○ |
| DB の死活確認（Z2。IP ごとの回数制限。7.2） | ○ | ○ | ○ | ○ | ○ |

追加の決まり:

- **アーカイブ**: アーカイブしたアイデア・プランの中身を変える操作は、ロールにかかわらず 409 `ARCHIVED`（コメントを書く・元に戻すを含む。Viewer の編集も 403 ではなく 409。design-spec 6.8）。ただしワークスペースのメンバーではない人には、先に 403 `NO_ACCESS` を返す。確認は書き込みの最後（中身が変わったときは更新日時の更新）でもう一度行い、確認と書き込みのあいだにアーカイブされても書き込みは残らない（仕組みは下の「実装」）。読む・複製・Restore・Pitch Deck はできる。
- **運営者**: `is_admin` で開けるのは運営者の画面（AD1〜AD10）と、すべての招待の再送・取り消し（W5・W7）だけ。ワークスペースの中身は、そのワークスペースに所属しているときだけ、所属のロールのとおりに見られる（design-spec 2.1）。運営者はサービスの管理者で、信頼する前提にする（2026-10-03 のユーザーの決定）: 運営者は AD9 で自分あてに、ワークスペースを指定した招待を出し、そのリンクから受諾すれば、そのワークスペースの Member 以上に入れる（AD9 は運営者にリンクを返す。5.5）。これを塞ぐ仕組みは作らない。見られるのは、入ったあとの所属のロールの範囲になる。`is_admin` を直接変える API は無い。付くのは `make admin-create` の招待（`grants_admin = true`）から登録・受諾したときとシードだけで、AD9 の招待では付かず、外す API も無い。
- **停止・削除したユーザー**: セッションを消し、ログインを拒否する。残ったリクエストも、認証のミドルウェアが `users.status` を確かめて 401 にする。U7 が消す・置き換える行を、本人の要求で作る・変える書き込み（所属を作る W0・U6、招待を出す W4・W5・AD9、プロフィール・写真・パスワードの U2・U3・U8、自己分析の S1〜S5。後から足す書き込みも同じ）は、ユーザーごとの advisory lock を取ってから `users.status` をもう一度確かめる（`active` でなければ 401 `UNAUTHENTICATED`）。U7 はこの lock を排他で、ほかの書き込みは共有で取る（本人の書き込みどうしは待たせない。U8 は同時の U8 を1つにするため排他）。認証のミドルウェアを通った後に U7 が終わっても、削除したアカウントの所属・招待・写真・パスワード・自己分析が残らないようにするため。Better Auth が書くもの（ログインのセッション、A7 が Google だけの人に作るパスワード）は、ログインの後の処理（5.4「ログインの制限」）がユーザーの行をロックした後に `users.status` を確かめて `ACCOUNT_SUSPENDED` で拒否し、書いた後のフック（`databaseHooks` の `create.after`）でもユーザーの行を `FOR SHARE` で読み、`active` でなければ書いた行を消す（U7 はこの行を、セッションとパスワードを消す前からコミットまでロックする）。
- **実装**: 認可は、ルートごとの宣言でまとめて行う。`scoped: { to, need }` は、`to` でリソースの引き方（パスのパラメーターの名前、または Query・本文から引く関数）を宣言し、プラグインが共通の関数 `resolveScope`（例: `resolveScope({ ideaId })` → `{ workspaceId, role, ideaArchived, planArchived }`）でワークスペースとロールを求め、`need`（読む / アーカイブ済みでなければコメントする（ロールを問わない。コメントを書く・スレッドの解決） / 書く / アーカイブ済みでなければ書く / Owner）を満たさなければ拒否してから、ハンドラーに `scope` を渡す。プランのアーカイブと復元だけは、そのプラン自身のアーカイブ済みの印では止めず、アイデアのアーカイブ済みでは止める。`resolveScope` は、論理削除したアイデア・プラン（作成の取り消し。5.11）と UUID でない id を無いものとして 404 にし、書き込みの最後の確認でも論理削除を同じに扱う。自己分析のようにワークスペースを持たないものがあるルートは `located`（`scope` が null になりうる）を使う。ワークスペースを持たない他のルートは `open`（セッション不要）・`signedIn`（自分のデータだけ）・`operator`（運営者）を宣言する。宣言の無いルートがあれば API は起動しない（宣言の無いルートや2つ以上宣言したルートの名前を1行の JSON のログに書いて終わる）。確かめる順: 入口のプラグインの検査（7.2 の CSRF と本体の大きさ、JSON として読めない本体の 400）の後、本体の型の検査（422）の前にセッションを確かめる（未ログインは、本体の型が合わなくても 401）。リソースの引き当てと `need` の確認は本体の検査の後（引き方が本体を読むことがあるため）で、順は 404 `NOT_FOUND` → 403 `NO_ACCESS` → 409 `ARCHIVED` → 403 `FORBIDDEN`。ワークスペースの中の書き込みは、1つのトランザクションの初めにアイデア、プランの順にその行をロックし（`FOR NO KEY UPDATE`。プランの行を自分でもロックする書き込み（プランのヘッダ・アーカイブ）と、ほかの書き込みのあいだのデッドロックを避ける）、最後にアーカイブと論理削除をもう一度確かめる。ワークスペースの中の何かが変わったとき（変更履歴・コメント・決定ログを書いた、アーカイブの状態・ワークスペースの設定・メンバーを変えたなど）だけ、その確認と同じ文でアイデア（プランの中の書き込みはプランも）の `last_activity_at` を、続けてワークスペースの `last_active_at` を更新する（値を変えない保存は最終利用日も変えない）。書き込みがロックを持つあいだ、アーカイブはその終わりを待ち、作成の取り消しは待たずに 409 `BUSY` を返す（5.11）。書き込みより先に終わったアーカイブ・作成の取り消しは最後の確認で見つかり、書き込みは 409 `ARCHIVED`・404 `NOT_FOUND` で何も残さない。クエリは必ずそのワークスペースで絞る（他のワークスペースの ID を指定しても読めないようにする）。自己分析は `self_analyses.user_id = ログイン中のユーザー` で絞る。結合テストで、この表のエンドポイント × ロールをすべて確かめる（10章）。

### 7.2 その他の設計判断

| 項目 | 決定 |
|---|---|
| 入力バリデーション | API は必須（`packages/schemas` の Zod。範囲・長さ・形式・列挙）。クライアントは同じスキーマで入力中に補助として検査する。最後の守りは DB の check 制約（6.3）。値（必須・文字数・範囲・形式）の正は design-spec 6.0.8 で、`packages/schemas` はそこから写す |
| シークレット | 置き場所の方針は ADR-027、CI の置き場所の一覧は2章「CI のシークレットと変数」が正。local は `.env`（コミットしない。`.env.example` だけコミットする）。staging / production の API のシークレットは Secret Manager から Cloud Run の環境変数として渡す。ローテーションの手順は 05_operation-runbook.md |
| CSRF | Better Auth はオリジンを確かめる（`TRUSTED_ORIGINS`）。`/api/v1` の状態を変えるリクエストは `Content-Type: application/json`（写真は `multipart/form-data`）に限り、`Origin` ヘッダーがあれば `TRUSTED_ORIGINS` と一致するかを確かめる（合わなければ 403 `FORBIDDEN`）。本体の無い POST・DELETE にも同じ決まりを適用する（Web のクライアントは、本文が無くても `application/json` を付ける）。`multipart/form-data` は `PUT /api/v1/me/avatar`（U3）だけに許す。JSON の1MB は `Content-Length` と実際に読んだ長さの両方で確かめる（`/api/auth/*` は入口のプラグインが確かめる。ADR-029）。Cookie は SameSite=Lax |
| CORS | 使わない（Web と API は同じオリジン。ADR-004）。CORS のヘッダーを返さないので、他のオリジン（Cloud Run の `*.run.app` の URL を含む）からのブラウザのリクエストは届かない。local は Vite の転送で同じオリジンにする |
| レート制限 | 仕組みは ADR-029（Better Auth と入口のプラグインの2段）。秘密を受け取る認証のパス（Better Auth の6パスと U5。5.4）は、IP ごとに1つの枠で1分10回（DB に記録）。DB の死活確認（Z2）は IP ごとに1分10回。アプリの API は、次の上限を同じ仕組みで持つ。ユーザーごと: 招待の送信・再送（W4・W5・AD9）1時間20回（Resend の1日100通を守る。数えるのはメールを送った要求で、409・410 で断ったものと、Resend に届かなかったもの（503）は数えない。招待の lock の中で確かめた後に、同じトランザクションで数える）、PDF の作成 1時間30回、AI 書き出し・取り込み 1時間60回（数えるのは X1 と X3 の合計。X2 は既存の内容を読むだけなので数えない。X1 は 404・422 で断ったものを、X3 は反映しなかったもの（409・422 で断ったもの）を数えない。X3 は反映のトランザクションの中で数える）、アカウントの削除のパスワード確認（U7）10分5回。超えたら 429 `RATE_LIMITED`。入口のプラグインも Better Auth と同じ数え方をする。許したリクエストのたびに枠をそこから時間の幅だけ延ばし、許したリクエストの無いまま時間の幅が過ぎたら数え直す。こうすると、どの時間の幅の中でも上限を超えて通さない（最初のリクエストで枠を決めると、枠の境目で上限の倍近くを通してしまう）。`retryAfterSeconds` には、最後に許したリクエストから時間の幅が過ぎるまでの秒数を切り上げて入れる。IP ごとの上限は、Better Auth の既定と同じく、IPv6 のアドレスを先頭の /64 にまとめ、IPv4 射影アドレス（`::ffff:` で始まる）を IPv4 のアドレスとして数える（回線にはふつう /64 が割り当てられるので、その中でアドレスを変えても数え直しにならない）。時間の幅を過ぎた `app:` の行は、入口のプラグインが Cloud Run のインスタンスごと・上限ごとに、時間の幅に1回消す（残っていても無い行と同じに数えるので、結果は変わらない）。Better Auth の行（`app:` で始まらない）は、Better Auth の回数の保存先（5.4「回数制限」）が、インスタンスごとに Better Auth の最も長い時間の幅に1回、その幅を過ぎた行だけを消す。どちらもその上限か Better Auth のリクエストが来たときにだけ消すので、来ないまま残った行は、最後のリクエストから1日（`RATE_LIMIT_STALE_AFTER_MS`）を過ぎたら `db-cleanup.yml` が毎日1回消す（ADR-032）。どの時間の幅もこの1日より短くする（API は短くない時間の幅を数えずにエラーにする） |
| 呼び出し元の IP | 入口のプラグインが、リクエストごとに1回だけ決める: `X-Forwarded-For` の右端の値。無ければ接続元のアドレス。決めた値は、回数制限（ADR-029）・Better Auth（`X-Moonx-Client-Ip` に付け直して読ませる。クライアントが同じ名前のヘッダーを送っても上書きする。決まらないときはヘッダーを消す。決まらないのは接続の無い呼び出し（テストの `app.handle`）だけ）・アクセスログの `clientIp`（8.3）・セッションの IP のすべてが使う。セッションの IP は、Better Auth が回数制限のキーと同じ形で持つ（IPv6 は先頭の /64 にまとめ、残りを 0 にする）。左側の値はクライアントが自由に書けるので使わない。Google は公式の説明（Cloud Run functions のリクエストのヘッダー）で「`X-Forwarded-For` は経路の IP の一覧で、最初の値はふつうクライアント」とだけ書き、クライアントが送った値に Cloud Run が足すのかは書いていない。右端の値は、Cloud Run が足す場合も置き換える場合も、Cloud Run が見た接続元になる。インフラを作るステップで、staging に偽の `X-Forwarded-For` を付けたリクエストを送り、ログの `clientIp` が偽の値でないことを確かめてから使う（04_deployment-procedure.md）。local と e2e は前段が無く、Vite の転送も値を足さない（`xfwd` を付けない）ので、送った `X-Forwarded-For` の右端の値がそのまま使われる。e2e はテストごとに値を変えて送り、別の IP として数えさせる（03_dev-setup.md） |
| セッション | HttpOnly・Secure・SameSite=Lax の Cookie。パスワードの再設定・変更、停止、アカウントの削除でセッションを消す。期限の切れたセッションは毎日1回まとめて消す（ADR-032）。ログアウトしたら、まだ保存できていない値（ADR-021）も捨てる |
| アップロード | プロフィール写真だけ。種類はファイルの中身で確かめ（拡張子を信じない）、形式と大きさは design-spec 6.0.8。sharp で 512×512 の WebP に変換し、位置情報などのメタデータを落とす |
| セキュリティヘッダー | API が、静的ファイルを含むすべての応答に付ける（ADR-004）: `Content-Security-Policy`（`default-src 'self'; script-src 'self'; img-src 'self' data: https://storage.googleapis.com; connect-src 'self' {WEB_SENTRY_DSN のオリジン}; style-src 'self' 'unsafe-inline'; font-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'`。`connect-src` の2つ目は Web の Sentry がイベントを送る先で、SDK は DSN のオリジンの `/api/<プロジェクト ID>/envelope/` に送る。`WEB_SENTRY_DSN` が空なら書かず、`'self'` だけにする。Sentry は組織の DSN のホストを地域ごとに分けて発行する（`o<number>.ingest.us.sentry.io`・`o<number>.ingest.de.sentry.io`）。CSP の `*.` はその後ろの文字列で終わるホストだけに合うので、`https://*.ingest.sentry.io` はこれらに合わない。`WEB_SENTRY_DSN` が http か https の URL でないとき、ホストに英数字・ハイフン・ドット以外の文字があるときは、ヘッダーの区切りを壊さないよう API は起動しない（2章「環境変数」））、`X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`Permissions-Policy: camera=(), geolocation=(), microphone=(), payment=(), usb=()`（アプリが使わない機能を止める。写真はファイルの選択で受け取るので、カメラの API は使わない）、`Strict-Transport-Security: max-age=31536000; includeSubDomains`（staging・production だけ。local は HTTP なので付けない）。環境ごとの値は meta 要素で渡し、インラインのスクリプトを使わない（ADR-004） |
| 個人情報 | 持つもの: メール・表示名・写真・タイムゾーン・表示モード・最後に開いたワークスペース・登録日と最終利用日・セッションの IP と User-Agent（セッションの行は、ログアウト・パスワードの変更と設定（ほかの端末の分）・再設定（すべて）・停止・アカウントの削除で消える。期限が切れたまま使われなかった行は、毎日1回まとめて消す（ADR-032）。期限は最後に期限を延ばした時から30日で、使ったときに前に延ばしてから1日以上たっていれば延びるので、最後に使ってから29〜30日で切れる。5.4「セッション」）・回数制限の行（`rate_limits`。キーに IP かユーザーの id を含み、回数と最後のリクエストの時刻を持つ。時間の幅を過ぎた行は、同じ上限のリクエスト（Better Auth の行は Better Auth が数えるリクエスト）が来たときに API が消し、最後のリクエストから1日を過ぎた行は毎日1回まとめて消す（ADR-032）。7.2「レート制限」）・アクセスログの呼び出し元の IP（Cloud Logging。保持は30日。11章）・自己分析の回答（収入の希望額など、本人にとって機微な内容）・事業のアイデアと数字。通信は TLS、保存時の暗号化は Neon と Google Cloud の標準に任せ、列ごとの暗号化はしない（Google のログインのトークンは持たない。5.4「Google」。運営者も、ワークスペースに所属していなければアプリから中身を見られない。自分あての招待で所属できることは 7.1「運営者」。DB に入れるのは開発者1〜2人に限り、Google Cloud のアカウントは2段階認証を有効にする（Google が 2026-11-02 から求めていて、有効でないとコンソールに入れない）。Neon・Vercel（DNS）・GitHub（DB の接続文字列を持つ環境のシークレットと、それを使うワークフローを動かせる）のアカウントは、できるだけ2段階認証を有効にする。必須にはしない（2026-12-15 のユーザーの決定））。ログと Sentry には本文・回答・メールを出さない（`userId` だけ。Sentry は、利用者の情報・Cookie・ヘッダー・本文・クエリ・DB の値・スタックの変数をすべて集めない設定にする（設定の名前は使う版のドキュメントに合わせる）。さらにブレッドクラム（画面遷移の URL を記録する）はすべて捨て、イベントのリクエストのヘッダー・Cookie・クエリ文字列は消す。イベントに載る URL は、クエリ・フラグメント・招待のトークン（`/invite/<token>` のパス）を持たない）。Cloud Run が書くリクエストのログ（URL をクエリ文字列ごと、User-Agent・Referer・IP と一緒に書くので、検索と絞り込みの語（運営者が探したメールを含む）と、招待とパスワードの再設定のトークンが入る）は保存しない（11章）。Cloud Run が受けたリクエストの一部から自動で作るトレース（Cloud Trace）も、URL のパスにトークンが入りうるので残さない（Cloud Trace の API を止める。アプリはトレースを使わない。03_dev-setup.md 5.4 B）。アカウントの削除は U7。バックアップは30日で消える（ADR-028）ので、削除した情報は30日以内にバックアップからも消える。DB を過去の時点に戻したとき（Neon の復元・バックアップからの復元・過去のブランチから行を戻す）は、その時点より後の削除を `make account-redelete`（2章）で当て直す（05_operation-runbook.md 5章）。戻すときに残す、戻す前の状態のブランチ（戻した時点より後に書かれた行を取り出すため）は、確かめた後すぐには消さず、戻した日から30日で消す（2026-11-28 のユーザーの決定。バックアップと同じ30日。05_operation-runbook.md 5章・6.1）。2026-12-15 の staging の練習で残ったブランチ（staging がその子になって消せない）は例外で、中の DB を消して残す（05_operation-runbook.md 5章）。ログインの Cookie（5.4「セッション」と、Google のログインの間だけの短い Cookie）のほかに端末に置くのは、アプリのファイル（Service Worker のキャッシュ。ADR-031）、2つの表示の選択（iPhone のホーム画面の案内を閉じたか（design-spec 6.0.6）と 11 の Focus（design-spec 4.1 C）。localStorage）、タブを閉じるまでの各画面のスクロールの位置（TanStack Router のスクロールの復元。sessionStorage）だけで、利用者のデータは置かない |
| 依存の脆弱性 | GitHub の Dependabot のアラートを有効にする。Better Auth・Elysia・Drizzle のセキュリティ修正は速やかに取り込む（05_operation-runbook.md） |

### 7.3 パフォーマンス

想定の規模: 初期は BCDX の数人、ワークスペース数個、アイデア数十件、変更履歴は数万行まで。過剰な仕組みは入れない（ADR-011）。

| 対象 | 目標 | 守る設計 |
|---|---|---|
| 項目の保存（V3・V14・V16 など） | p95 300ms 以内（コールドスタートを除く） | 1項目＋変更履歴の1トランザクション。クライアントは表示を先に変え（楽観的更新）、design-spec 6.0.2 の保存のタイミングで送る |
| ハブの画面（V1・P2・D1） | p95 800ms 以内 | 検証1件分のデータを決まった数のクエリでまとめて読み（N+1 をしない）、`packages/domain` でメモリ上で計算する。アイデアの一覧は検証ごとのデータを `IN (...)` でまとめて読む。一覧はページに分ける（I1 は50件） |
| 0台からの最初の応答 | 5秒以内（Cloud Run の起動＋Neon の起動） | Bun で起動を速くし、Cloud Run の起動時の CPU ブーストを有効にする。死活確認（Z1）は DB に触れない。2026-12-15 の staging の実測は約5.5秒で、目標を超えた（Cloud Run がインスタンスを立てて動かすまでが4.3秒（Cloud Run のログの Starting new instance から STARTUP probe の成功まで。そのうち API の起動は約1.3秒で、残りはイメージ（614MB）の取得とインスタンスの用意）、休止した Neon の起動が約1.2秒）。手を打たない（2026-12-15 のユーザーの決定） |
| Web の最初の表示 | 4G のミドルクラスのスマホで LCP 2.5秒以内（Cloud Run が0台のときは、上の「0台からの最初の応答」の分を足す） | ランディングはプリレンダー。アプリはルートごとにコードを分割する: 画面のルートのファイル（親のルートを除く）が `component` の外で読むのは、その画面の骨組み（design-spec 6.0.6。`screens/` の `*Skeleton.tsx`）と、検索パラメータの検査に使う軽いモジュールだけにする。画面のモジュール（`screens/` の `*Skeleton.tsx` 以外）を読むのはルートのファイルだけにする（画面どうしで共有するものは `components/`・`lib/` に置く）。ルートのファイル以外が画面のモジュールを読んだとき、画面のモジュールが入口のチャンクかそれが静的に読むチャンクに入ったときは、`build-web` が失敗する。殻の画面（`_shell.html`）が先に読むのは、入口のチャンクと、それが静的に読むチャンクと CSS だけにし、ルートのチャンクは開いたルートの分をそのときに読む（殻の画面は `/login` で作るので、`build-web` がそのルートの分を外す）。入口で読むままにするもの: Sentry（最初の描画の失敗も送るため、描画の前に始める。11章「Web のエラー」）、i18n のカタログ（9章「カタログ」）、CSS（1つのファイルで、JS より先に届く。Brotli で圧縮した大きさの約半分は日本語の書体の字の範囲ごとの `@font-face` で、ADR-018 の読み込み方に要る。部品の CSS と JS を部品ごとに分けても、殻の画面が読む骨組み・枠・状態の表示の部品で大半が残り、ファイルの数が増えて手元の見積もりは遅くなった。手元の見積もりはリクエストごとに遅延がかかり HTTP/1.1 で返すので、ファイルの数が増えると本物の回線より遅く出る）。テキストのファイルは圧縮して返し、静的アセットはハッシュ付きのファイル名で長期キャッシュする（ADR-004）。2回目からは Service Worker のキャッシュから画面の外側を出す（ADR-031）。手元の見積もりは `make first-paint`（10章）。2026-12-15 に staging の 5 ダッシュボードを、ログインして初めて開いたときで測った（手元の Chromium、スマホの画面と4分の1の CPU、手元の回線。4G の回線では測れていない）。LCP の中央値は、5回ずつと3回ずつの2組で、Service Worker ありが 2.19秒・2.36秒、なしが 2.06秒・2.02秒（ありの各回には 2.65秒・3.46秒もあった）。Service Worker の事前のキャッシュ（80〜90ファイル）は `/api/v1/` の読み込みと同時に始まって重なり、`/api/v1/` の読み終わりが約0.3秒遅れた。登録は遅らせない（2026-12-15 のユーザーの決定）。4G の回線では測っていない（WebPageTest のような外部の測定サービスのアカウントと、ログインの Cookie をそのサービスに渡す準備が要るため、手元でできる範囲の測定にした。同じ日のユーザーの決定） |
| PDF の作成（P13） | 5秒以内（14枚） | react-pdf をサーバーで実行。フォントは起動時に読み込んでおく |
| DB の接続 | Neon のプールの上限を超えない | postgres.js のプールはインスタンスごとに最大5。Cloud Run は最大3台なので最大15接続 |
| クライアントのデータ | 画面の移動を速くする | TanStack Query。一覧（5・6・7・8・12 の一覧、13 のアーカイブ済みのプラン、26・28）は `staleTime` 30秒（読んでから30秒のうちは、画面に戻ってもウィンドウに戻っても取り直さない）。このページから API への GET 以外のリクエストが通ったら（保存を含む）、読んでいる途中の一覧の読み込みを捨て、すべての一覧を古いものにし、画面にある一覧はすぐ取り直す（自分の変更は次に見る一覧に出る）。ほかの人の変更は、自分の変更の後か、読んでから30秒を過ぎて画面かウィンドウに戻ったときに出る。編集中の画面（9 のメンバーと招待、14・15・16・17・22 のような、並べたものをその場で直す画面を含む）は保存の応答で該当のキャッシュだけを更新する。通知の未読数は60秒ごと |

インデックスは 6.3 のスキーマに書いたもの。遅いクエリが見つかったら、Cloud Logging の `latencyMs` とクエリの実行計画で確かめてから足す。

---

## 8. エラーハンドリング

### 8.1 APIエラーレスポンス

すべてのエラーを同じ形で返す。Better Auth の `/api/auth/*` は Better Auth の形（`{ code, message }`）のまま返し、クライアントが 5.4 の表で対応させる。このパスで入口のプラグイン（ADR-029）が拒否する 429 `RATE_LIMITED` と 413 `PAYLOAD_TOO_LARGE` も `{ code, message }` で返し、429 には Better Auth と同じ `X-Retry-After`（秒）を付ける。

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "amount must be greater than or equal to 0",
    "requestId": "8f14e45f-ea9e-4c5b-9a1f-2c7e1d5a3b6c",
    "details": [{ "path": "amount", "code": "too_small", "message": "Must be 0 or more" }]
  }
}
```

- `code`: 機械が読むコード（下の表）。クライアントはこのコードで画面の文言を決める（`message` を画面に出さない）。
- `message`: 開発者向けの英語の説明（ログと同じ）。
- `requestId`: 8.3。
- エラーごとの追加の項目: `current`（`CONFLICT`）、`conflicts`（`CONFLICT_MULTI`。要素は、X3 の v2 の本体では `{ target, current }`、v1 の本体では `{ questionKey, current }`。5.10）、`latest`（`DECISION_CHANGED`）、`invitedEmail`（`INVITATION_EMAIL_MISMATCH`）、`emptyCount`（`HAS_EMPTY_QUESTIONS`）、`workspaces`（アカウントの削除の `LAST_OWNER`）、`retryAfterSeconds`（`RATE_LIMITED`）、`invitationId`（`INVITATION_PENDING`）。`details` は `OUT_OF_RANGE` にも付く（`VALIDATION_FAILED` と同じ形）。

| HTTP | コード | 使う場面 |
|---|---|---|
| 400 | `BAD_REQUEST` | JSON として読めない、`Content-Type` が違う |
| 401 | `UNAUTHENTICATED` | 未ログイン、セッション切れ、停止・削除されたユーザー |
| 403 | `FORBIDDEN` | ロールが足りない（例: Viewer の編集）、Origin が合わない |
| 403 | `NO_ACCESS` | そのワークスペースに所属していない |
| 403 | `INVITATION_EMAIL_MISMATCH`・`INVALID_PASSWORD`・`REAUTH_REQUIRED`・`NOT_SHARED` | 5章の各 API |
| 403 | `INVITATION_REQUIRED`・`ACCOUNT_SUSPENDED` | Better Auth のフックで拒否したとき（Google の招待の無い新規登録、停止・削除したユーザーのログイン。Better Auth の形 `{ code, message }` で返る。5.4） |
| 404 | `NOT_FOUND` | 資源が無い |
| 409 | `CONFLICT`・`CONFLICT_MULTI` | 同時編集の衝突（ADR-019）。この2つは衝突だけに使う |
| 409 | `ALREADY_REVERTED`・`UNDO_BLOCKED`・`BUSY` | 元に戻す操作（H3）を受け付けない: すでに戻した操作、作成の取り消しの条件を満たさない、対象を別の書き込みが持っている（5.11。文言は design-spec 6.0.5） |
| 409 | `TEMPLATE_NOT_PUBLISHED` | 公開済みのテンプレートの版が無い（運営者がまだ取り込んでいない。I1 POST・S1 GET・P1 POST。AD10） |
| 409 | `ARCHIVED` | アーカイブしたものを変えようとした |
| 409 | `LAST_OWNER`・`CANNOT_LEAVE_PERSONAL`・`PERSONAL_OWNER`・`ALREADY_MEMBER`・`INVITATION_PENDING`・`INVITATION_ALREADY_ACCEPTED`・`EMAIL_TAKEN`・`PASSWORD_ALREADY_SET`・`DECISION_CHANGED`・`DECISION_NOT_PROCEED`・`NAME_TAKEN`・`HAS_EMPTY_QUESTIONS`・`ALREADY_LATEST`・`DRAFT_EXISTS`・`PUBLISHED_READ_ONLY` | 状態がその操作を許さない（5章） |
| 410 | `INVITATION_INVALID` | 招待のトークンが無い・取り消し・期限切れ（U5 では受諾済みも） |
| 413 | `PAYLOAD_TOO_LARGE` | 本体が大きすぎる（JSON は1MB、写真は design-spec 6.0.8 の上限。`Content-Length` が無い分割転送でも読んだ量で数える） |
| 422 | `VALIDATION_FAILED` | 入力の検査に失敗（`details` に項目ごとの `path`・Zod の `code`・`message`。入力の値そのものは返さない） |
| 422 | `FACT_REQUIRES_EVIDENCE`・`CONFIDENCE_REQUIRED`・`INVALID_CHOICE`・`QUESTION_NOT_FOUND`・`PERCENT_ONLY_FOR_VARIABLE`・`OUT_OF_RANGE`・`NOT_EDITABLE`・`INVALID_ASSIGNEE`・`INVALID_STATUS`・`MUST_BE_DONE_TO_SHARE`・`NOT_SHAREABLE`・`EMPTY_SCOPE`・`NOT_IMPORTABLE`・`REPLY_DEPTH`・`INVALID_MENTION`・`INVALID_QUESTION_KEY`・`TEMPLATE_INVALID`・`CANNOT_SUSPEND_SELF`・`CONFIRMATION_MISMATCH` | 業務の決まりに合わない（5章） |
| 429 | `RATE_LIMITED` | 7.2 のレート制限 |
| 500 | `INTERNAL` | 想定外のエラー（詳細は返さない） |
| 502 / 503 / 504 | `UPSTREAM_UNAVAILABLE` | API が必要な依存先に届かないとき（Z2 の DB、招待のメールの送信、プロフィール写真の保存）に API が 503 で返す。Cloud Run の前段が返す 502・503・504（本体がこの形でないもの。起動の失敗・タイムアウトなど）は、クライアントが `UPSTREAM_UNAVAILABLE` として扱う |

コードの一覧は `packages/schemas/src/errors.ts` に型として置き、API とクライアントが共有する。Better Auth のフックで拒否するとき（`INVITATION_REQUIRED`・`ACCOUNT_SUSPENDED`）は、Better Auth のエラーの `code` に同じ名前を入れる。

### 8.2 フロントエンドでの表示方針

文言と置き場所は design-spec 6.0.6 と各画面の「状態」が正。ここはエラーの種類から表示の方法への対応だけを決める。

| エラー種別 | 表示方法（文言は design-spec の該当の状態） |
|---|---|
| バリデーションエラー（422 `VALIDATION_FAILED` など） | 入力欄の下に理由を出し、保存しない（design-spec 6.0.6「入力値が範囲外」）。クライアントの Zod の検査で送る前に止めるのが基本で、API の 422 は最後の守り |
| 業務の決まり（409・422 の個別のコード） | コードごとに design-spec の各画面の「状態」の文言を出す。対応はカタログのキー `errors:<CODE>`（9章）。`TEMPLATE_NOT_PUBLISHED` は design-spec 6.0.6 の文言を出す。画面が送る前に防いでいて、ふつうは返らないコードが返ったら、想定外のエラー（下）として出す |
| 同時編集の衝突（409 `CONFLICT` / `CONFLICT_MULTI`） | design-spec 6.0.2 の確認 |
| 通信・サーバーエラー（ネットワーク断・5xx・`UPSTREAM_UNAVAILABLE`） | 保存: design-spec 6.0.2 の保存エラー（ページを開いている間、まだ保存できていない値を自動で再送する。オフラインなら入力を止める。ADR-021）。読み込み: design-spec 6.0.6「読み込みエラー」（ブロックごと）。何かを保存するフォーム・モーダル・パネル・トーストの送信: design-spec 6.0.6 の決まりと各画面の文と Retry（保存しない送信は下の「一時的な失敗」）。500 `INTERNAL` など `UPSTREAM_UNAVAILABLE` でない 5xx は、自動保存だけがこの行で、読み込みと送信では下の「想定外のエラー」の行にする（下の「一時的な失敗」） |
| 認証エラー（401） | まだ保存できていない値があれば、design-spec M9 を開く。M9 は今のアカウントのメールで Better Auth のメールのログインを呼び、成功したらキャッシュを残したまま保存できていない値を送る（ADR-021）。値が無いとき、M9 から 2 へ移るとき、Google でログインするときは、クライアントのクエリのキャッシュと保存できていない値をすべて捨ててから `/login?next=<今のパス>` へ移る（アカウントの停止で移るときは `&error=ACCOUNT_SUSPENDED` を付ける）（design-spec 5章「認証」。ログイン・新規登録・パスワードの再設定でも同じく捨てる。次に入るのが別の人でも、前の人のデータが残らない） |
| 認可エラー（403 `FORBIDDEN` / `NO_ACCESS`） | design-spec 6.0.6「権限がない」。編集の途中で権限が変わったときは、読み取りの表示に切り替える |
| 見つからない（404） | design-spec 6.0.6「見つからない」 |
| アーカイブ（409 `ARCHIVED`） | design-spec 6.1「アーカイブ済み」の表示に切り替える |
| 回数制限（429） | design-spec 6.0.6「回数の上限」。待ち時間は応答の `retryAfterSeconds`（Better Auth のパスは `X-Retry-After`）から `packages/i18n` の書式で出す（上限の時間の幅は 7.2 で操作ごとに違うため）。どちらも無い 429 は、待ち時間の無い文言を出す |
| モーダル・パネルの中の失敗（描画エラー、想定外のエラー） | 枠・ナビ・背後の画面は残し、モーダルやパネルの代わりに小さなダイアログ「Something went wrong」を出す。`Ref`（下の行と同じ番号）、Retry（描画をやり直す）、Close（閉じる）を持つ（design-spec 6.0.6）。モーダルとパネルのそれぞれにエラーの境界を置き、開くものが変わったら境界も作り直す |
| 想定外のエラー（500 など） | design-spec 6.0.6「想定外のエラー」。`Ref` には `requestId` の先頭8文字を出す。API の答えが無い Web 自身の失敗（画面の描画の失敗など）は `requestId` が無いので、Sentry のイベント ID の先頭8文字を出す。画面のブロックごとにエラーの境界（Error Boundary）を置き、1つの失敗で全体を壊さない。Sentry に送る（API の 4xx は Web が `requestId` をタグにして送り、5xx は API が送るので Web は送らない。8.3・11章） |

**一時的な失敗:** 応答の無い通信の失敗と `UPSTREAM_UNAVAILABLE`（Cloud Run の前段の 502・503・504 を含む）を「一時的な失敗」と呼ぶ。読み込みはこれだけを自動で読み直し、何かを保存する送信（フォーム・モーダル・パネル・トースト）はこれを design-spec 6.0.6 の一時的な失敗の文と Retry で出す（Web の `isTransient`）。保存しない送信（2 のログイン・新規登録・パスワードの再設定の依頼と設定・Continue with Google の開始、4 の Log in again）の文は design-spec 6.16 の 2・4 が持つ。500 `INTERNAL` と、ほかの `UPSTREAM_UNAVAILABLE` でない 5xx は、送り方で行を分ける:

- 自動保存: 一時的な失敗と同じく自動で再送する（ADR-021。回数の上限（429）も待ち時間の後に再送する）。項目の横とヘッダーに「Couldn't save」と Retry を出す
- 読み込み: 想定外のエラー（`Ref` と Retry）。自動では読み直さない
- フォーム・モーダル・パネル・トーストの送信: 想定外のエラー（`Ref` と Retry。モーダル・パネルの中では小さなダイアログ）。自動では送り直さない

401 はどの送り方でも文言を出さない（上の「認証エラー」の行のとおり M9 かログインの画面へ移る）。

**`errors:` に文言を持たないコード:** 8.1 のコードは、次の3つの組を除いて、すべてカタログの `errors:<CODE>` に文言を持つ（design-spec が画面ごとに違う文を持つコードは、i18next の context で `errors:<CODE>_<context>` に分ける）。`packages/i18n` のテストが `packages/schemas` の `errorCodeSchema` とこの3つの組を突き合わせる。

- 表のほかの行で出すコード: `VALIDATION_FAILED`・`OUT_OF_RANGE`（バリデーションエラー。文言は 9章の `errors:input.<…>`）、`CONFLICT`・`CONFLICT_MULTI`（同時編集の衝突）、`UNAUTHENTICATED`（認証エラー）、`FORBIDDEN`・`NO_ACCESS`・`NOT_SHARED`（認可エラー。`NOT_SHARED` は design-spec 6.11 のとおり「権限がない」）、`NOT_FOUND`（見つからない）、`ARCHIVED`（アーカイブ）、`BAD_REQUEST`・`INTERNAL`・`UPSTREAM_UNAVAILABLE`（通信・サーバーエラーと想定外のエラー）。その行の文言を出すので、`errors:` には置かなくてよい。design-spec が画面に別の文を持たせるときだけ、その文を context で置く
- 文言を出さずに画面を変えるコード: `EMAIL_TAKEN`（2 の新規登録がログインへ移る）・`PASSWORD_ALREADY_SET`（4 が Change password の形に変わる）。design-spec 6.16 のとおり文言を持たないので、`errors:` にも置かない
- 画面が送る前に防いでいて、ふつうは返らないので想定外のエラーとして出すコード: `CANNOT_LEAVE_PERSONAL`（自分の個人用ワークスペースには Leave を出さない）・`FACT_REQUIRES_EVIDENCE`（Fact は M2 で根拠を付けて選ぶ）・`CONFIDENCE_REQUIRED`（確信度を選ぶまで Assumption を送らない）・`INVALID_CHOICE`・`INVALID_STATUS`・`INVALID_ASSIGNEE`・`PERCENT_ONLY_FOR_VARIABLE`（画面が出す選択肢・状態・担当・行の種類から選ぶ）・`NOT_EDITABLE`（編集できない項目に入力欄を出さない）・`REPLY_DEPTH`（Reply はスレッドの最初のコメントの下だけ）・`INVALID_QUESTION_KEY`（27 の設問 ID は入力の規則で確かめる）。`errors:` に置かない

### 8.3 ログとの対応

- **リクエスト ID**: API の入口のプラグインがリクエストごとに UUID を作る（クライアントが送った `X-Request-Id` は使わない。ログに偽の値を入れさせないため）。全ログ行・エラーの応答・Sentry のタグに同じ値を入れ、応答のヘッダー `X-Request-Id` にも返す。
- **アクセスログ**: 1リクエストに1行（`message: "request"`）。項目は ADR-023 のとおりで、`clientIp` は入口のプラグインが決めた呼び出し元の IP（7.2「呼び出し元の IP」）、`client` は 5.1「クライアントの種類」の値。
- **レベル**: 4xx は `info`、5xx は `error`。ただし同じ IP からの 401・403 が1分に10回を超えたら、その後の 401・403 のアクセスログの行は `warn` にする（その応答を含めて直近の1分の数で決める。IP は 7.2「レート制限」と同じくまとめる。Cloud Run のインスタンスごとに数える。ログの水準を決めるだけなので、インスタンス間で数は合わせない）。5xx は、アクセスログの行（`message: "request"`）とは別に、`message: "request failed"` の行を `requestId`・`errorCode`・`errorName`・`errorMessage`・`stack` 付きで書く。DB のエラーは `pgCode` と `constraint` だけを出し、SQL とパラメーターは出さない（利用者の入力が入るため）。Sentry に送るのは 5xx とクライアントの想定外のエラーだけ。Better Auth が自分で 5xx を返したとき（Better Auth の 5xx の `APIError`）も、入口のプラグインが `INTERNAL` として同じく扱い、その `APIError` を原因として失敗のログと Sentry に入れる。Better Auth の中で投げられた、Better Auth の応答でないエラーも同じく 500 `INTERNAL` になる。Better Auth が転送の応答に変えて返す失敗（Google の新規登録の後の処理の失敗は `/login?error=unable_to_create_user` への転送になる）は 5xx でないので Sentry に送らず、下の「Better Auth のログ」の行に `error` で残る。
- **Better Auth のログ**: Better Auth の `logger` を API のロガーに通し、1行1つの JSON で `requestId` を付け、`message` を `better-auth: ` で始める。引数のエラーは `request failed` の行と同じ項目だけを出し、ほかの引数は出さない（利用者の値やメールが入りうるため）。
- **探し方**: 利用者の画面の `Ref` → Cloud Logging で `jsonPayload.requestId` を検索 → 同じ ID の Sentry のイベント。API の答えが無い Web 自身の失敗（描画の失敗など）の `Ref` は `moonx-web` の Sentry のイベント ID の先頭で（8.2「想定外のエラー」）、Cloud Logging には無いので、Sentry の `moonx-web` で探す。手順は 05_operation-runbook.md。

---

## 9. i18n（国際化）

**決定: UI は英語のみで始める。ただし多言語化できる作りにする**（design-spec 1.2）。回答の言語は自由で、アプリは翻訳しない。

| 項目 | 決定 |
|---|---|
| ライブラリ | i18next ＋ react-i18next（Web）。API も同じカタログを使う（通知の文・PDF の見出し・AI 書き出しの見出し・メール）。Web の画面と `packages/ui-web` の部品は文言を `useTranslation` で引き、アプリのルートが `I18nextProvider` で `packages/i18n` の共有のインスタンスを渡す（言語が変わると描き直す）。書式関数は同じインスタンスを直接使う |
| カタログ | `packages/i18n/locales/en/*.json`。ファイル名がネームスペースで、画面と部品のまとまりごとに分ける（例: `validation`・`errors`・`mail`）。キーは画面と部品ごと（例: `validation:home.nextSteps.add_evidence`）。どの画面でも同じ、列挙の値（5.2）の表示名は `common` に置き、キーは `<まとまり>.<値>`（例: `common:stage.launch_prep`・`common:checkState.not_started`・`common:decision.proceed`）。キーの語は camelCase にし、API の値（列挙の値・`error.code`・セクションのキー）はそのまま使う（例: `common:check.competitorsRange`・`errors:VALIDATION_FAILED`）。複数形は i18next の複数形の規則。UI の文言はすべてカタログに置き、コードに直接書かない（JSX の中の生の文字列は lint で見つける）。Web も、すべてのネームスペースを入れた共有のインスタンスを同期で使い、画面ごとに後から読まない（書式関数と、ルートの `head` のような描画の外の `i18n.t()` が、待たずに引けるように） |
| エラーの文言 | API の `error.code`（8.1）からカタログのキー `errors:<CODE>` を引く（文言を持たないコードは 8.2「`errors:` に文言を持たないコード」） |
| 入力の検査の文言 | クライアントの Zod の検査（8.2）の issue の `code` から選ぶ。`too_small`・`too_big` は `origin`（文字数か数か）と `minimum`・`maximum`、`invalid_format` は `format`（`email`・`url`・`date`・`datetime`、テンプレートのファイルの `question_key`・`copy_source` など）、`invalid_type` は `expected`（`int` は整数でない数。ほかは型の違い）、`invalid_value` は選択肢に無い値、`packages/schemas` の自前の検査（`custom`）は `params.rule`（`InputRule` の型: `required`・`decimals`・`positive`・`nul_character`・`number_format`・`currency`・`time_zone`・`lone_surrogate`・`unique`（テンプレートのファイルで、キーや選択肢が重なる））を見て、カタログの文言を出す（キーは `errors:input.<…>`）。26 のファイルの取り込み（AD10）は、`path` が `kind` の issue を「テンプレートの種類が違う」、それ以外の issue を「書式が読めない」としてまとめ、`path` で場所を添える（design-spec 6.17）。issue の `message` は開発者向けで、画面に出さない |
| 書式 | 書式と端数の規則の正は design-spec 1.2（ロケールと日付）と 6.4（端数・下限と上限の記号）。`packages/i18n` の書式関数（`formatMoney(amount, currency)`・`formatInputMoney()`（打った金額。丸めない）・`formatUnits()`・`formatInteger()`（件数。千の位で区切る。カタログの文言に入れる件数は `{{count, integer}}` と書き、`createI18n` が足す同じ書式の `integer` を通す）・`formatCount()`（バッジの件数。99 を超えたら「99+」）・`formatMonths()`・`formatPercent()`（計算した率）・`formatInputPercent()`・`formatInputNumber()`（入力どおりに出す値）・`formatNumberText()`（NumberField に打った文字列の桁区切りを付け直す。小数の桁は打ったまま）・`formatNumberAffixes()`（NumberField が数字の横に出す通貨記号・%）・`formatDate()`・`formatTime()`・`formatIsoDate()`・`formatIsoDateTime()`（AI 書き出しの時刻。タイムゾーンのオフセット付き）・`formatRelativeTime()`・`formatOverdue()`（期限切れの日数）・`formatWaitTime()`（回数制限の待ち時間）・`formatCheckName()`（確認項目の名前。競合の基準値の幅を付ける）・`formatProgress()`（ProgressCircle・ProgressBar の読み上げ。整数の %）・`formatCalendarMonth()`・`formatWeekdayInitial()`・`formatDayOfMonth()`（DatePicker のカレンダーの見出し・曜日・日）・`formatCurrencyOption()`（通貨の Picker の選択肢。「PHP · Philippine Peso」）・`formatList()`（名前を「, 」でつなぐ一覧。5 の不足の確認項目）に集め、画面・PDF・AI 書き出しのすべてがこれを使う。部品の中で React Aria が書式を作る所も、部品から渡せるものはこれを渡す。例外は DatePicker の入力欄（design-spec 1.2）と、React Aria が作り部品から渡す口の無い読み上げ（「React Aria の文言」の行）で、React Aria が en-PH の形で出す。相対時刻を使う範囲、年を省く条件、負の金額の形は design-spec 1.2 |
| タイムゾーン | 表示は `users.timezone`（既定は登録時に端末から取ったもの）。DB は UTC。期限は日付だけで持つ |
| 実行環境 | `Intl.NumberFormat` / `Intl.DateTimeFormat` を使う（ブラウザと Bun） |
| 文字の表示 | 日本語・タガログ語・Hiligaynon の混在を表示できるフォント（06_design-tokens.json の代替フォント。PDF にも埋め込む。ADR-012） |
| テンプレートの中身 | 設問・EXAMPLE・ガイダンスは1言語（英語）でテンプレートに持ち、UI の多言語化とは別に扱う（design-spec 1.2） |
| 規約のページの本文 | 29 プライバシーポリシーと 30 サポートの本文は、英語の文章を Markdown のファイルで持つ（`apps/web/src/content/privacy.md`・`support.md`。ビルド時に HTML にする）。本文は moonx の運営者を dwnfrc と書き、問い合わせのメールアドレスを載せない（依頼と質問は、招待した人を通して運営者に届ける。どれも 2026-11-05 のユーザーの決定）。本文に書く事実（預かる情報・見える人・委託先と地域・残す期間・削除で消えるもの）は、この文書と design-spec の決まりと同じにし、決まりやコードが変わったら本文も直す。法的な文章を1つのまとまりで扱うため、カタログに分けて入れない。見出し・ナビ・リンクの文言はカタログに置く（ページの題も。本文の Markdown の見出しは `##` から使い、`#` は書かない）。ビルドのとき（開発サーバーとテストでも）に `apps/web/markdown.ts` が Markdown を design-spec 4.5 の Prose のまとまりに変え、29・30 の HTML に書き出す（ブラウザに Markdown の解析器を送らない）。書けるのは、見出し（`##`・`###`）・段落・箇条書き（項目は1つの段落）・太字・リンク（アプリのパスか `https://`）だけで、ほかの書き方（題の `#`・番号付きの箇条書き・強調・コード・画像・HTML など）はビルドを止める（書いたものを落とさず、書いたとおりに出すため） |
| React Aria の文言 | React Aria が部品の中に持つ英語の文言のうち、部品から上書きできるものは `components` のカタログに置き、`packages/ui-web` の部品が React Aria に渡す（Picker のプレースホルダー「Select an item」、日付の欄のプレースホルダー「mm」「dd」「yyyy」、SearchField の「Clear search」、ComboBox の「Show suggestions」と候補の一覧の名前「Suggestions」、DatePicker の「Calendar」、カレンダーの「Previous」「Next」、TagGroup の「Remove」、Toast の閉じるボタンの「Close」とトーストの領域の名前（「1 notification.」。件数の複数形はカタログ）、Breadcrumbs の一覧の名前「Breadcrumbs」、Tree の枝を開閉するボタンの「Expand」「Collapse」）。上書きできないもの（React Aria の内部で作り、部品から渡す口が無い）は、React Aria の英語（en-US）の文言をそのまま使う（2026-10-16 のユーザーの決定）: Popover とトレイと、閉じられる Dialog（`isDismissable`）と、Panel の引き出しとトレイと、MentionTextArea のトレイの「Dismiss」（読み上げだけのボタン）、日付の欄の名前（month・day・year）と値の読み上げ（月の欄の「9 – September」）と空の欄の「Empty」、選んだ日付の読み上げ（「Selected Date: …」）、カレンダーの日の読み上げ（「Today, …」「… selected」）、カレンダーの名前・読み上げだけの見出し・月を移ったときの知らせ（どれも表示中の月）と、読み上げだけの「Next」のボタン（見える「Previous」「Next」はカタログの文言）、ComboBox の読み上げ（候補の数・フォーカスした候補・「…, selected」）、TagGroup のタグの説明（「Press Delete to remove tag.」）、TableView・ListView・CardView・Tree で選んだときの読み上げ（「… selected.」「… not selected.」と選んだ数）。部品を足すときも同じ基準で分け、上書きできないものをこの一覧に足す |
| 確認用ページ | `packages/ui-web/src/preview/`（`/dev/components`）は開発専用で、英語の文字列を直接持つ。この章の「UI の文言はカタログに置く」の対象外（`scripts/check-screens.ts` は `apps/web/src` だけを見る） |
| 言語を足すとき | `locales/<lang>/` を足し、`users.locale` 列と 4 アカウント設定の言語の選択を足す（今は作らない） |

---

## 10. テスト戦略

| レイヤー | ツール | カバレッジ目標 | 対象 |
|---|---|---|---|
| 計算と判定（`packages/domain`） | Bun test | 行 95% 以上 | 損益分岐・シナリオ・投資回収・ROI（design-spec 8.3 の検算データを期待値どおりに再現する固定のテスト）、下限・上限の伝播、端数、確認項目6つの全状態、Next steps の優先順、F/A/U の状態と内訳、工程、`buildPitchDeck()`・`fitPitchDeck()`・`pitchNumbersBreak()`・`pitchTemplateOverflows()`、AI 書き出しの Markdown / JSON の生成と `parseAiReply()` / `matchBlocks()`。検証とプランの AI 往復（v2）: 書き出し（範囲のキー、隠れた設問の条件、欄ごとの決まり、行の短い ID とその重複・初期行のキー、Name の列を伏せること、指示の文、Options の効き方。書き出しをそのまま貼ると今の値を読み戻して何も変わらないこと）、返信の読み方（Markdown と JSON、`version: 1` の返信、欄、`(empty)`、根拠、% と金額、表の列と行、知らない欄）、振り分け（短い ID と UUID の対応、`NEW_n`、同じ返信の OCEAN による出し分け、範囲の外）、③の数え方（根拠の数え方、新しい調査ログのチェックを外したときと付け直したとき、F/A/U の読み方の境界）と X3 の本体。主要指標の到達できる数の4つ（材料が無いときの理由、回数の小数、顧客数の切り上げ）と主要指標ごとの材料（`METRIC_INPUTS`）。Next steps の `review_numbers` の位置 |
| 入力のスキーマ（`packages/schemas`） | Bun test | 主要なスキーマの境界値 | 範囲（金額・%・営業日数）、文字数、列挙 |
| DB のスキーマとマイグレーション（`packages/db`・`scripts/db-check.ts`） | Bun test ＋ 実際の PostgreSQL（`db-check` は一時的な Git のリポジトリ） | — | 6.3 のコードと `schema.ts` がコメントと整形を除いて同じこと、`make db-generate` が新しいマイグレーションを作らないこと、マイグレーションを当てた DB の列・制約・インデックス・列挙が `schema.ts` から作った一時的なテーブルと PostgreSQL の表記で一致すること、ビューの定義と設定（`security_barrier`）が `schema.ts` から作った一時的なビューと一致すること、`relations()` が外部キーと1対1に対応し、名前が `relations.ts` の先頭に書いた規則に従うこと、テスト用の DB の作り直しが `_test` で終わらない名前とクエリ文字列を拒むこと、`db-check` が2章の失敗の場合をすべて捕まえること |
| API の結合（`apps/api`） | Bun test ＋ 実際の PostgreSQL（CI はサービスコンテナ） | 行と関数がそれぞれ 80% 以上（Bun test が測れるもの。分岐は測れないため、2026-10-12 に分岐 80% から変えた。ユーザーの決定） | 全エンドポイントの正常系、**7.1 の権限マトリクスの表駆動テスト（エンドポイント × ロール → 期待するステータス）**、変更履歴が1件ずつ増えること（同じ人が続けて手で直した変更は1件にまとまり、更新の行はすべての欄が元に戻ると消え、追加の行は空に戻っても残ること。ADR-020）、楽観ロックの衝突、アーカイブ、招待（メール＋パスワード・Google のフック）、アカウントの削除、テンプレートの取り込み（AD10）・移行と戻し、作成の取り消し、バックアップ（`db-backup` と同じ `pg_dump -Fc` で PostgreSQL 17 のテスト用の DB から取れて、`pg_restore` で別の DB に戻せること。名前が UTC の秒までの時刻で、同じ名前を上書きしない（`ifGenerationMatch=0`）こと。03 5.4 E と同じ権限の読み取り専用のロールでも取れて、URL で符号化の要る文字を含むパスワードが pg_dump の引数に出ないこと。URL の形でない接続文字列と、パスワードがほかの所に残る URL（`password` のパラメーター。名前をパーセントエンコードしたものと、エンコードしていない `/` や `@` を含むパスワードも）を断ること。手元と CI に PostgreSQL 17 のクライアントが要る。03・04）、KPI の集計（`make kpi` を、件数の分かるデータを入れた別の DB に流し、件数の表がそのとおりであること。03 5.4 E と同じ権限の読み取り専用のロールでも同じ表が出て、パスワードが psql の引数に出ないこと。URL の形でない接続文字列と、パスワードがほかの所に残る URL（`password` のパラメーター。名前をパーセントエンコードしたものと、エンコードしていない `/` や `@` を含むパスワードも）を断ること。11章）、期限の切れた行の削除（`make db-cleanup` を別の DB に流し、期限の切れたセッションと、最後のリクエストから `RATE_LIMIT_STALE_AFTER_MS` を過ぎた回数制限の行だけが消えて、ほかの行が残ること。03 5.4 K と同じ権限のロールで動き、そのロールがアプリのテーブルとビューを読めず（トークン・IP・User-Agent・回数制限のキーを含む）、2つのビューを通す削除のほかは何も変えられないこと。パスワードが psql の引数に出ないこと。ADR-032）、回数制限（時間の幅が `RATE_LIMIT_STALE_AFTER_MS` より短くない上限と Better Auth の設定・規則を、数えずにエラーにすること。ADR-032）、PDF が作れること（ページ数と文字の抽出）と数字の字送りが等幅であること（ADR-012）、P12 の数字の列の組み方（`figureColumns`）が PDF の数字の列の位置と同じであること（ADR-012）、上限の件数の素材で Pitch Deck のどのスライドも本文の下端で切れないこと（英語の文と日本語の文、1分版と5分版、計算した指標が 6.14 の大きな表示でも計算できない主要指標の理由の文でも。PDF と同じフォントで測る。design-spec 6.14）、6.14 の範囲の金額と計算した指標で数字が折り返さないことと、範囲の外で 6.14 のとおりに折り返し、折り返しただけでは注意を出さないこと、6.14 が本文に収まるとする金額の外で5分版の Economics が本文の下端で切れて注意を出すこと、公開の前の検査（AD6 の `pitch_deck_overflow`）が、§20 に文章の小項目を足した版と小項目のタイトルを長くした版を、英語の文で溢れる場合も日本語の文だけで溢れる場合も断り、BCDX のプランのテンプレートとシードを通すこと。AI 往復: X1・X2 の v2（範囲のキー、`EMPTY_SCOPE`、`itemCount`、行と数字の `shortId`）、X3 の v2（1つのトランザクション、行の追加と更新、プランの表の行の追加と行が少ないときの 422・P5 と同じセルの検査、実行管理、根拠（足すだけ、同じものは足さない、付けられる対象だけ、`FACT_REQUIRES_EVIDENCE` の数え方）、値が変わったときの未分類、OCEAN が空の検証に OCEAN とそれで出る設問を1回で取り込めることと OCEAN を送らないと `NOT_IMPORTABLE`、確かめる順と `details[0].path`、`CONFLICT_MULTI` の `target`、変更履歴の `batchId`、H3 で足した行が論理削除されプランの表が戻ること）、7.1 の表駆動テストの X3 の v2。数字を見た時刻（V3・X3・H2・H3・I3）と「Mark as reviewed」（版と変更履歴を変えないこと、409）、`numbersChanged`（材料の変更、F/A/U だけの変更、同じ取り込みの数字、複製、H3、null の回答）と V1 の `review_numbers`。V15・V16 の2つの入力。テンプレートの `aiPrompt`（AD3・AD10。どの種類も）と検証の設問の `reference`（AD10・AD6）。マイグレーション（列挙の値の順、`numbers_seen_at` が null を許すこと） |
| 昇格（`scripts/promote.ts`・`scripts/promote-check.ts`・`make deploy-record`） | Bun test ＋ 一時的な Git のリポジトリ（origin も一時的なリポジトリ。gh と gcloud は、呼ばれた引数を記録して決めた答えを返す偽物に差し替える。`deploy-record` の Cloud Storage は、上げたものを残すサーバーに差し替える） | — | 2章の `promote-check` の失敗の場合をすべて捕まえること。`promote` が2章の確かめることで止まり、PR の件名と本文を2章のとおりに作ること: 正しい昇格、戻す（直前の版とそうでない版）、2つの環境（production は、その SHA を `deploy/staging/version` に書いたいちばん新しいコミットに出した記録があること。staging がその後に進んでいても、staging に出したことのある版に戻せること）、ほかのファイルとの混在、staging に無い SHA、その環境に無い戻し先、イメージの無い SHA、最初の昇格、省いた SHA（既定の SHA と、止まる場合）、残っているブランチ（開いた PR があれば止まり、無ければ消して作り直す）、前回の `deploy.yml` がデプロイしていないときの本文の注意、デプロイの記録の組み合わせ（出した・マイグレーション中だけ・記録なし）から、いちばん先まで出した版・直前の版・マイグレーションが当たったかもしれない版を 04_deployment-procedure.md 4.1 のとおりに決め、マイグレーションの一覧を当たっているものと当たったか分からないものに分けること、gh に実行の記録を尋ねないこと、記録を gcloud で読めないときと、どの書き込みのものか分からない記録（名前の形・環境・書いたコミット・SHA が合わない）があるときに止まること。`deploy-record` が書いた名前を `promote` がそのまま読めること、JSON API への1回のアップロード（`ifGenerationMatch=0`）で上げ、トークンを curl の引数に出さず、Cloud Storage が断ったら失敗すること、引数の誤り（`SHA` と `WRITE` に入れたシェルのコマンドを含む。動かさないこと）では何も上げずに止まること |
| CI のワークフローとイメージ（`.github/workflows/`・`apps/api/Dockerfile`・`make deploy-migrate`・`make push-api-image`） | Bun test（`scripts/workflows.test.ts`・`scripts/image-versions.test.ts`）と actionlint（`make lint`） | — | Google Cloud のトークンを作れるジョブ（`id-token: write`）が 04_deployment-procedure.md 2章のものだけで、そのジョブと `db-cleanup.yml` のジョブ（ADR-032）が Bun も依存のコードも動かさないこと（action と make のターゲットが決まったものだけで（`db-cleanup.yml` はチェックアウトと `make db-cleanup` だけ）、`make` の呼び方にオプション・前に置いた変数・別のターゲット・makefile やシェルを替える変数を紛れさせていないこと。ジョブが `container`・`services`・`uses` を持たず、ワークフロー・ジョブ・ステップの `env` に makefile やシェルを替える変数と `BASH_ENV` が無く、`run:` が `GITHUB_ENV` に書かないこと。`*-db-cleanup` の環境を使うのが `db-cleanup.yml` のただ1つのジョブで、make を動かすステップが `make db-cleanup` の1つだけで、シークレットをそのステップにだけ渡すこと。`run:` のシェルが bash で、リポジトリのファイルをパスで動かさないこと。そのターゲットのランナーの上のコマンド（`make --dry-run`。読むときに `$(shell …)` で動くものも。`deploy-migrate` はコンテナに渡すまで）にも Bun と依存が出てこないこと。ADR-027）。`deploy.yml` で環境を使うのがデプロイのジョブだけで（production の承認が1回）、その `concurrency`（group と `queue: max`。actionlint は `queue` を見ないため。ADR-022）と、ステップの順番（`main` の読み直し → マイグレーション中の記録 → マイグレーションのコンテナ → デプロイ → 確認 → 最後に出した記録。読み直しの後はどれも `main` がまだその SHA のときだけ動き、記録とコンテナは `ref` を指定しないチェックアウトの Makefile で動く）、環境のシークレットがマイグレーションのステップにだけ渡ること、ほかのジョブが記録・マイグレーション・デプロイを動かさないこと。`push-api-image` が、Artifact Registry の API にその SHA のタグを尋ねて 404 のときだけ上げ、タグがあるときとほかの答えのとき・完全な SHA でないときは何も上げずに失敗し、トークンを引数に出さないこと（Artifact Registry は、答えを決めたサーバーに差し替える）。`deploy-migrate` がコンテナに `DATABASE_URL_DIRECT`（名前だけ）とその SHA のコミットのファイルだけを渡し（トークンを作る値・認証のファイル・作業ツリーの変更を渡さない）、その SHA の `apps/api/Dockerfile` の最初の `FROM` のイメージを使い、ランナーの上で Bun と依存を動かさず、コンテナの中で `DATABASE_URL_DIRECT` を `make install` から外し、digest で固定した Bun のイメージでない・完全な SHA でない（シェルのコマンドを含む。動かさないこと）・`DATABASE_URL_DIRECT` が空のときは Docker を動かさずに止まること。`deploy.yml` の setup-bun が Actions のキャッシュの Bun を使わないこと（`no-cache: true`）。`promote-check` が Bun と Node の組み込みだけを読み込み、Bun が足りない依存を取ってこない `--no-install` で動くこと。どのワークフローでも `concurrency` のキーが知られたものだけで、`queue` が `max` であること（actionlint が `queue` を見ないため。ADR-022）。`apps/api/Dockerfile` の Bun のイメージが `package.json` の `packageManager` と同じ版で、digest で固定していること。イメージ・そのバンドル・ビルドを返す e2e の API が `NODE_ENV=production` で動くこと（2章「環境変数」）。`ci.yml` がステップにリポジトリのシークレット・変数・GitHub のトークンを渡さず、チェックアウトが取ってくるのに使う既定のトークンを残さないこと（E2E が失敗したときに上げるファイルに秘密の値を入れないため。04_deployment-procedure.md 2章） |
| Web の部品（`packages/ui-web`） | Vitest ＋ Testing Library ＋ `@react-aria/test-utils` | 部品ごとに主要な状態 | design-spec 4.5 の各部品の種類・大きさ・状態（hover・pressed・focus-visible・disabled）、Popover と Tray の切り替え、キーボード操作（axe の検査は E2E で行う。ADR-022） |
| Web（`apps/web`） | Vitest ＋ Testing Library | 主要な部品 60% 以上（`apps/web/src` のどのファイルも行 60% 以上。テストの補助・生成したルートの木と、happy-dom で動かせない入口の `client.tsx` と Service Worker の `sw.ts` を除く。この2つは E2E で確かめる。`make coverage`） | 設問フォームのフォーカス、F/A/U のボタンと M2、費用のワークシートの合計、自動保存と再送（ADR-021。オフラインで入力を止めること、離脱の確認）、衝突の確認、権限による表示の出し分け、保存のときの `X-Moonx-Client`（画面の幅で `web` / `web_mobile`）、25 の③と④（design-spec 6.7）、11・15・18 の設問の横の主要指標と数字が変わった知らせ（design-spec 6.2）、18 の2つの入力と並べて出す数（design-spec 6.4）、13 の Next steps の `review_numbers` と 06〜08 の入力の数 |
| E2E（Web） | Playwright（Chromium。`e2e/`） | コアフローとロールの代表 | コアフロー（アイデアの作成 → 回答と根拠 → 費用 → 損益 → 判定 → プラン下書き → 版の保存 → Go / No-Go → Pitch Deck の PDF）、招待からの新規登録、Viewer の読み取り専用、AI の往復（自己分析と、下の「AI 往復の合否」）、アカウントの削除。主要な画面で axe のアクセシビリティ検査（主要な画面は design-spec 3章の全画面と 3.8 のモーダル・シート・パネルとし、どれもアプリの画面で少なくとも1回確かめる。規則は WCAG 2.2 の A と AA を使う（axe のタグ `wcag2a`・`wcag2aa`・`wcag21a`・`wcag21aa`・`wcag22aa`）。ライトとダークの両方は、次の部品の確認用ページで確かめる）。部品の確認用ページ（`/dev/components`）を3つの幅・ライトとダーク・2つのスケールで開き、design-spec 4.5 の部品が描かれ、横にスクロールせず、自前の書体（woff2）が読まれ、axe の検査が通ること。Popover とトレイが幅で切り替わること。happy-dom では確かめられない部品のキーボード操作（`packages/ui-web/README.md`）。幅と位置を測る検査は、ウィンドウの幅でなく、ページを組む幅を基準にする（デスクトップで AppFrame が残すスクロールバーの溝を除いた幅。Linux の Chromium の通常のスクロールバーは 15px を取り、macOS の重ねて出すスクロールバーは取らない。`e2e/fixtures.ts` の `pageWidth` は、溝の幅がその OS のスクロールバーの幅と同じことも確かめる）。axe の検査は、どの spec も `e2e/fixtures.ts` の `expectNoAxeViolations` で行い、画面が落ち着くのを待ってから検査する。まず、押した Button のスピナーの読み上げが消えるのを待つ（読み上げは、画面が替わって消えたスピナーを id で指したまま残る。React Aria は7秒で消す）。次に、動いているものが無くなるのを待つ。待つものは3つある。1つ目は、React Aria が開いたのにまだ透明にしている重ねて出す部品で、配置が決まる前の Popover と Tooltip、タッチの画面でフォーカスした入力欄がキーボードを出す Popover とモーダルがこれにあたる（後の2つは、キーボードが出るか 600 ms 過ぎるまで見せない。キーボードの出ないヘッドレスのブラウザでは毎回 600 ms 待つ。透明な要素の文字を、axe は確かめずに通す）。2つ目は出る途中と消える途中の重ねて出す部品（`data-entering`・`data-exiting`。06 の `semantic.motion.transition` の enter・exit）、3つ目は終わりのあるアニメーションとトランジションで、終わりの無い繰り返しの動き（06 の `semantic.motion.loop`。ProgressCircle・ProgressBar の不定の帯・Skeleton）は待たない。落ち着いてから axe が終わるまでにどれかが始まったら、また落ち着くのを待ってもう一度検査し、3回続けて動いたら失敗にする。違反は要素ごとに axe の説明を出す（色のコントラストでは、axe が測った前景と背景の色とコントラスト比も出す）。`CI=true` のとき（GitHub Actions が入れる。E2E を動かすのは `ci.yml` だけ）は、Playwright の既定の制限時間（テスト1件の30秒と、`expect` が待つ5秒）を3倍にする。ランナー（4 vCPU。Playwright のワーカーは既定の2つ）では、Apple M1 Max の上で 4 CPU に絞った Linux のコンテナより、同じテストに約2.6倍の時間がかかる（2026-11-05 の `ci.yml` の実行と、そのコンテナで両方とも通った13件の時間の比）。その実行で時間切れになったのは、部品の確認用ページの見出しを待つ5秒、そのページで axe の検査まで行うテストの30秒、`validation.spec.ts` の 16 の流れの30秒で、どれもそのコンテナでは同じ制限時間の中で通る（表示に誤りは無く、遅いだけ）。テストが `timeout` で個別に決めた待ち時間のうち、CPU のする仕事を待つもの（長い流れのテスト1件の制限時間、ページの読み込み、PDF の読み取り、メールが API のログに出るまで）も3倍にする（`e2e/env.ts` の `SLOWNESS`）。時計で決まるもの（React Aria が7秒で消す読み上げ、再試行の間隔、ツールチップが消えるまで）は、CPU が遅くても延びないので変えない |
| PWA と配信（`apps/web`・`apps/api`） | Playwright（Chromium。`make build-web` の結果を `WEB_DIST_DIR` で渡した API に対して。2章「環境変数」）と Bun test（API の静的ファイルの配信） | — | マニフェストの中身（ADR-031）、Service Worker が `/api/*` をキャッシュしないこと、新しい版の再読み込みの表示、iPhone の追加の案内が iPhone の Safari のときだけ出ること（User-Agent を変えて確かめる）、CDP の `Page.getInstallabilityErrors` が空であること。`client.tsx` の Sentry（偽の `WEB_SENTRY_DSN`（2章「環境変数」）に送るイベントを Playwright の `page.route` で受け、最初の画面が頼る API の答えを読めない形にして描画を失敗させる）: イベントが CSP の `connect-src` を通って届くこと、`environment` と `release`、URL がクエリ・フラグメント・招待のトークンを持たないこと、画面の `Ref` がイベント ID の先頭8文字で、1つの失敗で送るイベントはその1つだけであること、ログインしている間のイベント（ページの最初の描画での失敗を含む）の user が本人の id だけで、同じページでログアウトした後のイベントは user を持たないこと。29・30 がビルドの HTML で題と本文を持つこと（スクリプトを動かす前）。API が返すもの: 画面のパスに `_shell.html`、見つからないファイルに 404、ADR-004 と ADR-031 の Content-Type とキャッシュの見出し、テキストの圧縮（`Accept-Encoding` による Brotli と gzip の選び方・`Vary`・画像とフォントはそのまま）、7.2 のセキュリティヘッダー、HTML の meta 要素の値、`X-Forwarded-For` の左側を偽っても回数制限を逃れられないこと。API の本番用の分岐（`NODE_ENV=production`。2章「環境変数」。`e2e/production.spec.ts`）: 入力の検査の失敗が 8.1 の形と `details` で返ること、JSON として読めない本体とルートの無いパスが 8.1 の形で返ること、ログインの Cookie（HttpOnly・SameSite=Lax。local では Secure を付けない）、P13 の PDF が P12 のスライドの数のページとフッターで作れること |
| Web の最初の表示（7.3） | Playwright（Chromium。`make first-paint`。PWA と配信の行と同じく、`make build-web` の結果を返す API に対して） | — | ランディング（1）・殻の画面（2 Log in）・シードの BCDX の 5 ダッシュボードを、何もキャッシュしていない初回に、スマホの画面（Playwright の Pixel 7）で、Chromium の通信の制限に WebPageTest の 4G の値（上り下りとも 9 Mbps、遅延 170 ms）を入れ、CPU を4倍遅くして開き、3回の LCP の中央値が 2.5秒以内であること（各回で、ページの応答が遅延の分だけ遅れたことも確かめる）。手元の見積もりで、7.3 の目標（本物のスマホと 4G の回線での値）そのものではない: 遅延はリクエストごとに1回かかり、接続の確立（TCP・TLS）と slow start の往復は入らず、手元の API は TLS の無い HTTP/1.1 で返す。Service Worker は止める（Playwright の `serviceWorkers: "block"`）: Chromium の制限は Service Worker に効かないので、止めないと `load` の後すぐにビルドをキャッシュして画面を受け持ち、そのあとに読むルートのチャンクを制限なしで返してしまう（本物の初回では、事前のキャッシュも同じ回線で読むので、最初の画面には間に合わない）。そのため、事前のキャッシュが最初の画面と回線を取り合う分は見積もりに入らない。CPU が手元の機械の速さに比例するので、CI は動かさない。ルートごとの分割（7.3）は `make build-web` が毎回検査する |
| デザイントークン | Bun test（`make test-domain`）と `make tokens` の検査 | — | エイリアスの参照先が実在すること・循環しないこと・`semantic` がエイリアスだけであること、意味色のコントラスト（WCAG AA。検査の対象に無い色の組が増えたら失敗）、生成物が 06 と一致すること、Web のテーマが vanilla-extract でコンパイルできること、`packages/ui-tokens/src/types.ts` の値が 06 と合っていること |

**AI 往復の合否:** 検証とプランが外部の AI からの1通の返信で完成するか（書き出しの指示の文とテンプレートの `aiPrompt` で足りるか。6.5）は、`e2e/ai.spec.ts` で決める。返信は `e2e/replies/validation-ai.md`・`e2e/replies/plan-ai.md` に置く。外部の AI の役をしたエージェントが、アプリが書き出したファイルだけを読んで書いたもので、テストは書き出しの ID をそのまま使う（プランの実行管理の初期行の ID は行の UUID から作るので、テストが書き出しの見出しから入れる）。
- 検証: 13 → 24 → 25 で返信を取り込み、②で振り分けの残りが無く、③に根拠の無い Fact が無い。反映の後、13 の確認項目6つが Done で、F/A/U の内訳の Empty・Unclassified・根拠の無い Fact がどれも0
- 根拠の無い Fact: 同じ返信から2つの Fact の根拠を外して取り込むと、その2件だけが Unclassified に残り、確認項目6つは Done
- 数字の知らせ: その後に価格を変えると、13 の Next steps に `review_numbers` が出て、それを使う回答に知らせが出る。「Mark as reviewed」で知らせが消え、F/A/U の内訳は変わらない
- プラン: 20 → 24 → 25 で返信を取り込み、20 の全項目が記入済みで、実行管理の初期行（マイルストーン・ローンチ・KPI）の中身と期限（KPI は期限を持たない）が埋まり、実行管理の5つの種類がそろう

CI（GitHub Actions）が PR ごとに動かすターゲットは 04_deployment-procedure.md 2章（`ci.yml`）が正。`main` への取り込みは、すべて通ったときだけ。

---

## 11. モニタリング・ログ

Cloud Monitoring のアラート（死活・エラー率・レイテンシ・メモリ・台数）は production だけに付ける。staging には付けない（Terraform の `envs/production` だけが持つ）。エラー率の2つのログベースの指標（下の「エラー率」）は両方の環境に作る（Terraform の `modules/environment`）。staging では、デプロイ後の確認でその件数を読む（04_deployment-procedure.md 6章・05_operation-runbook.md 4章）。予算アラートはプロジェクト全体に1つ（`envs/shared`）。

| 項目 | ツール | 設定 |
|---|---|---|
| API のエラー | Sentry（プロジェクト `moonx-api`） | `environment` = staging / production、`release` = コミット SHA、タグに `requestId`・`route`。ユーザーは `userId` だけ。新しい issue でメール通知。ソースマップは `make build-api-image` が上げる（2章「make ターゲット」） |
| Web のエラー | Sentry（プロジェクト `moonx-web`） | `environment` と DSN は API が HTML の meta 要素で渡す（ADR-004）。`release` = コミット SHA（`build-web` が入れる）。送るのは Web 自身の失敗と、画面が想定外として出した API の 4xx（8.2）と、画面に出さない送信（U2 で最後に開いたワークスペースを記録する送信。所属が外れた後の 422 と 429 を除く）のふつうは返らない 4xx で、4xx はタグに `requestId` を入れる（画面の `Ref` と同じ値で、API のログと Sentry の `moonx-api` の検索に使う）。ユーザーはログインしている間の `userId` だけ。ソースマップは `make build-api-image` が上げ、配る静的ファイル（イメージ）には入れない（ソースを公開しないため）。Sentry は最初の描画の前に始め、最初の描画の失敗も送る |
| API のログ | Cloud Logging | 標準出力に1行1つの JSON（`severity`・`message`・`requestId`・`userId`・`route`・`status`・`latencyMs`・`client`・`clientIp`。8.3）。保持は既定の30日。置き場所はプロジェクトの `_Default` バケットで、その場所は既定の `global`（シンガポールに限らない。29 の本文もそう書く） |
| Cloud Run のリクエストのログ | Cloud Logging（保存しない） | Cloud Run は URL をクエリ文字列ごと（検索と絞り込みの語、招待とパスワードの再設定のトークン）、User-Agent・Referer・IP と一緒に書くので、`_Default` のシンクの除外（Terraform の `envs/shared`。両方の環境）で保存しない（7.2「個人情報」）。ユーザーが定義したログベースの指標は除外したログも数えるので、エラー率の指標（両方の環境）はこのログを数える。アプリのログが出ない失敗のうち、起動の失敗とメモリ不足は Cloud Run の system のログに出る。タイムアウトなどの URL は残らない |
| 死活 | Cloud Monitoring の稼働時間チェック | `https://{DOMAIN}/api/health`（Z1。DB に触れない）を5分ごと、3つの地域から。2つ以上の地域で失敗が5分続いたらメール。最初の構築では、証明書ができるまで作らない（03 5.4 I・J） |
| エラー率 | Cloud Monitoring（ログベースの指標。Cloud Run のリクエストのログを数え、インスタンスに届かずに Cloud Run が返した 5xx も入る。5xx の指標はステータスコードをラベルに持つ） | 5xx が10分間で全体の1%を超える、または5分で5件を超えたらメール |
| レイテンシ | Cloud Run の指標 | リクエストの p95 が15分続けて3秒を超えたらメール（0台からの起動を含むため、目標の 7.3 より緩くする） |
| メモリ | Cloud Run の指標 | メモリの使用率が5分続けて90%を超えたらメール（PDF の作成で足りなくなる兆し） |
| 台数 | Cloud Run の指標 | 台数が上限の3台に10分続けて張り付いたらメール |
| DB の容量 | Neon のコンソール | 無料プランの 0.5GB に対して 400MB を超えたら対応する（確かめ方は 05_operation-runbook.md） |
| メール | Resend のダッシュボード | 送信の失敗と戻り（バウンス）。API のログにも送信の失敗を出す |
| 写真の消し残し（手で見る。頻度は 05_operation-runbook.md 6.1。アラートは付けない） | Cloud Logging | API が写真のファイルを消せなかったときの `photo removal failed`（`error`。DB はもう指していないのに、ファイルが URL で開けるまま残る）が0件であること。あれば 05_operation-runbook.md 3.18 |
| 無料枠の使用量（手で見る。頻度は 05_operation-runbook.md 6.1。アラートは付けない） | 各サービスのダッシュボード | 次の目安を超えたら、05_operation-runbook.md の手順で原因を探し、有料プランか構成の見直しを検討する: Sentry 月4,000件（無料枠の80%）、Neon の計算時間 80%、Resend 1日80通・月2,400通、Cloud Run の無料枠 80%（静的ファイルのリクエストも数える。ADR-004） |
| 費用 | Google Cloud の予算アラート（Terraform） | 月 ¥750 と ¥1,500 でメール（請求先アカウントの通貨が円で、Budget の API は請求先アカウントと違う通貨を受け付けない。1ドル150円で $5 と $10 にあたる。2026-12-14 のユーザーの決定） |
| KPI（01_prd.md） | `packages/db/queries/kpi.sql` と GitHub Actions の `kpi.yml` | 件数だけを数える SQL（回答の中身は読まない）。K-08・K-16（スマホの幅の画面からの入力の割合）は、回答の手入力の変更履歴（`change_history` の `target_type` が `self_analysis_answer`・`validation_answer`・`plan_answer` で `source = manual` の行）のうち、`client = web_mobile` の行の割合（5.1「クライアントの種類」。同じ人が続けて手で直した保存は1行にまとまる（ADR-020。2026-10-29 のユーザーの決定）ので、まとまった1行を1回と数え、入力元はその行の最後の変更のもの）。`kpi.yml` が毎月1回と手で動かしたときに、GitHub の環境 `production-backup` の読み取り専用の接続で `make kpi ENV=production` を動かし、件数を実行の要約に出す（ワークフローは 04_deployment-procedure.md 2章）。本番の接続を手元に持たない。結果を見て運営者に渡す手順は 05_operation-runbook.md 6.1。数え方は下の「KPI の数え方」 |

**KPI の数え方**（`packages/db/queries/kpi.sql`。PRD 5章の測定方法を、保存しているデータでこう数える。表の列は KPI・期間・数えるもの・件数）:

- 期間: 週（月曜から日曜。月曜の日付で表す）と月は Asia/Manila のもの（試運転の場所で、利用者の時間帯の既定値）。週ごとの行は今週とその前の12週、月ごとの行は今月とその前の3か月で、件数が0の期間も出す。`all` は全期間
- デプロイ後の確認: production の確認は KPI が数える行を書かず、確認のためのアカウントも作らない（04_deployment-procedure.md 6章）。そのため、確認用のワークスペースを外す決まりは持たず、どのワークスペースも数え、登録（K-11・K-12）の数も変わらない
- 作成を取り消したアイデアとプラン（`deleted_at` がある行）は、作られなかったものとして数えない
- チームのメンバー: 個人用でないワークスペースの Owner / Member。Viewer は、個人用でないワークスペースの Viewer。週や月の行では、その期間の終わりまでに加わった人を数える。ロールは今のロールで数え、加わったときから同じロールだったものとする（ロールを変えた日時は残していない）。外れた人は所属の行が消えるので、過去の期間からも消える
- 記録を残す（K-07・K-12・K-13）: 変更履歴の行（変更元を問わない）・コメント（消したものも数える。書いたことは変わらない）・決定ログ。同じ人が続けて手で直してまとまった変更履歴の1行は、最初の変更から最後の変更までのどの期間にも数える（ADR-020）
- K-01: 始めた（未着手でない）自己分析、アイデア、検証の回答の行を1つ以上持つアイデア
- K-02: 月ごとに作られたアイデア
- K-03: 所属ごとに数える（2つのチームにいる人は、完了は1回でも、共有はそれぞれのワークスペースで見る）
- K-04・K-15: Proceed の判定（`validation_decision`）のうち、記録の時点の `snapshot.missingChecks` に `state` が `not_started` のものが無いもの
- K-05・K-14: アーカイブしていないアイデアのうち作成から28日（K-14 は56日）たったものと、そのうち判定（`validation_decision`）が1件以上あるもの
- K-06: Proceed の判定、そこからプランを作った判定、そこから作ったプランの数（アーカイブしたプランも数える）
- K-07: 週ごとの、その週の終わりまでにチームのメンバーになった人（2つのチームにいても1人）と、そのうちその週に記録を残した人（どのワークスペースでも、自分の自己分析でもよい）
- K-08・K-16: 上の表の行のとおり。月の行は、まとまった行の最後の変更の月で数える。入力元が分からない行（`unknown`）の数も出す
- K-09: チームのメンバーと、そのうち変更元が AI 取り込みの変更履歴を1行でも持つ人（自分の自己分析への取り込みも数える）
- K-10: その月の終わりまでに Viewer になった人と、そのうちその月に、Viewer であるワークスペースでコメントを書いた人（消したコメントも数える）
- K-11: 運営者（`is_admin`）を除く登録者のうち登録から30日たった人を、登録の月ごとに数える。そのうち、登録から30日以内に自己分析で保存した（変更元を問わない）か、アイデアを作った（I1 の作成と I3 の複製）人。30日たっていない人は、どちらにも数えない（まだ決まっていない人を、始めなかった人として数えないため）
- K-12: 運営者を除く登録者のうち登録から56日たった人を、登録の週ごとに数える。そのうち、登録の28日後から56日後までに記録を残した人。行は、今週の20週前から8週前までの13週（56日たった人がいる週）
- K-13: 個人用でないワークスペースのうち、その月に2人以上が記録を残したもの（Viewer と外れた人も数える）
