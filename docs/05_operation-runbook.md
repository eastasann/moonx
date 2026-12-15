# Operation Runbook — moonx

- この文書が持つもの: アラートを受けたときの確かめ方と対処、よくある障害の確かめ方と対処、ログの見方、エスカレーション、定期メンテナンスの頻度と手順（バックアップを戻す練習の頻度を含む）、DB のバックアップの確かめ方と戻し方
- 監視の項目と閾値の正は [SDD 11章](02-01_system-design-doc.md#11-モニタリングログ)、ログの項目は [ADR-023](02-01_system-design-doc.md#adr-023-監視とログは-sentry-と-cloud-logging)、ログのレベルは [SDD 8.3](02-01_system-design-doc.md#83-ログとの対応)。環境の名前・環境変数・CI のシークレットの正は [SDD 2章](02-01_system-design-doc.md#2-アーキテクチャ概要)
- デプロイとロールバックは [04_deployment-procedure.md](04_deployment-procedure.md)、初回のセットアップは [03_dev-setup.md](03_dev-setup.md) 5.4
- 表記: `{DOMAIN}`・`{GCP_PROJECT_ID}` は SDD 2章のプレースホルダ。`<...>` はその場で調べて入れる値。コマンドの例は production。staging は名前を読み替える
- gcloud は先に `gcloud config set project {GCP_PROJECT_ID}` をしておく

---

## 1. モニタリング・ログ設計

### ログ構成

| ソース | 出力先 | 保持期間 | 内容 |
|---|---|---|---|
| API（Cloud Run の標準出力） | Cloud Logging | SDD 11章（`_Default` バケット） | 1行1つの JSON（項目は ADR-023） |
| Cloud Run のリクエストのログ | 保存しない（`_Default` のシンクの除外。SDD 11章） | — | Cloud Run は URL をクエリ文字列ごと書くので、保存しない（SDD 7.2「個人情報」）。件数とステータスは、両方の環境で、このログを数えるログベースの指標で見る（4章「Cloud Monitoring（リクエストの件数）」）。タイムアウトなど、アプリのログが出ない失敗の URL は追えない |
| Cloud Run の system のログ | Cloud Logging | API と同じ `_Default` バケット | アプリのログが出ない失敗のうち、起動の失敗とメモリ不足（3.6・3.7）。インスタンスの起動（3.4） |
| 稼働時間チェック | Cloud Monitoring | Cloud Monitoring の保持期間 | `https://{DOMAIN}/api/health` の結果 |
| エラー（Web・API） | Sentry の2つのプロジェクト（`moonx-web` / `moonx-api`） | Sentry の無料プランの保持期間 | 例外・リクエスト ID・リリース（版）・environment |
| メール | Resend の管理画面（Emails） | Resend のプランの保持期間（短い） | 送信・配達・バウンス |
| DB | Neon のコンソール（Monitoring・Usage） | Neon のプランによる | 接続数・容量・計算時間 |
| デプロイ・バックアップ・KPI・期限の切れた行の削除のワークフローの実行記録 | GitHub Actions | 90日 | `deploy.yml`・`build.yml`・`db-backup.yml`・`kpi.yml`・`db-cleanup.yml` の記録 |
| デプロイの記録 | Cloud Storage `{GCP_PROJECT_ID}-moonx-deploys` | 消さない | 環境・版の SHA・書き込み・時刻と、「マイグレーション中」か「出した」か（`make promote` が読む。書き込みと記録は 04 2章「デプロイの記録」、名前の形は SDD 2章「make ターゲット」の `deploy-record`） |

リクエスト ID がどこに入るかは [SDD 8.3](02-01_system-design-doc.md#83-ログとの対応)。利用者からエラーの連絡を受けたら、画面に出た `Ref`・起きた時刻・ログインしていたアカウントのメールをもらい、4章のコマンドで追う。`Ref` はふつうリクエスト ID の先頭で、API の答えが無い Web 自身の失敗（描画の失敗など）は `moonx-web` の Sentry のイベント ID の先頭になる（SDD 8.2「想定外のエラー」）。Cloud Logging で当たらない `Ref` は、4章「Sentry」の手順で探す。

### ログレベル

どのレベルで何を出すかの正は [SDD 8.3](02-01_system-design-doc.md#83-ログとの対応)、出す範囲（`LOG_LEVEL`）の値は SDD 2章「環境変数」。読むときは次のように使う。

- 障害を探すときは `severity>=ERROR` から見る（4章）
- `warn` が出ていたら、SDD 8.3 で何が `warn` になるかを確かめて対処する（401・403 の多発なら、設定の誤り（3.11・3.12）か攻撃を疑う）。409 の衝突や招待の期限切れは、1件ずつは障害として扱わない

---

## 2. 監視ポイントとアラート

監視の項目・閾値・アラートを付ける環境の正は [SDD 11章](02-01_system-design-doc.md#11-モニタリングログ)。ここには、アラートや定期の確認で何を見て、どう対処するかだけを書く。

- アラートの定義は Terraform（Cloud Monitoring のアラートは `envs/production`、予算アラートと通知のチャンネルは `envs/shared`）。閾値を変えるときは、SDD 11章と Terraform を同じ PR で直す
- アラートの通知先は、一次対応の担当のメール（04 7章）。アラートを付けない環境（SDD 11章）は、Sentry の issue で見る
- 稼働時間チェックは `/api/health`（SDD 5.14 Z1）だけに向ける。`/api/health/db`（Z2）は、デプロイ後と障害の切り分けのときに手で呼ぶ

### アラートを受けたとき

| アラート（SDD 11章の項目） | まず見るもの | 対処 |
|---|---|---|
| 死活（稼働時間チェック） | 3.9 の切り分け（ドメインで呼ぶ・Cloud Run を直接呼ぶ・ドメインマッピングと DNS）。外部のサービスの障害（5章） | 3.9。API 側なら 3.5・3.7 |
| エラー率（5xx） | 3.5 の確認（アプリのログの 5xx と、Cloud Run 自身が返したものを含むステータスごとの件数）。直前にデプロイしていないか | 3.5。デプロイが原因なら戻す（04 5章） |
| レイテンシ | 4章の「遅いリクエスト」のコマンドで、遅いルートを探す | 0台からの起動なら 3.4、DB が休んでいた後なら 3.1、PDF なら 3.6 |
| メモリ | Cloud Monitoring の Cloud Run のメモリの使用率（`container/memory/utilizations`）。PDF の作成と重なっているか | 3.6 |
| 台数 | Cloud Monitoring の Cloud Run の台数（`container/instance_count`）と、同じ時間のリクエスト数。4章の Cloud Logging で、同じ呼び出しの繰り返しや攻撃が無いか | 遅いルートがあれば直す（3.5）。繰り返しや攻撃なら、ログで送り元と呼び先を特定して止める（回数制限は SDD 7.2）。利用が本当に増えたなら、上限の台数（ADR-007）を見直すかをユーザーと決める |
| API のエラー（Sentry の新しい issue） | Sentry の issue のリクエスト ID で Cloud Logging を追う（4章） | 3章の該当の項目 |
| 費用（予算アラート） | 6.1 の「費用の確認」の見る先 | 増えたサービスを特定して無料枠に戻す。戻せなければ、予算（SDD 1章 Goal）をユーザーと相談する |

### 定期に見るもの

頻度は 6.1（この文書が正）。比べる値は、SDD 11章にあるものは11章の値、無いものは各サービスの無料枠（それぞれの ADR）。

| 対象 | 見る先 | 比べるもの |
|---|---|---|
| DB の容量 | Neon のコンソール → Usage（production と staging のブランチの合計）。大きいテーブルは 3.3 の SQL | SDD 11章「DB の容量」 |
| Neon の計算時間 | Neon のコンソール → Usage（使い切ると DB が止まる。3.3） | SDD 11章「無料枠の使用量」 |
| ダッシュボードの遅さ | 4章の遅いリクエストのコマンド（ダッシュボードの `route`） | ADR-011 の「入れる条件」 |
| Sentry の使用量 | Sentry の使用量の画面 | SDD 11章「無料枠の使用量」 |
| Resend の送信数 | Resend の管理画面。まとめて招待する前にも見る | SDD 11章「無料枠の使用量」 |
| メールの送信の失敗と戻り（バウンス） | Resend の管理画面 → Emails | SDD 11章「メール」。あれば 3.13 |
| 写真の消し残し | 4章の Cloud Logging で `jsonPayload.message="photo removal failed"`（直近の7日） | 0件。あれば 3.18 |
| Cloud Run の無料枠 | 請求のレポート（6.1 の「費用の確認」） | SDD 11章「無料枠の使用量」 |

---

## 3. よくある障害と対処法

まずリクエスト ID でログを追う（4章）。直前にデプロイしていて原因がそれらしければ、調べる前に戻す（04 5章）。

### 3.1 Neon: 休んだ後の最初の応答が遅い・接続が切れる

**症状:** しばらく使われなかった後の最初のリクエストが1秒以上遅い。まれに、その直後に1回だけ接続が切れたエラーが出る。

**確認:** Neon のコンソール → Branches → `production` → Computes の状態（Idle / Active）。

**対処:**
- 遅いのは仕様（ADR-008。使われないと5分で休む。無料プランでは止められない）。Cloud Run の起動（3.4）と重なると数秒になる
- 休んだ後に接続が切れたエラーが出続けるなら、API の DB の接続のプールが、休む前の古い接続を使っている。接続を空けておく時間を Neon が休むまでより短くする（コードの修正）

### 3.2 Neon: 接続数の上限

**症状:** `too many connections`・`remaining connection slots are reserved` などのエラー。

**確認:**

```bash
# API がプール接続（ホスト名に -pooler）を使っているか。パスワードは伏せて表示する
gcloud secrets versions access latest --secret=moonx-production-database-url | sed -E 's#://[^@]+@#://***@#'
```

```sql
-- Neon の SQL Editor（production のブランチ）
select application_name, state, count(*) from pg_stat_activity group by 1, 2 order by 3 desc;
```

**対処:**
- API はプール接続を使う（ADR-008）。直接の接続になっていたら、プール接続の値を新しい版で入れ、新しいリビジョンを作る（3.14 の手順 1・2）
- プール接続で `prepared statement "..." does not exist` が出るなら、postgres.js の `prepare: false` が効いているか確かめる（ADR-008）
- 手元から直接の接続をつないだままにしない（`make db-studio` などを production に向けない）

### 3.3 Neon: 無料枠を使い切った（容量・計算時間）

**症状:**
- 容量: 書き込みが失敗し、`project size limit` を含むエラーが出る。読むことはできる
- 計算時間: DB に繋がらなくなる（月が変わるまで止まる）

**確認:** Neon のコンソール → Usage。どのテーブルが大きいかを見る。

```sql
select pg_size_pretty(pg_database_size(current_database()));

select relname, pg_size_pretty(pg_total_relation_size(relid)) as size
from pg_catalog.pg_statio_user_tables
order by pg_total_relation_size(relid) desc
limit 10;
```

**対処:**
1. すぐに戻すなら、Neon を有料プランに上げる（ADR-008）。費用は月の確認（6章）で見直す
2. 容量: `change_history` が大きい想定（ADR-008）。枠は staging のブランチと分け合う（ADR-008）ので、staging の要らないデータを消す。staging を production から作り直さない（実データが入る）
3. 計算時間: これも staging と分け合う。DB を起こし続けているもの（`/api/health` が DB に触れていないか（SDD 5.14 Z1）、稼働時間チェックが `/api/health/db` に向いていないか、手元からの接続の放置、staging での長い作業）を探す
4. 続くようなら、別の PostgreSQL への移行を考える（ADR-008）

### 3.4 Cloud Run: コールドスタートで遅い

**症状:** しばらく使われなかった後、最初のデータの読み込みに数秒かかる。Web の画面も同じ Cloud Run が返すので、Service Worker がまだ入っていない最初の表示も待つ（ADR-004）。

**確認:**

```bash
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.service_name="moonx-api-production" AND textPayload:"Starting new instance"' \
  --freshness=1d --limit=20
```

**対処:**
- 許容する（ADR-007）
- 利用者が遅いと感じるなら、ADR-007 のトレードオフのとおり Terraform の `min_instance_count` を変えるかをユーザーと決める。決めたら PR → `make infra-plan ENV=production` → `make infra-apply ENV=production`
- 急ぐときだけ CLI で先に変え、同じ値を Terraform にも入れる（入れないと次の apply で0台に戻る）

  ```bash
  gcloud run services update moonx-api-production --region=asia-southeast1 --min-instances=1
  ```

### 3.5 Cloud Run: 5xx が増えた

**確認:**

```bash
# アプリが返した 5xx
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.service_name="moonx-api-production" AND jsonPayload.status>=500' \
  --freshness=1h --limit=20 --format=json

# アプリが返した 5xx の件数（ステータスごと）
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.service_name="moonx-api-production" AND jsonPayload.status>=500' \
  --freshness=1h --format='value(jsonPayload.status)' | sort | uniq -c
```

Cloud Run 自身が返した 5xx（アプリのログが無いもの）は、リクエストのログを保存しない（1章）ので、上のアプリの件数を、4章「Cloud Monitoring（リクエストの件数）」のステータスごとの件数と比べる。そちらの件数がアプリのログより多ければ、その差の分を Cloud Run が返している。

**対処:**

| 見え方 | 主な原因 | 対処 |
|---|---|---|
| アプリのログに 500 と例外 | コードの不具合 | Sentry（`moonx-api`）で同じリクエスト ID を見る。直前のデプロイが原因なら戻す（04 5.1・5.2） |
| DB の接続のエラー | Neon | 3.1〜3.3 |
| アプリのログに無い 503 | インスタンスが足りない（上限の台数。ADR-007）、起動の失敗 | 3.7。台数のグラフを見る |
| アプリのログに無い 504 | タイムアウト（ADR-007） | `latencyMs` で遅いルートを探す。PDF なら 3.6 |
| メモリの上限のメッセージ | メモリ不足 | 3.6 |

### 3.6 Cloud Run: PDF の作成でメモリ不足

**症状:** Pitch Deck の PDF を出すと失敗する。ログに `Memory limit of <上限> MiB exceeded` が出る（上限は ADR-007）。

**確認:**

```bash
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.service_name="moonx-api-production" AND textPayload:"Memory limit"' \
  --freshness=1d --limit=10
```

Cloud Monitoring で Cloud Run のメモリの使用率も見る。

**対処:**
- 急ぐときはメモリを増やす。同じ値を Terraform にも入れ、ADR-007 の値も直す

  ```bash
  gcloud run services update moonx-api-production --region=asia-southeast1 --memory=<新しい上限>
  ```

- 原因を探す: 大きな画像、フォントの全体の埋め込み（ADR-012 では使った文字だけを埋め込む）、同時に作られる PDF の数
- メモリを増やすと無料枠（GiB 秒）を早く使うので、費用の確認（6章）で見る

### 3.7 Cloud Run: 新しいリビジョンが起動しない

**症状:** `deploy.yml` の `make deploy-api` が失敗する（`failed to start and listen on the port defined provided by the PORT=8080` など）。Cloud Run は前のリビジョンに流したままなので、利用者への影響は無い。

**確認:**

```bash
gcloud run revisions list --service=moonx-api-production --region=asia-southeast1
gcloud logging read \
  'resource.type="cloud_run_revision" AND resource.labels.revision_name="<REVISION>"' \
  --freshness=1h --limit=50
```

**対処:**

| ログに出るもの | 原因 | 対処 |
|---|---|---|
| シークレットが見つからない・権限が無い | Secret Manager に値（有効な版）が無い、実行用のサービスアカウントの権限 | 値を入れる（03 5.4 I）。権限は Terraform で直す |
| 起動のときの設定の検査で終了する | 新しい環境変数を Terraform に入れ忘れた | Terraform に入れて `make infra-apply` → `deploy.yml` を再実行（`gh run rerun <RUN_ID>`。production では、デプロイのジョブがまた承認を待つ。04 2章） |
| `exec format error` | `make build-api-image`（linux/amd64 で作る）を通さずに作ったイメージ（Apple シリコンの `docker build` は既定で arm64 になる） | イメージは `build.yml` が作ったものだけを使う |
| ポートで待ち受けていない | アプリが `PORT` を読んでいない | コードを直す |

### 3.8 DB のマイグレーションが失敗した

**症状:** `deploy.yml` のデプロイのジョブの `Migrate` の段（`make deploy-migrate`。コンテナの中の `make db-migrate`）で失敗する。API は出さないので、API と Web は前の版のまま。この書き込みの記録はマイグレーション中だけになり、`make promote` はこの版のマイグレーションを当たったか分からないものとして扱う（04 4.1）。

**確認:**

```bash
gh run view <RUN_ID> --log-failed
```

```sql
-- どこまで当たったか（Neon の SQL Editor）
select id, hash, created_at from drizzle.__drizzle_migrations order by created_at desc limit 5;
```

**対処:**
- Neon が休んでいた・一時的な接続の失敗なら、もう一度動かす: `gh run rerun <RUN_ID> --failed`（production では、デプロイのジョブがまた承認を待つ。04 2章）。コンテナのイメージを Docker Hub から取れなかった・コンテナの中の `apt-get`（make を入れる）か `make install` で止まった（Debian や npm のパッケージの配布に届かない）ときも同じ
- `The API's Dockerfile at <SHA> starts FROM ...` で止まったら、その SHA の `apps/api/Dockerfile` の最初の `FROM` が、digest で固定した Bun の slim のイメージではない（04 4.1 のチェックリスト）。再実行では直らないので、直した版を昇格する
- SQL やデータが原因なら、当たったマイグレーションは書き換えず、直すマイグレーションを足して新しい SHA を昇格する（04 4.1 の expand / contract）

### 3.9 ドメインで繋がらない: ドメインマッピング・証明書・DNS

**症状:** `https://{DOMAIN}`（staging は `https://stg.{DOMAIN}`）で Web と API がすべて開かない（証明書のエラー・名前解決の失敗・404 など）。

**確認:** 順に見て切り分ける。

```bash
# 1. ドメインで呼ぶ
curl -sS -o /dev/null -w '%{http_code}\n' https://{DOMAIN}/api/health

# 2. Cloud Run を直接呼ぶ
run_url="$(gcloud run services describe moonx-api-production --region=asia-southeast1 --format='value(status.url)')"
curl -sS -o /dev/null -w '%{http_code}\n' "$run_url/api/health"

# 3. ドメインマッピングの状態（Ready と CertificateProvisioned）
gcloud beta run domain-mappings describe --domain={DOMAIN} --region=asia-southeast1

# 4. DNS（Vercel の CNAME）
dig +short CNAME {DOMAIN}
```

| 1（ドメイン） | 2（直接） | 3・4 | 原因 | 対処 |
|---|---|---|---|---|
| 失敗 | 成功 | CNAME が `ghs.googlehosted.com.` でない・無い | Vercel の DNS のレコードが消えた・変わった | 3.10 |
| 失敗 | 成功 | CNAME は正しく、証明書の条件が False | 証明書ができていない・更新に失敗した（DNS を変えた直後など） | DNS が正しいことを確かめて待つ（最大24時間）。直らなければ、Terraform でドメインマッピングを作り直す（`make infra-plan` で差分を確かめてから）。作り直しには Search Console の所有の確認が要る（3.10） |
| 失敗 | 成功 | ドメインマッピングが無い | Terraform の外で消した | `make infra-plan ENV=production` で差分を確かめ、`make infra-apply ENV=production` |
| 失敗 | 失敗（403） | — | Cloud Run が認証なしの呼び出しを受けない設定 | `gcloud run services describe moonx-api-production --region=asia-southeast1 --format=yaml \| grep invoker-iam-disabled` が `'true'` を返すか（起動元の IAM チェックを無効にしている。SDD ADR-004）。Terraform で直す |
| 失敗 | 失敗 | — | API 側の問題 | 3.5・3.7 |

ドメインマッピングは Google が Preview として出している機能で、遅延の問題から本番向けではないとしている（ADR-004。承知の上で選んだ）。遅さや不安定さが続くなら、ADR-004 の乗り換え先（ロードバランサ）をユーザーと相談する。

### 3.10 ドメインの DNS（Vercel）のレコードが消えた・変わった

**症状:** 次のどれか。ドメインで Web と API が開かない（3.9）。招待のメールが届かない・迷惑メールになる（3.13）。ドメインマッピングを作り直せない（所有の確認が外れた）。

**確認:** 03 5.4 A・F・J で入れたレコードがそろっているか。

```bash
dig +short CNAME {DOMAIN}                          # ghs.googlehosted.com.
dig +short CNAME stg.{DOMAIN}                      # ghs.googlehosted.com.
dig +short TXT dwnfrc.app | grep google-site-verification
dig +short TXT resend._domainkey.{DOMAIN}
dig +short MX send.{DOMAIN}
dig +short CNAME rsend.{DOMAIN}
dig +short TXT _dmarc.{DOMAIN}
```

**対処:**
- 足りないレコードを Vercel の画面で入れ直す（値は 03 5.4 A・F・J の手順の画面で確かめる。Resend の値は Resend の Domains、Search Console の値は Search Console の所有権の確認）。Vercel のトークンは作らない（ADR-015）
- `dwnfrc.app` の DNS は同じ Vercel のアカウントの別のプロジェクトとも共有しているので、ほかのレコードは消さない・変えない
- 入れ直したら 3.9 の 1〜4 で確かめる

### 3.11 Google ログインの失敗

| 画面・ログ | 原因 | 対処 |
|---|---|---|
| Google の画面に `Error 400: redirect_uri_mismatch` | OAuth クライアントのリダイレクト URI が `BETTER_AUTH_URL` ＋ `/api/auth/callback/google` と違う | 03 6章の表に合わせる |
| `Error 403: access_denied` | 同意画面が「テスト」のまま | 「本番環境」にする（03 6章） |
| `Error 401: invalid_client` | `GOOGLE_CLIENT_ID` と SECRET の組が違う、Google 側で SECRET を消した | `moonx-{env}-google-client-secret` と Terraform の ID を確かめ、新しいリビジョンを作る（3.14） |
| API が起動せず、ログに `GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required on production`（staging は `on staging`）か `GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together` | staging と production は、`GOOGLE_CLIENT_ID` と `GOOGLE_CLIENT_SECRET` の両方が無いと起動しない。片方だけ（Secret Manager の版が空など）でも起動しない（SDD 2章「環境変数」） | `moonx-{env}-google-client-secret` と Terraform の ID を確かめ、新しいリビジョンを作る（3.14） |
| ログインの後「招待が無い」 | 招待制（ADR-010）。そのメールあての有効な招待（pending・期限内）が無い | 運営の画面で招待を確かめる。招待の画面から Google ログインを始めてもらう |

### 3.12 ログインできない・すぐにログアウトされる

| 症状 | 原因 | 対処 |
|---|---|---|
| ログインが 403 `Invalid origin`（`/api/auth/*`）、または保存が 403 `FORBIDDEN`（`/api/v1`。SDD 7.2 の CSRF の検査） | `TRUSTED_ORIGINS` にそのオリジンが無い | SDD 2章の値と比べ、Terraform で直して新しいリビジョン |
| ログインできたのに、すぐログイン画面に戻る | Cookie が保存されない（`BETTER_AUTH_URL` がそのドメインと違う） | 下の `curl` で `set-cookie` が返るか確かめ、下のコマンドで `BETTER_AUTH_URL` を確かめる |
| staging のログインが production に行く（その逆） | `BETTER_AUTH_URL` の取り違え | 下のコマンドで Cloud Run の環境変数を確かめる |
| 全員が急にログアウトされた | `BETTER_AUTH_SECRET` が変わった | 意図した入れ替えなら仕様（3.14）。意図しない新しい版なら、その版を無効にして新しいリビジョンを作る |

```bash
# Cookie が返るか（デプロイ後の確認と同じ運営者のアカウントで。04 6章）。パスワードはコマンドの
# 引数と履歴に出さない（IFS= read -rs で前後の空白も含めて入れ、printf（シェルの組み込み）から
# 標準入力で渡す）。JSON は Bun の JSON.stringify で作るので、パスワードに " や \ があっても正しい
IFS= read -rs PASSWORD
printf '%s' "$PASSWORD" | \
  bun -e 'process.stdout.write(JSON.stringify({ email: "<運営者のメール>", password: await Bun.stdin.text() }))' | \
  curl -sS -i -X POST https://{DOMAIN}/api/auth/sign-in/email \
    -H 'content-type: application/json' -H 'origin: https://{DOMAIN}' --data-binary @- | grep -i '^set-cookie'
unset PASSWORD

# Cloud Run の環境変数
gcloud run services describe moonx-api-production --region=asia-southeast1 \
  --format="yaml(spec.template.spec.containers[0].env)"
```

### 3.13 招待のメールが届かない

上から順に確かめる。

1. Cloud Run の `MAIL_TRANSPORT` が `resend` か（3.12 のコマンド）
2. staging なら、宛先が `MAIL_ALLOWLIST` に入っているか（入っていなければ送らないのが仕様）
3. Resend の管理画面 → Emails に記録があるか。状態（Delivered・Bounced・Complained）を見る。記録が無ければ API 側で失敗している → Cloud Logging で `severity>=ERROR` を探す
4. Resend の管理画面 → Domains で `{DOMAIN}` が Verified か。DNS を確かめる

   ```bash
   dig +short TXT resend._domainkey.{DOMAIN}
   dig +short TXT _dmarc.{DOMAIN}
   ```

5. Resend の無料枠の上限（ADR-013）を超えていないか。超えると Resend が 429 を返す
6. 迷惑メールのフォルダに入っていないか

原因を直してから、招待を出し直す。

### 3.14 シークレットの入れ替え（漏れたときも）

Cloud Run はシークレットを起動のときに読む。値を変えたら新しいリビジョンを作る（Terraform がシークレットを `latest` の版で参照している前提）。

**共通の手順:**

1. 新しい値の版を足す（値を引数に書かない）

   ```bash
   read -rs VALUE; printf '%s' "$VALUE" | gcloud secrets versions add moonx-production-<名前> --data-file=-; unset VALUE
   ```

2. 同じイメージで新しいリビジョンを作る

   ```bash
   IMAGE="$(gcloud run services describe moonx-api-production --region=asia-southeast1 \
     --format='value(spec.template.spec.containers[0].image)')"
   gcloud run deploy moonx-api-production --image="$IMAGE" --region=asia-southeast1
   ```

3. 動作を確かめてから、古い版を無効にする（有効な版が増えると Secret Manager の費用が増える）

   ```bash
   gcloud secrets versions list moonx-production-<名前>
   gcloud secrets versions disable <VERSION> --secret=moonx-production-<名前>
   ```

4. 外部のサービスの側で、古い鍵を消す

**シークレットごとの違い:**

| シークレット | 入れ替えの影響と注意 |
|---|---|
| `BETTER_AUTH_SECRET`（`moonx-{env}-better-auth-secret`） | **全員がログアウトする**（ホーム画面に追加した PWA も）。漏れたときだけ替える。先に BCDX の窓口へ知らせる |
| `GOOGLE_CLIENT_SECRET`（`moonx-{env}-google-client-secret`） | 止まらない。Google のクライアントにシークレットを足す → 手順 1〜3 → Google 側で古いシークレットを無効にして消す |
| `RESEND_API_KEY`（`moonx-{env}-resend-api-key`） | 止まらない。Resend で新しいキー → 手順 1〜3 → Resend で古いキーを消す |
| `DATABASE_URL`・`DATABASE_URL_DIRECT`（Neon の所有者のロールのパスワード） | Neon でパスワードを替えると、古い接続文字列はすぐに使えない。替えたら直ちに `moonx-{env}-database-url`（手順 1）と、GitHub の環境 `{env}` の `DATABASE_URL_DIRECT`（`gh secret set DATABASE_URL_DIRECT --env {env}`。マイグレーション）を直し（どちらも `channel_binding=require` を外して入れる。SDD 2章「環境変数」の `DATABASE_URL`。取り出し方は 03 5.4 H・I）、手順 2。漏れたときは、続けて下の「漏れたときは DB の接続を切る」 |
| production の読み取り専用のロールのパスワード（バックアップ） | 利用者には影響しない。下の「バックアップの読み取り専用のロールの入れ替え」。漏れたときは、続けて下の「漏れたときは DB の接続を切る」 |
| 期限の切れた行を消すロールのパスワード（`moonx_cleanup`。環境ごと） | 利用者には影響しない。下の「期限の切れた行を消すロールの入れ替え」。漏れたときは、続けて下の「漏れたときは DB の接続を切る」 |

**CI のシークレットの入れ替え**（止まらない。Secret Manager の手順は要らない）: 置き場所の正は [SDD 2章「CI のシークレットと変数」](02-01_system-design-doc.md#環境変数)。下のコマンドはその置き場所に合わせている。どれも、各サービスで新しいトークンを作る → 入れる → 古いトークンを消す、の順。

| シークレット | 入れ方 |
|---|---|
| `SENTRY_AUTH_TOKEN`（リポジトリ） | `gh secret set SENTRY_AUTH_TOKEN` |

**バックアップの読み取り専用のロールの入れ替え:**

```bash
# パスワードは画面・コマンドの引数・シェルの履歴に出さない（03 5.4 E と同じ）
P=<Neon のプロジェクトの ID>
BRANCH=production   # 環境ごとのロールは、その環境のブランチ
uri="$(neon connection-string $BRANCH --project-id $P --database-name moonx --role-name moonx_owner)"
PGPASSWORD="${uri#*://*:}"; export PGPASSWORD="${PGPASSWORD%%@*}"   # 所有者のロールのパスワード（画面に出さない）
host="${uri#*@}"; host="${host%%/*}"; unset uri
ro_password="$(openssl rand -hex 24)"
psql -v ON_ERROR_STOP=1 "postgresql://moonx_owner@${host}/moonx?sslmode=require" <<SQL
ALTER ROLE moonx_backup_ro WITH PASSWORD '${ro_password}';
SQL
printf '%s' "postgresql://moonx_backup_ro:${ro_password}@${host}/moonx?sslmode=require" \
  | gh secret set DATABASE_URL_DIRECT --env production-backup
unset ro_password PGPASSWORD host

gh workflow run db-backup.yml                               # 新しい値で取れることを確かめる（6.2。取った時刻の名前の別のファイルになり、前のファイルを上書きしない）
```

**期限の切れた行を消すロールの入れ替え**（環境ごと。`TARGET` の環境のブランチの所有者のロールで行う）:

```bash
TARGET=production   # staging のときは staging
P=<Neon のプロジェクトの ID>
BRANCH=$TARGET
uri="$(neon connection-string $BRANCH --project-id $P --database-name moonx --role-name moonx_owner)"
PGPASSWORD="${uri#*://*:}"; export PGPASSWORD="${PGPASSWORD%%@*}"   # 所有者のロールのパスワード（画面に出さない）
host="${uri#*@}"; host="${host%%/*}"; unset uri
cleanup_password="$(openssl rand -hex 24)"
psql -v ON_ERROR_STOP=1 "postgresql://moonx_owner@${host}/moonx?sslmode=require" <<SQL
ALTER ROLE moonx_cleanup WITH PASSWORD '${cleanup_password}';
SQL
printf '%s' "postgresql://moonx_cleanup:${cleanup_password}@${host}/moonx?sslmode=require" \
  | gh secret set DATABASE_URL_DIRECT --env $TARGET-db-cleanup
unset cleanup_password PGPASSWORD host

gh workflow run db-cleanup.yml                               # 両方の環境のジョブが成功することを確かめる（6.1）
```

**漏れたときは DB の接続を切る:** ロールのパスワードを替えても、今つながっている接続は切れない。漏れた接続文字列で開いたままの接続は、そのまま読み書きし、ロックを持ち続けられる（`moonx_cleanup` のロックは SDD ADR-032 のトレードオフ）。漏れて替えたときは、その後に、そのブランチ（環境ごとのロールは、その環境のブランチ）の所有者のロールで、そのロールの接続を切る。`moonx_backup_ro`・`moonx_cleanup` の接続を切れるのは、そのロールの権限か `pg_signal_backend` の権限を持つロールだけ（PostgreSQL の `pg_terminate_backend`）。所有者のロールが `pg_signal_backend` を持つかに頼らないように、切る間だけ所有者のロールをそのロールに入れる（所有者のロールは、自分が作ったロールに自分を入れられる）。最後の SELECT が 0 を返せば、そのロールの接続は残っていない:

```bash
ROLE=moonx_cleanup   # バックアップのロールのときは moonx_backup_ro
read -rs PGPASSWORD; export PGPASSWORD   # 所有者のロールのパスワード
psql "postgresql://<所有者のロール>@<直接の接続のホスト>/moonx?sslmode=require" --set=ON_ERROR_STOP=1 \
  -c "GRANT $ROLE TO CURRENT_USER WITH INHERIT TRUE" \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '$ROLE'" \
  -c "REVOKE $ROLE FROM CURRENT_USER" \
  -c "SELECT pg_sleep(1)" \
  -c "SELECT count(*) FROM pg_stat_activity WHERE usename = '$ROLE'"
unset PGPASSWORD
```

所有者のロールのパスワードのときは、手順 2 の新しいリビジョンに替わった後に、所有者のロールで `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = current_user AND pid <> pg_backend_pid()` を流す（GRANT と REVOKE は要らない。API の接続も切れるので、その時に動いていたリクエストは失敗し、API はつなぎ直す）。

### 3.15 停止した利用者がログインしたまま

**症状:** 運営者が停止した利用者が、まだ画面を使えている。

**確認:**
- 管理画面で、その利用者が停止（`suspended`）になっているか
- DB に、その利用者のセッションの行が残っていないか（Better Auth のセッションのテーブル。SDD 6章）
- 開いたままの画面は、読み込み済みのデータを表示しているだけのことがある（次の API の呼び出しで失敗する）

**対処:**
- セッションの行が残っていれば消す（停止の処理でセッションを消すのが仕様。ADR-010）。停止をやり直す
- Better Auth のセッションのキャッシュ（Cookie）を使っている場合、その有効期間は DB を見ずに通る。直らなければ不具合として直す

### 3.16 スマホ（PWA）: 古い画面のまま・ホーム画面のアプリでログインが続かない

| 見え方 | 原因 | 対処 |
|---|---|---|
| 新しい版を出したのに、古い画面のまま | Service Worker が新しい版を待っている（ADR-031） | 画面の再読み込みの案内から読み込み直してもらう。案内が出なければ、ブラウザかホーム画面のアプリを閉じて開き直す |
| 古い画面からの保存だけ失敗する | API が古い版の画面との互換を壊した（ADR-006） | API を直して互換を戻す（項目を戻す、`/api/v2` に分ける） |
| iPhone で、ホーム画面のアプリと Safari でログインの状態が違う | iPhone では、ホーム画面のアプリと Safari でログインが別になる（2026-10-11 にユーザーが承知した仕様。ADR-031） | それぞれでログインしてもらう。招待のメールのリンクは Safari で開く |
| ログインだけ失敗 | — | 3.11・3.12 |

### 3.17 `make promote` が、どの書き込みのものか分からない記録で止まる

**症状:** `make promote` が、デプロイの記録の1つを挙げて止まる（`the record <名前> belongs to <コミット>, which did not write ...`・`the record <名前> says <コミット> wrote <SHA> ..., but it wrote ...`・`... holds <名前>, which is not a record make deploy-record writes for ...`）。その環境（staging の記録なら production も）の昇格の PR を作れず、戻すこともできない。

**原因:** `deploy.yml` は、自分が動いている書き込み（04 2章「デプロイの記録」）の記録だけを書く。`main` が PR の squash マージだけで変わるかぎり、どの記録もどれかの書き込みのものになる。そうならないのは、`make promote` が `origin` を読んだ後に昇格がマージされたとき（やり直せば通る）と、`main` の履歴が書き換わったときと、`deploy.yml` 以外の誰かがバケットに書いたとき。`make promote` が止まるのは、その記録がマイグレーションが当たった印かもしれないため（ADR-016）。

**確認:** まず `git switch main && git pull` で `main` の最新にしてから `make promote` をやり直す（上のマージの後なら、これで通る。記録の名前の形を変えた版より古い `make promote` は、新しい形を読めない。名前の形は SDD 2章「make ターゲット」の `deploy-record`）。まだ止まるなら、その記録をいつどの実行が書いたかを、Cloud Storage と `deploy.yml` の実行から調べる。Cloud Storage は、オブジェクトを書いたアカウントを残さない（データアクセスの監査ログは有効にしていない）。実行のログに出る記録の名前（`make deploy-record` が最後に `Recorded <名前>` と出す）は、`deploy.yml` が書いた証拠になるが、ログに無くても書かなかったことにはならない（下の対処）。

```bash
NAME='<止まったときのメッセージの記録の名前>'   # 例: staging/<SHA>/<書き込み>/2026-11-05T181703Z-migrating
# 1. いつ書かれたか（creation_time）
gcloud storage objects describe "gs://{GCP_PROJECT_ID}-moonx-deploys/$NAME"
# 2. 名前の書き込み（3つ目）が origin/main の履歴にあるか、そのコミットでの版のファイルの中身（名前の1つ目が環境、2つ目が SHA）
WRITE="$(cut -d/ -f3 <<<"$NAME")"
git fetch origin && git merge-base --is-ancestor "$WRITE" origin/main && echo "origin/main にある"
git show "$WRITE:deploy/$(cut -d/ -f1 <<<"$NAME")/version"
# 3. その書き込みの deploy.yml の実行（90日で消える）と、各実行のすべての試行のログ（再実行は試行が増え、
#    gh run view --log は最後の試行だけを出す）
gh run list --workflow=deploy.yml --commit="$WRITE" --json databaseId,attempt,createdAt,conclusion
for N in $(seq 1 <その実行の attempt>); do gh run view <RUN_ID> --attempt "$N" --log | grep -F "Recorded $NAME"; done
```

**対処:** `deploy.yml` が書いたものでないと確かめられたときだけ消す。確かめられるのは、次の2つの場合だけ。

- 名前の書き込みのコミットで、その環境の `deploy/{env}/version` の中身が名前の SHA と違う（ファイルが無いときも。2 の `git show`）: `deploy.yml` は、動いているコミット（書き込み）でのそのファイルの中身を記録の SHA に書くので、`deploy.yml` が書いたものではない
- 名前が、どの版の `make deploy-record` も書かない形（`git log -p -- Makefile` で、`deploy-record` が書いてきた名前の形を見る）

この2つのときは、運用の担当が自分のアカウントでその記録を消す（`gcloud storage rm "gs://{GCP_PROJECT_ID}-moonx-deploys/$NAME"`。デプロイのアカウントは作成しかできず消せない。消したものは7日のうちなら Cloud Storage の削除後の保持から戻せる）。書けたアカウントを、バケットとプロジェクトの IAM（`gcloud storage buckets get-iam-policy gs://{GCP_PROJECT_ID}-moonx-deploys`・`gcloud projects get-iam-policy {GCP_PROJECT_ID}`）から洗い出し、その人たちに確かめて原因（手で書いた・権限の付けすぎ）を直してから、`make promote` をやり直す。

ほかの場合は消さない（名前の書き込みのコミットが手元にも GitHub にも無い、またはその書き込みで版のファイルが名前の SHA を持つ。後者で `make promote` が止まるのは、その書き込みが `origin/main` の履歴から消えたか、`main` に squash マージでない取り込み（いくつかのコミットの push など）があったとき）。どれかの実行のどれかの試行のログに `Recorded <その名前>` があれば、`deploy.yml` が書いたもので、原因は `main` の履歴なので、その書き込みが `origin/main` から消えた・squash マージでない形で入った理由を調べて直す（`main` の保護が外れていないかも確かめる。03 5.4 H）。ログに無くても、`deploy.yml` が書かなかったことにはならない（実行は90日で消え、production の承認を待つ間にも日がたつ。記録を書いた直後に取り消された試行は名前を出さない）。どちらのときも、直せなければ5章のエスカレーション

### 3.18 写真のファイルが消えずに残った

**症状:** Cloud Logging に `photo removal failed`（`error`）が出ている。写真を替えたとき・消したとき・アカウントを削除したときに、DB はもう指していない写真のファイルを API が消せなかった（SDD 5.4 U3・U7。DB の変更は済んでいて、利用者には成功と答えている）。ファイルは URL を知る人にはそのまま開けるので、放っておくと、消したはずの写真が残り続ける（29 の本文に、アカウントの削除で写真が消えると書いてある）。

**対処:**
1. ログの `requestId` でその時刻の前後のログを見て（4章）、Cloud Storage の失敗か（権限・障害）を確かめる。権限なら ADR-024 のロールが Terraform のとおりかを `make infra-plan` で確かめる
2. DB が指している写真の一覧を、Neon の SQL Editor（production のブランチ）で取る: `select avatar_url from users where avatar_url is not null;`
3. バケットのファイルの一覧を取る: `gcloud storage ls -l gs://{GCP_PROJECT_ID}-moonx-production-avatars/`（2 の URL `https://storage.googleapis.com/{バケット}/{名前}` と `gs://{バケット}/{名前}` は同じファイル）
4. 2 に無いファイルのうち、作られてから1時間より古いものを `gcloud storage rm` で消す（新しいものは、写真を上げている途中で DB にまだ入っていないことがある。U3 はファイルを書いてから DB を変える）

---

## 4. ログ確認方法

### Cloud Logging（API）

```bash
SVC='resource.type="cloud_run_revision" AND resource.labels.service_name="moonx-api-production"'

# リクエスト ID で追う（利用者の画面の Ref は ID の先頭だけなので、部分一致の : で探す）
gcloud logging read "$SVC AND jsonPayload.requestId:\"<Ref>\"" --freshness=7d --format=json

# 利用者で追う
gcloud logging read "$SVC AND jsonPayload.userId=\"<USER_ID>\"" --freshness=1d --limit=50

# エラーだけ
gcloud logging read "$SVC AND severity>=ERROR" --freshness=1h --limit=20

# 5xx
gcloud logging read "$SVC AND jsonPayload.status>=500" --freshness=1h --limit=20

# 遅いリクエスト（ルートごとの遅さを見る）
gcloud logging read "$SVC AND jsonPayload.latencyMs>=1000" --freshness=1d --limit=50 \
  --format="table(timestamp,jsonPayload.route,jsonPayload.status,jsonPayload.latencyMs)"
```

### Cloud Run

```bash
# 直近のログ
gcloud run services logs read moonx-api-production --region=asia-southeast1 --limit=100

# 流しながら見る
gcloud beta run services logs tail moonx-api-production --region=asia-southeast1

# リビジョンとイメージ（SHA）
gcloud run revisions list --service=moonx-api-production --region=asia-southeast1 \
  --format="table(metadata.name,spec.containers[0].image,metadata.creationTimestamp)"

# どのリビジョンに流れているか
gcloud run services describe moonx-api-production --region=asia-southeast1 --format="yaml(status.traffic)"
```

### Cloud Monitoring（リクエストの件数）

Cloud Run のリクエストのログは保存しない（1章）。件数は、両方の環境で、このログを数えるログベースの指標（`moonx-api-{env}-requests` と、ステータスコードをラベル `status` に持つ `moonx-api-{env}-5xx`。SDD 11章）で見る。除外したログも数えるので、インスタンスに届かずに Cloud Run が返したものも入る。staging は、下のコマンドの指標の名前の `production` を `staging` にする。

```bash
# 5xx の件数（直近1時間、ステータスコードごと。何も出なければ0件）
START=$(bun -e 'console.log(new Date(Date.now() - 3600e3).toISOString())')
END=$(bun -e 'console.log(new Date().toISOString())')
curl -fsS -G -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  "https://monitoring.googleapis.com/v3/projects/{GCP_PROJECT_ID}/timeSeries" \
  --data-urlencode 'filter=metric.type="logging.googleapis.com/user/moonx-api-production-5xx"' \
  --data-urlencode "interval.startTime=$START" --data-urlencode "interval.endTime=$END" \
  --data-urlencode 'aggregation.alignmentPeriod=60s' \
  --data-urlencode 'aggregation.perSeriesAligner=ALIGN_SUM' \
  --data-urlencode 'aggregation.crossSeriesReducer=REDUCE_SUM' \
  --data-urlencode 'aggregation.groupByFields=metric.label.status' \
  | bun -e 'const { timeSeries = [] } = await Bun.stdin.json(); for (const s of timeSeries) console.log(s.metric.labels?.status ?? "all", s.points.reduce((n, p) => n + Number(p.value.int64Value), 0))'
```

全体の件数は、`filter` を `moonx-api-production-requests` にして `groupByFields` の行を外す。

### Neon

- コンソール → Monitoring: 接続数・CPU・休止の状態
- コンソール → Usage: 容量・計算時間
- コンソール → SQL Editor: 3.2・3.3 の SQL

### Sentry

- プロジェクト（`moonx-web` / `moonx-api`）と environment（`staging` / `production`）で絞る
- Issues の検索にリクエスト ID を入れて、Cloud Logging のログとつなげる（Sentry でのタグ名は SDD 11章）
- Cloud Logging で当たらない `Ref`（API の答えが無い Web 自身の失敗。描画の失敗など）: `moonx-web` を、もらった時刻と利用者の ID（`user.id:<USER_ID>`。Web はログインしている人の ID を Sentry の user に入れる。SDD 11章）で絞り、イベント ID の先頭8文字が `Ref` と同じイベントを開く。利用者の ID はメールから引く（Neon の SQL Editor で `select id from users where lower(email) = lower('<EMAIL>');`）。ログインしていない画面（1・2・招待のリンクの画面・29・30）の失敗は user を持たないので、時刻だけで絞る

### その他

- GCP コンソールのログ エクスプローラ: https://console.cloud.google.com/logs
- デプロイの実行: `gh run list --workflow=deploy.yml --limit=10`（90日で消える）
- デプロイの記録（どの版をいつ出したか。自動では消えない）: `gcloud storage ls "gs://{GCP_PROJECT_ID}-moonx-deploys/production/**"`（いつ書くかは 04 2章「デプロイの記録」、名前の形は SDD 2章「make ターゲット」の `deploy-record`）

---

## 5. エスカレーションフロー

連絡先は [04 7章](04_deployment-procedure.md)。アラートは一次対応の担当にメールで届く。

| 重さ | 例 | 動き出す目安 |
|---|---|---|
| S1 | 全員が使えない、データが消えた・漏れた | すぐ |
| S2 | 一部が使えない（メール・PDF・スマホだけ・Google ログインだけ） | 当日中 |
| S3 | staging だけ、見た目、回避できる | 次の作業日 |

### 流れ

1. 気づく（アラート・Sentry・利用者の連絡）。利用者からは画面の `Ref`・時刻・アカウントのメールをもらう（1章）
2. 範囲を確かめる（04 6章の確認、3章の該当の項目）。外部のサービスの障害でないか下の表で見る
3. 止める: 直前のデプロイが原因なら戻す（04 5章）
4. S1・S2 は BCDX の窓口に知らせる
5. 直す（作業ブランチ → staging → production の昇格）
6. 記録する: 起きたこと・原因・直したこと・次に防ぐこと（issue に残す）

### データが消えた・壊れたとき

1. 壊し続けているなら、先に止める（API を前のリビジョンに戻す。04 5.2）
2. Neon で、壊れる前の時点から新しいブランチを作る。中身を比べる前に、そのブランチで、ブランチの時点より後の削除を当て直す（下の「戻した後にアカウントの削除を当て直す」の「行だけを戻すとき」）。比べて、必要な行だけを production に戻す（同じ節の「行だけを戻すとき」の 3・4）。それが終わったら、そのブランチを消す（アカウントの削除で消した個人情報が、ブランチに残り続けないように。バックアップは30日で消える。SDD 7.2「個人情報」）
3. 全体を戻すときは、Neon の復元（Restore）で production のブランチを過去の時点に戻す。その時点より後に書かれたデータは消える。無料プランは戻せる期間が短い。戻したら、すぐに下の「戻した後にアカウントの削除を当て直す」を行う。戻す前の状態が別のブランチとして残っていれば（Neon のコンソールの Branches）、当て直す id をそのブランチから読む。そのブランチは、確かめた後すぐには消さず、戻した日から30日目に消す（2026-11-28 のユーザーの決定。6.1）。残すと、戻した時点より後に書かれた行を後から取り出せる。30日目に消せば、その後に production で削除したアカウントの個人情報も、バックアップと同じ30日でブランチから消える（SDD 7.2「個人情報」）。消す日は、記録の issue（「流れ」の 6）に書いておく。そのあいだにそのブランチから行を取り出すときは、下の「行だけを戻すとき」の 1〜5 で行う（比べる前に削除を当て直す。マイグレーションを当てるときは、そのブランチには当てず、そのブランチから作った子のブランチで行う。そのブランチは、行を戻し終えても30日目まで残す）。残っていなければ、id はアクセスログから読む。戻した後に `gh workflow run db-backup.yml` と `gh workflow run db-cleanup.yml` を動かし、バックアップが取れることと production のジョブが成功することを確かめる（戻した時点にロール（`moonx_backup_ro`・`moonx_cleanup`）やその権限、ビュー（`expired_sessions`・`stale_rate_limits`）の権限が無ければ失敗するので、03 5.4 E・K の SQL で作り直し、パスワードは 3.14 のそれぞれのロールの入れ替えの手順で新しくする）
4. 戻せる期間を過ぎていたら、`pg_dump` のバックアップから戻す（6.2。当て直しも 6.2 の手順に入っている）
5. 個人情報が漏れた可能性があれば、BCDX と相談して利用者に知らせる

### 戻した後にアカウントの削除を当て直す

DB を過去の時点に戻すと、その時点より後に削除したアカウント（SDD 5.4 U7）が、メール・表示名・写真の URL・自己分析・セッション・パスワードごと戻り、当て直すまではログインもできる。その時点より後に作って削除したアカウントは、行は戻らないが、本人あての招待のメールが戻る。29 の本文と design-spec 6.16 は、削除でこれらが消え、元に戻せないとする。戻したら、すぐに次を行う。扱いの正は design-spec 6.16、ターゲットの正は SDD 2章「make ターゲット」の `account-redelete`。

1. 当て直す id を、次の2つから集め、1つのファイル（下では `redelete-ids.txt`）に1行に1つずつ書く。2つの結果は重なってよい（ターゲットが1回にする）

   - 戻す前の状態の DB で、Neon の SQL Editor から下の SQL を流す。削除したアカウントの id と、U7 がメールを消した招待の id が出る（招待のメールを消すのは U7 だけ）。戻す前の状態の DB は、5章の 3 では戻す前の状態を残したブランチ、6.2 では切り替える前の production のブランチ。戻した時点より前の削除の分も出るが、ターゲットはそれを変えない

     ```sql
     select id from users where status = 'deleted'
     union all
     select id from invitations where email is null;
     ```

   - 戻した時点より後に U7 が 204 を返したアクセスログの `userId`（Cloud Logging。項目は SDD 8.3、保持は SDD 11章）。戻す前の状態の DB が読めないとき（壊れている・ブランチが残っていない）にも、アカウントの id が分かる。招待の id は分からない。6.2 では、戻した時点を、そのバックアップを取った `db-backup.yml` の実行が始まった時刻にする（ファイルの名前の時刻は取り終えた時刻）

     ```bash
     gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="moonx-api-production"
       AND jsonPayload.message="request" AND jsonPayload.route="POST /api/v1/me/delete" AND jsonPayload.status=204
       AND timestamp>="<戻した時点（UTC。2026-11-05T18:17:03Z の形）>"' \
       --freshness=31d --format='value(jsonPayload.userId)' >> redelete-ids.txt
     ```

   戻す前の状態の DB が読めないと、戻した時点より後に作って削除したアカウントあての招待は見つからない。戻した時点がログの保持より前なら、その間の削除も分からない。そのときは BCDX と相談して利用者に知らせる（5章の 5 と同じ）

2. 戻した DB でターゲットを動かす。手元は production に出している版（`deploy/production/version` の SHA）をチェックアウトして `make install` した状態にする（U7 の処理と DB のスキーマが production と合う）。接続文字列は `admin-create`（03 5.4 K）と同じく環境変数で渡し、引数に出さない

   ```bash
   DATABASE_URL="$(gcloud secrets versions access latest --secret=moonx-production-database-url)" \
   make account-redelete IDS_FILE=redelete-ids.txt
   ```

   production に繋いでいないブランチ（6.2 の切り替える前のブランチ、下の「行だけを戻すとき」のブランチ）に動かすときは、そのブランチのプール接続（`neon connection-string <ブランチ> --project-id <ID> --database-name moonx --role-name moonx_owner --pooled` か、Neon のコンソールの Connect。`channel_binding=require` は外す。SDD 2章「環境変数」の `DATABASE_URL`）を貼り付けて渡す: `read -rs DATABASE_URL; export DATABASE_URL`、`make account-redelete IDS_FILE=redelete-ids.txt`、`unset DATABASE_URL`

3. 出力を確かめる。最初の行の `Database:` が、当て直す DB のホストと名前であること（違えば `DATABASE_URL` の上書きが効いておらず、手元の `.env` の DB に繋いでいる）。id ごとに1行で、`account deleted again`（消し直した）・`account already deleted, nothing changed`（戻した DB でも削除済みだった）・`address removed from the invitation again`（招待のメールを消し直した）・`invitation already without an address, nothing changed`・`invitation kept its address, accepted by account <id> that is not deleted`（戻した招待のリンクから、当て直す前に登録し直した人の招待）・`no such account or invitation, nothing changed`（戻した時点より後に作られたアカウント・招待）のどれか。`left without an Owner:` の後の id のワークスペースは、Owner のいないまま残る（design-spec 6.16。28 の Workspaces では Owner の無いワークスペースとして出る）。途中の id で止まったら（`Stopped at`）、原因を直して同じファイルでもう一度動かす（済んだ id は何も変わらない）
4. 写真のファイルを、3.18 の 2〜4 で消す（どのアカウントも指していないファイルを消す手順。消し直したアカウントの写真が残っていても、戻した時点より後に上げて、戻した DB が指さなくなった写真も、ここで消える）
5. id のファイルを消す（`rm redelete-ids.txt`）。6.2 では、切り替えの後の当て直し（6.2 の 5）が済んでから消す

**行だけを戻すとき**（5章の 2 と、5章の 3・6.2 の 5 で残した戻す前のブランチから行を取り出すとき）: ブランチの時点より後に削除したアカウントは、ブランチではまだ削除されていない。そのままブランチの行を戻すと、そのアカウントの行（招待のメールを含む）が削除の前の状態で戻るので、比べる前にブランチで当て直す。

1. production で上の 1 の SQL を流して id を取る（この場合の「戻す前の状態の DB」は production）
2. ブランチの時点より後に production にマイグレーションを当てていれば（5章の 3 と 6.2 の戻す前のブランチを30日のあいだに使うとき）、そのブランチそのものには当てない。戻す前のブランチは、戻した時点より後に書かれた行の唯一の写しで、04 4.1 の contract のマイグレーションは列や表を消す。Neon のコンソールの Branches で、そのブランチの今の状態から子のブランチを作り、子に当てる（production に出している版をチェックアウトし、子の直接の接続（`channel_binding=require` は外す）を `DATABASE_URL_DIRECT` に渡して `make db-migrate`。比べる行の形が、チェックアウトした版の DB と同じになる）。ここから 4 までの「ブランチ」は、子を作ったときは子のこと。この節の上の番号の 2・3（ターゲットを動かして出力を確かめる）を、ブランチのプール接続に対して行う。ブランチのそのアカウントと招待が U7 の後と同じ状態になる（写真の 4 は要らない。ブランチは写真のファイルを持たない）
3. ブランチと production を比べ、必要な行だけを production に戻す。production で `status` が `deleted` の `users` の行と、`email` が null の `invitations` の行は、ブランチの行で上書きしない（削除の後の状態のため）
4. 戻した後に、1 より後の削除を探す: production で 1 の SQL をもう一度流し、1 の時刻より後に U7 が 204 を返したアクセスログの `userId`（上の 1 の `gcloud logging read`）も足す。1 に無かった id（比べている間に削除されたアカウントと、メールを消した招待）があれば、その id でブランチに 2 の当て直しをもう一度行い、3 で戻した行をブランチともう一度比べて、違う行はブランチの行に合わせ、ブランチで消えた行は production からも消す
5. id のファイルを消す。2 で子のブランチを作ったときは、子を消す（戻す前のブランチは30日目まで残す。5章の 3）

**Neon のブランチの親子**（2026-12-15 に使い捨ての Neon のプロジェクトと staging で確かめた）: Neon のブランチは、元にしたブランチ（親）のデータを共有する写し（子）で、子のあるブランチは消せない（`cannot delete branch that has children`）。

- production のブランチ（ほかのブランチを元にしない、プロジェクトの最初のブランチ）を自分の過去に戻すと（5章の 3）、戻す前の状態のブランチも、ほかのブランチを元にしないブランチとして残り、消せる。production の子の staging は、production の子のまま変わらない
- staging のブランチ（production を元にしたブランチ）を自分の過去に戻すと、戻した後の staging が、戻す前の状態のブランチの子になる。staging があるかぎり、そのブランチは消せない。2026-12-15 の練習で残った `staging_before_restore_20261215` がそれで、中の DB は消し、ブランチだけを残す（消すには staging を作り直すしかなく、作り直さない。2026-12-15 のユーザーの決定。production に利用者のデータが入った後は、3.3 の 2 の「staging を production から作り直さない」により、このブランチは残り続ける）
- Neon CLI の `neon branches create --parent <時刻>` は、時刻だけを渡すと、既定のブランチ（production）のその時点から作る。ほかのブランチのある時点から作るときは、Neon の API に `parent_id` と `parent_timestamp` を両方渡す（`neon api`。下の練習の 2）か、コンソールの Branches の Create branch で Parent を選び、Past data で時刻を選ぶ
- `neon connection-string` で所有者の接続を取るときは `--role-name moonx_owner` を付ける（03 5.4 E）

**staging での練習**（この節の当て直しを、本番の前に staging で通すとき）: staging のブランチそのものは戻さない（上のとおり、消せないブランチが残る）。戻す代わりに、過去の時点の staging から練習用のブランチを作り、その上で当て直し、終わったら消す。手順は上の「行だけを戻すとき」と同じ形になる。

1. 時刻 `<T>`（UTC）を控える。`<T>` より前からあるアカウントと、`<T>` より後に作るアカウント（どちらも招待から作る。staging は `MAIL_ALLOWLIST` のメールあて）を U7 で消す。招待は `<T>` より前に出しておく（後から作ったアカウントあての招待のメールが、当て直しで消えることを確かめるため）
2. staging の `<T>` の時点から練習用のブランチを作る。返ってくる JSON は接続文字列（パスワード入り）を含むので、そのまま画面に出さない

   ```bash
   P=<Neon のプロジェクトの ID>
   STAGING=$(neon branches list --project-id $P --output json | bun -e 'console.log((await Bun.stdin.json()).find(b => b.name === "staging").id)')
   neon api /projects/$P/branches -X POST \
     -d "{\"branch\":{\"name\":\"drill-<日付>\",\"parent_id\":\"$STAGING\",\"parent_timestamp\":\"<T>\"},\"endpoints\":[{\"type\":\"read_write\"}]}" \
     | bun -e 'const r = await Bun.stdin.json(); console.log(r.branch.name, r.branch.id, "on", r.branch.parent_id)'
   ```

3. 当て直す id を集める（この節の 1。「戻す前の状態の DB」は今の staging、アクセスログは `moonx-api-staging` で `<T>` 以後）。手元は staging に出している版（`deploy/staging/version` の SHA）をチェックアウトして `make install` した状態にし、練習用のブランチのプール接続で `make account-redelete` を動かし、出力を確かめる（この節の 2・3。`DATABASE_URL` は `neon connection-string drill-<日付> --project-id $P --database-name moonx --role-name moonx_owner --pooled` から `channel_binding=require` を外して渡す。SDD 2章「環境変数」の `DATABASE_URL`）。`<T>` より前からあるアカウントが `account deleted again`、後から作ったアカウントが `no such account or invitation, nothing changed`、その招待が `address removed from the invitation again` になる
4. 練習用のブランチを消す（`neon branches delete drill-<日付> --project-id $P`。子が無いので消せる）。id のファイルも消す

### 外部のサービスの障害

| サービス | 確かめる先 |
|---|---|
| Google Cloud | https://status.cloud.google.com |
| Vercel（`dwnfrc.app` の DNS） | https://www.vercel-status.com |
| Neon | https://neonstatus.com |
| Sentry | https://status.sentry.io |
| GitHub | https://www.githubstatus.com |
| Resend | Resend のステータスページ |

---

## 6. 定期メンテナンス

### 6.1 一覧

| タスク | 頻度 | 手順 |
|---|---|---|
| 依存パッケージの更新 | 月1回 | 更新 → `make lint`・`make typecheck`・`make test` → PR → staging → production（04 4.2）。Makefile が digest で固定する actionlint のイメージ（`ACTIONLINT_IMAGE`）と `apps/api/Dockerfile` の Bun のイメージは Dependabot が見ないので、ここで本家のリリースを見て上げる（Bun は `package.json` の `packageManager` と同じ版にする。`scripts/image-versions.test.ts` が確かめる）。actionlint が `concurrency` の `queue` を知る版（rhysd/actionlint の Issue #654）を出したら、上げるときに Makefile の `-ignore` を外す（SDD ADR-022） |
| Better Auth のセキュリティ修正 | 公開されたら数日以内 | GitHub で better-auth の Releases と Security advisories を Watch し、Dependabot alerts を ON にしておく。上げたら staging でログイン・招待・パスワード再設定を確かめる（ADR-010） |
| DB のバックアップの確認 | 週1回 | `db-backup.yml` が毎回成功し、バケットにファイルが増えているか（6.2） |
| 期限の切れた行の削除の確認 | 週1回 | `db-cleanup.yml` が毎日動き、両方の環境のジョブが成功しているか（`gh run list --workflow=db-cleanup.yml --limit=7`。止まっていると、期限の切れたセッションの行が IP と User-Agent ごと、古い回数制限の行がキーの IP ごと残る。SDD 7.2「個人情報」・ADR-032）。失敗していたら `gh run view <RUN_ID> --log-failed` で原因を見る。`permission denied` なら、そのブランチのロール `moonx_cleanup` の権限を 03 5.4 K の SQL で付け直す（2つのビューを作り直すマイグレーションの後も同じ。04 4.1）。`relation "expired_sessions" does not exist`（か `stale_rate_limits`）なら、そのブランチにビューが無いか、ロールが `public` を使えない（`GRANT USAGE` が無い）。所有者のロールで見てビューが無ければ、その環境に出している版（`deploy/{env}/version`）をチェックアウトし、そのブランチの直接の接続（所有者のロール）を `DATABASE_URL_DIRECT` に渡して `make db-migrate` で当ててから、権限を付け直す（どちらの場合も、権限を付ける SQL で直る）。接続の失敗なら、GitHub の環境 `{env}-db-cleanup` の `DATABASE_URL_DIRECT` を確かめる（入れ替えは 3.14） |
| バックアップを戻す練習 | 四半期に1回 | 6.2 の「戻す練習」 |
| 使用量・無料枠・ダッシュボードの遅さ・写真の消し残しの確認 | 週1回（Cloud Run の無料枠は月1回の費用の確認で見る） | 2章「定期に見るもの」 |
| KPI の集計の確認 | 月1回 | `kpi.yml` の月1回の実行が成功しているかを見て（`gh run list --workflow=kpi.yml --limit=1`）、実行の要約の件数を運営者に渡す（04 2章・SDD 11章）。失敗していたら `gh run view <RUN_ID> --log-failed` で原因を見る（接続の失敗なら 6.2 と同じ確かめ方。`CHECK_WORKSPACE_ID` が空・UUID でないと止まるので、そのときは 03 5.4 K のとおり入れ直す） |
| `change_history` の増え方 | 月1回 | 3.3 の SQL で大きさを見る。前の月からの増え方で、無料プランの容量（ADR-008）に届く時期を見積もる。近ければ Neon の有料プランか移行を決める（ADR-008） |
| Sentry の issue の棚卸し | 週1回 | 新しい issue・増えている issue を見て、直すか無視するかを決める |
| Artifact Registry の整理 | 月1回 | 古いイメージが自動で消えているか確かめる（下）。`deploy/staging/version`・`deploy/production/version` の SHA と、それぞれの直前の版（いちばん使う戻し先。04 4.1）が消えていないこと |
| 戻す前のブランチの削除 | DB を戻した日（6.2 では切り替えた日）から30日目（戻したときだけ） | 5章の 3 と 6.2「本番に戻すとき」の 5 で残した、戻す前の状態のブランチを、Neon のコンソールの Branches で消す（残す理由と期間は 5章の 3。30日残すのは 2026-11-28 のユーザーの決定）。そのブランチから作った子のブランチ（5章「行だけを戻すとき」の 2）が残っていれば、先に消す。消したら記録の issue に書く |
| IaC のずれの確認 | 月1回 | `make infra-plan ENV=shared`・`ENV=staging`・`ENV=production` に差分が無いこと（あれば CLI で変えたものを Terraform に入れる） |
| 費用の確認 | 月1回 | 予算（SDD 1章 Goal。予算アラートの金額は SDD 11章）と比べる（下） |
| アラートの通知の確認 | 四半期に1回 | Cloud Monitoring・Sentry から試しの通知を出し、メールが届くか |
| シークレットの入れ替え | `GOOGLE_CLIENT_SECRET`・`RESEND_API_KEY` と CI のトークン（`SENTRY_AUTH_TOKEN`）は年1回、漏れたらすぐ。`BETTER_AUTH_SECRET` は漏れたときだけ | 3.14 |
| OAuth クライアントの確認 | 年1回 | 使っていないクライアントは Google 側で消されることがある（local 用に注意）。同意画面の情報が古くないか |
| ドメインの更新 | 年1回（期限の1か月前） | Vercel で `dwnfrc.app` の自動更新が ON か、支払い方法が有効か。切れるとメールもアプリも止まる（ADR-013） |
| ドメインマッピングの証明書 | 月1回 | `gcloud beta run domain-mappings describe --domain={DOMAIN} --region=asia-southeast1`（staging は `stg.{DOMAIN}`）で、`Ready` と `CertificateProvisioned` が `True` か。証明書は Google が自動で更新するが、DNS が変わると更新に失敗する（3.9） |
| Search Console の所有の確認 | 年1回 | `dwnfrc.app` の確認の TXT が Vercel の DNS に残っているか（3.10 の `dig`）。消えると、ドメインマッピングを作り直せなくなる |

**Artifact Registry の確認:**

リポジトリ `moonx` と古いイメージを消す決まりは Terraform の `envs/shared` が持つ。

```bash
gcloud artifacts docker images list asia-southeast1-docker.pkg.dev/{GCP_PROJECT_ID}/moonx/api --include-tags
gcloud artifacts repositories describe moonx --location=asia-southeast1
```

**費用の確認（月1回）:**

| 見る先 | 見ること |
|---|---|
| Google Cloud の請求のレポート | Cloud Run（無料枠。ADR-007）・Secret Manager（ADR-007）・Artifact Registry の保存量・Cloud Storage（写真のバケット（ADR-024）とバックアップのバケット）・ネットワーク。見込みの費用は各 ADR |
| Neon・Resend・Sentry の管理画面 | 無料枠の中か（2章「定期に見るもの」） |
| GitHub | Actions の利用時間（private のリポジトリの無料枠） |
| ドメイン | 更新の費用（ADR-013） |

### 6.2 DB のバックアップ（`pg_dump` → Cloud Storage）

バックアップの仕組み（取り方・置き場所・残す期間）の正は [ADR-028](02-01_system-design-doc.md#adr-028-db-のバックアップは毎日の-pg_dump) と [SDD 2章「make ターゲット」](02-01_system-design-doc.md#make-ターゲット) の `db-backup`。ワークフロー `db-backup.yml` の中身は 04 2章。ここには確かめ方と戻し方を書く。

**取れているかを確かめる**（頻度は 6.1）:

```bash
gh run list --workflow=db-backup.yml --limit=7                                  # 毎回成功しているか
gcloud storage ls "gs://{GCP_PROJECT_ID}-moonx-backups/production/" | tail -n 3  # 新しいファイルがあるか
```

失敗していたら `gh run view <RUN_ID> --log-failed` で原因を見る。接続で失敗しているなら、GitHub の環境 `production-backup` の `DATABASE_URL_DIRECT`（production の読み取り専用のロール。03 5.4 E・H）を確かめる（入れ替えは 3.14）。

**バケットの設定を確かめる**（Terraform の `envs/shared`。03 5.4 G で最初に確かめ、変えたときにも見る）: 公開されていないこと（個人情報を含む）、書けるのはバックアップのワークフローが使うサービスアカウントだけで、そのアカウントはオブジェクトを作るだけ（消す・上書きする権限が無い。独自のロール `moonxBackupWriter`）であること、読めるのは運用の担当だけであること、古いファイルを消す期間が ADR-028 のとおりであること。

```bash
gcloud storage buckets describe gs://{GCP_PROJECT_ID}-moonx-backups
gcloud storage buckets get-iam-policy gs://{GCP_PROJECT_ID}-moonx-backups
```

ファイルの名前には、取った時刻（UTC。`production/2026-11-05T181703Z.dump` の形）が入る。同じ日に取り直すと別のファイルが増え、前のファイルは上書きされない（バックアップを書くアカウントは作ることしかできない。ADR-028）。`gcloud storage ls` は名前の順、つまり古い順に並べるので、最後の行が一番新しい。

**戻す練習**（頻度は 6.1。手元で行い、終わったら消す。ファイルの形式は SDD 2章「make ターゲット」の `db-backup`）:

```bash
gcloud storage ls "gs://{GCP_PROJECT_ID}-moonx-backups/production/" | tail -n 3
gcloud storage cp "<上の最後の行（一番新しいもの）の gs:// の URL>" ./restore.dump

make db-up
psql "postgres://moonx:moonx@localhost:5432/moonx" -c 'create database moonx_restore'
pg_restore --no-owner --no-privileges \
  --dbname="postgres://moonx:moonx@localhost:5432/moonx_restore" ./restore.dump
psql "postgres://moonx:moonx@localhost:5432/moonx_restore" -c 'select count(*) from change_history'

# 終わったら消す（個人情報のため）
psql "postgres://moonx:moonx@localhost:5432/moonx" -c 'drop database moonx_restore'
rm ./restore.dump
```

**本番に戻すとき（最後の手段）:** バックアップより後に書かれたデータは消える。

1. 戻すバックアップを選ぶ（ふつうは一番新しいもの。上の「戻す練習」の `gcloud storage ls` の最後の行）。Neon で新しいブランチを作って `pg_restore` し、中身を確かめる。切り替える前に、そのブランチで、バックアップを取った時点より後の削除を当て直す（5章「戻した後にアカウントの削除を当て直す」の 1〜3。id は今の production のブランチから読む）
2. そのブランチのプール接続を `moonx-production-database-url` に入れ（3.14 の手順 1）、直接の接続（所有者のロール）を GitHub の環境 `production` の `DATABASE_URL_DIRECT` に入れる（`gh secret set DATABASE_URL_DIRECT --env production`）。どちらも `channel_binding=require` を外して入れる（SDD 2章「環境変数」の `DATABASE_URL`。取り出し方は 03 5.4 H・I）
3. そのブランチに読み取り専用のロールが無ければ 03 5.4 E の SQL で作る（03 のコマンドのブランチ名 `production` を、このブランチの名前に読み替える）（あれば、パスワードを 3.14「バックアップの読み取り専用のロールの入れ替え」で新しくして、接続文字列を作る。ロールのパスワードは GitHub のシークレットの中にしか無く、読み出せない）。`pg_restore --no-privileges` では権限が戻らないので、すでにあるものへの権限を付ける SQL（03 5.4 E）も実行する。そのロールの直接の接続を GitHub の環境 `production-backup` の `DATABASE_URL_DIRECT` に入れる（`gh secret set DATABASE_URL_DIRECT --env production-backup`）。入れないと、次のバックアップは古いブランチを取る。期限の切れた行を消すロール `moonx_cleanup` も同じく、無ければ 03 5.4 K の SQL で作り（あれば権限を付ける SQL だけを流し、パスワードを 3.14「期限の切れた行を消すロールの入れ替え」で新しくする）、その接続を GitHub の環境 `production-db-cleanup` の `DATABASE_URL_DIRECT` に入れる（`gh secret set DATABASE_URL_DIRECT --env production-db-cleanup`）。入れないと、古いブランチの行を消し続ける
4. 新しいリビジョンを作る（3.14 の手順 2）。`gh workflow run db-backup.yml` で、新しいブランチからバックアップが取れることを、`gh workflow run db-cleanup.yml` で production のジョブが成功することを確かめる
5. 1 と 4 のあいだに古いブランチで削除されたアカウントの分を当て直す。古い production のブランチ（4 の後は使われていない）で 5章「戻した後にアカウントの削除を当て直す」の 1 の SQL をもう一度流して id のファイルを作り直し、新しい production に対して同じ節の 2・3 を行う（1 で済んだ id は何も変わらない）。続けて同じ節の 4・5（写真のファイルと id のファイル）を行う。古い production のブランチは、確かめた後すぐには消さず、切り替えた日から30日目に消す（2026-11-28 のユーザーの決定。5章の 3 の戻す前のブランチと同じ。その後の削除は新しいブランチにだけ当たり、古いブランチには消したアカウントの個人情報が残る。消す日は記録の issue に書いておく）。そのあいだに古いブランチから行を取り出すときは、5章「戻した後にアカウントの削除を当て直す」の「行だけを戻すとき」の 1〜5 で行う（マイグレーションを当てるときは、古いブランチには当てず、子のブランチで行う。古いブランチは、行を戻し終えても30日目まで残す）
