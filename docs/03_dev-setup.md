# Dev Setup — moonx

- この文書が持つもの: 開発に要るツールとアカウント、ローカルで動かす手順、初回のクラウドのセットアップ、テストの回し方、ブランチ戦略、つまずいたときの対処
- アーキテクチャ・環境と命名・環境変数・CI のシークレットと変数（置き場所を含む）・make ターゲット・ADR の正は [System Design Doc（SDD）](02-01_system-design-doc.md)。ここには書き写さず、節へのリンクで参照する
- 画面と UX の正は [design-spec](design-spec.md)
- デプロイの手順は [04_deployment-procedure.md](04_deployment-procedure.md)、運用は [05_operation-runbook.md](05_operation-runbook.md)
- 表記: `{DOMAIN}`・`{GCP_PROJECT_ID}` は SDD 2章のプレースホルダ。`<...>` はその場で調べて入れる値

---

## 1. 必要なツール・アカウント

### ツール

| ツール | バージョン | 用途 | 要る人 |
|---|---|---|---|
| Git | 最近の版 | ソースの取得 | 全員 |
| make | OS 標準 | 実コマンドの入口（Windows は WSL2 を使う） | 全員 |
| Bun | `package.json` の `packageManager` の版（CI もこの版を入れる） | パッケージ管理・API・テスト | 全員 |
| Docker（Docker Desktop・OrbStack など。Compose v2） | 最近の版 | ローカルの PostgreSQL 17（`make db-up`。開発用の DB `moonx` とテスト用の DB `moonx_test`）、`make lint` のワークフローの検査（actionlint の Docker のイメージを動かす。10章） | 全員 |
| Playwright のブラウザ | リポジトリの Playwright に合う版 | `make test-e2e`（取得するターゲットは SDD 2章「make ターゲット」） | E2E を回す人 |
| Google Cloud CLI（gcloud） | 最新（beta のコマンド（5.4 B・J、04・05 のドメインマッピングとログ）も使うので、`gcloud components install beta` で入れる） | 初回のセットアップ・`make promote`（イメージの確認と、デプロイの記録（バケット `{GCP_PROJECT_ID}-moonx-deploys` を一覧する権限が要る。ADR-016）の読み取りと、前回のデプロイが済んでいないときに Cloud Run で動いている版。プロジェクトは `gcloud config` のもの）・ログの確認・緊急時の操作 | デプロイ・運用をする人 |
| Terraform | 1.x の最新 | `make infra-plan` / `make infra-apply` | インフラを触る人 |
| Neon CLI（`neon`。npm のパッケージ `neon`。mise を使うなら `mise use -g npm:neon@latest`） | 最新（`--no-secrets` を使うので 4.9.0 以上） | 初回のセットアップ（5.4 E）、接続文字列を Secret Manager と GitHub に入れる・ロールを作る（5.4 H・I・K）、DB の戻し方と staging での練習（05 5章・3.14） | デプロイ・運用をする人 |
| GitHub CLI（gh） | 最新 | PR・`make promote`（昇格の PR の作成）・GitHub の環境の設定・ワークフローの確認 | デプロイ・運用をする人（ほかの人は任意） |
| curl | 最近の版（7.76 以上） | `make db-backup`（`make test-api` のバックアップのテストも動かす） | 全員 |
| dig（macOS は OS 標準。Ubuntu・WSL2 は `bind9-dnsutils` を入れる） | 最近の版 | Vercel に手で入れた DNS のレコードの確認（5.4 A・G・J、05 3.9・3.10・3.13） | デプロイ・運用をする人 |
| PostgreSQL のクライアント（psql・pg_dump・pg_restore） | 17（サーバーと同じ版。古い版の pg_dump は 17 のサーバーに使えない） | `make test-api` のバックアップ・KPI の集計・期限の切れた行の削除のテスト、バックアップの復元の確認（05 6.2） | 全員 |

### アカウント（デプロイ時に必要。ローカル開発は GitHub だけでよい）

| サービス | 用途 | 備考 |
|---|---|---|
| GitHub | リポジトリ・GitHub Actions | ローカル開発にも要る（リポジトリへの書き込み権限） |
| Google Cloud | Cloud Run・Artifact Registry・Secret Manager・Cloud Storage・Cloud Logging / Monitoring | プロジェクト `{GCP_PROJECT_ID}` を staging と production で共有する。請求先アカウントが要る |
| Google OAuth クライアント | Google ログイン | `{GCP_PROJECT_ID}` の中で環境ごとに、コンソールで作る（6章） |
| Vercel | `dwnfrc.app` の登録と DNS（`{DOMAIN}` と `stg.{DOMAIN}` の CNAME、メールと Search Console のレコード） | DNS のレコードを手で入れる権限が要る。Vercel のトークンは作らない（Terraform にも手元にも置かない。ADR-015） |
| Google Search Console | `dwnfrc.app` の所有の確認 | Cloud Run のドメインマッピングを作る Google アカウント（I で Terraform を動かすアカウント）で確かめる（5.4 A） |
| Neon | PostgreSQL（プロジェクト `moonx`、DB 名 `moonx`、ブランチ `production` / `staging`） | 無料プラン（枠の扱いは ADR-008） |
| Resend | 招待とパスワード再設定のメール | 無料プラン。`{DOMAIN}` の確認が要る |
| Sentry | エラーの追跡（プロジェクト `moonx-web` / `moonx-api`） | 無料プラン |

### Claude Code のプラグインとスキル

リポジトリの `.claude/settings.json` が次のプラグインを有効にする。リポジトリを信頼すると、手元のセッションに入る。

| プラグイン | マーケットプレイス（リポジトリ） | 用途 |
|---|---|---|
| draft | `draft-marketplace`（`dwnfrc/DWNFRC-DRAFT`） | 進め方（DRAFT のフェーズと補助のスキル） |
| frontend-design | `claude-plugins-official`（`anthropics/claude-plugins-official`） | 画面のデザインの方針を立て、作ったものを見直す手順 |
| taste-skill | `taste-skill`（`Leonxlnx/taste-skill`。MIT。13のスキル） | 既存の画面の点検と、見た目の方向の比較 |

クラウドのセッション（Claude Code on the web）は、リポジトリの設定で有効にしたプラグインを入れない（2026-10 時点の Claude Code の仕様）。クラウドでデザインのスキルを使う人は、claude.ai に自分のスキルとして入れる（claude.ai のスキルは手元とクラウドの両方に届く）。スキルのファイルはリポジトリに置かない（2026-10-11 の決定）。入れ方:

1. 下の使い分けの表で「今は使う場面が無い」以外のスキルのフォルダーを取ってくる。frontend-design は `anthropics/claude-plugins-official` の `plugins/frontend-design/skills/frontend-design/`、taste-skill は `Leonxlnx/taste-skill` の `skills/<フォルダー>/`（例: redesign-existing-projects は `skills/redesign-skill/`）
2. フォルダーごとに ZIP にする
3. claude.ai の Customize > Skills で「+」>「Create skill」>「Upload a skill」から入れる

claude.ai にも入れた人の手元では、プラグインのスキルと claude.ai のスキルが両方読み込まれる。手元ではプラグインのもの（`frontend-design:`・`taste-skill:` の付く名前）を使う。

デザインのスキルは次のように使い分ける（2026-10-11 の決定）。

| 場面 | 使うスキル |
|---|---|
| デザインの方針を立てる・見直す | frontend-design |
| 既存の画面を点検する（できあがった画面やプロトタイプを見直すときなど） | redesign-existing-projects（taste-skill） |
| 1 ランディングと 29・30 | 上の2つに加えて design-taste-frontend（taste-skill）。スキルの説明に「Not dashboards, not data tables, not multi-step product UI」とあり、業務の画面・表・ダッシュボードには使えない |
| 見た目の方向を比べる | minimalist-ui・high-end-visual-design・industrial-brutalist-ui・gpt-taste（taste-skill）。比べる材料にだけ使い、決めた方向に合わないものは使わない |
| 今は使う場面が無い | imagegen-frontend-web・imagegen-frontend-mobile・brandkit・image-to-code（画像を作る道具が要る）、stitch-design-taste（Google Stitch を前提にし、自分の `DESIGN.md` を正にする。moonx の正は design-spec 4.4 と 06）、design-taste-frontend-v1（新しい版がある）、full-output-enforcement（出力の省略を禁じるだけで、デザインに関わらない） |

表は目安で、禁止ではない（設定でも止めていない。2026-10-11 の決定）。表に無い場面でも、合うスキルがあれば使ってよい。使ったときは、どのスキルを何に使ったかをユーザーに伝える。

どのスキルの案も、design-spec の方針（4.4・4.5）と 06 に合うものだけを使う。方針を変える案は、先にユーザーと決めて design-spec と 06 を直してから実装する（見た目は 2026-10-12 に月相に作り直した）。実装では、design-spec と 06 と、画面にスタイルを書かない決まり（SDD ADR-018・ADR-025）を優先する。スキルが前提にしている技術のうち、Tailwind と、Tailwind を前提にする shadcn は ADR-025 で使わないと決めている。GSAP・motion など SDD に無い技術は、ADR を足すまで入れない。

画面を見る手段:

- 手元のセッション: Claude in Chrome（Chrome の拡張機能）で開発サーバーの画面を開いて確かめる。セッションは `claude --chrome` で始めるか、`/chrome` で既定にしておく
- クラウドのセッション: ブラウザを動かす道具は用意されていない（クラウドのセッションにブラウザの道具を求める要望 anthropics/claude-code#75632 は、2026-09 に入れられないまま閉じた）。プロジェクトの Playwright で開発サーバーのスクリーンショットを撮って確かめる（ブラウザの版は 11章の「Playwright のブラウザを取ってこられない」）
- 手元のセッションを別の端末から動かすときは Remote Control を使う。手元のプラグインと道具はそのまま使えるが、Chrome は `claude remote-control --chrome` で始めたときだけ使える（付けないと Chrome が切れた状態で始まる）

### 実装のエージェントの決まり

Claude Code で実装するときの決まり（2026-10-12 のユーザーの決定）。`CLAUDE.md` はここから作る。

- 仕様を弱める変更は、エージェントが自分で決めない。無人ループ（`/draft:implement loop`）でも同じ。機能・検査・制約・文言を減らす・緩める変更と、docs の記述を実装に合わせて弱める書き換えがこれにあたる。エージェントは手を止めて、弱める点・理由・選択肢を示す（無人ループではそのステップを `blocked` にする）。弱めずに直せる docs の欠けや食い違いは、`/draft:implement` の決まりどおりに扱う。ステップを分けて残りを新しいステップに書き出すのは、弱める変更にあたらない
- エージェントが docs に書かれていない細部を決めたら、完了報告とコミットの本文に、決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所をすべて書く。自分で決めてよいのは、画面と API の外から見える振る舞い（応答・状態・権限・文言の意味）を変えない細部だけ。変えるものは設計の不備として扱う
- 手元の Docker の DB（`moonx`・`moonx_test`）を消す make ターゲット（`db-seed`・`db-reset`、`test-api`・`test-e2e`・`first-paint` のテスト用の DB の作り直しと、それらを呼ぶ `setup`・`test`・`coverage`）は、確認なしで動かしてよい。ほかの破壊的な操作は、実行の前にユーザーの確認を取る

---

## 2. リポジトリ構成

構成の正は [SDD 2章「リポジトリ構成」](02-01_system-design-doc.md#リポジトリ構成)。何をどこで管理するかは [SDD 2章「インフラ管理」](02-01_system-design-doc.md#インフラ管理) を見る。

---

## 3. 環境構築手順（30分以内）

ツール（1章）が入っていれば、ここまで30分で Web と API が動く。

### 3.1 取得とセットアップ

```bash
git clone git@github.com:<org>/moonx.git
cd moonx
make setup
```

`make setup` の中身は [SDD 2章「make ターゲット」](02-01_system-design-doc.md#make-ターゲット) を見る。

### 3.2 `.env` を埋める

`.env` の置き場所と値の正は [SDD 2章「環境変数」](02-01_system-design-doc.md#環境変数)（値は「local の値」の列）。雛形のままでよいものが多く、`make setup` のあとで次だけを埋める（`BETTER_AUTH_SECRET` は `make setup` が入れるので確認だけ）。

| ファイル | 変数 | やること |
|---|---|---|
| `.env` | `BETTER_AUTH_SECRET` | `make setup` が乱数を入れる。空のままだと API が起動しないので、`.env` を手で作った場合は `openssl rand -base64 32` の値を入れる |
| `.env` | `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google ログインをローカルで試すときだけ。local 用の OAuth クライアントの値（6章） |
| `.env` | 上の2つ以外 | 雛形のまま（local の値）。`DATABASE_URL_TEST` はテスト用の DB `moonx_test`（7章）。`RESEND_API_KEY` など local で使わないものは空のまま |

staging / production の値は `.env` に書かない（置き場所は同じ表の右の列）。

`.env` の行は `KEY=値` の形で書く（`export` や `=` の前後の空白は使えない）。空白を含む値は引用符で囲む。`#` から後ろはコメントになる。値に `$` を入れること、引用符の中に `#` や `\` を入れること、引用符を閉じずに次の行へ続けること、バッククォートで囲むことはできない（Makefile と Bun で読み方が変わるので、`make` がその行の番号を出して止まる）。

### 3.3 Web と API を動かす

```bash
make dev
```

| 確かめること | 方法 |
|---|---|
| API が動いている | `curl http://localhost:3000/api/health` |
| Web が開く | ブラウザで `http://localhost:5173`（`127.0.0.1` ではなく `localhost` で開く。Cookie のため） |
| 部品を確かめる | ブラウザで `http://localhost:5173/dev/components`（開発サーバーだけ。本番のビルドには入らず、開くと Not Found）。全部品の種類・大きさ・状態を並べ、ページ上部でテーマ（System / Light / Dark）とスケール（Auto / Medium / Large）を切り替えられる。Popover と Tray はウィンドウの幅を `semantic.breakpoint.tablet` の前後に動かして確かめる。`?screen=`（`s05-dashboard` など `docs/mockups` のファイル名。一覧はページの末尾の「Mockup screens」）を付けると、その画面を部品で組み直したものだけをウィンドウいっぱいに描き、`&theme=dark` でダークにする。`docs/mockups` を静的なサーバーで配り（`docs/mockups/README.md`）、同じ幅で並べて見比べる |
| デモのユーザーでログインできる | ユーザーとデータは design-spec 8章 |
| メールの中身 | local ではメールを送らない。招待やパスワード再設定のリンクは `make dev` の出力（API のログ）に出る |

### 3.4 最初の運営者を作る

```bash
make admin-create EMAIL=<自分のメール>
```

表示されたリンクを開いて登録すると、そのユーザーが運営者になる（ADR-010）。staging / production の運営者の作り方は 5.4 K。

### 3.5 スマホの幅で確かめる

初期リリースのスマホは、Web を PWA としてホーム画面に追加して使う（ADR-031。ネイティブのアプリは、Web のデザインが固まったあとの変更で作る。PRD 6章）。

- スマホの幅の画面は、ブラウザの開発者ツールの端末表示で確かめる（`http://localhost:5173`）
- 実機でのホーム画面への追加と Service Worker は staging（`https://stg.{DOMAIN}`）で確かめる。Service Worker は HTTPS（と `localhost`）でしか動かないので、開発 PC の IP で開いた実機では確かめられない

### 3.6 デモデータ

デモデータ（design-spec 8章）を入れ直すときは `make db-seed`、DB を最初からやり直すときは `make db-reset`。どちらもローカルで作ったデータを消す。何を入れるか・どの環境で動くかは [SDD 2章「make ターゲット」](02-01_system-design-doc.md#make-ターゲット)。

デモのユーザーでのサインイン、招待の受諾に使うトークンは design-spec 8.1。

---

## 4. PostgreSQL コマンド一覧

ターゲットの定義は [SDD 2章「make ターゲット」](02-01_system-design-doc.md#make-ターゲット)。ここでは使う場面だけを書く。

| 場面 | コマンド |
|---|---|
| DB を起動する / 止める | `make db-up` / `make db-down` |
| `packages/db` のスキーマを変えた | `make db-generate` → できた SQL を読んで確かめる → `make db-migrate` |
| 他の人のマイグレーションを取り込んだ | `make db-migrate` |
| デモデータを入れ直したい（ローカルのデータは消える） | `make db-seed` |
| DB を作り直したい（ローカルのデータは消える） | `make db-reset` |
| 中身を見たい | `make db-studio` |
| テストを動かす | `make test-api`・`make test-e2e`（テスト用の DB `DATABASE_URL_TEST` を使う。開発用の DB `moonx` のデータは消えない。7章） |
| staging / production に当てる | 手では当てない。昇格のときに `deploy.yml` のデプロイのジョブが、API を出す前に、その SHA の `make db-migrate` を別のコンテナで当てる（`make deploy-migrate`。04 2章） |

マイグレーションは「追加してから使い、使わなくなってから消す」の2段階で書く（ADR-016。04 4.1）。適用済みのマイグレーションの SQL は書き換えない。

---

## 5. IaC と初回のクラウドセットアップ

### 5.1 ローカルでの使い方

Terraform は `infra/terraform/`（`modules/` と `envs/{shared,staging,production}/`）。`shared` は環境をまたぐ資源、`staging` / `production` は環境ごとの資源（[SDD 2章「インフラ管理」](02-01_system-design-doc.md#インフラ管理)）。直接 `terraform` を打たず、make から動かす。

```bash
# 認証（初回だけ）
gcloud auth login
gcloud auth application-default login
gcloud auth application-default set-quota-project {GCP_PROJECT_ID}

make infra-plan ENV=staging     # 差分の確認（ENV は shared / staging / production）
make infra-apply ENV=staging    # 適用
```

`gcloud auth application-default login` は、マシン全体で共有する ADC（`~/.config/gcloud/application_default_credentials.json`。Terraform が使う認証情報）を上書きする。ほかのプロジェクトが別のアカウントの ADC を使っていて上書きしたくないときは、moonx の ADC を別のディレクトリに作り、Terraform を動かすシェルの環境変数 `GOOGLE_APPLICATION_CREDENTIALS` にそのファイルのパスを入れる（gcloud もほかのプロジェクトと別のアカウントで使うなら、`gcloud config configurations create` で構成を分け、`CLOUDSDK_ACTIVE_CONFIG_NAME` で切り替える）:

```bash
CLOUDSDK_CONFIG=$HOME/.config/gcloud-moonx-adc gcloud auth application-default login
CLOUDSDK_CONFIG=$HOME/.config/gcloud-moonx-adc gcloud auth application-default set-quota-project {GCP_PROJECT_ID}
export GOOGLE_APPLICATION_CREDENTIALS=$HOME/.config/gcloud-moonx-adc/application_default_credentials.json
```

WSL2 などで gcloud がブラウザを開けないときは、ログインのコマンドに `--no-launch-browser` を付ける（gcloud が URL を出すので、ふだんのブラウザで開いてログインし、出たコードを端末に貼る）。

Terraform は、組織のタグ `allUsersIngress`（5.4 B）を読む。`make infra-plan` を動かすアカウントには、組織でタグを読める権限（`roles/resourcemanager.tagViewer`）が要り、staging・production の `make infra-apply` には、さらにそのタグの値を付ける権限（`roles/resourcemanager.tagUser`）が要る（5.4 B で組織のポリシーを入れたアカウントには、どちらも付いている）。

### 5.2 CI/CD との関係

| 対象 | 誰が変えるか |
|---|---|
| `infra/terraform/`（`shared`・`staging`・`production`。各 `envs` の `terraform.tfvars` の変数の値も含む） | 人が PR に `make infra-plan` の結果を貼り、マージ後に `make infra-apply` を手で動かす。CI は Terraform を動かさない |
| 各 `envs` の `private.auto.tfvars` の値（請求先アカウントの ID・通知先のメール・staging のメールの許可リスト。コミットしない。[SDD 2章「インフラ管理」](02-01_system-design-doc.md#インフラ管理)） | 人が手元のファイルを直し、`make infra-plan` で差分を読んでから `make infra-apply` を動かす（PR を通らない）。手元から消えても、請求先アカウントの ID は `gcloud billing projects describe {GCP_PROJECT_ID}`、通知先のメールは Cloud Monitoring の通知のチャンネル、許可リストは Cloud Run `moonx-api-staging` の環境変数 `MAIL_ALLOWLIST` で確かめて書き直せる |
| Cloud Run のイメージ（リビジョン）とトラフィック | イメージは CI（`deploy.yml` の `make deploy-api`）。トラフィックは、緊急時だけ人が `gcloud` で変える（04 5.2）。Terraform はどちらの変更も無視する（`lifecycle.ignore_changes`。`gcloud run deploy` が書くほかの値も含めて、無視するものの一覧は ADR-015） |
| Cloud Run のそれ以外の設定（環境変数・シークレットの参照・台数・メモリ） | Terraform。緊急で `gcloud` から変えたら、あとで Terraform にも同じ変更を入れる（入れないと次の apply で戻る） |
| Web の静的ファイル | CI（`build.yml` の `make build-api-image` が Web もビルドして API のイメージに入れる。ADR-004） |
| Cloud Run のドメインマッピング（`{DOMAIN}`・`stg.{DOMAIN}`） | Terraform（環境ごと。正は [SDD 2章「インフラ管理」](02-01_system-design-doc.md#インフラ管理)） |
| `dwnfrc.app` の DNS のレコード（Web の CNAME・メール・Search Console） | 人が Vercel の画面で入れる（5.4 A・F・J）。Terraform では作らない（Vercel のトークンを持たせない。ADR-015） |
| Google の OAuth の同意画面とクライアント | コンソール（6章） |
| Neon | Neon CLI（5.4 E。コンソールでも同じことができる） |

### 5.3 tfstate の管理

状態は Cloud Storage のバケット `{GCP_PROJECT_ID}-tfstate` に置く（`shared`・`staging`・`production` とも。ADR-015）。バケットは Terraform の前に手で作る（5.4 B）。バージョニングを有効にして、壊れたら前の版に戻せるようにする。

### 5.4 初回セットアップのチェックリスト（最初のデプロイの前に1回）

上から順に進める。環境ごとに分かれる手順（I・J・K）は、staging で通してから production でくり返す（`staging` を `production` に読み替える）。`shared`（G）は1回だけ。

#### A. アカウントとドメイン

- [ ] 1章のアカウントを作る（本人確認と審査に数日かかるので早めに）
- [ ] Google Cloud のアカウントで2段階認証を有効にする（無いとコンソールに入れない）。Neon・Vercel・GitHub のアカウントでも、できるだけ2段階認証を有効にする（必須にはしない。理由とどのアカウントが何に届くかは SDD 7.2「個人情報」）
- [ ] Vercel で `dwnfrc.app` の DNS のレコードを足せることを確かめる（ドメインは新しく取らない。ADR-013）。Vercel では、レコードの名前を `dwnfrc.app` からの相対で入れる（`.dwnfrc.app` を除いた部分だけを入れる）
- [ ] Search Console で `dwnfrc.app` の所有を確かめる（ドメイン プロパティ）。Search Console が出す TXT のレコードを Vercel の DNS の `dwnfrc.app` に入れ、確認を押す。確かめる Google アカウントは、I で Terraform を動かし、ドメインマッピングを作るアカウントにする（所有を確かめていないアカウントではドメインマッピングを作れない）

  ```bash
  dig +short TXT dwnfrc.app | grep google-site-verification
  ```

#### B. Google Cloud の土台

- [ ] プロジェクトを作り、請求先をつなぐ

  ```bash
  gcloud projects create {GCP_PROJECT_ID} --name="moonx"
  gcloud config set project {GCP_PROJECT_ID}
  gcloud billing accounts list
  gcloud billing projects link {GCP_PROJECT_ID} --billing-account=<BILLING_ACCOUNT_ID>
  ```

- [ ] API を有効にする

  ```bash
  gcloud services enable \
    run.googleapis.com \
    artifactregistry.googleapis.com \
    secretmanager.googleapis.com \
    storage.googleapis.com \
    iam.googleapis.com \
    iamcredentials.googleapis.com \
    sts.googleapis.com \
    cloudresourcemanager.googleapis.com \
    logging.googleapis.com \
    monitoring.googleapis.com \
    billingbudgets.googleapis.com
  ```

- [ ] Cloud Trace の API を止める（Cloud Run は受けたリクエストの一部から自動でトレースを作り、URL のパスに招待のトークンが入りうる。アプリはトレースを使わない。SDD 7.2「個人情報」）。新しいプロジェクトでは既定で有効になっていることがある。有効にしてから3日以内の API は止められないので、その確かめだけを飛ばす（`--bypass-api-usage-check`。ベータのコマンドにだけある）。依存するサービスがあると止まらず、メッセージにそのサービスが挙がる。gcloud で作ったプロジェクトでは `services/cloudapis.googleapis.com`（Google Cloud APIs）が挙がる。これはよく使う API をまとめて有効にするためのAPI をまとめて有効にするためだけのサービスで、Google の説明では、無効にしてもほかのサービスに影響しない（moonx が使う API は上で個別に有効にしてある）ので、`--disable-dependency-services` で一緒に止める。ほかのサービスも挙がったら、`--force`・`--disable-dependency-services`（依存するサービスも止める）を付けずに、出たメッセージをユーザーに見せて決める

  ```bash
  gcloud beta services disable cloudtrace.googleapis.com --bypass-api-usage-check
  # 挙がった依存するサービスが services/cloudapis.googleapis.com だけのとき
  gcloud beta services disable cloudtrace.googleapis.com --bypass-api-usage-check --disable-dependency-services
  gcloud services list --enabled --filter="config.name=cloudtrace.googleapis.com"   # 何も出ない
  ```

- [ ] Terraform の状態のバケットを作る

  ```bash
  gcloud storage buckets create gs://{GCP_PROJECT_ID}-tfstate \
    --location=asia-southeast1 \
    --uniform-bucket-level-access \
    --public-access-prevention
  gcloud storage buckets update gs://{GCP_PROJECT_ID}-tfstate --versioning
  ```

- [ ] 組織のポリシーに、写真のバケットのための例外を入れる（[SDD 2章「インフラ管理」](02-01_system-design-doc.md#インフラ管理)・ADR-024）。`{GCP_PROJECT_ID}` が属する組織 `dwnfrc.com` は、組織のアカウントにだけロールを付けられるポリシー（`iam.allowedPolicyMemberDomains`）を強制していて、そのままでは写真のバケットに `allUsers` を付けられない（I の1回目の apply が 412 で止まる）。組織にタグ `allUsersIngress=True` を作り、そのタグの付いた資源だけを例外にする。タグは Terraform が写真のバケットに付ける。組織の管理者のロールには、組織のポリシーとタグを変える権限が入っていないので、先に自分に付ける。I で Terraform を動かすアカウントで行う（タグをバケットに付ける権限 `roles/resourcemanager.tagUser` も、ここでそのアカウントに付ける）

  ```bash
  ORG_ID=$(gcloud projects describe {GCP_PROJECT_ID} --format='value(parent.id)')
  ME=$(gcloud config get-value account)
  gcloud organizations add-iam-policy-binding $ORG_ID --member=user:$ME --role=roles/orgpolicy.policyAdmin --condition=None
  gcloud organizations add-iam-policy-binding $ORG_ID --member=user:$ME --role=roles/resourcemanager.tagAdmin --condition=None

  gcloud resource-manager tags keys create allUsersIngress --parent=organizations/$ORG_ID
  gcloud resource-manager tags values create True --parent=$ORG_ID/allUsersIngress
  gcloud resource-manager tags values add-iam-policy-binding $ORG_ID/allUsersIngress/True \
    --member=user:$ME --role=roles/resourcemanager.tagUser

  # 今のポリシーを読む。set-policy はポリシー全体を置き換えるので、今の規則（allowedValues の Google Workspace のお客様 ID）を残す
  gcloud org-policies describe iam.allowedPolicyMemberDomains --organization=$ORG_ID
  ```

  次の内容のファイルを作り（`<ORG_ID>` と `<お客様 ID>` は上で読んだ値）、`gcloud org-policies set-policy <ファイル>` で入れる。効くまで最大15分かかる（Google のドキュメント）。`gcloud org-policies` が `Organization Policy API has not been used in project` で止まるときは、コマンドの前に `CLOUDSDK_BILLING_QUOTA_PROJECT=LEGACY` を付ける（gcloud の設定 `billing/quota_project` が `CURRENT_PROJECT` だと、`{GCP_PROJECT_ID}` の割り当てで API を呼ぼうとし、そこでは Organization Policy API を有効にしていない）

  ```yaml
  name: organizations/<ORG_ID>/policies/iam.allowedPolicyMemberDomains
  spec:
    rules:
    - condition:
        expression: resource.matchTag("<ORG_ID>/allUsersIngress", "True")
        title: allowAllUsersIngress
      allowAll: true
    - values:
        allowedValues:
        - <お客様 ID>
  ```

  入れた後で `gcloud org-policies describe iam.allowedPolicyMemberDomains --organization=$ORG_ID` を動かし、2つの規則（タグの条件の `allowAll` と、今までの `allowedValues`）があることを確かめる

#### C. Google OAuth

- [ ] 同意画面と、環境ごとの OAuth クライアントをコンソールで作る（6章。Terraform では作れない）

#### D. Sentry

- [ ] 組織とプロジェクト `moonx-web` / `moonx-api` を作る（ADR-023）。プラットフォームは、使っている SDK に合わせて、`moonx-api` を Bun（`@sentry/bun`）、`moonx-web` を Browser JavaScript（`@sentry/browser`）にする
- [ ] 各プロジェクトの DSN を控える。どちらも Cloud Run の環境変数で、Terraform の変数として入れる（I）。`moonx-api` は API の DSN、`moonx-web` は API が画面に渡す Web の DSN（環境変数の名前の正は [SDD 2章「環境変数」](02-01_system-design-doc.md#環境変数)）
- [ ] ソースマップのアップロード用の Auth Token を、組織の Auth Token（Organization Token。名前は `moonx-ci`）で作る（作った直後の画面でしか見られないので、H でシークレットに入れるときに作り、すぐ貼る。`SENTRY_AUTH_TOKEN`。リポジトリのシークレット。H。組織の名前はトークンに入っているので、`make build-api-image` は組織を渡さない。置き場所の正は [SDD 2章「CI のシークレットと変数」](02-01_system-design-doc.md#環境変数)）
- [ ] 新しい issue のメール通知を ON にする。プロジェクトを作ると付くアラート（Send a notification for high priority issues）は重大度の高い issue にしか届かないので、2つのプロジェクトのアラートの WHEN に「A new issue is created」を足す
- [ ] 急増の抑制（Spike Protection）が2つのプロジェクトで ON であることを確かめる（Settings → Spike Protection。新しいプロジェクトは最初から ON）

#### E. Neon（Neon CLI で操作する）

Neon CLI（`neon`。1章）を自分の端末で動かす。秘密の値を出さないコマンドだけを使い、接続文字列はここでは控えない（入れる先ができた H・I で、`neon connection-string` から直接流し込む）。リポジトリの外で動かす（`neon set-context` などは、動かしたディレクトリに `.neon` を作り `.gitignore` を書き換える）。

- [ ] ログインして、プロジェクト `moonx` を作る（PostgreSQL 17、リージョン AWS Asia Pacific（Singapore）= `aws-ap-southeast-1`、DB 名 `moonx`。CLI の既定の PostgreSQL は 17 でないので版を渡す。`--no-secrets` はパスワード入りの接続文字列を出さない）。組織を聞かれたら、moonx を置く組織を選ぶ。出た ID を控える（秘密ではない）

  ```bash
  neon login
  neon projects create --name moonx --region-id aws-ap-southeast-1 --pg-version 17 \
    --database moonx --no-secrets
  ```

  名前を引けずに失敗したら（`ENOTFOUND` など）、同じコマンドをもう一度動かす。`projects create` は、動かし直す前に `neon projects list` で作られていないことを確かめる

- [ ] 中身を確かめる: PostgreSQL が 17、ブランチが既定の1つだけ、DB が `moonx` だけ（所有者のロールは `moonx_owner`）

  ```bash
  P=<プロジェクトの ID>
  neon projects get $P --output json | grep -E '"pg_version"|"region_id"'
  neon branches list --project-id $P
  neon databases list --project-id $P
  neon roles list --project-id $P
  ```

- [ ] 既定のブランチ（作った直後は `main`）の名前を `production` にし、`production` から `staging` ブランチを作る（このときはまだ空。コンピュートも作る既定のまま）。自動で作られた別のブランチがあれば `neon branches delete` で消す

  ```bash
  neon branches rename main production --project-id $P
  neon branches create --name staging --parent production --project-id $P --no-secrets
  neon branches list --project-id $P
  ```

- 接続文字列は各ブランチに2種類あり、それぞれの入れる先で取り出す。どれも所有者のロール `moonx_owner` のもの（`--role-name` を省くと、ブランチにロールが2つ以上あるとき（production は `moonx_backup_ro`、両方のブランチは K の `moonx_cleanup` を作った後）に `Multiple roles found` で止まる）

  | 種類 | 取り出し方 | 入れる先 |
  |---|---|---|
  | プール接続（ホスト名に `-pooler` が付く） | `neon connection-string <branch> --project-id $P --database-name moonx --role-name moonx_owner --pooled` | Secret Manager `moonx-{env}-database-url`（`DATABASE_URL`。I） |
  | 直接の接続 | `neon connection-string <branch> --project-id $P --database-name moonx --role-name moonx_owner` | GitHub の環境 `staging` / `production` のシークレット `DATABASE_URL_DIRECT`（H） |

- [ ] production のブランチに、バックアップ用の読み取り専用のロールを作り、その接続文字列を GitHub の環境 `production-backup` の `DATABASE_URL_DIRECT` に入れる（ADR-028。H で環境を作ってから行う。production に最初のマイグレーションを当てる最初の昇格より前ならよい）。Neon のコンソールの Roles で作ったロールは書き込みもできるので、SQL で作る。`moonx_backup_ro` はロールの名前（ここで決める）。production の直接の接続（所有者のロール `moonx_owner`。マイグレーションを当てるロール）で実行する。`ALTER DEFAULT PRIVILEGES` は実行したロールがこれから作るもの（マイグレーションで作るスキーマ・テーブル・シーケンス）に効く

  パスワードは画面・コマンドの引数・シェルの履歴に出さない（コマンドの引数は同じ機械のほかの利用者からも見える）。所有者のパスワードは Neon CLI の接続文字列から `PGPASSWORD` に移し、新しいパスワードは標準入力で psql と gh に渡す。

  ```bash
  P=<Neon のプロジェクトの ID>
  uri="$(neon connection-string production --project-id $P --database-name moonx --role-name moonx_owner)"
  PGPASSWORD="${uri#*://*:}"; export PGPASSWORD="${PGPASSWORD%%@*}"
  host="${uri#*@}"; host="${host%%/*}"
  unset uri
  ro_password="$(openssl rand -hex 24)"

  psql -v ON_ERROR_STOP=1 "postgresql://moonx_owner@${host}/moonx?sslmode=require" <<SQL
  CREATE ROLE moonx_backup_ro WITH LOGIN PASSWORD '${ro_password}';
  GRANT CONNECT ON DATABASE moonx TO moonx_backup_ro;
  GRANT USAGE ON SCHEMA public TO moonx_backup_ro;
  ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO moonx_backup_ro;
  ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO moonx_backup_ro;
  ALTER DEFAULT PRIVILEGES GRANT SELECT ON SEQUENCES TO moonx_backup_ro;
  SQL

  printf '%s' "postgresql://moonx_backup_ro:${ro_password}@${host}/moonx?sslmode=require" \
    | gh secret set DATABASE_URL_DIRECT --env production-backup --repo <org>/moonx

  # 書けないことを確かめる（permission denied になること）
  PGPASSWORD="$ro_password" psql "postgresql://moonx_backup_ro@${host}/moonx?sslmode=require" \
    -c 'create table ro_check (x int)'
  unset ro_password PGPASSWORD host
  ```

  テーブルがすでにある DB に後から作るとき（05 6.2 の戻し方など）は、すでにあるものにも権限を付ける:

  ```sql
  GRANT USAGE ON SCHEMA public, drizzle TO moonx_backup_ro;
  GRANT SELECT ON ALL TABLES IN SCHEMA public, drizzle TO moonx_backup_ro;
  GRANT SELECT ON ALL SEQUENCES IN SCHEMA public, drizzle TO moonx_backup_ro;
  ```

#### F. Resend（ドメインの追加）

- [ ] Resend でドメイン `{DOMAIN}` を追加する。リージョンは送る相手に近いものにする（あとから変えられない。利用者はフィリピンにいるので Tokyo（ap-northeast-1））。Tracking options の click tracking と open tracking は入れない（理由は SDD ADR-013）。Enable receiving も OFF のまま（メールは受け取らない）
- [ ] DNS レコードは「Manual setup」で出し、Vercel の DNS（`dwnfrc.app`）に手で入れる（名前は A のとおり相対で入れる。「Auto configure」は Resend に Vercel の DNS を書き換える権限を渡すので使わない。SDD 2章「インフラ管理」）。2026-12-15 の時点では次の3つだった。値は Resend の画面からコピーする

  | 名前（相対） | 種類 | 値 |
  |---|---|---|
  | `resend._domainkey.bcdx`（`resend._domainkey.{DOMAIN}`） | TXT | DKIM の公開鍵（`p=MIGfMA…`） |
  | `send.bcdx`（`send.{DOMAIN}`） | CNAME | Resend が出す `send.….rmta.net`（その先が SPF の TXT と MX を返す） |
  | `rsend.bcdx`（`rsend.{DOMAIN}`） | CNAME | Resend が出す `rsend-….rmta.net` |

  `bcdx` の下に最初のレコードを作るとき、Vercel が「Wildcard Domain Override」を出す（`dwnfrc.app` のワイルドカード `*` が `{DOMAIN}` と `*.{DOMAIN}` に効かなくなる）。`{DOMAIN}` と `stg.{DOMAIN}` には J で個別の CNAME を入れるので、Confirm で進める
- [ ] DMARC のレコードを同じく入れる: 名前 `_dmarc.bcdx`（`_dmarc.{DOMAIN}`。Resend の画面の `_dmarc` は `dwnfrc.app` 全体のものになるので使わない）、TXT `v=DMARC1; p=none;`。集計の報告の送り先（`rua`）は付けず、`p=none` のままにする（送り先のアドレスが DNS で公開され、報告のメールが毎日届き、`dwnfrc.com` のアドレスに送るには `dwnfrc.com` の DNS にも許可のレコードが要るため。報告が無いので `p=quarantine` に上げる判断の材料も無く、上げない。2026-12-15 のユーザーの決定）
- [ ] Resend の画面で「I've already added the records」を押し、ドメインが Verified になるのを待つ
- [ ] 環境ごとの API キー（送信だけ・`{DOMAIN}` に限る）は、I で Secret Manager に入れるときに作る（作った直後の画面でしか見られない）

#### G. Terraform（`shared`。1回だけ）

`shared` が作るものは [SDD 2章「インフラ管理」](02-01_system-design-doc.md#インフラ管理)（Google Cloud の共有の資源）。環境ごとの Terraform（I）より先に動かす。

- [ ] 変数の値を書く（変数は同じディレクトリの `variables.tf`。Terraform はどちらのファイルも自動で読む。分け方の正は [SDD 2章「インフラ管理」](02-01_system-design-doc.md#インフラ管理)）
  - `infra/terraform/envs/shared/terraform.tfvars`（コミットする）: `project_id`（`{GCP_PROJECT_ID}`）・`github_repository`（`<org>/moonx`）
  - `infra/terraform/envs/shared/private.auto.tfvars`（コミットしない。`.gitignore` で外してある）: `billing_account_id`（請求先アカウントの ID）・`alert_email`（アラートと予算の通知先のメール）
- [ ] 請求先アカウントの通貨が円（`JPY`）であることを確かめる（`gcloud billing accounts describe <BILLING_ACCOUNT_ID> --format='value(currencyCode)'`）。予算は SDD 11章の円の金額で作り、Budget の API は請求先アカウントと違う通貨を受け付けない。円でなければ、金額をユーザーと決めて SDD 11章と Terraform を直す
- [ ] `make infra-plan ENV=shared` で差分を読み、`make infra-apply ENV=shared`。初回は、バケットに独自のロールを付ける2つ（`moonxBackupWriter`・`moonxDeployRecordWriter`）が `Role ... does not exist in the resource's hierarchy` で止まることがある。同じ apply で作った独自のロールが、まだバケットの IAM で使えないため。1分ほど待って `make infra-apply ENV=shared` をもう一度動かすと、残りが作られる
- [ ] できたものを確かめる

  ```bash
  gcloud artifacts repositories describe moonx --location=asia-southeast1
  gcloud storage buckets describe gs://{GCP_PROJECT_ID}-moonx-backups
  gcloud storage buckets describe gs://{GCP_PROJECT_ID}-moonx-deploys
  gcloud storage buckets get-iam-policy gs://{GCP_PROJECT_ID}-moonx-deploys
  gcloud billing budgets list --billing-account=<BILLING_ACCOUNT_ID>
  gcloud logging sinks describe _Default --format="yaml(exclusions)"

  gcloud iam workload-identity-pools list --location=global
  gcloud iam workload-identity-pools providers list \
    --workload-identity-pool=github --location=global \
    --format="value(name,attributeCondition)"
  gcloud iam service-accounts list --format="value(email)"
  ```

  - バックアップのバケットが公開されない設定になっていること（05 6.2）
  - デプロイの記録のバケットが公開されない設定で、古いものを消す設定（lifecycle）が無く、デプロイ用のサービスアカウントには独自のロール `moonxDeployRecordWriter`（オブジェクトの作成だけ）しか付いていないこと（ADR-016。`make promote` を動かす人は、プロジェクトのオーナーなどの権限で一覧できる）
  - 予算アラートの金額が SDD 11章のとおりであること
  - `_Default` のシンクの除外に `cloud-run-requests`（Cloud Run のリクエストのログ。SDD 11章）があり、`disabled: true` でないこと
  - WIF の `attributeCondition` が、このリポジトリ（`<org>/moonx`）の `main` で動くワークフローに限っていること（`assertion.repository == '<org>/moonx' && assertion.ref == 'refs/heads/main'`。ADR-027）。プロバイダの `name` とデプロイ用のサービスアカウントのメール（`make infra-apply ENV=shared` が最後に出す output の `workload_identity_provider`・`deploy_service_account`）は、リポジトリの変数 `GCP_WORKLOAD_IDENTITY_PROVIDER` / `GCP_DEPLOY_SERVICE_ACCOUNT` に入れる（H。鍵は作らない。ADR-027）

- [ ] F で Verified になった Resend のレコードが引けることを確かめる

  ```bash
  dig +short TXT resend._domainkey.{DOMAIN}
  dig +short TXT _dmarc.{DOMAIN}
  dig +short MX send.{DOMAIN}
  dig +short CNAME rsend.{DOMAIN}
  ```

#### H. GitHub

- [ ] マージを squash だけにし、マージしたブランチを消す

  ```bash
  gh repo edit <org>/moonx \
    --enable-squash-merge --enable-merge-commit=false --enable-rebase-merge=false \
    --delete-branch-on-merge
  ```

- [ ] `main` を守る ruleset を作る（PR 必須・`ci.yml` の成功が必須（チェックの名前は `ci`）・直接 push しない・消さない・force push しない。承認の人数は 0 にする（1人でもマージできる）。マージは squash だけを許す。例外にする人は置かない）

  ```bash
  gh api -X POST repos/<org>/moonx/rulesets --input - <<'EOF'
  {"name":"main","target":"branch","enforcement":"active","bypass_actors":[],
   "conditions":{"ref_name":{"include":["~DEFAULT_BRANCH"],"exclude":[]}},
   "rules":[{"type":"deletion"},{"type":"non_fast_forward"},
    {"type":"pull_request","parameters":{"required_approving_review_count":0,
     "dismiss_stale_reviews_on_push":false,"require_code_owner_review":false,
     "require_last_push_approval":false,"required_review_thread_resolution":false,
     "allowed_merge_methods":["squash"]}},
    {"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":false,
     "required_status_checks":[{"context":"ci"}]}}]}
  EOF
  ```

- [ ] Dependabot のアラートを有効にする（ADR-027。`gh api -X PUT repos/<org>/moonx/vulnerability-alerts`）
- [ ] GitHub の環境を5つ作る（`production-backup`・`*-db-cleanup` は、`main` の定期のワークフローが先に動くと GitHub が制限なしで作っている。下のコマンドはそれにも制限を付ける。名前と役割は [SDD 2章「環境と命名」](02-01_system-design-doc.md#環境と命名) の「GitHub の環境」の行）。どれも `main` からだけ使えるようにする。`production` はデプロイに承認を要する（1人で運用するときは自分を承認者にする）。`production-backup`・`staging-db-cleanup`・`production-db-cleanup` は承認を付けない（毎日の定期実行が承認を待たずに動くように）。環境・環境のシークレット・承認・ブランチの制限は、公開のリポジトリなら無料のプランで使える。非公開にすると、環境とそのシークレットとブランチの制限は Pro か Team 以上、承認は Enterprise のプランが要る（GitHub の「Deployments and environments」）

  ```bash
  BRANCH_POLICY='"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}'
  gh api -X PUT repos/<org>/moonx/environments/staging --input - <<EOF
  {$BRANCH_POLICY}
  EOF
  gh api -X PUT repos/<org>/moonx/environments/production --input - <<EOF
  {"reviewers":[{"type":"User","id":$(gh api user --jq .id)}],$BRANCH_POLICY}
  EOF
  for ENV_NAME in production-backup staging-db-cleanup production-db-cleanup; do
    gh api -X PUT repos/<org>/moonx/environments/$ENV_NAME --input - <<EOF
  {$BRANCH_POLICY}
  EOF
  done
  for ENV_NAME in staging production production-backup staging-db-cleanup production-db-cleanup; do
    gh api -X POST repos/<org>/moonx/environments/$ENV_NAME/deployment-branch-policies \
      -f name=main -f type=branch
  done
  ```

- [ ] CI のシークレットと変数を入れる。名前・置き場所（リポジトリか、どの環境か）・用途の正は [SDD 2章「CI のシークレットと変数」](02-01_system-design-doc.md#環境変数) の表。下のコマンドはその置き場所に合わせている。`build.yml` は GitHub の環境を使わずに動くので、リポジトリに置いたものだけを読む

  ```bash
  # リポジトリ（値を聞かれるものは貼る）
  gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER --body '<G で確かめたプロバイダの name>'
  gh variable set GCP_DEPLOY_SERVICE_ACCOUNT     --body '<デプロイ用のサービスアカウントのメール>'
  gh secret set   SENTRY_AUTH_TOKEN              # D の Organization Token（作ってすぐ貼る）

  # 環境 staging / production: E の直接の接続（所有者のロール）。Neon が付ける
  # channel_binding=require は外す（SDD 2章「環境変数」の DATABASE_URL）
  P=<Neon のプロジェクトの ID>
  for TARGET in staging production; do
    neon connection-string $TARGET --project-id $P --database-name moonx --role-name moonx_owner \
      | sed -E 's/([?&])channel_binding=[^&]*&?/\1/; s/[?&]$//' | tr -d '\n' \
      | gh secret set DATABASE_URL_DIRECT --env $TARGET
  done

  # 環境 production-backup（db-backup.yml と kpi.yml だけが使う）は、下の項目で E のロールを作るときに入れる

  gh variable list && gh secret list
  for TARGET in staging production production-backup; do gh secret list --env $TARGET; done
  ```

  環境 `staging-db-cleanup`・`production-db-cleanup` のシークレットは、ロールを作れる K（その環境の最初のデプロイの後）で入れる。

- [ ] E の最後の項目（production のバックアップ用の読み取り専用のロール）を、ここで行う（環境 `production-backup` ができてから）

#### I. Terraform（`staging` / `production`。初回は2回に分けて apply する）

初回は API のイメージとシークレットの値がまだ無いので、2回に分ける（ADR-015）。1回目でシークレットの入れ物などを作り、値とイメージを入れてから、2回目で Cloud Run を作る。

1. - [ ] `infra/terraform/envs/staging/terraform.tfvars`（コミットする）に、秘密でない値を書く（変数は同じディレクトリの `variables.tf`: `project_id`（`{GCP_PROJECT_ID}`）・`domain`（`{DOMAIN}`。staging も `stg.` を付けない）・`google_client_id`・`sentry_dsn` と `web_sentry_dsn`（D））と、`bootstrap = true`。production は `uptime_check_enabled = false` も書く（6）。staging の `mail_allowlist` は同じディレクトリの `private.auto.tfvars`（コミットしない）に書く（K で入れるまでは書かなくてよい。空なら誰にも送らない）。この後の `bootstrap`・`api_image`・`uptime_check_enabled` の変更も、`terraform.tfvars` を直す PR を通す（5.2）
2. - [ ] 1回目: `make infra-plan ENV=staging` で差分を読み、`make infra-apply ENV=staging`（シークレットの入れ物・サービスアカウント・写真のバケットと、それに書き込む独自のロールができる。Cloud Run はまだ作らない）
3. - [ ] シークレットの値を入れる（下の「シークレットの値」）
4. - [ ] API のイメージがあることを確かめる。H のあとで `main` にマージすると、`build.yml` が作って Artifact Registry に置く（`build.yml` はリポジトリの変数の WIF で入る。H。production は staging と同じイメージを使う）。H より前に `main` で動いた `build.yml` が、シークレットや変数が無くて失敗しているときは、その実行を `gh run rerun <RUN_ID> --failed` で動かし直してもよい（動かし直すときは、そのときのシークレットと変数を読む）

   ```bash
   gcloud artifacts docker images list \
     asia-southeast1-docker.pkg.dev/{GCP_PROJECT_ID}/moonx/api --include-tags
   ```

5. - [ ] 2回目: `bootstrap = false` と、変数 `api_image` に 4 のイメージを入れて `make infra-apply ENV=staging`。`api_image` は以後も消さない（Cloud Run があると、空なら plan が止まる。Terraform はイメージの変更を無視するので、値は最初のイメージのままでよい）。サービスを作り直すとき（04 5.5 など）は、今出ている版のイメージに書き換えてから apply する（最初のイメージは ADR-007 の決まりで消えていることがある）。Cloud Run `moonx-api-staging` と、ドメインマッピング `stg.{DOMAIN}`（production は `{DOMAIN}`）と、リクエストの件数の2つのログベースの指標（`moonx-api-staging-requests`・`moonx-api-staging-5xx`。SDD 11章）ができ、API のサービスアカウントに写真のバケットへ書き込むロールが付く（1回目で作ったロールは、すぐにはバケットの IAM で使えないので、ここで付ける。SDD ADR-015）。ドメインマッピングは、A で `dwnfrc.app` の所有を確かめたアカウントで動かす。以後のイメージは CI が出す（ADR-015）
6. - [ ] アラートを付ける環境（SDD 11章）だけ: Terraform が作った稼働時間チェックとアラートが、G の通知のチャンネル（メール）に向いていることを Cloud Monitoring の画面で確かめる（05 2章）。稼働時間チェックはドメインを開くので、J で証明書ができるまでは失敗する。最初の構築では変数 `uptime_check_enabled = false` で作らずにおき、J のあとで有効にする

**シークレットの値（Secret Manager）**

Terraform はシークレットの入れ物だけを作る。値は手で入れる（tfstate に値を残さないため）。値をコマンドの引数に書かない（シェルの履歴に残る）。

```bash
TARGET=staging   # production のときは production
P=<Neon のプロジェクトの ID>
gcloud config list --format='value(core.account,core.project)'   # 動かすアカウントと {GCP_PROJECT_ID}

# Neon のプール接続（E。channel_binding=require は外す。SDD 2章「環境変数」の DATABASE_URL）
neon connection-string $TARGET --project-id $P --database-name moonx --role-name moonx_owner --pooled \
  | sed -E 's/([?&])channel_binding=[^&]*&?/\1/; s/[?&]$//' | tr -d '\n' \
  | gcloud secrets versions add moonx-$TARGET-database-url --data-file=-

# セッションの署名鍵（入れ替えると全員がログアウトする。05 3.14）
openssl rand -base64 32 | tr -d '\n' | gcloud secrets versions add moonx-$TARGET-better-auth-secret --data-file=-

# Google の client secret（6章）と Resend の API キー（F）。貼り付けて Enter。画面には出ない
read -rs VALUE; printf '%s' "$VALUE" | gcloud secrets versions add moonx-$TARGET-google-client-secret --data-file=-; unset VALUE
read -rs VALUE; printf '%s' "$VALUE" | gcloud secrets versions add moonx-$TARGET-resend-api-key --data-file=-; unset VALUE

# 4つとも版が1つずつあること（値は出さない）
for NAME in database-url better-auth-secret google-client-secret resend-api-key; do
  gcloud secrets versions list moonx-$TARGET-$NAME --format='value(name,state)'
done
```

Resend の API キーは、ここで作ってすぐ貼る（Resend の API Keys → Create API Key。名前 `moonx-<環境>`、Permission は Sending access、Domain は `{DOMAIN}`。作った直後の画面でしか見られない）。

#### J. Web のドメイン（Vercel の DNS。環境ごと）

I の 5 でドメインマッピングができてから行う。最初の昇格（K）より先に済ませる（`deploy.yml` の確認はドメインに頼らないが、運営者の作成と 04 6章の確認はドメインで開く）。

- [ ] Vercel の DNS（`dwnfrc.app`）に CNAME を入れる: `stg.{DOMAIN}`（production は `{DOMAIN}`）→ `ghs.googlehosted.com`（名前は A のとおり相対で入れる）

  ```bash
  dig +short CNAME stg.{DOMAIN}   # ghs.googlehosted.com. が返る
  ```

- [ ] 証明書ができるのを待つ（Google が DNS を確かめてから作る。数分から最大で24時間）。条件の `Ready` と `CertificateProvisioned` が `True` になり、下の `curl` が通ったら次へ。`True` になった後も、数分は TLS の接続が失敗する（curl の終了コード 35）ことがある

  ```bash
  gcloud beta run domain-mappings describe --domain=stg.{DOMAIN} --region=asia-southeast1
  curl -fsS https://stg.{DOMAIN}/api/health
  ```

- [ ] アラートを付ける環境（SDD 11章）だけ: 変数 `uptime_check_enabled = true` にして `make infra-apply ENV=$TARGET`（I の 6。稼働時間チェックがドメインで成功することを Cloud Monitoring の画面で確かめる）

#### K. 最初のデプロイと運営者

- [ ] `build.yml` が API のイメージを作ったことを確かめる（I の 4）
- [ ] staging の昇格の PR を出してマージする（04 4.2）
- [ ] `deploy.yml` がデプロイの記録を2つ書いたことを確かめる（04 2章「デプロイの記録」。手元では Cloud Storage を差し替えて確かめたので、本物のバケットと、作成だけの権限で書けることはここで確かめる）

  ```bash
  gcloud storage ls "gs://{GCP_PROJECT_ID}-moonx-deploys/staging/**"   # -migrating と -deployed の2つ
  ```

- [ ] staging の運営者を作る。運営者のメールは Google のアカウントのもの（Gmail か Google Workspace）にし、招待のリンクからメール＋パスワードで登録する（04 6章の確認を、メール＋パスワードと Google のログインの両方とも、この運営者のアカウントだけで行うため。メール＋パスワードで登録したアカウントには、同じメールの Google のログインがつながる。SDD 5.4 U5）。`make admin-create` は `DATABASE_URL` と `BETTER_AUTH_URL` を使うので、この2つを上書きして手元から動かす（リンクが staging の URL になっていることを確かめる）

  ```bash
  DATABASE_URL="$(gcloud secrets versions access latest --secret=moonx-staging-database-url)" \
  BETTER_AUTH_URL="https://stg.{DOMAIN}" \
  make admin-create EMAIL=<運営者のメール>
  ```

  出たリンクには招待のトークンが入っている。人やツールに渡さず、すぐに開いて登録する（登録すると使えなくなる。期限は7日）

- [ ] 運営者でログインし、BCDX のテンプレートを取り込んで公開する（04 4.2「最初のリリースのあとで: テンプレートを入れる」）。公開するまで、その環境ではアイデアも自己分析も作れない
- [ ] 運営者のアカウントで、デプロイ後の確認（04 6章）だけに使うワークスペースを1つ作る（M7）。以後の確認は毎回このワークスペースで行う。ID（画面の URL の `/w/<ID>`）を控える。KPI の集計（`make kpi`）がこのワークスペースを数えないように渡す ID になる（SDD 11章「KPI の数え方」）。staging で `make kpi` を動かすとき（集計を staging のデータで確かめるとき）は、手元から staging の ID を `CHECK_WORKSPACE_ID` に、Neon の staging のブランチの直接の接続（E）を `DATABASE_URL_DIRECT` に渡す（`kpi.yml` は production だけを集計し、GitHub の環境 `staging` のシークレットは読み出せないため）

  ```bash
  read -rs DATABASE_URL_DIRECT; export DATABASE_URL_DIRECT   # 貼り付けて Enter。画面には出ない
  CHECK_WORKSPACE_ID='<staging の確認用のワークスペースの ID>' make kpi ENV=staging
  unset DATABASE_URL_DIRECT
  ```

- [ ] 期限の切れた行を消すロールを作り、接続文字列を GitHub の環境 `staging-db-cleanup` に入れる（SDD 7.2「個人情報」・ADR-032）。ロールが持つのは、ビュー `expired_sessions`（`sessions` の期限の切れた行）と `stale_rate_limits`（`rate_limits` の、最後のリクエストから1日を過ぎた行）の `DELETE` だけで、アプリのテーブルとビューを読めず、ビューの外の行を消せない（トークン・IP・User-Agent・回数制限のキーは読めない）。ビューはマイグレーションで作るので、その環境の最初のデプロイ（マイグレーション）の後に、その環境のブランチの直接の接続（E。所有者のロール）で作る。パスワードの扱いは E と同じ。2つのビューを作り直すマイグレーションの後（04 4.1）と、DB を戻した後（05 5章の 3・6.2）は、権限を付ける2行（`GRANT USAGE`・`GRANT DELETE`）をもう一度流す

  ```bash
  TARGET=staging   # production の分は下の production の行で
  P=<Neon のプロジェクトの ID>
  uri="$(neon connection-string $TARGET --project-id $P --database-name moonx --role-name moonx_owner)"
  PGPASSWORD="${uri#*://*:}"; export PGPASSWORD="${PGPASSWORD%%@*}"   # 所有者のロールのパスワード
  host="${uri#*@}"; host="${host%%/*}"
  unset uri
  cleanup_password="$(openssl rand -hex 24)"
  psql -v ON_ERROR_STOP=1 "postgresql://moonx_owner@${host}/moonx?sslmode=require" <<SQL
  CREATE ROLE moonx_cleanup WITH LOGIN PASSWORD '${cleanup_password}';
  GRANT CONNECT ON DATABASE moonx TO moonx_cleanup;
  GRANT USAGE ON SCHEMA public TO moonx_cleanup;
  GRANT DELETE ON expired_sessions, stale_rate_limits TO moonx_cleanup;
  SQL

  # トークンと回数制限のキーを読めないことを確かめる（どちらも permission denied になること）
  PGPASSWORD="$cleanup_password" psql "postgresql://moonx_cleanup@${host}/moonx?sslmode=require" \
    -c 'select token from sessions limit 1' -c 'select key from rate_limits limit 1'

  # 環境のシークレットに入れる（画面に出さない）
  printf '%s' "postgresql://moonx_cleanup:${cleanup_password}@${host}/moonx?sslmode=require" \
    | gh secret set DATABASE_URL_DIRECT --env $TARGET-db-cleanup --repo <org>/moonx
  unset cleanup_password PGPASSWORD host

  # 手で1回動かし、その環境のジョブが成功して、ログに2つの削除の文とそれぞれの DELETE <件数> が出ることを確かめる
  # （production の K が済むまでは、production のジョブは接続が無くて失敗する）
  gh workflow run db-cleanup.yml
  gh run list --workflow=db-cleanup.yml --limit=1
  ```

- [ ] staging の `MAIL_ALLOWLIST` に、確かめに使うメールを入れる（運営者のメールと、04 6章の招待のメールの確認に使う別のメール。Terraform の変数 `mail_allowlist` を `infra/terraform/envs/staging/private.auto.tfvars` に書き、`make infra-plan ENV=staging` で差分を読んでから `make infra-apply ENV=staging`。PR は通さない。5.2）
- [ ] デプロイ後の確認をする（04 6章）
- [ ] production でも、昇格（GitHub の環境 `production` の承認が、デプロイのジョブの前で1回要る。04 2章。承認を待っている間は、その書き込みの記録が `gs://{GCP_PROJECT_ID}-moonx-deploys/production/` に無く、承認の後に「マイグレーション中」と「出した」の記録が1つずつできることも確かめる。`make promote ENV=production` が staging のデプロイの記録を読んで止まらずに PR を作れることも確かめる。記録を実際に読む最初の機会で、staging の最初の昇格は記録を読まない）・運営者の作成（`moonx-production-database-url`・`https://{DOMAIN}`）・テンプレートの取り込みと公開・確認用のワークスペースの作成・期限の切れた行を消すロールの作成と GitHub の環境 `production-db-cleanup` のシークレット（上の staging と同じ手順を `TARGET=production` と production のブランチで。`db-cleanup.yml` の両方の環境のジョブが成功すること）・デプロイ後の確認をする
- [ ] production の確認用のワークスペースの ID（画面の URL の `/w/<ID>`）を、GitHub の環境 `production-backup` の変数 `CHECK_WORKSPACE_ID` に入れる（KPI の集計から外す。SDD 11章「KPI の数え方」。無いと `kpi.yml` が失敗する）。入れたら `kpi.yml` を手で1回動かし、成功して実行の要約に件数の表が出ることを確かめる

  ```bash
  gh variable set CHECK_WORKSPACE_ID --env production-backup --body '<確認用のワークスペースの ID>'
  gh workflow run kpi.yml
  gh run list --workflow=kpi.yml --limit=1
  ```

- [ ] production の最初のデプロイのあとで、`db-backup.yml` を手で1回動かし、バックアップができることを確かめる（GitHub の環境 `production-backup` の確認を兼ねる。05 6.2）

  ```bash
  gh workflow run db-backup.yml
  gh run list --workflow=db-backup.yml --limit=1
  ```

---

## 6. OAuth のセットアップ（Google）

Google ログインは API（Better Auth）を通る。スマホも PWA なので同じ Web の流れを使う。OAuth クライアントは「ウェブ アプリケーション」だけを作る。同意画面とクライアントは Terraform では作れないので、コンソールで管理する（[SDD 2章「インフラ管理」](02-01_system-design-doc.md#インフラ管理)）。

### 同意画面（プロジェクトに1つ）

1. Google Cloud Console → Google Auth Platform（旧: OAuth 同意画面）
2. ブランディング: アプリ名 `moonx`、サポートのメール、ホームページの URL `https://{DOMAIN}/`（design-spec 3.1 の 1）、プライバシーポリシーの URL `https://{DOMAIN}/privacy`（design-spec 3.1 の 29）、承認済みドメイン `dwnfrc.app`（同意画面の承認済みドメインは最上位のドメインで登録する。`{DOMAIN}` と `stg.{DOMAIN}` はこれに含まれる）
3. 対象: 外部。公開ステータスを「本番環境」にする（「テスト」のままだと、登録したテストユーザーしかログインできない）。ホームページとプライバシーポリシーの URL が無いと、公開のボタンが押せない（利用規約の URL は無くても押せる。2026-12-15 に確かめた）。ロゴは入れない（入れると Google の審査が要る）。Google のブランドの確認は受けないので、同意画面にはアプリの名前ではなくドメインが出る（2026-12-15 のユーザーの決定。design-spec 1.2「配り方と名前」）
4. スコープ: `openid`・`email`・`profile` だけ

### クライアント（環境ごと）

Google Auth Platform → クライアント → クライアントを作成 → 種類「ウェブ アプリケーション」。名前は `moonx-<環境>` にする（`moonx-staging` など。コンソールの中でだけ出る）。

client secret は、作った直後の画面でしか見られない。その場でパスワードの管理アプリなどに控える。スクリーンショットに写して人やツールに渡さない。なくしたときや人に見えたときは、05 3.14 の `GOOGLE_CLIENT_SECRET` の行の手順で入れ替える（新しい secret で Cloud Run が動き出す前に古い secret を止めると、Google のログインが止まる）。

| 環境 | 承認済みの JavaScript 生成元 | 承認済みのリダイレクト URI | ID / SECRET の置き場所 |
|---|---|---|---|
| local | `http://localhost:5173` | `http://localhost:5173/api/auth/callback/google` | 直下の `.env` の `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` |
| staging | `https://stg.{DOMAIN}` | `https://stg.{DOMAIN}/api/auth/callback/google` | ID は Terraform の変数、SECRET は `moonx-staging-google-client-secret` |
| production | `https://{DOMAIN}` | `https://{DOMAIN}/api/auth/callback/google` | ID は Terraform の変数、SECRET は `moonx-production-google-client-secret` |

- リダイレクト URI は `BETTER_AUTH_URL` ＋ `/api/auth/callback/google` と1文字も違わないこと
- local の Google ログインは、開発 PC のブラウザでだけ確かめる（実機からは `localhost` に戻れない。11章）。スマホ（PWA）の Google ログインは staging で確かめる

---

## 7. テスト実行

```bash
make db-up         # test-api・test-e2e・coverage・first-paint の前に（DB が起動していなければ）

make test
make test-domain
make test-api
make test-web
make test-e2e
make coverage
make first-paint

make lint
make format
make typecheck
```

`make test-e2e` は、開発サーバーとは別のポートで API と Web を専用に起動するので、開発サーバー（3000・5173）は止めなくてよい。実行のたびにテスト用の DB を作り直してデモデータを入れる。起動するサーバーとポート、上書きする値、ログの置き場所（テストがメールのリンクを読むログ、PWA の検査の API のログ）は SDD 2章「環境変数」にある。入口のプラグインがログインの回数を IP ごとに数える（SDD ADR-029）ので、テストは `X-Forwarded-For` の値をテストごとに変えて送る（`e2e/fixtures.ts`）。local と e2e には前に立つプロキシが無いので、送った値がそのまま右端の値になる（呼び出し元の IP の決め方は SDD 7.2）。

カバレッジ（SDD 10章の目標）は `make coverage` で測る（`make test` は測らない）。結果は `coverage/`（`.gitignore` で外してある）。Web の最初の表示（SDD 7.3）は `make first-paint` で見積もる。CPU を遅くして測るので、ほかの重い処理（`make test-e2e` など）と同時に動かさない。どちらも、何を測ってどう比べるかは SDD 2章「make ターゲット」と 10章にある。

各ターゲットが何を動かすかは [SDD 2章「make ターゲット」](02-01_system-design-doc.md#make-ターゲット)、テスト用の DB（`DATABASE_URL_TEST`）は SDD 2章「環境変数」、ツールの選定は ADR-022、テストの方針は SDD 10章。PR では CI が同じターゲットを動かす（`coverage` と `first-paint` を除く。04 2章）。

---

## 8. 主要コマンド（Makefile）

**Makefile が実コマンドの唯一の正。** ターゲットの一覧と内容は [SDD 2章「make ターゲット」](02-01_system-design-doc.md#make-ターゲット) にだけ書く（ここには書き写さない）。

- ドキュメント・CI・実装の指示は、ターゲット名だけを書く。CI のランナーに OS のパッケージを入れる手順（PostgreSQL 17 のクライアント、Chromium が要るライブラリ）は、リポジトリのコマンドではなくランナーの用意なので、ワークフローに書く（04 2章）
- コマンドを変えるときは Makefile だけを直す
- ターゲットを足すときは、Makefile と SDD 2章の表を同じ PR で直す
- makeは macOS / Linux に標準で入っている。Windows では WSL2 を使う

---

## 9. ブランチ戦略・リリースフロー

GitHub Flow ＋ バージョン宣言ファイルによる環境の昇格（ADR-016）。長く残るブランチは `main` だけ。リリースもロールバックもブランチではなく、`deploy/{staging,production}/version`（デプロイするコミット SHA）を変える昇格の PR のマージで行う。

```
feature/xxx ──squash──▶ main ──build.yml──▶ API のイメージ（タグ = コミット SHA）
fix/xxx     ──squash──▶   │
                          ├─ 昇格の PR（deploy/staging/version = SHA）────────▶ staging
                          └─ 昇格の PR（deploy/production/version = 同じ SHA）─▶ production（承認のあと）
                             戻すときも昇格の PR（deploy/{env}/version = 戻し先の SHA）
```

| ブランチ | 用途 |
|---|---|
| `main` | 唯一の長く残るブランチ。直接 push しない |
| `feature/xxx` | 新しい機能。例: `feature/pitch-deck-pdf` |
| `fix/xxx` | バグの修正。例: `fix/invite-expiry` |
| `promote/{env}-<SHA の先頭7文字>` | 昇格の PR（進めるときも戻すときも）。`make promote` が作り、`deploy/{env}/version` だけを変える |

### マージの方式

- コードの PR（feature / fix → main）は**常に squash マージ**。1 PR = 1 コミット = 1 つの意図
- 環境ごとのブランチ（develop など）は使わない。環境の差はバージョン宣言ファイルだけで表す

### リリースフロー（環境の昇格）

1. `main` に squash マージ → `build.yml` がテストし、API のイメージ（タグ = コミット SHA）を作って（`make build-api-image`）Artifact Registry に置く（`make push-api-image`）
2. `make promote ENV=staging` で、その SHA を `deploy/staging/version` に書いた昇格の PR を作ってマージ → `deploy.yml` が staging にデプロイする（マイグレーション → API。Web は同じイメージに入っている。ADR-004）
3. staging で確かめたら、`make promote ENV=production` で同じ SHA を `deploy/production/version` に書いた昇格の PR を作ってマージ → GitHub の環境 `production` の承認のあと、production にデプロイする。staging に出していない SHA（`deploy/staging/version` に書かれたことの無いもの）は、CI（`make promote-check`）が通さない
4. 戻すときは、`make promote ENV=<環境> SHA=<戻し先の SHA>` で戻し先の SHA を書いた昇格の PR を作ってマージする（revert はしない。戻せる範囲は 04 5.1）

版の呼び方はコミット SHA（Web と API は同じイメージ）。手順の詳細は [04_deployment-procedure.md](04_deployment-procedure.md)。

### PR のルール

- `main` へのマージは PR 必須（squash）。CI（`ci.yml`）が通ること
- 1人のときはセルフレビューでよい
- PR は `.github/PULL_REQUEST_TEMPLATE.md` に従って書く。昇格の PR の本文は `make promote` が作る。人が足すものは 04 4.2・5.1
- squash したコミットの件名は PR のタイトルになる。PR のタイトルもコミットの規約に合わせる

### コミットメッセージ

- Conventional Commits（`feat:`・`fix:`・`refactor:`・`docs:`・`test:`・`chore:`）。範囲が分かるときは付ける（例: `feat(api):`・`fix(web):`）。昇格は `chore(deploy): promote {env} to <短い SHA>`、戻すときは `chore(deploy): roll back {env} to <短い SHA>`（`{env}` は `staging` か `production`。どちらも `make promote` が付ける）
- 言語は既存のコミットに合わせる（履歴が無ければ英語）
- トレーラー（`Co-Authored-By`、セッションの URL など）は付けない。ツールが既定で付けようとしても、この規約を優先する
- 件名は50字を目安に、72字を超えない。本文は件名との間に空行を置き、表示幅72カラムで折り返す（全角は2カラム）
- 本文には diff から分からないこと（なぜ変えたか・採らなかった案・確かめた範囲）だけを書く。変更したファイルの一覧は書かない

---

## 10. Linter / Formatter

| ツール | 対象 | 実行 | 設定 |
|---|---|---|---|
| Biome | TypeScript・TSX・JSON の検査と整形（生成物の `apps/web/src/routeTree.gen.ts` と `packages/db/migrations/` は除く。TanStack Router と drizzle-kit が Biome の規則に合わない形で書くため。マイグレーションは drizzle-kit が書いたままコミットする） | `make lint` / `make format` | リポジトリのルートの Biome の設定 |
| TypeScript | 全パッケージの型チェック（Eden Treaty の型を含む） | `make typecheck` | 各パッケージの tsconfig |
| 画面のスタイルの禁止 | `apps/web` の画面で vanilla-extract のパッケージ（`@vanilla-extract/` で始まるもの）を直接使わない、`style` 属性に値を書かない（見た目は `packages/ui-web` の部品だけで作る。ADR-025） | `make lint`（何を動かすかは SDD 2章「make ターゲット」） | リポジトリのルートの Biome の設定と `scripts/check-screens.ts` |
| デザイントークンの生成物 | `packages/ui-tokens`（vanilla-extract・react-pdf のテーマと、PWA のアイコンとマニフェスト）が `docs/06_design-tokens.json` と合っているか | CI が `make tokens` を動かし、差分が出たら失敗（ADR-018） | — |
| ルートの生成物（`apps/web/src/routeTree.gen.ts`） | TanStack Router の Vite プラグインが `src/routes/` から作る生成物。手で直さず、ルートを足したら作り直したもの（`make dev-web` か `make build-web` で作られる）をコミットする。古いままだと `make typecheck` が失敗する | `make dev-web` / `make build-web` | — |
| API の仕様の書き出し | `apps/api/openapi.json` が API と合っているか。API を変えたら `make openapi` で作り直して同じ PR に含める | CI が `make openapi` を動かし、差分が出たら失敗（04 2章） | — |
| GitHub Actions のワークフロー | `.github/workflows/` の構文・式・権限・`run:` のスクリプト（本家の actionlint を、本家が配る Docker のイメージ `rhysd/actionlint` で動かす。版と digest は Makefile の `ACTIONLINT_IMAGE` で固定し、ShellCheck もイメージに入っている。`concurrency` の `queue` の誤検出を外す `-ignore` と、その代わりのテスト、`-ignore` を外す時期は SDD ADR-022）。ステップは各ワークフローに直に書く（ローカルの composite action に置くと、actionlint はその入力しか確かめず、`run:` のスクリプトを読まない） | `make lint`（Docker が要る） | 既定の検査（設定のファイルは置かない） |
| doc-lint | コミットの前: 先送りのマーカー・不要な `.gitkeep`・`.env` や既知の形式のトークン・ドキュメントの文体（本文の em dash・表の1列目の太字・長すぎる太字）。随時: ドキュメントと実体の食い違い（検査の中身は SDD 2章「make ターゲット」の `doc-lint`） | コミットのたびに `.githooks/pre-commit`（`make setup` が配線する）、随時 `make doc-lint` | `scripts/doc-lint.sh` |

エディタは Biome の拡張を入れ、保存のときに整形する。

コメント: 公開する関数と型の説明は TSDoc（`/** */`）。`NOTE:` などの前置きは付けない。言語は英語（コミットメッセージと同じ）。書くのはコードから読み取れないこと（なぜその実装か・不変条件・外部の制約・呼び出し側との約束）だけ。

---

## 11. よくあるトラブルシューティング

| 問題 | 原因 | 解決策 |
|---|---|---|
| `make db-up` が失敗する | Docker が起動していない | Docker を起動し、`docker info` が通るのを確かめる |
| `make db-up` でポート 5432 が使われている。またはテストが古い版の PostgreSQL に繋がる | OS に入っている PostgreSQL（Homebrew など）が 5432 を使っていて、Docker の PostgreSQL 17 が起動しない | `lsof -nP -iTCP:5432 -sTCP:LISTEN` で確かめて止める（例: `brew services stop postgresql@17`）。止めたら `make db-up` をやり直す |
| `make test-api` のバックアップのテストが pg_dump で落ちる | 手元の pg_dump が 17 より古い（古い版の pg_dump はサーバーより新しい版に使えない） | PostgreSQL 17 のクライアントを入れて PATH に足す（1章。例: Homebrew の `postgresql@17`） |
| `relation "..." does not exist` | マイグレーションが当たっていない | `make db-migrate` |
| マイグレーションが途中で失敗する・順番が合わない | 手で SQL を直した、ブランチを行き来した | `make db-reset`（ローカルのデータは消える） |
| `make dev` で 3000 / 5173 が使われている | 前のプロセスが残っている | `lsof -nP -iTCP:3000 -sTCP:LISTEN` で確かめて止める |
| Web で API が 404・接続できない | `make dev-web` だけを起動している | `make dev`（API も起動する）。`curl http://localhost:3000/api/health` |
| ログインしても戻される・Cookie が残らない | `http://127.0.0.1:5173` で開いている | `http://localhost:5173` で開く（`BETTER_AUTH_URL` と `TRUSTED_ORIGINS` に合わせる） |
| ログインやフォームが 403 `Invalid origin` | `TRUSTED_ORIGINS` にオリジンが無い | 直下の `.env` を local の値に戻す |
| Google ログインで `redirect_uri_mismatch` | local 用の OAuth クライアントにリダイレクト URI が無い | `http://localhost:5173/api/auth/callback/google` を登録する（6章） |
| Google ログインで `Error 403: access_denied` | 同意画面が「テスト」で、自分がテストユーザーでない | 同意画面を「本番環境」にするか、テストユーザーに足す |
| Google ログインが「招待が無い」で止まる | 招待制（ADR-010）。そのメールあての有効な招待が無い | 招待を出してから、招待の画面から Google ログインを始める |
| スマホの実機で Google ログインから戻らない | `BETTER_AUTH_URL` が `localhost` で、実機から届かない | ローカルではメール＋パスワードで確かめる。Google ログインは staging で確かめる（3.5） |
| 招待やパスワード再設定のメールが来ない | local はメールを送らない（`MAIL_TRANSPORT=console`） | `make dev` の出力（API のログ）に出るリンクを使う |
| 色や余白が古いまま | トークンの生成物が古い | `make tokens` |
| CI が「トークンの差分」で落ちる | `make tokens` の実行を忘れた | `make tokens` を動かしてコミットする |
| `make lint` が画面のスタイルで落ちる | 画面で `@vanilla-extract/css`・`style` 属性を使った（ADR-025） | 部品（`packages/ui-web`）を使う。要る見た目が無ければ、design-spec 4.5 に部品を足してから作る |
| API を変えたら Web で型エラー | Eden Treaty の型が変わった（ADR-006） | `make typecheck` で場所を確かめて直す |
| `make test-api` が DB に繋がらない | DB が起動していない、直下の `.env` に `DATABASE_URL_TEST` が無い | `make db-up`。`.env` に雛形の `DATABASE_URL_TEST` があるか確かめる |
| `make test-e2e` でブラウザが無い | Playwright のブラウザが入っていない（Playwright の版を上げた） | `bunx playwright install chromium` |
| クラウドの開発環境（Claude Code のクラウドのセッションなど）で、Playwright のブラウザを取ってこられない | その環境から `cdn.playwright.dev` に届かない | その環境に入っている Chromium に合う版の Playwright で動かす（プロトタイプでは revision 1194 の Chromium に合わせて 1.56.1 にした）。手元と CI はブラウザを取ってこられるので、リポジトリの版は固定しない |
| Web のテストで、オーバーレイ（ダイアログ・シートなど）を開くと固まる | テストでアプリを div の中に描いている。TanStack Router のルート（`__root`）が `html` と `body` を描くので、div の中では壊れる | テストではアプリを `document` に描く |
| Draft の無人ループ（`/draft:implement` の loop）の子のセッションが、長く動くと止まる | 子のセッションの待ち時間の上限（600秒）に掛かる | 子のセッションに `CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0` を渡す |
| Draft の無人ループの駆動スクリプト（`run-loop.sh`）が途中で止まる | blocked のステップが1つでもあると止まる作り | blocked のステップの理由を確かめて解いてから、動かし直す |
| `bun install` で lockfile に差分が出る | Bun の版が CI と違う | CI と同じ版の Bun にする |
