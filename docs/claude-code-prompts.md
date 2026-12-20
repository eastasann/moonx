# moonx — Claude Code プロンプト集

Claude Code のチャットに1つずつコピペして使う（`/draft:implement` はこのファイルを読んで1ステップずつ実行する）。
前のステップが完了・動作確認できてから次を投げること。
このファイルは派生物。docs/ のソース層から再生成でき、docs/ と食い違ったら docs/ が正。

このプロンプト集の範囲は、初期リリースの Web（スマホでは PWA）。ネイティブのアプリは含まない（PRD 6章のとおり、Web のデザインが固まったあとに /draft:feature で作る）。

ステップは5つの段階に分け、この順に進める（2026-10-11・2026-10-12 のユーザーの決定）:

1. Web（Step 1〜35）: 骨格 → DB → 共有のロジック → トークン・テンプレート・シード → API → 部品 → 画面。API は画面より先に全部作る。
   画面は PRD 4章の優先度に合わせ、Must（Step 23〜31）→ Should（Step 32〜34）→ Could（Step 35）の順に作る。
   画面は1つずつまとめて作るので、Must の画面にある Should や Could の操作も、その画面のステップで作る。
   5 ダッシュボード（Should）と 1 ランディング（Could）は、ログインとログアウトの行き先なので Must の段階で作る
2. PWA（Step 36）
3. 仕上げ（Step 37〜39）: 受入スイート・カバレッジ・docs との突き合わせ。公開の前に行う
4. インフラと CI/CD（Step 40〜41）
5. 公開（Step 42〜44）: 29・30 のページ（本文は apps/web/src/content/ にある）と、人の操作（アカウント・課金・DNS・承認）が要る。無人ループは Step 43 の前で止まる。
   29 プライバシーポリシーと 30 サポートは本文が無いと作れないので、画面の段階ではなくここ（Step 42）で作る

**チャット分割の目安:** 1ステップ = 1チャット。どのステップも、読む docs が1チャットに余裕を持って収まる大きさにしてある（プロトタイプでは、大きすぎるステップで仕様が劣化した）。

**どのステップにも共通の決まり:**

- 各プロンプトの最後の3行: 参照した docs と実装を突き合わせ、仕様を弱める変更を自分で決めず、自分で決めたことをすべて報告する（CLAUDE.md の Implementation Rules と docs/03_dev-setup.md 1章「実装のエージェントの決まり」。プロトタイプでは、無人ループが報告しないまま仕様を弱め、docs を実装に合わせて書き換えた）
- まだ無い画面への遷移: 遷移先の画面を作るステップが、screen_flow.mermaid と design-spec 5章（共通のナビ）・6.1（Next steps の押した先）・6.9（5 ダッシュボードの各ブロックの押した先。Ideas の行・「Show」・Due soon・Self analyses・Recent activity・Getting started）・6.15（7 と 8 の押した先）でその画面に入る遷移を調べ、すでにある画面からの入口（リンク・ボタン・メニュー）をつなぐ。遷移先ができるまで、遷移元には入口もルートも置かない
- ブラウザでの確認: Step 19 からは Playwright の E2E（e2e/）で確かめ、各ステップのゴールの確認を make test-e2e に入れる（無人ループでも確かめられるように）。E2E の土台は、Step 19 が Web だけで動く形で作り、Step 23 が API・DB・シードを足す
- 手元で確かめられない外部の経路（本物の Google ログイン・Resend・Cloud Storage・Sentry への送信）: そのステップでは差し替えた相手（テスト用のフックやサーバー）で確かめ、本物は Step 43 の staging で確かめる
- シード（design-spec 8章）: Step 6 で入れる。後の API のステップは、自分の対象の行がそのステップの処理の書く形と同じかを確かめ、違えばシードを直す

---

各Stepの見出し直下の `Status:` 行が進捗の記録先。値は次の3つで、無人ループの停止判定にも使われる:

- 空欄: 未着手
- `done YYYY-MM-DD`: 動作確認まで完了
- `blocked YYYY-MM-DD`: 着手したが、人の判断なしには閉じられない。直後の1行に閉じられない理由を具体的に書く

/draft:prep を再実行して作り直すときは、この行（とブロッカーの理由行）と追記されたステップを新版へ移送する。

## Step 1: モノレポ骨格と開発環境

Status: done 2026-10-12

```
docs/02-01_system-design-doc.md の2章（リポジトリ構成・環境と命名・環境変数・make ターゲット）と
ADR-017・ADR-022・ADR-025・ADR-030、docs/03_dev-setup.md の1章・3章・7章・10章に従って、
モノレポの骨格と開発環境を作ってください。

やること:
1. Bun workspaces のルート package.json（apps/*・packages/*、パッケージ名は @moonx/*）、共通の tsconfig、
   .gitignore（.env を除外。packages/ui-tokens/src/generated/ と apps/api/openapi.json はコミットする）
2. apps/api: ElysiaJS（Bun）。/api/health（SDD 5.14 の Z1。DB に触れず、version と env を返す）。
   起動時に環境変数を SDD 2章「環境変数」のとおり検査する（APP_ENV は必須で、無い値・知らない値では起動しない）
3. apps/web: TanStack Start の SPA モード（ADR-002）。Vite の /api を http://localhost:3000 へ転送し、
   envDir はリポジトリの直下。vanilla-extract の Vite プラグインを組み込む
4. packages/domain・schemas・db・i18n・ui-tokens・ui-web: package.json・tsconfig・入口の index.ts
   （中身は後のステップ。.gitkeep は置かない）
5. docker-compose.yml: PostgreSQL 17（localhost:5432）。docker/ の初期化 SQL で開発用の DB moonx と
   テスト用の DB moonx_test を作る
6. .env.example（直下）: SDD 2章「環境変数」の local の値
7. Biome（リントと整形）。画面にスタイルを書かない決まり（ADR-025）: apps/web の画面での
   @vanilla-extract/css の import を noRestrictedImports で禁止する。style 属性に値を書くことと
   JSX の中の生の文字列（SDD 9章）は scripts/check-screens.ts で見つけ、make lint から呼ぶ（スクリプトにもテストを書く）
8. テストの土台（ADR-022）: Bun test（domain・schemas・i18n・ui-tokens・scripts・db・api）、
   Vitest ＋ Testing Library（web・ui-web）。対象があるもの（/api/health、Web のルートの描画）にテストを書く。
   中身がまだ無いパッケージで make test-* が失敗しない設定にする（空のテストは書かない）。
   Playwright（@playwright/test）を開発の依存に入れる（make setup がブラウザを取ってくるため。E2E の土台は Step 19・23）
9. Makefile: SDD 2章「make ターゲット」の全ターゲットを、実コマンドへの薄い委譲として定義する。
   直下の .env を読み込んで各コマンドに渡す。以後の操作はすべて make 経由で行う。
   doc-lint は scripts/doc-lint.sh --docs を呼び、setup は git config core.hooksPath .githooks を含める
   （scripts/doc-lint.sh と .githooks/pre-commit は Phase 4 で配置済み）。
   対象を後のステップで作るターゲット（シード・トークン・Terraform・Dockerfile・昇格など）も SDD のとおりの
   実コマンドで書き、動くことはその対象を作るステップで確かめる（どのターゲットをどのステップが確かめるかを完了報告に書く）。
   make setup のうち .env の作成（.env.example のコピーと BETTER_AUTH_SECRET の乱数）はこのステップで動く形にし、
   それで手元の .env を作る。make test-api のテスト用の DB の作り直しは、この時点では空の DB を作り直すところまで動けばよい

まだ DB のスキーマ・画面・部品・認証・インフラは作らない。

make install と make db-up が通り、make dev で API と Web が起動して
curl http://localhost:3000/api/health と curl http://localhost:5173/api/health がどちらも 200 を返し、
make dev-api と make dev-web がそれぞれ単独でも起動し、make db-down で止まり、
make lint・make format・make typecheck・make test・make doc-lint が通る状態をゴールとする。
make setup の通しの確認は Step 6 で行う（シードとトークンの生成がまだ無いため）。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 2: DB スキーマとマイグレーション

Status: done 2026-10-12

```
docs/02-01_system-design-doc.md の6章（データモデル）・7.3（接続）・2章（DATABASE_URL_TEST の決まり・make ターゲットの
db-check）と ADR-008・ADR-009、docs/04_deployment-procedure.md 4.1（expand / contract）に従って、
DB のスキーマとマイグレーションを作ってください。

やること:
1. drizzle-orm を安定版の 0.45 系に、drizzle-kit をそれに合う版に固定する（ADR-009）
2. packages/db/src/schema.ts: 6.3 の Drizzle のスキーマを、全テーブル・列挙・check 制約・インデックスまで写す。
   6.3 が正。写している途中で記述の食い違いや欠けに気づいたら、写す前に 6.3 を直す（CLAUDE.md と /draft:implement の決まり。弱める直しになるなら止める）
3. packages/db/src/relations.ts（外部キーと同じ対応の relations()）
4. drizzle.config.ts と DB の接続モジュール（postgres.js、casing: "snake_case"。プールの設定は SDD 7.3）。
   drizzle.config.ts は DATABASE_URL を読む（make db-migrate は DATABASE_URL_DIRECT があればそれを DATABASE_URL に入れて渡す。Step 1 の Makefile）
5. make db-generate で最初のマイグレーションを作り、SQL を読んで 6.3 と合っているか確かめる
   （check 制約・一意制約・インデックスが入っていること）
6. make db-migrate で開発用の DB に当てる。テスト用の DB（DATABASE_URL_TEST）を作り直して当てる処理を、
   make test-api から使える形で用意する。DB の名前が _test で終わらない・URL にクエリ文字列があるときは作り直さない（SDD 2章）
7. make db-check（scripts/ に TypeScript で）: テストは一時的な Git のリポジトリで、既にあるマイグレーションの書き換え・削除、
   journal の行の書き換え・削除、BASE の最後の行より古い when と同じ when を、それぞれ失敗にすること、
   BASE に journal が無いとき（最初のマイグレーション）の扱いが SDD のとおりであることを確かめる

まだシード（Step 6）と API は作らない。

make db-generate → make db-migrate が通り、make db-studio が起動して 6.3 のテーブルが見え、テストで 6.3 の全テーブル・制約・インデックスがあることを確かめ、
テスト用の DB にも同じマイグレーションが当たり、db-check のテストが上の失敗の場合をすべて捕まえ、
make test・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 3: 計算と判定・共通の型・書式（packages/domain・schemas・i18n）

Status: done 2026-10-13

```
Web と API が同じコードを使う共有パッケージを作ってください（ADR-001）。

参照:
- docs/design-spec.md 1.2（書式: 相対の時刻・年の省略・負の金額・期限）・1.4（用語）・6.0.3（F/A/U の状態）・
  6.0.8（入力の規則）・6.1（確認項目の自動判定と Next steps）・6.4（計算と主要指標・書式）・8.3（検算用データ）
- docs/02-01_system-design-doc.md 5.1（共通の決まり）・5.2（共通の型）・6.3 の末尾（buildKeyMetrics() など保存する
  スナップショットを作る関数）・6.4（保存しないもの）・8.1（エラーコード）・9章（i18n）・10章（テスト）

やること:
1. packages/domain（純粋関数。DB にもフレームワークにも依存しない。入出力の型は SDD 5.2 に合わせる）:
   - 損益の計算（下限と上限・Unknown・未入力・既定値の使用・警告を含む）と主要指標（buildKeyMetrics()）
   - 確認項目6つの判定（基準値はテンプレートから引数で受け取る）と Next steps
   - F/A/U の状態と内訳、工程（Stage）の決定
2. packages/schemas: SDD 5.2 の共通の型の Zod v4 スキーマ、design-spec 6.0.8 の入力の規則、
   8.1 のエラーコードの一覧。エンドポイントごとの入出力のスキーマは、そのエンドポイントを作るステップで足す
3. packages/i18n: i18next の初期化（Web と API で共有）、locales/en/ のカタログの置き方（SDD 9章）、
   書式関数（en-PH。金額・件数・率・日付・時刻。design-spec 1.2 と 6.4）
4. テスト（Bun test。make test-domain）: 8.3 の検算データが期待値どおりになる固定のテスト、下限・上限の伝播、
   端数、確認項目6つの全状態、Next steps の優先順、F/A/U の状態と内訳、工程、スキーマの境界値、書式

まだ作らないもの: Pitch Deck の組み立て（Step 15）、AI 書き出し・取り込みの書式（Step 16）。

make test-domain が通り、8.3 の期待値（損益分岐 180.1件/月・6.9件/日、Expected の営業利益 ₱18,490、
回収 9.2か月、単純 ROI 130.9% など、表のすべての行）をテストが再現し、packages/domain の行カバレッジが
95% 以上で、make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 4: デザイントークンの生成（packages/ui-tokens）

Status: done 2026-10-14

```
docs/06_design-tokens.json から、Web と PDF のテーマと PWA のアイコン・マニフェストを生成する仕組みを作ってください。

参照:
- docs/06_design-tokens.json（正）
- docs/design-spec.md 1.2（サービス名。マニフェストの名前）・4.4（ビジュアルの方針・アプリのアイコン）
- docs/02-01_system-design-doc.md ADR-018・ADR-025（生成物と手で書くファイルの分け方）・ADR-031（マニフェストとアイコンの作り方）・
  10章（デザイントークンの行）

やること:
1. make tokens: 06 を読み、packages/ui-tokens/src/generated/ に次を作る
   - vanilla-extract のテーマ（ライトとダーク。semantic 層だけを公開する）
   - react-pdf 用のテーマ（semantic.print）
   - PWA のマニフェストとアイコン（SVG と、sharp で作る PNG。ADR-031 の一覧）
2. packages/ui-tokens/src/types.ts（手で書く。ADR-025）
3. 検査（make tokens と make test-domain）: エイリアスの参照先が実在し循環しないこと、semantic がエイリアスだけで
   あること、意味色のコントラスト（WCAG AA。検査の対象に無い色の組が増えたら失敗）、生成物が 06 と一致すること、
   Web のテーマが vanilla-extract でコンパイルできること、types.ts の値が 06 と合っていること
4. CI が「make tokens で差分が出たら失敗」できる形にする（ADR-018。CI 自体は Step 41）

まだ部品（Step 19〜22）と Service Worker（Step 36）は作らない。

make tokens が通って生成物ができ、もう一度動かしても差分が出ず、make test-domain・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 5: テンプレートのファイルと、取り込み・公開の処理

Status: done 2026-10-14

```
BCDX のテンプレートのファイルと、それを DB に取り込んで公開する処理を作ってください。取り込みと公開の処理は、
運営者の API（AD6・AD10。Step 18）とシード（Step 6）が同じものを使う。

参照:
- docs/02-01_system-design-doc.md 5.13（テンプレートのファイル AD10 の書式と、そのスキーマの置き場所・取り込みの決まり・
  AD6 の公開前の検査と公開）・6章
- docs/design-spec.md 6.0.7（テンプレートの版）・6.0.8（27 の入力の規則）・6.3（費用の初期行）・6.11〜6.13（自己分析・
  プランの小項目と表の列・実行管理の初期行）・6.17（ファイルの取り込みの拒み方）・9.1・9.3
- docs/drive-templates/（Drive の原本の写し。転記の元）

やること:
1. テンプレートのファイルの Zod スキーマ（packages/schemas。SDD 5.13）
2. data/templates/bcdx/self-analysis.json・plan.json（validation.json は Step 5b に分けた）: docs/drive-templates/ から、
   AD10 の書式で転記する。設問・Example・ヒント・小見出しとガイダンス・実行管理の初期行・
   AI 用プロンプト（自己分析だけ）を、原本の文面のまま写す（確認項目の基準値と費用の初期行は検証のファイルなので Step 5b）。
   design-spec が決めた構成（6.12・6.13 の小項目・表の列・初期行）と
   原本が食い違う所は、どちらを正にするかが仕様の決定なので、写す前に止める（無人ループでは blocked と理由）
3. packages/db: ファイルを検査して下書きの版を作る取り込みの処理、公開の前の検査（AD6 validate）、公開（AD6 publish）
4. テスト（make test-api。packages/db のテストは DATABASE_URL_TEST の DB を使う）: 2つのファイルが書式どおりで
   取り込めること、AD6 の検査を通って公開できること、書式の誤り（種類違い・読めない内容）を design-spec 6.17 のとおりに拒むこと、
   原本の設問の数（自己分析36問など）とファイルの数が合うこと

まだシード（Step 6）と運営者の API（Step 18）は作らない。

2つのファイルがテスト用の DB に取り込めて AD6 の検査を通って公開でき、make test・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 5b: 検証のテンプレートのファイル

Status: done 2026-10-14

```
BCDX の検証のテンプレートのファイル data/templates/bcdx/validation.json を作り、Step 5 の取り込み・検査・公開の処理で
入れられることを確かめてください（Step 5 から分けた）。

参照:
- docs/02-01_system-design-doc.md 5.13（テンプレートのファイル AD10 の書式）
- docs/design-spec.md 6.0.3（F/A/U を付ける設問）・6.1（確認項目の基準値）・6.2（02 の出し分けと回答の型）・6.3（費用の初期行とキー）・
  6.6（設問 ID）・9.3（転記の決まり）
- docs/drive-templates/business-idea-validation.txt（原本の写し。転記の元）

やること:
1. data/templates/bcdx/validation.json: 01・02・04・08・10 の設問（6.6 の ID。どれも F/A/U を付ける。02 CATEGORY は短文、OCEAN は
   Red / Blue / Mixed の選択、RED_1–4 は OCEAN が Red か Mixed、BLUE_1–3 は Blue か Mixed のときだけ出す）、セクションの名前と
   ガイダンス、費用の初期行（6.3 のキー）、確認項目の基準値（6.1 の既定値）を、9.3 の転記の決まりで原本から写す。AI 用プロンプトは空。
   design-spec が決めたこと（6.1 の基準値、6.2 の選択肢と出し分け、6.3 の初期行、6.6 の設問 ID）と原本が食い違う所は、
   どちらを正にするかが仕様の決定なので、写す前に止める（無人ループでは blocked と理由）
2. テスト（make test-api）: 取り込めて AD6 の検査を通って公開できること、原本の設問の数（01 が10問、02 が15問、04 が2問、08 が1問、
   10 が6問）と問いの文が原本と合うこと、費用の初期行が 6.3 のキーと名前のとおりであること

まだシード（Step 6）と運営者の API（Step 18）は作らない。

validation.json がテスト用の DB に取り込めて AD6 の検査を通って公開でき、make test・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 6: デモデータのシード

Status: done 2026-10-15

```
docs/design-spec.md 8章（デモデータ仕様）のデモデータを入れるシードを作ってください。

参照:
- docs/design-spec.md 8章（8.1 のパスワードの決まりを含む）・6.0.5（変更履歴）
- docs/02-01_system-design-doc.md 2章「make ターゲット」の db-seed・db-reset・setup、6.3（スナップショットの形と、それを作る
  domain の関数）・6.5（データのルール）
- docs/03_dev-setup.md 3章

やること:
1. packages/db のシード: テンプレートは Step 5・5b のファイルを Step 5 の取り込みと公開の処理で入れる。8.1〜8.4 のユーザー・ワークスペース・招待・
   アイデア・検証・自己分析・プラン・版・実行管理・判定・決定ログ・コメント・通知・変更履歴を、8章の「見せたい状態」が
   画面で開ける形で入れる。スナップショット（決定ログ・版）は Step 3 の domain の関数（buildKeyMetrics() など）で作る。
   パスワードは better-auth/crypto の hashPassword で作る（Step 8 で使う Better Auth と同じ版に固定する）
2. APP_ENV=local のときだけ動く。何度動かしても行の id が変わらない（SDD 6.5）
3. make setup を通しで動かし、.env の雛形・DB・マイグレーション・シード・トークン・Playwright のブラウザ・Git のフックまで
   そろうことを確かめる。まっさらな状態は、一時的な git worktree に、Docker の compose のプロジェクト名とポートを分けて作る
   （手元の .env と DB には触れない）
4. テスト（make test-api）: シードのあとで、8章の各アイデアが表の状態（確認項目・工程・判定・プランの版など）になっていること。
   後の API のステップが、自分の対象の行の形をこのテストで確かめ直す

まだ API（Step 7 以降）は作らない。

一時的な worktree のまっさらな状態（.env と DB が無い）で make setup が通り、テストで 8章の状態を確かめ、make db-seed を2回動かしても
同じ id になり、make db-reset が通り、make test・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 7: API の入口（ログ・エラー・回数制限・セキュリティ・Sentry・OpenAPI）

Status: done 2026-10-15

```
すべてのリクエストが通る API の入口の仕組みを作ってください。認証（Step 8）と認可（Step 9）の前の土台。

参照:
- docs/02-01_system-design-doc.md 2章（環境変数）・5.1（共通の決まり）・5.14（死活確認）・7.2（呼び出し元の IP・CSRF・
  セキュリティヘッダー・レート制限・個人情報）・8.1（エラー）・8.3（ログ）・11章（Sentry）、ADR-005・ADR-006・ADR-023・ADR-029

やること:
1. 入口のプラグイン（ADR-029 の②）: 呼び出し元の IP の決め方（X-Forwarded-For の右端）、リクエスト ID、
   1行1つの JSON のアクセスログ（8.3）、/api/auth/* の本体の大きさの上限
2. エラーの形（8.1）と、ログの重さの決まり（8.3）
3. 回数制限の仕組み（rate_limits テーブル。キー・上限・時間の幅は 7.2。個々の上限は、その対象を作るステップで付ける）
4. CSRF の検査とセキュリティヘッダー（7.2）
5. Sentry（API。ADR-023・11章。environment・release・タグ。7.2「個人情報」のとおり、利用者の情報・Cookie・ヘッダー・本文・
   クエリ・ブレッドクラムを送らず、URL から招待のトークンを消す）
6. Z2 /api/health/db（IP ごとの回数制限）、OpenAPI（Z3 /api/docs は staging だけ。make openapi で apps/api/openapi.json を作る）
7. テスト（make test-api）: IP の決め方（左側を偽っても右端を使う）、エラーの形、ログの項目、回数制限の数え方と 429、
   CSRF、セキュリティヘッダー、Sentry に送る前の処理が 7.2 の項目を消すこと（送り先は差し替えて確かめる）、Z2

まだ作らないもの: Better Auth（Step 8）、認可・楽観ロック・変更履歴（Step 9）、ほかのエンドポイント。

curl で /api/health・/api/health/db が 7.2 のヘッダー付きで返り、/api/docs が staging だけで開くことを、設定を直接組み立てる結合テストで確かめ、
make openapi で差分が出ず、make test-api・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 8: 認証（Better Auth と招待制）

Status: done 2026-10-15

```
Better Auth で認証を作ってください。仮の認証は作らない。

参照:
- docs/02-01_system-design-doc.md 5.4（A1〜A8・招待制）・5.13（最終利用日の間隔）・7.2（ログインの回数制限・Cookie）・8.1、ADR-010・ADR-013（メール）・ADR-029
- docs/design-spec.md 2.1（ロール）・6.16（認証の流れと文言）

やること:
1. Better Auth（Drizzle アダプター。メール＋パスワード、Google。ADR-010）を /api/auth/* に置き、入口のプラグインが決めた IP を読ませる
2. 招待制をフックで強制する（招待の無いメールの新規登録と Google ログインを拒む）
3. セッション、パスワードの再設定（A6・A7）、パスワードの変更（A8）、ログインの回数制限（ADR-029・7.2）
4. メール（MAIL_TRANSPORT。local はコンソール、staging は MAIL_ALLOWLIST のメールだけ、production は Resend）
5. users.last_active_at の更新（ログイン中の利用で、SDD 5.13 の間隔で間引いて書く）
6. テスト（make test-api）: メール＋パスワードのログインとログアウト、招待の無い登録の拒否、Google ログインのフック
   （Google への通信は差し替えて確かめる。本物は Step 43）、パスワードの再設定、回数制限、メールの送り分け
   （Resend は差し替えた HTTP の相手で確かめる）、last_active_at の間引き

まだ作らないもの: 招待のリンクからの登録と受諾の API（U4〜U6。Step 9）、認可（Step 9）。

シードのユーザーで curl からログインしてセッションの Cookie が取れ、ログアウトでき、パスワードの再設定のリンクが API のログに出て
それで再設定でき、GOOGLE_CLIENT_ID が空の local でも API が起動し（staging と production では起動しない）、
make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 9: 認可・楽観ロック・変更履歴・通知の共通の処理と、招待の受諾

Status: done 2026-10-15

```
以後の API のステップが使う共通の処理と、招待のリンクからの登録と受諾を作ってください。

参照:
- docs/02-01_system-design-doc.md 5.1・5.4（U4〜U6）・5.11（通知を作る条件）・5.13（make admin-create・ワークスペースの最終利用日）・
  6.3（workspaces.last_active_at）・7.1（権限マトリクス）・8.1、ADR-005（ルートの宣言）・ADR-019・ADR-020
- docs/design-spec.md 2.2（権限マトリクス）・6.0.2（同時編集）・6.0.5（変更履歴）・6.15（通知）・6.16（招待の受諾）

やること:
1. 認可のプラグイン（ADR-005）: 各ルートが open / signedIn / operator / scoped / located を宣言し、プラグインがまとめて確かめる。
   宣言の無いルートがあれば API は起動しない。アーカイブ済みの扱い（7.1）もここで行う
2. 楽観ロック（ADR-019）と変更履歴（ADR-020 の withHistory。batchId を含む）の共通の処理。回答などの保存は、
   トランザクションを受け取る関数にする（AI の取り込みが1つのトランザクションでまとめて保存するため。Step 16）。
   workspaces.last_active_at の更新もここで行う
3. 通知を作る共通の処理（SDD 5.11 の条件。判定・版の保存・Go / No-Go・メンション・コメントの各ステップが使う）
4. U4〜U6: 招待のリンクの確かめ・新規登録・受諾。make admin-create（SDD 2章）
5. テスト（make test-api）: 宣言の無いルートで起動しないこと、7.1 の権限マトリクスの表駆動テストの土台（この時点の行）、
   アーカイブの 409、楽観ロックの衝突、変更履歴が1件ずつ増えること、招待の受諾（期限切れ・使用済み・別のメール）、
   U5 の回数制限（7.2。ログインと同じ IP ごとの枠）、admin-create

まだ作らないもの: アカウント・ワークスペースの API（Step 10）、ほかの API、画面。

シードの招待（demo-invite-pending）で curl から新規登録して受諾でき、期限切れの招待（demo-invite-expired）が拒まれ、
make admin-create でリンクが出てそこから運営者を作れ、make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 10: API: アカウントとワークスペース

Status: done 2026-10-15

```
docs/02-01_system-design-doc.md 5.4（U1〜U3・U7〜U9）と 5.5（W0〜W5・W7・W8。W6 は欠番）の API を作ってください。

参照:
- docs/02-01_system-design-doc.md 5.1・5.4・5.5・7.1・7.2（ユーザーごとの回数制限）・8.1、ADR-024（プロフィール写真）、
  2章（AVATAR_BUCKET）
- docs/design-spec.md 6.16（アカウントとワークスペースの振る舞い・アカウントの削除）・2.2

やること:
1. U1〜U3・U7〜U9: 自分の情報、プロフィール写真（ADR-024。sharp。local は SDD 2章の AVATAR_BUCKET の local の値のとおり。
   Cloud Storage への保存は差し替えた相手で確かめ、本物は Step 43）、パスワードの変更、アカウントの削除（design-spec 6.16）
2. W0〜W5・W7・W8: ワークスペースの作成と設定、メンバーとロール、招待の発行・再送・取り消し、メンションの候補
3. 回数制限（7.2）: W4・W5・U7
4. packages/schemas に入出力のスキーマを足し、make openapi で apps/api/openapi.json を作り直す
5. シードの対象の行が、ここで作った処理の書く形と同じかを確かめる（違えばシードを直す）
6. テスト: 全エンドポイントの正常系、7.1 の権限マトリクスの表駆動テストの行、回数制限、アカウントの削除

まだ作らないもの: アイデア以降の API、画面。

シードのデータに curl で各エンドポイントを呼んで 5.4・5.5 どおりの応答が返り、
make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 11: API: アイデア・検証の中心・判定・ダッシュボード

Status: done 2026-10-15

```
コアフローの API を作ってください（PRD 4章の Must）。

参照:
- docs/02-01_system-design-doc.md 5.1・5.6（ダッシュボードとアイデア）・5.7 の V1〜V5・V18・V19・5.11（判定の通知）・7.1・8.1
- docs/design-spec.md 6.0.2（自動保存と同時編集）・6.0.3（F/A/U と根拠）・6.1（13 検証ホーム）・6.2（11 設問フォーム）・
  6.5（19 判定）・6.8（アイデアの作成・複製・アーカイブ）・6.9（5 ダッシュボード）

やること:
1. I1〜I4: アイデアの一覧・作成（検証と費用の初期行も作る）・更新・複製・アーカイブと戻し
2. V1〜V5: 検証ホームの集約（確認項目・内訳・主要指標・Next steps は packages/domain で計算する）、
   セクションの設問、回答の保存（楽観ロック・変更履歴）、根拠の付け外し
3. V18・V19: 判定の材料と判定の記録（決定ログの行と、判定の通知）
4. D1〜D4: ダッシュボード
5. スキーマと make openapi。シードの対象の行の形を確かめる
6. テスト: 全エンドポイントの正常系、権限マトリクスの行、楽観ロックの衝突、変更履歴、アーカイブの 409、複製、判定の通知

まだ作らないもの: 調査ログ・競合・前提とリスク・費用・損益の API（Step 12）、画面。

シードの Piaya Gift Box Delivery で V1 が design-spec 6.1 の内容を返し、V19 で判定を記録すると決定ログの行と通知ができ、
make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 12: API: 検証のワークシート（調査ログ・競合・前提とリスク・費用・損益）

Status: done 2026-10-15

```
docs/02-01_system-design-doc.md 5.7 の V6〜V17 を作ってください（PRD 4章の Must）。

参照:
- docs/02-01_system-design-doc.md 5.1・5.7・7.1・8.1
- docs/design-spec.md 6.0.2・6.0.3・6.3（17 費用）・6.4（18 損益・シナリオ）・6.10（14・15・16）

やること:
1. V6・V7: 調査ログ
2. V8・V9: 競合と代替
3. V10・V11: 前提とリスク
4. V12〜V14: 費用（Empty の行の追加、価格の%の行を含む）
5. V15・V16: 損益の入力と計算結果（packages/domain で計算する）
6. V17: 並べ替え
7. スキーマと make openapi。シードの対象の行の形を確かめる
8. テスト: 全エンドポイントの正常系、権限マトリクスの行、楽観ロック、変更履歴、8.3 の入力で V15 が期待値を返すこと

まだ作らないもの: 自己分析以降の API、画面。

シードのデータに curl で各エンドポイントを呼んで 5.7 どおりの応答が返り、
make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 13: API: 自己分析

Status: done 2026-10-15

```
docs/02-01_system-design-doc.md 5.8（S1〜S7）の API を作ってください。

参照:
- docs/02-01_system-design-doc.md 5.1・5.8・7.1・8.1
- docs/design-spec.md 6.2（自己分析の追加の決まり）・6.11（10 自己分析ホーム・12 メンバーの自己分析・共有）

やること:
1. S1〜S5: 自己分析（最初に開いたときに作る）・セクション・回答の保存・完了と再開・共有
2. S6・S7: メンバーの自己分析（共有したものだけを読める。共有していないメンバーは名前だけ）
3. スキーマと make openapi。シードの対象の行の形を確かめる
4. テスト: 全エンドポイントの正常系、権限マトリクスの行、共有の範囲、変更履歴

まだ作らないもの: プラン以降の API、画面。

シードの Ana・Kenji・Grace の自己分析が design-spec 8.1 の状態で返り、共有していない Kenji の回答を Owner が読めず、
make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 14: API: プランと実行管理

Status: done 2026-10-15

```
docs/02-01_system-design-doc.md 5.9 の P1〜P11 を作ってください。

参照:
- docs/02-01_system-design-doc.md 5.1・5.9・5.11（版の保存と Go / No-Go の通知）・7.1・8.1
- docs/design-spec.md 6.12（プランと検証からの引き継ぎ・版・Go / No-Go・下書きの作成）・6.13（実行管理）

やること:
1. P1〜P3: プランの作成（検証からのコピー・実行管理の初期行）・更新・アーカイブ
2. P4・P5: 項目と回答（消えた列の値を隠して残す決まりを含む）
3. P6〜P8: 版の保存（スナップショット）と Go / No-Go（決定ログの行と通知）
4. P9〜P11: 実行管理
5. スキーマと make openapi。シードの対象の行（プラン・版・実行管理）の形を確かめる
6. テスト: 全エンドポイントの正常系、権限マトリクスの行、変更履歴、版のスナップショット、通知

まだ作らないもの: Pitch Deck（Step 15）、AI（Step 16）、画面。

シードの Piaya Gift Box Delivery の Plan A・Plan B と Student Study Café が design-spec 8.2 の状態で返り、
make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 15: API: Pitch Deck と PDF

Status: done 2026-10-15

```
Pitch Deck の組み立てと PDF を作ってください。

参照:
- docs/design-spec.md 6.14（23 Pitch Deck。スライドと素材・1分版と5分版）
- docs/02-01_system-design-doc.md 5.9（P12・P13）・7.2（P13 の回数制限）・ADR-012（react-pdf・フォント・数字の字送り）・10章
- docs/06_design-tokens.json の semantic.print

やること:
1. packages/domain の buildPitchDeck()（design-spec 6.14 の各スライドの素材の決まり）
2. P12・P13（react-pdf。Step 4 の PDF のテーマ。常にライトの配色。P13 の回数制限）
3. スキーマと make openapi
4. テスト: buildPitchDeck() の各スライドの素材と省き方（make test-domain）、PDF が作れること（ページ数と文字の抽出）と
   数字の字送りが等幅であること（make test-api）、回数制限

まだ作らないもの: AI（Step 16）、画面。

シードの Piaya Gift Box Delivery の Plan A で 1分版と5分版の PDF が作れ、全スライドが埋まり、
make test-domain・make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 16: API: AI 書き出し・取り込み

Status: done 2026-10-15

```
AI 往復（コア）の書式と API を作ってください（PRD 4章の Must）。

参照:
- docs/design-spec.md 6.6（24 AI 書き出し。Markdown と JSON の書式・設問 ID）・6.7（25 AI 取り込み。振り分け・差分・反映）・
  6.0.7（移行で隠れた設問）
- docs/02-01_system-design-doc.md 5.10（X1〜X3）・7.1・7.2（X1・X3 の回数制限）・8.1・10章

やること:
1. packages/domain: 書き出しの Markdown と JSON の生成（自己分析・検証・プラン）、parseAiReply() と matchBlocks()
2. X1〜X3: 書き出し、取り込みの材料、反映（Step 9 のトランザクションを受け取る保存の処理を使い、1回の反映を
   1つのトランザクションと1つの batchId にまとめる。衝突は SDD 5.10 の形で返す）。回数制限
3. スキーマと make openapi
4. テスト: 書式の生成と解析（design-spec 6.6・6.7 の例を固定のテストに）、振り分けの規則、反映の衝突と変更履歴、
   途中で失敗したら何も保存されないこと、権限、回数制限

まだ作らないもの: 決定ログの一覧・コメント・履歴・通知・運営者の API、画面。

design-spec 6.6 の例の書き出しを取り込みに渡すと全ブロックが振り分けられて反映でき、
make test-domain・make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 17: API: 決定ログ・コメント・変更履歴・通知

Status: done 2026-10-15

```
docs/02-01_system-design-doc.md 5.11 の L1・L2・C1〜C3・H1〜H3・N1〜N3 を作ってください。

参照:
- docs/02-01_system-design-doc.md 5.11・7.1・8.1、ADR-014（期限の通知を持たない）・ADR-020
- docs/design-spec.md 6.0.4（コメントパネル）・6.0.5（変更履歴パネルと元に戻す・作成の取り消し）・6.15（7 決定ログと 8 通知）

やること:
1. L1・L2: 決定ログの一覧と詳細（その時点の不足と主要指標のスナップショット）
2. C1〜C3: コメント・返信・メンション・解決（Step 9 の通知の処理で、メンションと自分の項目へのコメントの通知を作る）
3. H1〜H3: 変更履歴・1件を戻す・操作全体を戻す・作成の取り消し（SDD 5.11 の決まりどおり）
4. N1〜N3: 通知・未読数・既読
5. スキーマと make openapi。シードの対象の行（コメント・通知・変更履歴）の形を確かめる
6. テスト: 全エンドポイントの正常系、権限マトリクスの行、戻すことも履歴に残ること、ALREADY_REVERTED・UNDO_BLOCKED・BUSY、
   通知が作られるすべての条件（判定・版の保存・Go / No-Go・メンション・コメント）

まだ作らないもの: テンプレートの移行と運営者の API（Step 18）、画面。

シードのデータで H2・H3 の戻しと作成の取り消しが SDD 5.11 どおりに動き、
make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 18: API: テンプレートの移行と運営者

Status: done 2026-10-16

```
docs/02-01_system-design-doc.md 5.12（T1・T2）と 5.13（AD1〜AD10）の API を作ってください。これで API はすべてそろう。

参照:
- docs/02-01_system-design-doc.md 5.12・5.13・7.1・7.2（AD9 の回数制限）・8.1
- docs/design-spec.md 6.0.7（テンプレートの版と移行 M8）・6.17（26〜28 運営者の画面）

やること:
1. T1・T2: 移行のプレビューと移行（引き継げない回答・隠して残す値・費用の初期行の扱いは design-spec 6.0.7 と SDD 5.12）
2. AD1〜AD6: テンプレートと版の一覧・下書き・編集・並び・公開の前の検査と公開（Step 5 の処理を使う）
3. AD7〜AD9: ユーザー・ワークスペース・招待の一覧（件数と最終利用日）、停止と再開、招待の発行（回数制限）
4. AD10: ファイルからの取り込み（Step 5 の処理を使う）
5. スキーマと make openapi
6. テスト: 全エンドポイントの正常系、権限マトリクスの全行（ここで 7.1 の表がすべて埋まること）、移行と戻し、
   停止したユーザーのセッションの扱い、回数制限

まだ画面は作らない。

7.1 の権限マトリクスの全行が表駆動テストに入って通り、SDD 5.3 の全エンドポイントに結合テストがあり、
make test-api・make openapi（差分なし）・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 18b: API: 段階の見直しで決めたことの反映

Status: done 2026-10-16

```
API の段階（Step 7〜18）の docs の差分を見直して、ユーザーが 2026-10-16 に決めたことを docs と実装に入れてください。
見直しでは、独立のサブエージェントが docs の差分から、仕様を弱めた所と、docs の記述同士の食い違いをどちらかに決めた所を挙げ、
ユーザーが1件ずつ決めた。ここに挙げていない所は変えない（ユーザーが今の docs のまま認めた所を含む）。

参照:
- docs/design-spec.md 6.0.7（費用行の移行）・6.8（複製）・6.14（Pitch Deck の収め方）
- docs/02-01_system-design-doc.md 5.1（同時編集・404）・5.5（W8）・5.6（I3）・5.12（T2）・5.13（AD6）・6.3（回答のテーブル）

やること（ユーザーの決定。2026-10-16）:
1. T2 の費用行: 足すのは、固定している版に無く新しい版にある初期行のキーだけにする（6.0.7「新しい版で増えた初期行」）。
   両方の版にあるキーは、アイデアにそのキーの行が無くても足さない（削除した行を写さない複製で、元で削除した行が移行で戻らないように。
   6.0.7「ユーザーが削除した行は、同じキーが新しい版にあっても戻さない」）。6.0.7 の括弧書き「キーが既存の行にないもの」と
   SDD 5.12 T2 の「そのキーの行が無ければ足す」をこの意味に直す。移行を H3 で戻してからの移行で足し直すこと、利用者が消した行は
   足さないことは今のまま。テスト: 費用行を削除したアイデアを複製し、その複製を移行しても行が戻らない
2. I3（複製）: 写した調査ログの記録者は、元の調査ログの記録者のままにする（今は複製した人）。提案者は今のまま複製した人。
   design-spec 6.8・SDD 5.6・シードの複製（Piaya Gift Box (Corporate)）を合わせる。テスト: 複製の調査ログの記録者が元と同じ
3. W8: 対象（targetType・targetId）がワークスペースに無ければ 404 NOT_FOUND にする（SDD 5.1。今は確かめない）。SDD 5.5 の
   「対象の行が有るかは確かめない」を直す。テスト: 無い対象・別のワークスペースの対象で 404
4. 同時編集の例外を SDD 5.1「同時編集」に書く: 送った内容が保存されている内容と同じ更新は、lockVersion が古くても 409 にせず、
   何も書かずに通す（今の V3・V14・S3・X3 の動き。両方が同じ内容の衝突の確認を出さないため）。5.1 の「同時編集」が対象にする
   ほかの更新の API もすべてこれに揃え、揃っていることをテストで確かめる
5. AD6: テンプレートの種類ごとに、その種類の回答が保存できない回答の型を、公開できないエラーにする（金額＋理由は自己分析だけ。
   ほかの型も SDD 6.3 の回答のテーブルから決める）。種類ごとの型を SDD 5.13 に書く。テスト: 検証とプランのテンプレートの
   金額＋理由の設問が AD6 で断られ、BCDX の3つのテンプレートは通る

確かめること（6 は確かめた結果、収まらないスライドがあったので Step 18c に分けた）:
6. design-spec 6.14 の「すべてを1行にしても高さが足りないときは、本文の下端で切れて出し」が、上限の件数で起きるか。結果と決めることは Step 18c

まだ画面は作らない。

1〜5 が docs と実装とテストに入り、make test・make openapi（差分なし）・make typecheck・make lint・make doc-lint が
通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 18c: API: Pitch Deck が上限の素材で収まらないときの決定

Status: done 2026-10-16

```
Step 18b の 6（design-spec 6.14「すべてを1行にしても高さが足りないときは、本文の下端で切れて出し」）を確かめたら、
収まらないスライドがあった。ユーザーが決めた直し方を docs と実装とテストに入れてください。

参照:
- docs/design-spec.md 6.14（23 Pitch Deck）・6.13（ローンチの区分）
- docs/02-01_system-design-doc.md 5.9（PitchDeck）
- docs/06_design-tokens.json の semantic.print.slide と semantic.print の文字の大きさ

確かめた結果（2026-10-16。API の PDF のフォント（apps/api/src/pitch-fonts.ts の loadPitchFonts）で測った）:
- 測り方: BCDX のプランのテンプレートのすべての文を、最小の大きさで1行に収まる短い文にし、上限の件数の素材（競合5・
  マイルストーン6・ローンチの区分6・リスク3・Next Actions 3、§11 の表、シナリオの表）で packages/domain の fitPitchSlide にかけた
- 収まる: 1分版の8枚と、5分版の Execution plan 以外の11枚（英語の文でも日本語の文でも）
- 収まらない: 5分版の Execution plan（表のスライド）。最小の大きさ（見出し 26pt・セル 12pt）で、見出し 32.5 ＋ 間 24 ＋
  表 204.4（見出しの行 29.2 ＋ 6行 × 29.2）＋ 間 24 ＋ 注記 127.2（6つ × 16.2 ＋ 間 5 × 6）＝ 412.1pt。
  本文の高さは 412pt（540 − 上下の余白 80 − フッター 24 − 間 24）。マイルストーンを5件にするか、ローンチの区分を5つにすると収まる
- 日本語の文: 収まりの計算は CJK を含む文を1行多く数える（pitch-fit.ts の CJK_EXTRA_LINES。react-pdf の行分けとの差の余裕）。
  マイルストーンとローンチの文が日本語だと、マイルストーン6件ならローンチの区分1つから、5件なら3つから収まらない
- いまの動き: 6.14 のとおり本文の下端で切れて出し、「Too long for this slide…」を出す。6.14 の括弧書き
  「素材の数が決まっているので、ふつうは起きない」は、上の結果と合わない

ユーザーの決定（2026-10-16）: 5分版の Execution plan を2枚に分ける。何も削らず、文字も小さくしない（2026-10-11 の
「箇条書きを減らさない」決定を守る）。5分版は12枚から13枚になる。
- Execution plan（execution・表）: §23 マイルストーン（期限順に最大6件）の表だけ。ローンチの要約の注記は持たない
- 新しいスライド Launch plan（launch・文章）を Execution plan の直後に置く: §25 ローンチを時期の区分ごとにまとめた要約を、
  区分ごとに1つの箇条書きにする（区分の名前は 6.13 の固定の名前で、ほかの箇条書きと同じく太字で前に置き、その区分の行の
  Actions を並べる。Actions の無い区分は出さず、どの区分にも無ければ「Launch Plan: Not written yet」）。「Edit source」の移動先は §25
- Risks と Ask / next step は1つずつ後ろにずれる。1分版は変えない

やること: 決定を design-spec 6.14（5分版の表・各ページの決まり・Edit source の移動先）と SDD 5.9（PitchDeck・スライドのキー）に書き、
packages/domain の組み立てと収め方、P12・P13、スライドのキー（コメントの対象 `pitch_slide`）、シードを直す。テスト: 上限の件数の
素材で、英語の文と日本語の文の両方で、5分版と1分版のどのスライドも下端で切れない（収めきれない文を「…」で切ることはあってよい）。
それでも収まらないスライドがあれば、スライド・足りない高さ・入らない素材を書いて止める（blocked と理由）。design-spec 6.14 の
「すべてを1行にしても高さが足りないときは、本文の下端で切れて出し」の文は、上限の件数でもすべて収まる（テストで確かめている）
という事実に書き換える。

まだ画面は作らない。

決めた直し方が docs と実装とテストに入り、make test・make openapi（差分なし）・make typecheck・make lint・make doc-lint が
通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 18d: API: 公開するテンプレートの Pitch Deck の検査

Status: done 2026-10-16

```
Step 18c で5分版を13枚にし、BCDX のプランのテンプレートでは、上限の件数の素材でどのスライドも収まることをテストで確かめた。
ただし design-spec 6.14 には、すべてを切っても高さが足りない場合が3つ残っている（テンプレートの §8・§20 に文章の小項目を
足したとき、小項目のタイトルが長くて「…」と合わせて1行に収まらないとき、数字が折り返したとき）。ユーザーが決めた扱いを
docs と実装とテストに入れてください。

参照:
- docs/design-spec.md 6.14（23 Pitch Deck。収め方と「Edit source」の移動先）・6.17 の 27（公開の前の検査）
- docs/02-01_system-design-doc.md 5.13（AD6）・9章（テストの表の「API の結合」の行）
- apps/api/src/pitch-fit.test.ts（上限の件数の素材の組み方）

確かめた結果（2026-10-16。pitch-fit.test.ts の「every text short」のテストで、数字だけを変えて測った）:
- 1個あたりの金額（販売価格・変動費・貢献利益）: ₱999,999 では収まり、₱9,999,999 では5分版の Business model と Economics が収まらない
- 初期費用は ₱999,999,999、シナリオの売上は ₱99,999,999、競合の価格は ₱999,999,999,999 まで収まる

ユーザーの決定（2026-10-16）:
1. テンプレートから来る場合（§8・§20 に文章の小項目を足した版、小項目のタイトルが長い版）は、AD6 の検査で公開を断る。
   プランのテンプレートの版を上限の件数の素材で Pitch Deck に組み、1分版か5分版に本文の下端で切れるスライドがあれば、
   公開をふさぐエラーにする（コード `pitch_deck_overflow`。1分版と5分版のそれぞれで、スライドごとに1つ。`nodeId` はそのスライドの
   「Edit source」の移動先のセクションのノード）。素材は Step 18c のテストと同じ考え方で組む: すべての文を、最小の大きさで
   1行に収まる短い文にし（英語の文と日本語の文の両方で確かめる）、リストは上限の件数、数字は下の 2 の範囲に収まる値にする。
   publish は、このエラーがあればほかのエラーと同じく `422 TEMPLATE_INVALID`
2. 金額が大きくて数字が折り返す場合は、今の 6.14 のとおり本文の下端で切れて出し、同じ注意を出す。6.14 に上の測った範囲を書く

やること: 決定を design-spec 6.14（すべてを切っても高さが足りないのは金額が大きくて数字が折り返したときだけで、測った範囲。
テンプレートから来る場合は AD6 が公開を断ること）と SDD 5.13 AD6（`pitch_deck_overflow`）・9章に書き、AD6 の検査を作る。
収め方は API の PDF のフォント（apps/api/src/pitch-fonts.ts の loadPitchFonts）で測るので、検査をどこに置くかは実装で決めて
報告する。プランのテンプレートの版を公開するすべての経路（AD6 publish、シードとテンプレートの取り込みが使う公開）が
同じ検査を通すようにし、通さない経路を残すならその理由を報告する。
テスト: BCDX のプランのテンプレートの版（data/templates/bcdx とシード）はこのエラーを出さない。§20 に文章の小項目を足した版と、
小項目のタイトルを長くした版は、このエラーで公開できない（英語の文で溢れる場合も、日本語の文で溢れる場合も）。
pitch-fit.test.ts の「more §20 text sub-items」のテストは、AD6 が断る版の話になったので、下端で切る動きは残る場合
（1個あたりの金額が大きい）で確かめる形に直す。

まだ画面は作らない。

決めた扱いが docs と実装とテストに入り、make test・make openapi（差分なし）・make typecheck・make lint・make doc-lint が
通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 18e: API: 5分版の Economics を2枚に分ける

Status: done 2026-10-16

```
Step 18d の独立レビューで、18d で決めた2つの場合（テンプレートから来る場合・金額が大きくて数字が折り返す場合）のほかに、
すべての文を切っても本文の高さに収まらない場合が見つかった。どれも5分版の Economics で、数字の列（Startup cost・
Break-even / day・Payback・ROI）が折り返して高くなり、シナリオの表と注記（§20 の文章の小項目。日本語の文は1行多く数える）と
合わせて本文の高さを超える。ユーザーが決めた扱いを docs と実装とテストに入れてください。

参照:
- docs/design-spec.md 6.14（23 Pitch Deck の数字のスライドと収め方）・6.4（計算できない主要指標の表示）
- docs/02-01_system-design-doc.md 5.9（PitchDeck）・5.13（AD6 の pitch_deck_overflow）・10章（テストの表）
- apps/api/src/pitch-fit.test.ts（「the amounts of design-spec 6.14's range」のテスト）

確かめた結果（2026-10-16。API の PDF のフォントで、BCDX のプランのテンプレートと AD6 と同じ上限の件数の素材で測った）:
- 計算できない主要指標: Break-even / day・Payback・ROI のどれかが「Contribution margin is zero or negative. Review price or
  variable costs.」（貢献利益が0以下。3つとも）か「Not recovered: Expected profit is zero or negative」（期待シナリオの営業利益が
  0以下。Payback）になると、日本語の文のときに下端で切れる。英語の文では収まり、1分版も収まる。6.14 はこの表示をラベルの
  大きさで出し、単語の間で折り返すと決めている
- 計算した指標が大きいとき: 金額が 6.14 の範囲でも、Payback が「9,999.9+ months」か ROI が「≈ −9,999.9%」だと英語の文でも
  下端で切れる。Break-even / day が「99,999.9+」だと日本語の文で切れる。組み合わせでは、Break-even / day「999.9+」・
  Payback「99.9+ months」・ROI「≈ −999.9%」・Startup cost「₱99,999,999+」で、英語の文では折り返して注意が出て、
  日本語の文では下端で切れる
- 期待シナリオの営業利益が0以下のプランや、利益が小さく Payback が長いプランは珍しくないので、金額が極端に大きい場合と
  違って、ふつうに起きる
- いまの動き: 6.14 の「すべてを切っても高さが足りないとき」の決まりのとおり、本文の下端で切れて出し、
  「Too long for this slide…」を出す（18d で 6.14 にこれらの場合を書き、上のテストで確かめている）

ユーザーの決定（2026-10-16）:
1. 5分版の Economics を2枚に分ける。何も削らず、文字も小さくしない（18c と同じ）。5分版は13枚から14枚になる。1分版は変えない
   - Economics（economics・表）: Startup cost・Break-even / day・Payback・ROI の数字と、シナリオの表だけ。注記は持たない
   - 新しいスライド Funding plan（funding・文章）を Economics の直後に置く: §20 の文章の小項目（Opening cash reserve・
     Runway if sales are below plan・Trigger for additional funding）を、ほかの文章のスライドと同じく素材の名前を太字で前に置いた
     箇条書きにする。空の素材は、ほかのスライドと同じく「Opening cash reserve: Not written yet」のように名前を残す。
     「Edit source」の移動先は §20。数字を持たないので「Edit in validation」は置かない
   - 後ろのスライド（Why us 以降）は1つずつ後ろにずれる
2. 数字が折り返しただけでは「Too long for this slide…」の注意を出さない。注意を出すのは、文を「…」で切ったときと、
   本文の下端で切れたときだけ（数字は短くできないので、直せない注意を出さない）

やること:
- 決定を design-spec 6.14（5分版の表・各ページの決まり・Edit source の移動先・注意を出す条件）と SDD 5.9（PitchDeck・
  スライドのキー）に書き、packages/domain の組み立てと収め方、P12・P13、スライドのキー（コメントの対象 `pitch_slide`）、
  i18n のキー、シードを直す
- Step 18d で design-spec 6.14 と SDD 10章に書いた、計算できない主要指標の表示と大きな計算した指標で「本文の下端で切れる」
  という決まり（「数字と計算できない主要指標の表示が折り返さないかぎり」の除外を含む）は、ユーザーが決めていない。
  分けたあとに測った事実で書き直す
- 6.14 の「公開したプランのテンプレートでは」は、公開のときに AD6 が確かめることが分かる書き方にする（公開のあとでフォントや
  トークンを変えても、公開済みの版は確かめ直さない）
- テスト（上限の件数の素材で、英語の文と日本語の文の両方で）: 5分版の Economics と Funding plan は、計算できない主要指標の
  理由の文（「Contribution margin is zero or negative…」・「Not recovered: …」）でも、計算した指標のいちばん長い表示
  （Payback「9,999.9+ months」・ROI「≈ −9,999.9%」・Break-even / day「99,999.9+」と、それらの組み合わせ）でも、下端で
  切れない。数字が折り返しただけのスライドは注意を出さない
- AD6 の `pitch_deck_overflow` の素材の数字を、計算した指標のいちばん長い表示と計算できない主要指標の理由の文にしても
  BCDX のプランのテンプレートが通るなら、その素材で検査する（公開する版が、ふつうに起きるプランの状態でも収まることを
  確かめるため）。通らなければ、どの素材でどのスライドが何 pt 足りないかを書いて止める（blocked と理由）
- 金額が 6.14 の範囲を超えて下端で切れる場合（18d で決めたもの）は、そのまま残してよい。分けたあとの範囲を測り直して 6.14 に書く
- 分けても上の場合で下端で切れるスライドが残れば、スライド・足りない高さ・入らない素材を書いて止める（blocked と理由）

まだ画面は作らない。

決めた扱いが docs と実装とテストに入り、make test・make openapi（差分なし）・make typecheck・make lint・make doc-lint が
通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 19: Web の部品（1）: 土台・文字・ボタン・入力欄

Status: done 2026-10-16

```
docs/design-spec.md 4.5 の部品のうち、土台・文字・ボタン・入力欄を packages/ui-web に作ってください。
見た目は Step 4 の生成したテーマ（semantic 層）だけを参照し、値を直書きしない。

参照:
- docs/design-spec.md 1.3（UI設計原則）・4.3（レスポンシブ）・4.4（ビジュアルの方針）・4.5（部品の一覧。このステップの対象の行）
- docs/06_design-tokens.json
- docs/02-01_system-design-doc.md ADR-018・ADR-025・10章（Web の部品の行）
- docs/03_dev-setup.md 1章（デザインのスキルの使い分け）・3.3（/dev/components）

やること:
1. 土台: Flex / Stack / Grid / Container、Heading / Text、Divider、Well、Form、Link
2. ボタン: Button / ButtonGroup、ActionButton / ActionGroup、ToggleButtonGroup、SegmentedControl
3. 入力欄: TextField / TextArea、NumberField、SearchField、Picker、ComboBox、RadioGroup、Checkbox / CheckboxGroup、Switch、
   DatePicker、FileTrigger、TagGroup
4. /dev/components（開発サーバーだけ。テーマとスケールの切り替え。本番のビルドには入らない）に並べる
5. E2E の土台（e2e/playwright.config.ts。この時点は Web の開発サーバーだけを起動する。API・DB・シードは Step 23 で足す）と、
   /dev/components を3つの幅・ライトとダーク・2つのスケールで開いて部品が描かれることを確かめる E2E
6. テスト（make test-web。Vitest ＋ Testing Library ＋ @react-aria/test-utils）: 各部品の種類・大きさ・状態、キーボード操作

まだ作らないもの: 重ねて出す部品・知らせる部品（Step 20）、データの表示と独自の部品（Step 21）、パターン（Step 22）。

make test-e2e で /dev/components のこのステップの部品がライトとダーク・2つのスケール・3つの幅で描かれ、
make test-web・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 19b: Web の部品: size・React Aria の文言・日付の入力欄の形

Status: done 2026-10-16

```
Step 19 の独立レビューで見つかった、docs の決まりと部品の食い違い3つを、2026-10-16 のユーザーの決定どおりに docs と部品に入れてください。
3つとも、Step 20〜22 の部品にも同じ基準で当てます。基準に当てはめて決まることは、止めずに docs の一覧に足してください。

参照:
- docs/design-spec.md 1.2（書式: 日付は「Sep 30, 2026」）・4.5（部品の補足:「種類・大きさの列に値の無い部品も、size（S / M / L / XL）を受ける」）
- docs/02-01_system-design-doc.md 9章（UI の文言はすべてカタログに置く）
- docs/06_design-tokens.json（semantic.scale.*.component・semantic.typography）

決まったこと（ユーザー）:
1. size は Spectrum 2 に合わせる。4.5 の補足を次の基準に書き換え、size を受けない部品の一覧を書く。
   - 受ける: Spectrum 2（@react-spectrum/s2）の同じ名前の部品が size を持つもの（Button・ButtonGroup・ActionButton・ActionGroup・
     ToggleButtonGroup・ActionMenu・Menu・Form・TextField・NumberField・SearchField・Picker・ComboBox・RadioGroup・Checkbox・
     Switch・DatePicker・TagGroup・Disclosure / Accordion・Breadcrumbs・IllustratedMessage・Badge・StatusLight・ProgressBar・
     ProgressCircle・Meter・Divider・Card / CardView・Avatar・Popover・ContextualHelp・Dialog）と、06 に size ごとの値が既にあるもの
     （Tabs の item-height、SegmentedControl が使う action-button の値）。大きさの段は、4.5 の表に段があればそれ、
     無ければ Spectrum 2 のその部品の段（例: Breadcrumbs は M / L、Popover は S / M / L、ContextualHelp は XS / S）
   - 受けない: Spectrum 2 の部品が size を持たず、06 にも値が無いもの（Heading / Text・Link・Well・FileTrigger・
     Flex / Stack / Grid / Container・Tooltip・Toast・Skeleton・InlineAlert・TableView / ListView / Tree（密度で変える）・Steps）
   - 独自の部品は、いちばん近い Spectrum 2 の部品に合わせる（MentionTextArea は TextArea、FauPicker は ActionButton、
     CheckDots と MoonGlyph は 4.5 の表の S / M）。枠・パネル・表示だけの部品（SideNav / TabBar・AppFrame・PageFrame・
     RouterProvider・Panel・DiffText・QuestionCard・MetricTile・RowList・Slide・パターンの枠）は受けない
   - 06 に値を足すのは、受ける部品で値が無いものだけ（Spectrum 2 のトークンの値を使い、出典を $description に書く）
2. React Aria が持つ文言は、上書きできるものをカタログに置く。
   - カタログに置く: Picker のプレースホルダー（Select an item）・日付の欄のプレースホルダー（mm / dd / yyyy）・SearchField の
     「Clear search」・ComboBox の「Show suggestions」・DatePicker の「Calendar」・カレンダーの「Previous」「Next」・TagGroup の「Remove」
   - 上書きできないもの（Popover とトレイの「Dismiss」・日付の欄の名前（month・day・year）・選んだときの読み上げ）は React Aria の
     英語（en-US）の文言を使う。SDD 9章の表に、例外の行としてこの一覧と理由（React Aria の内部で作り、渡す口が無い）を書く
   - Step 20〜22 の部品で見つけた React Aria の文言も同じ基準で扱い、上書きできないものは 9章の一覧に足す
3. DatePicker の入力欄は en-PH の数字の並び（9/30/2026）のままにする。design-spec 1.2 に、日付の入力欄はこの例外で、
   ほかの場所に表示する日付は「Sep 30, 2026」と書く（React Aria と Spectrum 2 の DatePicker と同じ形。キーボードで数字を打てる）

やること:
- 決定を design-spec 1.2・4.5、SDD 9章、06 に書き、packages/ui-web の部品・/dev/components・テスト（make test-web・make test-e2e）に入れる
- size を受ける部品は、すべての段がテストで描かれることを確かめる。カタログに置いた文言は、部品がカタログの文言を出すことをテストで確かめる

決めた扱いが docs と部品とテストに入り、make test-web・make test-e2e・make typecheck・make lint・make doc-lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 20: Web の部品（2）: 重ねて出す部品と知らせる部品

Status: done 2026-10-16

```
docs/design-spec.md 4.5 の部品のうち、重ねて出す部品と知らせる部品を packages/ui-web に作ってください。

参照:
- docs/design-spec.md 3.8（モーダル・シート・パネルの大きさとスマホでの出し方）・4.3・4.4・4.5（このステップの対象の行）
- docs/06_design-tokens.json（semantic.layout.dialog-max-width など）
- docs/02-01_system-design-doc.md ADR-018・ADR-025・10章

やること:
1. 重ねて出す部品: Dialog / AlertDialog、Popover / Tray（幅で切り替える）、ActionMenu / Menu、Tooltip / ContextualHelp
2. 知らせる部品: InlineAlert、Toast、ProgressBar / ProgressCircle、Skeleton、IllustratedMessage、StatusLight、Badge
3. 開閉する部品: Disclosure / Accordion、Tabs、Breadcrumbs
4. /dev/components に並べ、Step 19 の E2E に足す（Popover と Tray が幅で切り替わること）
5. テスト（make test-web）: 各部品の種類・大きさ・状態、Popover と Tray の切り替え、フォーカスの戻り先、キーボード操作

まだ作らないもの: データの表示と独自の部品（Step 21）、パターン（Step 22）。

make test-e2e で /dev/components のこのステップの部品が描かれ、Popover と Tray がウィンドウの幅で切り替わり、
make test-web・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 21: Web の部品（3）: データの表示と独自の部品

Status: done 2026-10-17

```
docs/design-spec.md 4.5 の部品のうち、データの表示と独自の部品を packages/ui-web に作ってください。

参照:
- docs/design-spec.md 4.4（月相の形・F/A/U の印）・4.5（このステップの対象の行）・6.0.3（F/A/U の付け方）
- docs/06_design-tokens.json
- docs/02-01_system-design-doc.md ADR-018・ADR-025・10章

やること:
1. データの表示: TableView、ListView、Card / CardView、Tree、Meter（積み上げ）、CheckDots、Avatar
2. 独自の部品: MoonGlyph、FauPicker、MetricTile、RowList / RowListItem、QuestionCard、DiffText、MentionTextArea、Panel、Slide、Steps
   MoonGlyph は、Step 20 が StatusLight の印のために作った packages/ui-web/src/internal/MoonMark.tsx（状態ごとの月の形と色。
   中の litPath は満ちる割合 0〜1 を受ける。MoonMark 自体は state だけを受ける）を核にして作り、StatusLight の印を MoonGlyph に
   置き換える（月の描き方を2つにしない）
3. /dev/components に並べ、Step 19 の E2E に足す
4. テスト（make test-web）: 各部品の種類・大きさ・状態、FauPicker の操作、表のキーボード操作

まだ作らないもの: アプリの枠の部品とパターン（Step 22）。

make test-e2e で /dev/components のこのステップの部品が描かれ、make test-web・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 22: Web の部品（4）: アプリの枠とパターン A〜J

Status: done 2026-10-17

```
アプリの枠の部品とレイアウトのパターンを作り、部品全体を見直してください。

参照:
- docs/design-spec.md 4.1（パターン A〜J のデスクトップ・タブレット・スマホの並び）・4.2・4.3・4.5（SideNav / TabBar・AppFrame・
  PageFrame・RouterProvider と、パターンの枠の行）・6.0.1（アプリの枠）
- docs/06_design-tokens.json
- docs/02-01_system-design-doc.md ADR-018・ADR-025・10章
- docs/03_dev-setup.md 1章（デザインのスキルの使い分け）

やること:
1. SideNav / TabBar、AppFrame、PageFrame、RouterProvider
2. パターンの枠: HubPattern・FocusPattern・QuestionFormPattern・ListDetailPattern・CardComparePattern・WorksheetPattern・
   StepsPattern・SettingsPattern・PresentationPattern・PublicPattern（4.1 の3つの幅の並び）
3. /dev/components にパターンを並べて Step 19 の E2E に足し、4.5 の全部品がそろったことを確かめる
4. 部品を作り終えたら、frontend-design の手順で、Playwright のスクリーンショットを 4.4 と 06 に照らして見直し、見つかった所を直す
   （使ったスキルは完了報告に書く）
5. テスト（make test-web）: パターンの幅ごとの並び、枠の部品の操作

まだ画面は作らない。

make test-e2e で /dev/components の 4.5 の全部品とパターン A〜J がライトとダーク・2つのスケール・3つの幅で描かれ（パターンは 4.1 の並び）、
make test-web・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 22b: 狭いデスクトップのパネルと D・F の並び、Mac の設問の移動のキー

Status: done 2026-10-17

```
Step 22 の独立レビューで見つかった design-spec の決まり同士の食い違い2つを、2026-10-17 のユーザーの決定どおりに docs と部品に入れてください。

参照:
- docs/design-spec.md 4.1（パターン C・D・F）・4.3（デスクトップのパネル）・4.5（Panel・AppFrame）
- docs/06_design-tokens.json（semantic.layout・semantic.breakpoint）

決まったこと（ユーザー）:
1. デスクトップでパネル（PNL-1・PNL-2）を開いていて、本文の領域の幅が D・F の2列に足りない間は、D・F をタブレットの並びにする
   （D は1ペインずつ全幅、F は入力の表を全幅にして結果は下部の要約バーと右の引き出し）。パネルは本文の右の列のまま
   （本文の入力を閉じずに読める 4.3 の決まりを保つ）。切り替えは画面の幅ではなく本文の領域の幅で決める。2列に要る幅は
   06 の list-pane-width・side-panel-width と本文の最小の幅から決め、06 の semantic.layout に名前を付けて足す（出典と計算を $description に書く）。
   パネルを閉じるか、幅が足りれば2列に戻す。選んでいた項目と入力中の欄は、並びが変わっても保つ
2. 4.1 C の設問の移動のキーは、Ctrl+↓ / Ctrl+↑ に加えて、macOS では Ctrl+Option+↓ / ↑ も受ける（macOS は既定で Ctrl+↓ / ↑ を
   Mission Control と App Exposé に使うため）。Windows と Linux では Ctrl+Alt+↓ / ↑ を受けない（画面を回すドライバーがあるため）。
   VoiceOver を使っている間は VoiceOver がこのキーを取るが、VoiceOver の操作で移れるので、それ以上は扱わない。4.1 C にこの3点を書く

やること:
- design-spec 4.1・4.3（必要なら 4.5 の Panel・AppFrame の補足）と 06 を直し、AppFrame・ListDetailPattern・WorksheetPattern・QuestionFormPattern を直す
- /dev/components と make test-e2e に、1024px でパネルを開いた D・F がタブレットの並びになり、閉じると2列に戻ること、1440px ではパネルを開いても
  2列のままであること、設問の移動のキー（macOS の Ctrl+Option+↓ / ↑ を含む。Playwright でプラットフォームを macOS にして確かめる）の確認を足す

make test-e2e・make test-web・make typecheck・make lint・make doc-lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 22c: モックアップに合わせる（1）: トークン・文字・枠・印と基本の部品

Status: done 2026-10-17

```
docs/mockups/ のモックアップ（2026-10-11 にユーザーと合意した見た目。PR #4）と packages/ui-web の部品を、2026-10-17 に画面ごとに突き合わせました。
見つかった違いのうち、トークンと基本の部品にあたるものを直してください。部品の段階の残り（Step 22d・22e）も同じ決まりで直します。

2026-10-17 のユーザーの決定（Step 22c〜22e に共通）:
1. モックアップと docs（design-spec・06）が食い違うときは、モックアップを正にして docs を書き直し、部品を合わせる。
   docs を残すのは次だけ:
   - アクセシビリティの決まり（文字のコントラスト 4.5:1、枠で場所を示す部品の枠 3:1、target-min、色だけで伝えない）
   - 4.4 の「全部大文字の見出しは使わない」（PR #4 の決定。モックアップの全部大文字の小見出しは、大文字にせずに同じ大きさ・太さ・字間で出す）
   - 6.14 の Pitch Deck の文字と寸法の値（semantic.print のうち寸法と文字。2026-10-16 の収まりの測定の前提。色はモックアップに合わせてよい）
   - モックアップのあとに日付付きで決めたこと（4.5 の size を受ける部品と段の基準 2026-10-16、既定の大きさ 2026-10-17、タッチの長押し 2026-10-17、
     狭いデスクトップのパネル 2026-10-17 など）。ただし size の基準が決めるのは「どの部品がどの段を受けるか」だけで、各段の値はモックアップに合わせる
   モックアップどうしが食い違うときは、共通の moon-base.css と moon-frame.js（10画面が使う、後から作った方）を正にする。
   4.4 の「押せる行は右端に › を置く」は、13 のモックアップが使っていて画面をまたいでそろえるため、5・6 のモックアップの行にも残す。
2. スマホの文字はモックアップの大きさにする。large のスケールは target-min と部品の高さ（押せる大きさ）にだけ使い、文字の大きさは変えない
   （端末の文字の大きさの設定には rem で従う）。4.4「密度とスケールの対応」と「デザインシステムの参考」、06 semantic.scale.large を書き直す
3. 文字で何の部品か分かるもの（Badge・文字のある Button・ActionButton の枠・区切りの線・単独のリンクの下線）の枠は、モックアップの薄い色
   （ライト #C6CBD8 / ダーク #3A4263 に当たる 06 の primitive）を semantic.color.border.default として足して使う。WCAG 1.4.11 は文字で分かる部品の枠に
   3:1 を求めない。入力欄・Checkbox・Radio・Switch・Picker の枠など、枠で場所を示す部品は border.strong（3:1）のまま。4.4 の「枠・印 3:1」をこの形に書き直す

参照:
- docs/mockups/（README.md に開き方。screens.html で11画面を切り替え、?theme=dark でダーク）
- docs/design-spec.md 4.3・4.4・4.5、docs/06_design-tokens.json（semantic.typography・semantic.color・semantic.scale）
- docs/02-01_system-design-doc.md ADR-018・ADR-025

比べ方（Step 22c〜22e に共通）:
- docs/mockups/ を静的なサーバーで配り（README.md）、1440×900 と 390×844、ライトとダークで、モックアップと /dev/components を Playwright で撮って並べる。
  値は計算されたスタイルで測り、06 に入れるときは $description に出典のモックアップのファイルを書く
- 画面の中身（文言・どのブロックを出すか）は画面の段階で作るので作らない。ただし design-spec の画面の節の図や文がモックアップの並びと食い違う・
  足りないときは、その節をモックアップに合わせて直す（画面の段階はその節を読んで作る）
- /dev/components に、直した部品をモックアップと同じ中身で並べた見本を足し、make test-e2e で描かれることを確かめる

やること:
1. 文字（06 semantic.typography）: デスクトップとスマホの値をモックアップに合わせる。モックアップで測った例:
   本文 15px / 1.55、ナビとラベル 15、ブロックの小見出し 13 / 600、補足 12.5〜13 tertiary、主要な数字 30 / 500 / -0.02em（単位は 15px の secondary）、
   ランディングの題 clamp(34px, 4.2vw, 54px) / 1.08 / -0.03em、ランディングの節の題 clamp(26px, …, 34px)、設問の問い 21 / 600 / -0.01em（スマホ 20）、
   表の見出し 12.5 / 500、表の項目名 15 / 500、Disclosure の題 14 / 500 secondary。画面の題（h1）は画面ごとに違う（5 は 30、13 は 34、6 は 26、11 は 28）ので、
   moon-base.css の値を基本にして、型ごとに 06 に名前を付けて持つ。リードの文（19px secondary、40ch まで）の Text の variant を足す
2. 色（06 semantic.color）: border.default（上の決定3）。MoonGlyph の印は状態によらずインク（Assumption と Unknown を灰色にしない。未分類は琥珀色の菱形、
   未入力は点線の丸のまま）。Meter の帯は今の fau.*.strong の濃淡のまま。Text の tone に notice（琥珀色）を足す（6.2 の「Not classified yet」、19 の「Unknown 5」）。
   F/A/U のラベルの文字（QuestionCard・FauPicker）は StatusLight と同じ fau.*.fg を使う（未分類は琥珀色）
3. 印の大きさ: MoonGlyph と CheckDots の S / M の値をモックアップに合わせる（行の印 16px、CheckDots 12px で間 3px、表の印 13px、F/A/U の行の 12px など。
   段の割り当ては 4.5 の基準のまま）。ランディングの3段階の 28px の月は Step 22e
4. Button・ActionButton: M の高さ 36px（スマホは large の高さ）、secondary と quiet の文字の太さ 500、枠は border.default。ランディングの「Log in」
   （48px・16px・角丸 10）に当たる段を決める。ヘッダーのアイコンのボタンは 36×36（スマホ 44）、アイコン 18px secondary
5. SegmentedControl と ToggleButtonGroup: 1本の枠の溝（地は canvas、枠 border.default、角丸 9 / 中 7、内側の余白と間 2px）。選んでいない項目の文字は
   secondary、選んだ項目はインクの塗り。F/A/U の ToggleButtonGroup も同じ溝にし、各ボタンに MoonGlyph（● Fact・◐ Assumption・○ Unknown）を付ける。
   スマホで折り返さない。FauPicker の中では幅いっぱい（4.5・6.0.3 に書く）
6. Badge: 枠は border.default、Undecided の文字は secondary。未読数（SideNav は等幅 12 / 500 secondary の数字だけ、TabBar と 💬 はアイコンに重なる
   インクの小さな札: 高さ 15px・等幅 10px・角丸 6）。「Overdue」と「overdue 3d」は枠を付けない琥珀色の等幅の文字（4.5 の Badge の行を直す）
7. Checkbox は 18px・角丸 5。Radio の選んだ状態は輪と点。Avatar は角丸 8 の角の丸い四角（地は sunken、頭文字は等幅 600、枠なし。06 の radius.pill の
   Avatar の記述を直す）
8. InlineAlert: 左の色の帯を付けない。文字はインク、アイコンだけ状態の色、角丸 10（06 の notice の fg の記述も合わせる）
9. Meter: 帯の高さ 10px・角丸 3・区間の間 2px。凡例の見本は 10px の四角（角丸 2）、凡例の文字は 13px secondary、件数は等幅 500、未分類の項目は全体を琥珀色
10. DiffText: 消した文字の取り消し線は 1.5px secondary、足した文字の下線は 3px 離す
11. Well: 白い surface、hairline の枠、角丸 12、19 のモックアップの余白（06 の Well の記述を sunken から直す）
12. Link: 単独のリンクの下線は border.default の色。フッターのリンクは下線なし（Step 22e の PublicPattern で使う）
13. Card: 影を付けず枠だけ（4.4 の「カードの枠と影」をモックアップに合わせて直す）。Popover・Dialog の影は今のまま

make test-web・make test-e2e・make typecheck・make lint・make doc-lint が通り、/dev/components の該当の部品がモックアップと並べて同じに見える状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 22d: モックアップに合わせる（2）: 表・カード・指標・行・手順の部品

Status: done 2026-10-17

```
Step 22c に続けて、docs/mockups/ と部品の違いのうち、データを見せる部品と独自の部品を直してください。
決まり（モックアップを正にする・例外・スマホの文字・薄い枠）と比べ方は Step 22c の「2026-10-17 のユーザーの決定」と「比べ方」のとおり。

参照:
- docs/mockups/（13 d1-moon・17 s17-costs・15 s15-competitors・19 s19-decision・25 s25-import・23 s23-deck）
- docs/design-spec.md 4.4・4.5・6.1・6.3・6.5・6.7・6.10・6.14、docs/06_design-tokens.json

やること:
1. TableView（7・15・17・18・21・28）: 表に地の色を付けない。見出しの行は帯にせず、12.5 / 500 の文字と border.default の線を下に引く。行は 46px で hairline の線。
   列の幅を持たせて固定の組み方にし、行を入力欄にしても表の幅と列が動かない（今は編集で列が広がり横にスクロールする）。06 の raised「パネル・カード・表」と
   sunken「表の見出し行」の記述を直す。行の ⋯ は、デスクトップではホバーとフォーカスのある行で出す（タッチの端末では常に出す）
2. TableView のスマホ: 箱のカードにせず、線で区切った行（印｜名前と、その下に F/A/U のラベル｜右に金額）にする（6.3 の「カードには名前・金額・F/A/U だけ」）。
   列に「スマホで出さない」「行頭の印」「名前の下に出す」の指定を足す
3. NumberField: 数字の列の中では右寄せ・等幅にし、編集に入っても位置が動かない（4.4 の「数字は右にそろえる」）
4. FauPicker: 表の欄はラベルだけ（13.5px secondary）で、印は行頭の列に出す（印を二重に出さない）。編集中の行は「Assumption · M ▾」の形。
   Popover の中身はモックアップの形（「How do you know this amount?」と「Confidence」の小見出し、幅 300px、幅いっぱいの F/A/U と確信度、線の下に根拠の案内
   「Have a quote? Mark it Fact.」と「Add evidence」）。文言はカタログに置き、6.0.3・4.5 に書く
5. MetricTile と、数字の帯（MetricGroup を足すか HubPattern の metrics 枠が描く）: 上に border.default、下に hairline、指標の間に縦の hairline、
   デスクトップは横一列、スマホは 2×2 で十字の hairline。MetricTile に単位（unit）を足す。19 の判断材料の中の詰めた形（ラベル 12.5、値 17 / 500 の等幅、
   5列。スマホ 2×2）を size か variant で足す。数字が途中で折れないことを E2E で確かめる
6. RowList: 一覧の上と最後の行の下にも hairline。印の列（24px）を空けて、印の無い行も字頭をそろえる。番号は等幅 13 / 500 tertiary の 28px の列、題 15 / 500、
   右端の文字 13px、› は tertiary。13 の Next steps の1件目の形（border.default の枠、左に 3px のインクの線、角丸 10、影なし、番号はインク 600、題 16 / 600、
   理由の行 13px）を variant で持つ。13 と 19 の Summary の「ラベル｜値」の並び（ラベル 120px の列・13px secondary、値 14.5px、線で区切る）を、
   説明の一覧の部品（DescriptionList など。4.5 に足す）か RowList の variant で持つ
7. Card / CardView（15・23 のサムネイル）: 15 のカードの形（Type を等幅 11.5px の小見出し（大文字にしない）で名前 18 / 600 の上に、右上に価格（等幅 18 / 500）と
   12px の注記か灰色の「No price」、ラベル｜値の行を hairline で区切る（ラベルの列 112px、12.5px secondary。スマホはラベルを値の上）、下に「1 source · 💬 1 · ⋯」）を
   出せる枠（eyebrow・右上の値・行・フッター）を足す。CardView の中のカードは、カード全体を押せて（編集を開く）、中の ⋯（ActionMenu）も押せる
   （React Aria の GridList の作り。4.5 の「押せる Card の中にボタンを置かない」を、CardView の中の ActionMenu を除く形に直し、6.10 の「カードの ⋯」と合わせる）
8. RadioGroup に、選ぶ肢を題と説明のカードで並べる形を足す（19 の Proceed「Worth planning」/ Hold「Come back later」/ Drop「Hide from lists」、M4 の Go / No-Go。
   3列、選んだカードはインクの枠と内側の1px、問いは 20 / 600）。6.5 の図と 4.5 を直す
9. Steps（3・24・25）: 済みは secondary の塗りの丸にチェック、今は輪のインクの丸に番号・ラベル 600・下に 2px のインクの線、これからは tertiary。印は 22px、
   つなぎの線を引かず、行の下に hairline（タブに似た形）。スマホは印だけと今のステップのラベルを1行に出す。今の2行目の先頭に線が残る不具合も直す
10. Slide（23）: 画面のスライドの地は白（06 semantic.print.color.page も白にし、PDF も同じ地にする。寸法と文字は変えない）、角丸 6、柔らかい影。
    サムネイルも白。今の 1px の内側の線と角丸 12 はやめる

make test-web・make test-e2e・make typecheck・make lint・make doc-lint・make test（P12 と PDF の結合テストを含む）が通り、/dev/components の該当の部品が
モックアップと並べて同じに見える状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 22e: モックアップに合わせる（3）: アプリの枠とパターン

Status: done 2026-10-17

```
Step 22c・22d に続けて、docs/mockups/ と部品の違いのうち、アプリの枠とパターン A〜J を直してください。
決まり（モックアップを正にする・例外・スマホの文字・薄い枠）と比べ方は Step 22c の「2026-10-17 のユーザーの決定」と「比べ方」のとおり。

参照:
- docs/mockups/（全11画面）、docs/design-spec.md 4.1・4.3・4.5・6.0.1・6.1〜6.16 の該当の節、docs/06_design-tokens.json（semantic.layout）

やること:
1. AppFrame・SideNav・TabBar:
   - SideNav の上に三日月の印（22px。4.4 のアプリのアイコンと同じ形）と「moonx」（15 / 600）、その下のワークスペースの切り替えは hairline の枠の箱
     （角丸 8、余白 8 / 10、15 / 600、下向きの山形 16px）
   - 今のナビの項目は白い地に内側の hairline の枠で、左の線は付けない（moon-base.css。06 の記述を直す）。利用者の行は Avatar 28px（角の丸い四角）と
     名前 15 / 500 primary、山形なし
   - 画面上部の帯（オフライン・新しい版・ホームへの追加・6.0.7 のテンプレートの案内）は、ヘッダーの下に端から端まで: sunken の地、下に hairline、
     余白 10 / 32、14px secondary、16px のアイコン、右に操作のリンク。InlineAlert のカードにしない。6.0.7 の案内も帯の枠で出せるようにする
   - パンくずの区切りは「/」の文字（14px secondary、間 8）
   - TabBar: 地は surface、今のタブは塗らず、上に幅 40% の 2px のインクの線、ラベル 600
   - スマホのヘッダー: 上の階層のタブの画面では題（600。5 はワークスペースの切り替え「BCDX ▾」）を出す。高さ 52px
2. PageHeader: 操作のボタンを題のまとまりの下端にそろえる
3. スマホの下部の操作（BottomBar）: 主要なボタンは幅を分け合って広がり（高さ 48px・16px）、quiet の Cancel を横に置く。バーの余白 10 / 16。
   パターン E・H・I の主要な操作はスマホでも下に固定せず、その場に置く（15 の「Add competitor」は題の下の枠のボタン、23 の「Download PDF」は Picker の横）。
   下に固定するのは A・B・G の主要な操作と C の前後の移動、F の要約バー。4.3・4.5 を直す
4. HubPattern（5・13・10・20）: 2カラムは 7fr / 5fr、間 48px（06 semantic.layout に名前を付ける）。数字の帯は Step 22d の形
5. ListDetailPattern（6 ほか 7・12・14・16・22・26〜28）: 題・新規作成・絞り込み・検索は左のペインの中（4.1 の「左に絞り込みとリスト」。6.8 の図を直す）。
   左は minmax(380px, 5fr)、右は 6fr。ペインは枠の端まで広げ、間に全高の hairline。詳細の余白 28 / 36 / 48。行は端から端までで余白 14 / 24（スマホ 14 / 16）。
   絞り込みは 30px のボタンにラベルと太字の値（「Stage All ▾」、角丸 7）。スマホの新規作成は 56×56 のアイコンだけの「+」（角丸 16、インクの塗り、影、
   TabBar の 16px 上）。22b の「パネルで狭い間はタブレットの並び」は保つ
6. PublicPattern（1・29・30）: 中身の列 1160px（余白込み）。上のバー 68px（スマホ 60）で線なし、左に三日月の印 24px と「moonx」17 / 600、右に枠の「Log in」の
   Button（ランディングは「Sign in」ではなく「Log in」。design-spec の 1 と合わせる）。節の間は hairline（3段階の節は端から端まで）、上下の余白 72〜88px
   （スマホ 56）。フッター 64px、端から端の hairline、左に「moonx」secondary、右に下線なしの「Privacy Policy」「Support」。ヒーローは 6fr / 5fr、間 56px、
   縦の中央、最小の高さ（100dvh - 108px、760px まで）。Grid か専用の枠で列の比を持てるようにする。ランディングの見本（浮いたカード: 角丸 16・hairline・
   大きく柔らかい影、3段階の月の道: 28px の月を線でつなぎ、デスクトップは横・スマホは縦、費用の見本: 角丸 16 と sunken の合計の帯）を作れる部品を足し、
   6.16 の 1 の行に形を書く
7. SettingsPattern（9・4）: まとまりの間は線の上下 24px、題から最初の線まで 28px（今は間が二重になっている）。まとまりの名前は 15 / 600 primary。
   入力欄は右の列いっぱい。メンバーの行（Avatar・名前と「(you)」・メール・小さな役割の Picker・⋯。最後の Owner は理由をメールの下に）と招待の行
   （メールと補足・quiet の Resend と Cancel）を、列の端にそろえて出せる形にする。通貨の注意は Picker の下の琥珀色の文字とアイコン（入力欄の補足の
   notice の形）。最後の Owner の変えられない役割は点線の枠。6.16 の 9 に形を書く
8. QuestionFormPattern と QuestionCard（11・21）: 控えめな設問は間を空けず hairline で区切った一覧（印の 20px の列｜等幅のコードと、その下に字頭をそろえた
   回答の冒頭｜右にラベル）。入力中のカードは border.default の枠と影（0 1px 2px .04、0 8px 24px -12px .12）、列から左右に 16px はみ出す。問いは 21 / 600
   （今の本文の太さの上書きを外す）。回答の TextArea は 16px、最小の高さ 112px（スマホ 180px）、角丸 10、地は canvas。「Empty」を二重に出さない。
   「Focus ●」の順。見出しから設問まで 28px、スマホのカードの余白 16〜18px。デスクトップでは前後の移動と AI ▼ の行を下に留め（上に線）、スマホの下の
   ボタンは枠の 48px で矢印のアイコン、バーの高さ 60px。読む列の幅（06 reading-column-max が余白を含むか）を決めて、中身 756px（入力中のカード 788px）にする
9. WorksheetPattern（17・18）: 結果の列は border.default の枠のカード（角丸 12）で幅 288px、表との間 40px、合計の間に線。合計の値は 24 / 500 と小さな単位。
   列は左にそろえて 1240px。スマホの要約バーはモックアップの地と線と高さ（56px）
10. FocusPattern（19・M4）: 中身の幅 696px、節の間 24 / 32px。判断材料は Step 22c の Well、指標は Step 22d の詰めた形、Summary は説明の一覧、
    判定は Step 22d の選ぶ肢のカード。必須の欄はラベルの横に secondary の「Required」（TextField に足す。6.5 の図を直す）
11. CardComparePattern（15）: 件数の行（MoonGlyph と「4 competitors · aim for 3–5」）を題の行に置く。グリッドの最後に点線の枠の「+ Add competitor」の
    タイル。カードの大きさは 15 のモックアップ（題 18、余白 16〜18）に合う段を決める
12. StepsPattern（25・24・3）: 差分のステップは設問ごとの枠（角丸 12、hairline）。頭の行に Checkbox・等幅の「01 · WHO」・問い 600・右に「Updated by …」、
    その下に縦の hairline で分けた2列（スマホは縦に積む）。comparison は設問ごとの組を複数持てるようにする。取り込んだ側は編集でき、足した文字の下線を
    出したまま編集できる形にする（6.7 に書く）。デスクトップの操作の行は下に留めて上に線、左に注記（「Each change is saved in history as an AI import.」）、
    右に quiet の Cancel と主要な Apply。間は 20 / 28 / 14px、幅 1080px。6.7 に小見出しとリードの文言を書く
13. PresentationPattern（23）: サムネイルの列は 200px で全高、縦の hairline、番号はサムネイルの外、下に題、今のスライドは控えめな 1px の輪（今の太い輪を
    やめる）。上の道具の行は幅いっぱいで下に線、Picker は中にラベル（「From v1 For advisors」）を出せるようにする。スライドの上のリンク（Edit source など）は
    下線のない quiet の形。メモの見出し「What to say」を 6.14 に書く。スマホは今のスライドだけを出し、前後へ移れる（4.1 の I のスマホの列を直す）

make test-web・make test-e2e・make typecheck・make lint・make doc-lint が通り、/dev/components の枠とパターンが、モックアップと同じ中身を入れて並べたときに
同じに見える状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 22f: 狭いデスクトップのパネルと A・I の並び

Status: done 2026-10-17

```
Step 22b の独立レビューで、パネル（PNL-1・PNL-2）を開いたデスクトップで、D・F と同じ狭さがパターン A と I にも起きることが分かりました。
2026-10-17 のユーザーの D・F の決定（本文の領域が狭い間は、本文の幅に合う狭い幅の並びにして、パネルは本文の右の列のまま）を、同じ考え方で A と I に
広げて、docs と部品を直してください（ユーザーの決定から決まる続きとして、2026-10-17 に Claude が決めた）。Step 22e のあとに行う。

参照:
- docs/design-spec.md 4.1（パターン A・I と、D・F のパネルの決まり）・4.3（デスクトップのパネル）・4.5（Panel・AppFrame・パターンの補足）
- docs/06_design-tokens.json（semantic.layout）

事実:
- 1024px のデスクトップでパネルを開くと本文の領域は 428px（左右の余白を除くと 364px）になる。Step 22e のあとの A（ハブ）の2カラム（7 : 5、間 48px）は
  184px と 132px になり、I（プレゼン）はサムネイル列 200px（全高）の右の列が 227px（左右の内側 36px を除くとスライドは 155px 幅・高さ 87px）になる。
  パネルを持つ A の画面は 10・13・20 など、I は 23
- D・F は 2026-10-17 のユーザーの決定で、本文の領域が 06 semantic.layout.two-column-min-width（Step 22e のあとは 788px）より狭い間はタブレットの並びにした（4.1）。
  A のタブレットの並びは1カラム。I のタブレットの並びはデスクトップと同じ（サムネイル列とスライド）なので、同じ扱いでは I は広がらない

決まったこと:
1. A: 本文の領域が狭い間は、タブレットの並び（1カラム。順番はスマホと同じ）にする
2. I: タブレットの並びはデスクトップと同じなので、スマホの並び（Step 22e のとおり今のスライドだけを本文の幅に合わせて出し、前後へ移れる）にする。
   サムネイルの列は出さない
3. 切り替える幅は、A と I が Step 22e のあとの2列（A の列の比、I のサムネイルの列とスライド）を描ける最小の幅から決める。two-column-min-width と
   同じ値なら使い回し、違えば 06 semantic.layout に名前を付けて足す（出典と計算を $description に書く）

design-spec 4.1・4.3・4.5 と、必要なら 06 を直し、HubPattern・PresentationPattern を直す。/dev/components と make test-e2e に、1024px でパネルを
開いた A・I の並びと、閉じたときの並びの確認を足す。make test-e2e・make test-web・make typecheck・make lint・make doc-lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 22g: 部品の段階の終わりの点検の直し

Status: done 2026-10-17

```
Step 19〜22 の docs の変更を、段階の終わりに独立した点検で読み直しました。見つかった点を、下の決まりどおりにすべて直してください。
Step 22c〜22f（モックアップに合わせる直しと、狭いデスクトップの A・I）のあとに行うので、docs に書く形は 22c〜22f のあとの形にする。
ユーザーの決定（2026-10-17）が要った点は「決まったこと」、直し方が docs の文から決まる点は「直すこと」に書きました。

参照:
- docs/design-spec.md 1.2・4.1・4.3・4.4・4.5・6.0.1・6.2・6.8・6.14
- docs/02-01_system-design-doc.md ADR-012・ADR-026・5章 P12・9章
- docs/06_design-tokens.json（semantic.density・semantic.layout・semantic.scale.*.component）
- packages/ui-web/README.md

決まったこと（ユーザー）:
1. タッチの端末の Tooltip は、今の実装どおり、長押し（0.5 秒）でツールチップだけを開き、子のボタンは押さない。design-spec 4.5 の
   「子の押す操作は邪魔しない」を「短く押せば子が押される。長押しはボタンの意味を確かめる操作なので、子を押さない（Android の長押しの
   ツールチップと同じ）」の意味に書き直し、決めた日付とユーザーの決定であることを書く
2. 部品の既定の大きさは、今の実装どおり Spectrum 2 のその部品の既定（Badge と Avatar は S、ContextualHelp は XS、Popover は
   大きさを指定しなければ中身に合わせる。ほかは M）。06 の semantic.scale.*.component の $description と semantic.density.regular の
   「部品の size は M」を、「既定が M の部品は M（部品ごとの既定は design-spec 4.5）」の意味に書き直す

直すこと（docs の文から決まる。弱めない向きに直す）:
3. 保存状態のラベル（AppFrame）: 4.3 と 6.0.1 は「スマホでは幅が足りなければラベルを省いて印だけ」とする。今はスマホの幅なら常に
   「Saving…」「Saved」を隠している。ヘッダーにラベルの入る幅があれば出し、入らないときだけ印にする（ResizeObserver などで測る）。
   「Couldn't save」は今どおり必ず文字を出す。E2E に、ラベルが入る幅と入らない幅の両方を足す
4. spacious の密度の「入力欄と主要なボタンは L」（06 semantic.density.spacious）: 今は Form の中だけが L になる。spacious の画面のパターン
   （B・C・G・H・J）と、4.4 が spacious とする M1〜M9 のダイアログが、Form の外の入力欄と Button にも L を渡す
   （自動保存の 11・21 の回答欄、4 の設定など）。design-spec 4.5 の補足の
   「spacious の Form の中の」を、spacious のパターンと Form の両方が L を渡す形に書き直す。「主要なボタン」を Button（ActionButton を除く）と
   読むのは 4.5 の表（Button は主要な操作、ActionButton はツールバーの操作）に合うので、そのまま残す
5. AlertDialog と Esc: 4.4 が採る WAI-ARIA の dialog の決まりでは Esc で閉じる。AlertDialog は、どの幅でも Esc をキャンセルの操作
   （「Cancel」など、何も変えない側のボタン）として受ける。キャンセルの操作が無い AlertDialog では Esc で何もしない。背景のタップでは今どおり
   閉じない（答えるまで残す）。design-spec 4.5 の該当の補足を直し、make test-web と E2E で確かめる
6. 入力欄のフォーカスの外周線（4.3）: 入力欄（文字を打つ欄）はどの幅でもマウスのフォーカスでも出し、ボタン・Picker・選択の部品は
   キーボードで移ったときだけ出す、という今の実装は残す。これはブラウザの :focus-visible の決まり（文字を打つ欄はどう移っても出す）と
   同じなので、4.4 の「Spectrum のフォーカスの出し方」と食い違わないことを、4.3 にその理由として書く
7. Pitch Deck の数字の列の幅（ADR-012）: 今は画面の Slide がブラウザのキャンバスで文字の幅を測っている。ADR-012 の「P12 はその結果を
   返すので、画面のスライドも同じ大きさと同じ切り方で出せる」を守るため、P12 の応答に、API が fontkit で測った数字の列の組み方
   （figureColumns の結果か、それに要る文字の幅）を足し、Slide はそれを使う。キャンバスで測る道は消す。応答への追加は項目を足すだけにし、
   SDD 5章の P12 の行と ADR-012 を直し、make openapi で apps/api/openapi.json を作り直す。API の結合テストで、P12 の組み方が PDF と同じであることを確かめる
8. Step 22 が決めた見た目と振る舞いのうち、Step 22c〜22f が docs に書いていないものを、所有するソースの docs に書く（今は
   packages/ui-web/README.md とコミットの本文にしか無い）。22c〜22f で変わったものは変わったあとの形を書く。
   design-spec 4.1・4.5・6.0.1 に書くもの: ページ全体がスクロールし、ヘッダー・サイドバー・TabBar が上下に留まる。ヘッダーは出すものが無ければ
   出さない。タブレットの SideNav はアイコンとツールチップ。件数を含むリンクの読み上げの名前（例:「Notifications, 3 unread」）。
   TabBar の名前はハイフンで折り返し「…」で切らない。Focus スイッチの置き場所とスマホで出さないこと。Ctrl+矢印が控えめなカードでは題へ移り、
   Ctrl+Shift と重ねた部品の中のキーには反応しないこと。スマホでセクションのフッター（AI ▼）をカードの下に残すこと。
   ListDetailPattern のスマホの ← の引き継ぎ・詳細へのフォーカスの移動。WorksheetPattern の結果を Panel の
   引き出しで開くこと。PresentationPattern がスマホでスライドの後にメモを出すこと。StepsPattern が比較の工程で広がること。
   パターンごとの密度。主要な操作の置き場所
9. パターン D のヘッダーと絞り込み: Step 22e でモックアップに合わせて左のペインの中にした。4.1 と 6.8 の図と ListDetailPattern がそろっていることを確かめ、
   そろっていなければ直す
10. 値の直書き: Step 22c〜22f のあとに packages/ui-web に残る直書きの寸法・比・色（今は patterns.css.ts のハブの列の比と設定のラベルと欄の比）を、
    06 の semantic.layout などに名前を付けて移し、テーマから参照する。ほかに 06 を通らない寸法・比・色が packages/ui-web に無いかを grep で確かめ、あれば同じく移す
11. Tooltip の最大の幅: 今は画面の幅から余白を引いた幅まで広がる。Spectrum 2 のトークン（@adobe/spectrum-tokens の tooltip の最大の幅）を
    06 に足して使う。Toast にも Spectrum 2 のトークンに幅があれば同じく足す
12. 06 の値の確かめ: Step 19〜22f が足した・直した 06 の値を、出典の $description どおりかで突き合わせる。モックアップが示す値はモックアップ
    （2026-10-17 のユーザーの決定。Step 22c）、示さない値は @adobe/spectrum-tokens。illustrated-message の文字の大きさ（medium 12/14/14・
    large 15/15/15、題 16/20/22・17/22/24）は、ほかの文字の大きさと段の上がり方が違うので特に確かめる
13. 部品の文言（ADR-026・SDD 9章）: packages/ui-web の部品は共有の i18next を直接読み、言語の切り替えを受けない。Web は react-i18next を使う
    という ADR-026 に合わせ、部品も useTranslation で文言を引く
14. 記録: Step 20 のコミットの本文は「どれも決まりを狭めていない」としたが、Tooltip の長押しは決まりの読み替えだった（上の1でユーザーが決めた）。
    Step 22 の本文は保存状態のラベルと D のヘッダーを「docs に無い」としたが、docs に決まりがあった（上の3・9）。Step 20 の本文に無い 4.5 の変更
    （Tabs はどの幅でも横にスクロールする、Dialog の題とボタンは本文がスクロールしても見える、fullscreen はどの幅でも全画面、Disclosure の
    isQuiet の並び、Toast はアニメーションせずに閉じる）は残す。このステップのコミットの本文に、これらの訂正を書く

make test・make test-web・make test-e2e・make typecheck・make lint・make doc-lint・make openapi（差分が無いこと）が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 22h: 2回目の点検の直しとユーザーの決定（docs と枠）

Status: done 2026-10-18

```
Step 22b〜22g が終わったあと、2026-10-17 に docs の差分を点検し、11画面をモックアップと並べて測り直しました。
見つかったことを Step 22h・22i で直します。このステップは docs の直しと、ユーザーが決めた2点と、値の出典の直しです。

2026-10-18 のユーザーの決定:
1. タッチの端末で入力欄の文字を 16px より小さくしない下限（06 component.field.font-size-min）は残す（iOS は 16px より小さい入力欄を
   押すと画面を拡大し、入力のあとも拡大したままになるため）。モックアップの 14〜15px の入力欄より 1〜2px 大きくなる。
   ADR-018 と 4.4「密度とスケールの対応」「デザインシステムの参考」の「large は文字の大きさを変えない」に、この下限を唯一の例外として書く。
   4.3 の文の「2026-10-17 のユーザーの決定」は文字を幅で決めることにかかり、この下限は 2026-10-18 の決定として分けて書く
2. More のメニューで開く画面（7・4・9・26）は、スマホのヘッダーに「← More」を出す（s09-settings.html）。押すと More のメニューを開き直す。
   More はメニューのまま（6.0.1）。AppFrame の戻るは、リンクのほかに押すと動く操作も受けられるようにする

Step 22h・22i に共通の決まり（2026-10-17 のユーザーの決定（Step 22c の冒頭）から導いたもの）:
- モックアップは、ブラウザで描かれた見た目を正にする（CSS の書き方の意図を推し量って変えない。たとえば s01 のヒーローは min-height が
  max-height に勝って 900px の窓で 792px になり、スマホでは上下の余白が無い。描かれたとおりにする）。ただし中身が崩れているもの
  （s19 のスマホの Key numbers でラベルと値が入れ違う）は除く
- モックアップが示さない段は Spectrum 2 の値にする（4.5）。ただし段の並び（S ≤ M ≤ L ≤ XL）を崩す値は、隣の段の値で止める
  （Button の L を M と同じにしたのと同じ）。2px ずつ足すなどの外挿はしない
- モックアップが省いていても、省くと機能か情報が減るものは docs のまま残し、該当する節に「モックアップは省いているが残す」と理由を書く:
  D のスマホの検索、G のスマホの注記、25 のスマホの「Updated by …」、タブレットの s17 の列、s23 のスマホの「‹ 7 / 14 ›」、
  スマホの保存状態のラベル（4.3）、s25 のスマホの「← Validation」（ほかのモックアップは戻り先の名前を出す）
- モックアップどうしが食い違い、共通の moon-base.css と moon-frame.js がどちらも決めないときは、その画面のモックアップの値を
  その画面の型（パターンや密度）の値にする。型で分けられないときは、どちらかに決めて理由を docs に書く

比べ方（Step 22h・22i に共通。Step 22c の比べ方に足す）:
- スマホは Playwright の hasTouch と isMobile を付けて撮る（large のスケールは pointer: coarse で効くため）
- docs/mockups/ のモックアップと /dev/components?screen= の画面を、1440×900 と 390×844、ライトとダーク、計算されたスタイルと位置で比べる

参照:
- docs/mockups/（README.md）、docs/design-spec.md 4.1・4.3・4.4・4.5・6.0.1・6.2・6.3・6.8、docs/06_design-tokens.json
- docs/02-01_system-design-doc.md ADR-018、docs/README.md（所有権マップ）
- @adobe/spectrum-tokens と @react-spectrum/s2（手元に無ければ npm pack で取る）

やること:
1. 上の決定1: ADR-018・4.4・4.3 を書き直す
2. 上の決定2: AppFrame の戻るに押す操作を足し、7・4・9・26 のスマホのヘッダーを「← More」にする（押すと More のメニューが開く。
   フォーカスは TabBar から開いたときと同じ）。6.0.1 の「s09-settings.html の ← More は採らない」の文と 4.5 の AppFrame の行を直し、E2E で確かめる
3. 06 の値の出典: 次の値は、モックアップにも Spectrum 2 にも出典が無い外挿か、Spectrum 2 と違う値になっている。上の決まりで直す:
   checkbox の L・XL、radio-button の S・L・XL と点の大きさ、status-light の点の L・XL、meter の太さの S・L・XL、disclosure の題の S・L・XL。
   ほかにも、$description に出典（モックアップのファイルか Spectrum のトークン名かコードの場所）の無い段の値が無いかを、06 の全体で確かめて直す
4. Checkbox・Radio・Switch の段: spacious のパターンと spacious の Dialog では、4.5 の基準どおり L を受ける（Step 22g の前の割り当てに戻す）。
   L の値は spacious のモックアップ（s19・s25）の 18px、M は regular の画面のモックアップが示せばその値、示さなければ上の決まり。
   4.5 の「Checkbox・Radio・Switch は入力欄に数えず、どの密度でも M」と 4.4 の一覧を直す
5. タブレットのページの左右の余白: モックアップは 768px から上で 32px（各画面の .page の padding。767px 以下だけが上書きする）。
   06 の page-gutter-tablet を 32 にし、これを使う幅の計算（two-column-min-width、D・F・A・I の切り替え、Step 22b・22f の和）を確かめ直す
6. s17 のスマホの Empty の行の「Tap to fill or mark Unknown」（s17-costs.html）を出す。6.3 に書き、文言はカタログに置く
7. docs の食い違いと書き漏れ:
   - 4.4「状態の形」: 印はインクで、Unclassified の菱形は琥珀色、Empty の点線の丸は empty.fg（moon-base.css の .dot-empty）と書く（4.5・06 と合わせる）
   - 4.5 の ContextualHelp の題: 「heading-4 の大きさ（Spectrum 2 の heading-xs と同じ）」は heading-4 が 15px になって成り立たない。
     モックアップに ContextualHelp は無いので Spectrum 2 の値にし、要るならトークンを分ける
   - 4.5 の Toast の行が引く 4.4 の「重なっているものはカードの枠と影で示す」は今の 4.4 に無い。4.4 に、重ねて出す部品（Popover・Toast・Dialog）の
     枠（border.default）と影を書き、引く先を直す
   - 6.0.1: 画面上部の帯が重なったときの並び（オフライン → 新しい版 → ホーム画面への追加 → テンプレートの新しい版）を書く
   - 6.2: スマホの設問の点の名前（「Question n of N」、答えたものは「, answered」）、関連する調査の Disclosure が空のときの文言、
     「Log research」を独りの行に置くことを書く
   - 4.1 D と 6.8: スマホでも検索を出す。ほかの「残すもの」（上の決まり）もそれぞれの節に書く
   - 4.1 A: パネルで本文が狭いときの数字の帯を 2×2 にすることを書く（Step 22f の決め）
8. 値の持ち主を1つにする: docs/README.md の所有権マップでは、色・書体・余白・角丸・影などの具体値は 06 が持つ。Step 22c〜22g で
   design-spec 4.1・4.4・4.5・6.x に 06 と同じ数値（px・角丸・太さなど）が多く入った。06 にある値は 06 のトークン名で書き、数値を重ねて書かない
   （形の説明と出典のモックアップのファイル名は残す）。06 に無い値は、先に 06 に足す。ADR-018 と 4.5 の「値はモックアップ」の文は、
   「06 がモックアップ（示さないものは Spectrum 2）から取った値を持つ。画面を作るときはモックアップと並べて確かめる」の形に直し、
   mockups/README.md の「更新しない。値と形の正は design-spec と 06」と食い違わないようにする

make test・make test-e2e・make typecheck・make lint・make doc-lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 22i: モックアップと明らかに違う所の直し

Status: done 2026-10-18

```
Step 22h のあと、モックアップと明らかに違う所を直してください。部品の段階はこのステップで終わりです。

2026-10-18 のユーザーの決定:
- モックアップは見た目のイメージで、ピクセル単位で合わせることは目的にしない。公開して使ってもらうことを優先する。
  ただし、明らかにモックアップと違うもの（並べて見れば、測らなくても分かる違い）は残さない。
- 合わせるもの: 並び（何がどこに来るか）、色、文字の階層（題・本文・補足の段の違い）、部品の形、文の幅と折り返し。
  崩れ（読みにくい折り返し、要素どうしがくっつく・重なる、余計なスクロール、1行に伸びすぎる文）も直す。
- 追わないもの: 数 px の余白や高さ、0.5〜1px の文字の大きさ、アイコンの 2px、太さの 500 と 600 のような違い。
  Step 22h の「描かれたとおりにする」の決まりも、この範囲で読む。
- この決定を docs に書く: design-spec 4.5 の「各段の値は docs/mockups が示すものはモックアップの値」の文、ADR-018、
  docs/mockups/README.md の「扱い」。画面の段階（Step 23〜35）がモックアップと並べて確かめるときも、この範囲で確かめる。

参照: Step 22h と同じ。packages/ui-web/src/patterns/、packages/ui-web/src/preview/screens/

やること（2026-10-17 の測り直しで見つかった、明らかに違う所）:
1. 上の決定を docs に書く
2. RowList（s05 の Ideas）: デスクトップは印とバッジを決まった幅の列にして、行ごとに位置をそろえる（今は印の始まりが行ごとにずれる）。
   スマホはバッジを右上、印を3行目に置く（今は印・バッジ・› が1行目に並び、名前と説明が細かく折り返す）
3. s19:
   - デスクトップで Cancel と Record decision が上の警告にくっついている（frame.css.ts の phoneOnlyBar がタブレットから上で上の余白を 0 にする）
   - スマホの下のバーは、quiet の Cancel も含めてボタンが幅を等分する（s19 の .formbar。今は 76px と 274px）。4.3 の
     「quiet の Cancel はその横に自分の幅で置く」を直す
   - 「Why?」の欄は、理由を書く欄としてモックアップと同じくらいの高さ（最小 120px）にする（今は 66px）
4. s09: 招待の行は、デスクトップでメール・ロール・Send invitation を1行に並べ、スマホでは3つを縦に全幅にする（今はデスクトップでボタンが
   次の行に落ち、スマホでは横に並ぶ）。メールのアドレスを語の途中で折り返さない
5. s23: サムネイルの列の高さが下の道具の行（65px）を数えず、ページと列の両方がスクロールする。モックアップのように列をページの流れに置く
6. s01: 文の幅の上限が無く、題とリードが1行に伸びている。モックアップの幅（節の題 22ch、3段階のリード 56ch、最後の節の文 46ch、
   2つ並びの文 44ch）にする
7. s11 のスマホ: カードの下に「Previous section / AI ▼ / Next: 02 Market」を出している（モックアップと 6.2 のスマホの図には無く、ページが
   140px ほど伸びる）。出さない。ただし、スマホで次のセクションへ移る手段がほかに無いなら残し、6.2 に理由を書く（機能を減らさない）
8. s17 のスマホ: 要約のバーを1行にする（Startup・Monthly・BE とその値）。表の下は全幅の「Add row」の行だけにし、横の小計は出さない
9. d1: Meter の上に見えるラベル「Answers by F/A/U」を出さない（読み上げの名前には残す）。スマホのテンプレートの帯は操作のリンクも
   縮んで折り返し、帯が必要以上に高くならないようにする
10. 数字の書体: モックアップが等幅で描く数字を等幅にする（s05 の Due soon の日付、d1 の「62 items」と「L9 M17 H3」、s17 の「· ₱77.00」、
    s19 の F/A/U の件数）。ほかの画面にも同じ漏れが無いかを確かめる
11. F/A/U の印の形（moon-base.css）: Unclassified の菱形は角の丸い四角を 45° 回したもの（.dot-attn）、Empty は点線の丸（.dot-empty）。
    今は角の尖った菱形と、破線の丸になっている
12. s17: Empty の行の F/A/U の列は、モックアップのように U+2014 のダッシュ1文字にする（読み上げは「Empty」）
13. s25:
    - 差分は語の単位で示す（「25–40」を丸ごと取り消し線、「25–45」を丸ごと下線。句読点も語に含める）。今は変わった1文字だけに印が付く。
      4.5 と 6.x の「最小の文字の差分」の文を直す
    - 「3 unchanged answers」を、上下に hairline のある行にする
    - スマホのカードの頭は、番号（「01 · WHO」）を問いの横に置く（今は番号が1行を取り、問いがその下に来る）

直したら、11画面をモックアップと並べて（1440 と 390、ライトとダーク、スマホは hasTouch と isMobile）、上の「合わせるもの」の範囲で
明らかに違う所が残っていないことを確かめる。残っていれば、同じ決まりでこのステップの中で閉じる。

make test・make test-e2e・make typecheck・make lint・make doc-lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 23: Web の土台・アプリの枠・5 ダッシュボードと E2E の土台

Status: done 2026-10-18

```
画面の土台と、ログインの行き先の 5 ダッシュボードを作ってください（PRD 4章の Must。5 は Should だが、ログインの行き先なのでここで作る）。

参照:
- docs/design-spec.md 5章（画面遷移・ログイン後の行き先・共通のナビ）・6.0.1（アプリの枠）・6.0.6（共通の状態表示）・
  6.9（5 ダッシュボード）・3.8（M7）・6.16（M7 の新しいワークスペース）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 2章（環境変数の e2e の値）・4章（ルーティング）・5.6（D1〜D4）・8.2（画面でのエラーの出し方）・
  9章・11章（Web の Sentry）・7.2（個人情報）・ADR-004（HTML の meta 要素）・ADR-011（TanStack Query）・ADR-023
- docs/03_dev-setup.md 7章（E2E の起動と X-Forwarded-For）

やること:
1. Web の土台: ルーティング（SDD 4章。ルートは画面を作るステップで足す）、Eden Treaty のクライアント、TanStack Query と Form の設定、
   HTML の meta 要素から環境名と Sentry を決める処理、Web の Sentry（7.2 のとおり送る中身を削る）、エラーの境界（8.2）
2. アプリの枠: AppFrame とナビ（まだ無い画面への入口は置かない）、M7 ワークスペースの切り替えと新しいワークスペース、
   共通の状態表示（6.0.6。読み込み・空・権限なし・見つからない・エラー・オフライン）
3. 5 ダッシュボード（D1〜D4。Getting started の M1 の入口は Step 25 でつなぐ）
4. E2E の土台を広げる（e2e/）: playwright.config.ts に API 3100・Web 5273 の webServer を足し、global-setup.ts（テスト用の DB を作り直してシードを入れる）、
   fixtures.ts（テストごとに違う X-Forwarded-For、API でログインしたセッション）
5. テスト: Vitest（エラーの境界・状態表示・Sentry に送る前の処理）、E2E（API でログインして 5 が開き、M7 で切り替えと新しいワークスペースができる）

まだ作らないもの: 1・2・3 とログアウト（Step 24）、29・30（Step 42）、ほかの画面。

make test-e2e で 5 と M7 の E2E が通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 24: 入口の画面: 1・2・3 とログアウト

Status: done 2026-10-18

```
ログインする前の画面と、ログイン・登録・ログアウトの流れを作ってください（PRD 4章の Must。1 は Could だが、ログアウトの行き先なのでここで作る）。

参照:
- docs/design-spec.md 3.1・6.16（1 ランディング・2 ログイン / 新規登録 / パスワードの再設定・3 オンボーディング）・5章
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章（/robots.txt を含む）・5.4・ADR-004（/ をビルドのときに HTML にする）
- docs/03_dev-setup.md 1章（1 に使うデザインのスキル）

やること:
1. 1 ランディング（ビルドのときに HTML を作る）と /robots.txt
2. 2 ログイン / 新規登録（招待のリンクから）/ パスワードの再設定、3 オンボーディング（招待の受諾・プロフィール）
3. ログアウト（ナビに足す）と、ログイン後・ログアウト後の行き先（5章）。未保存の入力があるときのログアウトの確認は、入力の仕組みを作る Step 25 で足す
   （Step 23 で残したもの。どちらもこのステップの成果物を待っている:
   - ログインしていない人が知らないパスを開いたときの「見つからない」（apps/web/src/routes/__root.tsx の RootNotFound）は、
     リンクを出していない。行き先の / がこのステップまで無いため。/ を作ったら、design-spec 6.0.6 のとおり / へのリンクを出す
   - packages/ui-web の SideNav は、利用者のメニュー（userMenu）が無いとき Avatar と名前をボタンにせずに出す（Step 23 はメニューに入れる
     項目が無かった）。Log out をメニューに足したら、その形はどこからも使われないので消す（タブレットでは名前のツールチップが出ない形のため）
4. テスト: Vitest（入力の規則・エラーの文言）、E2E（招待のリンク demo-invite-pending から登録 → 3 → 5、ログイン → 最後に開いた
   ワークスペースの 5、パスワードの再設定、ログアウト → 1、期限切れの招待）

まだ作らないもの: 29・30 と、そこへのリンク（Step 42）、ワークスペースの中のほかの画面（Step 25 以降）。

make test-e2e で上の流れが通り、make build-web で 1 の HTML ができ、make build・make test-web・make typecheck・make lint が通る状態をゴールとする。
（make build と make build-web は、SPA の殻 _shell.html のプリレンダーが / を開くので、/ のルートができるこのステップまで失敗する。Step 1 で、/ に仮のルートを置けば通ることを確かめた）

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 25: 共通の入力の仕組み・6 アイデア一覧・M1・13 検証ホーム

Status: done 2026-10-18

```
入力の共通の仕組みと、コアフローの入口の画面を作ってください（PRD 4章の Must）。

参照:
- docs/design-spec.md 6.0.2（自動保存と同時編集）・3.8（M9）・6.8（6 アイデア一覧と M1）・6.1（13 検証ホーム）・4.1・4.2（パターン A・D）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.6・5.7（V1）・ADR-019・ADR-021（再送）・10章（Web の行）

やること:
1. 共通の入力の仕組み: 自動保存と楽観ロックの衝突の確認（6.0.2）、保存できなかった入力の再送とオフラインのときの入力の停止・
   離脱の確認（ADR-021）、未保存の入力があるときのログアウトの確認（5章）、M9 ログインし直し（2 へ移る流れを含む）、
   保存のときの X-Moonx-Client（web / web_mobile）
2. 6 アイデア一覧と M1 新しいアイデア（絞り込み・並べ替え・複製・アーカイブ）。5 の Getting started からの M1 の入口
3. 13 検証ホーム（主要な数字・確認項目6つ・F/A/U の内訳・Next steps・セクションの一覧・判定の履歴・プランの一覧）。
   まだ無い画面（11・14〜19・20 など）への入口は、その画面のステップがつなぐ
4. デスクトップ・タブレット・スマホの並び（4.1）
5. テスト: Vitest（自動保存と再送、衝突の確認、M9、X-Moonx-Client、権限による出し分け）、E2E（アイデアを作って 13 を開く、
   複製とアーカイブ、Viewer が作れないこと、3つの幅の並び）

まだ作らないもの: 11・14〜19・24・25（Step 26〜29）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 26: 11 設問フォーム（検証）・M2 根拠シート・14 調査ログ

Status: done 2026-10-21

```
検証の設問に答えて根拠を残す画面を作ってください（PRD 4章の Must）。

参照:
- docs/design-spec.md 6.2（11 設問フォーム。検証の 01 / 02 / 10）・6.0.3（F/A/U の付け方と M2）・6.10（14 調査ログ）・4.1（パターン C・D と C の補足）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.7（V2〜V7）

やること:
1. 11 設問フォーム（検証）: フォーカスの動き・EXAMPLE・ヒント・F/A/U の操作・Focus のスイッチ・キーボードでの移動
   （Focus のスイッチと Ctrl+↓ / Ctrl+↑ とスマホの ← → は Step 22 の QuestionFormPattern が持つ。スマホの問いのドット（6.2）は
   パターンの `progress` に画面が置き、今の問いのドットに `aria-current` を付ける。入らないときの横のスクロールと、今の問いを
   見える所に保つのはパターンが行う）
2. M2 根拠シート（調査ログから選ぶ・新しく足す・URL）
3. 14 調査ログ（絞り込み・新しい調査ログの入力と確認項目のタグ）
4. 13 から 11・14 への入口をつなぐ
5. テスト: Vitest（設問フォームのフォーカス、F/A/U のボタンと M2）、E2E（13 → 11 で回答して F/A/U と根拠を付け、13 の確認項目と
   Next steps が変わる。14 で調査ログを足して M2 から選ぶ。Viewer は読み取りだけ）

まだ作らないもの: 15・16（Step 27）、17〜19（Step 28）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 27: 15 競合と代替・16 前提とリスク

Status: done 2026-10-22

```
検証の残りのワークシートの画面を作ってください（PRD 4章の Must）。

参照:
- docs/design-spec.md 6.10（15 競合と代替・16 前提とリスク）・6.0.3（F/A/U を持たない行の根拠）・4.1（パターン D・E）・3.8（15 の追加・編集の大きさ）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.7（V8〜V11・V17）

やること:
1. 15 競合と代替（カードと表の切り替え・生き残り / 失敗のパターン・追加と編集のダイアログ・並べ替え）
2. 16 前提とリスク（2つのリストの切り替え・並べ替え）
3. 13 から 15・16 への入口をつなぐ
4. テスト: Vitest（主要な操作と権限による出し分け）、E2E（競合を足して表で比べる、前提とリスクを足して並べ替える、M2 で根拠を付ける）

まだ作らないもの: 17〜19（Step 28）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 28: 17 費用・18 損益とシナリオ・19 判定

Status: done 2026-10-22

```
コアフローの後半の画面を作ってください（PRD 4章の Must）。

参照:
- docs/design-spec.md 6.3（17 費用）・6.4（18 損益・シナリオ）・6.5（19 判定）・4.1（パターン B・F）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 5.7（V12〜V19）

やること:
1. 17 費用: 初期・月額固定・変動費の表、Empty の行、価格の%の行、F/A/U と根拠、合計（結果の出し方は 4.1 F）
2. 18 損益・シナリオ: 入力・4シナリオ・損益分岐・投資回収・ROI・警告（計算は packages/domain。表示と書式は 6.4）
3. 19 判定: 不足項目と主要指標・Proceed / Hold / Drop と理由・決定ログへの記録。Proceed の後の M5 の入口は Step 34 でつなぐ
4. 13 から 17・18・19 への入口をつなぐ
5. テスト: Vitest（費用のワークシートの合計、損益の表示）、E2E（Piaya Gift Box Delivery の 17・18 が 8.3 の期待値を表示し、
   入力を変えると結果がその場で変わる。19 で判定を記録すると 13 の判定の履歴（L1）に載る）

まだ作らないもの: 24・25（Step 29）、M5（Step 34）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 29: 24 AI 書き出し・25 AI 取り込み

Status: done 2026-10-22

```
AI 往復の画面を作ってください（PRD 4章の Must）。

参照:
- docs/design-spec.md 6.6（24 AI 書き出し）・6.7（25 AI 取り込み）・4.1（パターン G）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.10

やること:
1. 24 AI 書き出し: 範囲の選択 → 確認 → 書き出し（コピーとダウンロード）
2. 25 AI 取り込み: 貼り付け → 設問 ID で振り分け（packages/domain の parseAiReply() と matchBlocks()）→ 差分確認 → 反映
3. 入口: 13 と 11（検証）の「Export for AI」「Import from AI」をつなぐ。10・11（自己分析）・20・21 からの入口は、それらの画面のステップでつなぐ
4. テスト: Vitest（振り分けの表示・差分の確認・反映のあとの F/A/U）、E2E（検証を書き出し、AI の返答の形に直して貼ると振り分けられて反映できる）

まだ作らないもの: 自己分析とプランの画面（Step 33・34）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 30: 4 アカウント設定・9 ワークスペース設定

Status: done 2026-10-22

```
アカウントとワークスペースの設定の画面を作ってください（PRD 4章の Must: アカウントの削除と招待。同じ画面の Should と Could の操作も作る）。

参照:
- docs/design-spec.md 6.16（4 アカウント設定・9 ワークスペース設定・アカウントの削除）・4.1（パターン H）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.4（U1〜U3・U7〜U9）・5.5（W1〜W5・W7）

やること:
1. 4 アカウント設定: プロフィールと写真・パスワード・表示モード・所属・アカウントの削除（削除の後は 1 へ）
2. 9 ワークスペース設定: 名前と通貨・招待の発行と再送と取り消し・ロールの変更・メンバーの削除
3. ナビからの入口をつなぐ
4. テスト: Vitest（主要な操作と権限による出し分け）、E2E（招待を出して、そのリンクから別のユーザーが登録して入る。アカウントを削除すると 1 へ移り、
   ログインできない）

まだ作らないもの: 26〜28（Step 31）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 31: 26〜28 運営者の画面

Status: done 2026-10-22

```
運営者の画面を作ってください（PRD 4章の Must: テンプレートの取り込みと公開、招待の発行。同じ画面の Should と Could の操作も作る）。

参照:
- docs/design-spec.md 6.17（26〜28）・6.0.8（27 の入力の規則）・4.1（パターン D とツリー）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.13（AD1〜AD10）

やること:
1. 26 テンプレート一覧（版の一覧・ファイルからの取り込み）
2. 27 テンプレート編集（ツリー・下書きの編集・公開の前の検査と公開。下書きの編集は Step 31b に分けた）
3. 28 ユーザーとワークスペース（一覧・件数と最終利用日・停止と再開・招待の発行）
4. 運営者のナビからの入口をつなぐ
5. テスト: Vitest（主要な操作）、E2E（運営者でファイルを取り込んで検査して公開し、招待を出す。一般のユーザーは開けない）

まだ作らないもの: Should の画面（Step 32〜34）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 31b: 27 テンプレート編集の下書きの編集

Status: done 2026-10-22

```
27 管理: テンプレート編集で、下書きの版を編集できるようにしてください（Step 31 から分けた残り。Step 31 は 27 のツリー・各ノードの読み取りの表示・
公開の前の検査・「Publish as v{n}」・公開済みの版の読み取り専用の表示を作った。下書きのノードも今は読み取りの表示のまま）。

参照:
- docs/design-spec.md 6.17（27）・6.0.8（27 の入力の規則）・6.0.2（自動保存）・4.1（パターン D とツリー・D の補足）・4.5（Tree）・6.10（並べ替えの Dialog。apps/web/src/components/ReorderDialog.tsx）・6.2（プレビューの見た目の 11）
- docs/02-01_system-design-doc.md 5.13（AD3 PATCH・AD4・AD5・AD6）・5.2（TemplateQuestion・QuestionOptions）
- apps/web/src/screens/TemplateVersion.tsx（Step 31 の 27。公開済みの版の読み取りの表示はこのまま使う）

やること:
1. 下書きのノードの編集欄（6.17「セクション」「設問」と種類ごとの設定）: 自動保存（6.0.2。ヘッダーの保存状態に数える）。規則（6.0.8 の 27 の行）に合わない値は送らずに欄の下に理由を出す。
   セクション（キー・タイトル・小見出し（自己分析）・ガイダンス（プランは説明）・Part（プラン））、設問（設問 ID（公開済みの版にある ID は変えられない）・タイトル・問い・EXAMPLE・ヒント・
   回答の型・選択肢（選択の型）・表の列（表の型）・表示する主要指標（検証の数字の型）・実行管理の一覧（実行管理の型）・表示条件・F/A/U（検証）・下書きでコピーする元（プラン））。
   回答の型を変えるとその型の設定が消えるので、設定があるときは確認を出す。「参照」は編集しない（AD10 の取り込みだけが変える）
2. 設定のノード: AI 用プロンプト（どの種類も。AD3 PATCH）、費用行の初期値・確認項目の基準値（検証。AD5）、実行管理の初期行（プラン。AD5）
3. ツリーの追加・削除・並べ替え（AD4 POST / DELETE、AD5 order）。削除は確認を出す（セクションを消すとその設問も消える）。並べ替えは 6.10 の並べ替えの Dialog の形と操作（設問はほかのセクションへも移せる。AD5）
   docs の食い違い: design-spec 6.0.8 の 27 の行に「テンプレートの名前（必須・短文）」があるが、名前を直す API が無い（SDD 5.13 の AD3 PATCH は aiPrompt だけを受け、TemplateVersionDetail に名前が無い。
   名前は AD10 の取り込みでテンプレートが無いときにだけ付く）。Step 31 の時点で見つけた、Step 31 より前からの食い違い。このステップで設計の不備として扱う（CLAUDE.md の Implementation Rules）
4. 編集のたびに公開の前の検査（AD6 validate）を読み直し、Check のタブと「Publish as v{n}」に反映する
5. プレビュー（11 の見た目）: 選んだセクションの設問を 11 と同じ部品で読み取りの表示にする
6. テスト: Vitest（各ノードの編集と自動保存・回答の型の変更の確認・追加と削除と並べ替え・規則に合わない値）、E2E（運営者が下書きの設問を直して検査し、公開する）

まだ作らないもの: Should の画面（Step 32〜34）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 27 のモックアップは無いので、同じパターン D のモックアップ（s06-ideas.html）と
並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに明らかな違いが無いことを確かめる。
数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 32: Should（1）: 7 決定ログ・8 通知・PNL-1 コメント・PNL-2 変更履歴

Status: done 2026-10-22

```
チームで使うための画面とパネルを作ってください（PRD 4章の Should）。

参照:
- docs/design-spec.md 6.15（7 決定ログ・8 通知）・6.0.4（PNL-1）・6.0.5（PNL-2 と元に戻す・作成の取り消し）・4.1（パターン D と通知の補足）・3.8
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 2章「通信フロー」・7.3（通知の未読数の取り方）・5.11

やること:
1. 7 決定ログ（絞り込み・その時点のスナップショット）。13 と 19 からの入口をつなぐ
2. 8 通知（冒頭の抜粋・押すと既読にして該当の画面へ）。ナビの未読数（開いたとき・戻ったとき・表示中は60秒ごと）
3. PNL-1 コメントパネル（スレッド・返信・メンション・解決）を、すでにある画面の対象（11・13〜18）に付ける
4. PNL-2 変更履歴パネル（差分・元に戻す・操作全体を戻す・作成の取り消し）を、すでにある画面の対象（11・13〜18）に付ける（Step 32b に分けた）
5. テスト: Vitest（メンション。元に戻す・作成の取り消しの確認は Step 32b）、E2E（コメントでメンションすると相手の 8 に出る、決定ログを開く。履歴から戻すは Step 32b）

まだ作らないもの: 10〜12（Step 33）、20〜23（Step 34・35）。それらへのパネルは、その画面のステップで付ける。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 32b: PNL-2 変更履歴パネル

Status: done 2026-10-22

```
変更履歴のパネルを作ってください（Step 32 から分けた残り。Step 32 は 7 決定ログ・8 通知・PNL-1 コメントパネルと、パネルを開く仕組みを作った。
パネルは `?panel=comments|history&target=` で開き（SDD 4章）、ヘッダーの 💬 と項目ごとの 💬 を 11・13〜18 に付けてある。🕘 はまだどの画面にも無い）。

参照:
- docs/design-spec.md 6.0.5（PNL-2 と元に戻す・作成の取り消し）・6.0.1（ヘッダーの 🕘）・6.0.7（テンプレートの移行の履歴の行）・6.8（複製）・3.8・4.5（Panel・DiffText）・2.2（Viewer は戻せない）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章（`panel`・`target`）・5.11（HistoryEntry・H1〜H3・作成の取り消し）・6.3 末尾（画面と節の対応）・7.1（戻せる人）・8.1（ALREADY_REVERTED・UNDO_BLOCKED・BUSY）
- packages/db/src/history-values.ts（before / after の形）
- Step 32 のパネルの仕組み（apps/web の WorkspaceFrame とパネルの部品）

やること:
1. PNL-2: 1件ごとに誰が・いつ・どの項目・差分（DiffText）・変更の種類と操作の種類のラベル。画面全体の履歴（ヘッダーの 🕘）と項目ごとの履歴（項目の 🕘）の両方を、11・13〜18 に付ける
2. 「この時点に戻す」（H2）・「削除を取り消す」・「Undo the whole operation」（H3。AI 取り込み・テンプレートの移行・元に戻す）。戻した後は画面の項目を読み直す
3. 作成の取り消し（複製・プラン下書きの先頭の行）: 確認のダイアログ（6.0.5 の文言）、UNDO_BLOCKED・ALREADY_REVERTED・BUSY の文言、取り消した後の移動（複製は 6、下書きは 13）。取り消した行（「Duplicate undone」「Plan draft undone」）にはボタンを出さない
4. Viewer は見られるが戻せない。アーカイブ済みは戻せない。空の状態「No changes yet」
5. 5 の Recent activity の変更の行と、通知などが `panel: "history"` で開く先があればつなぐ
6. テスト: Vitest（元に戻す・操作全体を戻す・作成の取り消しの確認とエラーの文言）、E2E（履歴から戻す、複製の作成を取り消す）

まだ作らないもの: 10〜12（Step 33）、20〜23（Step 34・35）。それらへのパネルは、その画面のステップで付ける。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: パネルのモックアップは無いので、パネルを開いた画面を同じ画面のモックアップ
（s11-form.html・d1-moon.html・s15-competitors.html・s17-costs.html）と並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、
並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 33: Should（2）: 10 自己分析ホーム・11 設問フォーム（自己分析）・12 メンバーの自己分析・M6

Status: done 2026-10-22

```
自己分析の画面を作ってください（PRD 4章の Should）。

参照:
- docs/design-spec.md 6.11（10・12・M6・Viewer として開いたときの移り先）・6.2（11 の自己分析の追加の決まり）・4.1（パターン A・C・D）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.8

やること:
1. 10 自己分析ホーム（11セクションの進み具合・完了・共有先・AI 書き出しの入口）
2. 11 設問フォーム（自己分析）
3. 12 メンバーの自己分析（共有されたものだけ。コメント）と M6 共有先の選択
4. 24・25 の入口（10・11。apps/web の AiMenu を 13・11 と同じく置く）、PNL-1（10〜12）と PNL-2（10・11）、ナビと 5 からの入口をつなぐ。
   PNL-2 は WorkspaceFrame の `history` に渡し、10・11 の項目に 🕘 を付ける（design-spec 6.0.5 の項目の 🕘）。差分の書式（apps/web/src/lib/history-format.ts の fieldsOf）に
   自己分析の回答（`self_analysis_answer`。本文と金額）を足す。足すまでは、その種類の行を受けると例外にしている（Step 32b で残したもの。10・11 がこのステップの成果物のため）
   24・25 の自己分析のパンくず「Self Analysis」・← の行き先・反映の後の既定の戻り先（今は 10 が無いので 5）は、lib/links.ts の hrefOf に 10 を足すと 10 になる。
   AiTargetScreen が自己分析で WorkspaceFrame に渡す `current` も、ナビの Self Analysis を足したらそれにする（Step 29 で残したもの。10 とナビの項目がこのステップの成果物のため）
   8 の通知と 5 の Recent activity から 10〜12 へのリンク（コメントはパネルを開いた状態）は、lib/links.ts の hrefOf に 10・11（自己分析）・12 を足し、
   パネルを持つ画面の一覧 `PANEL_SCREENS`（comments に 10〜12、history に 10・11）に足すとつながる。それまでは押せない行になっている（Step 32 で残したもの。10〜12 がこのステップの成果物のため）
5. テスト: Vitest（主要な操作と出し分け）、E2E（自己分析に答えて完了し、共有すると Owner が 12 で読めてコメントできる。
   Viewer として開いたワークスペースから自分の個人用ワークスペースへ移る）

まだ作らないもの: 20〜23（Step 34・35）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 34: Should（3）: 20 プランホーム・21 プラン項目の編集・M3・M4・M5

Status: done 2026-10-22

```
ビジネスプランの画面を作ってください（PRD 4章の Should）。

参照:
- docs/design-spec.md 6.12（20・21・M3・M4・M5）・4.1（パターン A・C）・3.8
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.9（P1〜P8）

やること:
1. 20 プランホーム（30項目の進み具合・検証から引き継いだ数字・版・Go / No-Go・実行管理と Pitch Deck の入口は Step 35 でつなぐ）
2. 21 プラン項目の編集（版の読み取り専用の表示を含む）（Step 34b に分けた）
3. M3 版の保存、M4 Go / No-Go、M5 プラン下書きの作成（19 の Proceed の後・13・20 からの入口）
4. 24・25 の入口（21 は apps/web の AiMenu を 11 と同じく置き、20 は ⋯ メニューに入れる。6.12）、PNL-1・PNL-2（20・21）をつなぐ（21 の分は Step 34b に分けた）。
   PNL-2 の差分の書式（apps/web/src/lib/history-format.ts の fieldsOf）に、プランのヘッダ（`business_plan`）・プランの回答（`plan_answer`。文と表の行）・
   実行管理の項目（`execution_item`。20 の画面全体の履歴に出るため。欄の名前は design-spec 6.13 の 22 の欄の名前にし、カタログに置いて Step 35 の 22 と共有する）を足す。
   下書きの作成の取り消し（design-spec 6.0.5。確認・取り消した後に 13 へ移る）は HistoryPanel と CreationUndoProvider に作ってあり、20 の履歴から通す。
   アーカイブ済みの案では、PNL-1・PNL-2 の注意を「This plan is archived. Restore it to make changes.」（6.0.4）にし、PNL-2 の戻すボタンを出さない
   （パネルに渡す ScreenComments は、今はアイデアのアーカイブだけを持つ）（Step 32b で残したもの。20・21 と M5 がこのステップの成果物のため）
   24・25 のプランのパンくずの案名・← の行き先・反映の後の既定の戻り先（今は 20 が無いので 13）は、lib/links.ts の hrefOf に 20 を足すと 20 になる（Step 29 で残したもの。20 がこのステップの成果物のため）
   7 決定ログの詳細から 20 へのリンク（Go / No-Go は 20、版の保存はその版を読み取り専用で開く 20。design-spec 6.15 の詳細の表）と、8 の通知と 5 の Recent activity から 20・21 へのリンク
   （コメントはパネルを開いた状態。lib/links.ts の hrefOf と `PANEL_SCREENS` の comments・history に 20・21 を足す）をつなぐ。それまで、その通知は押せない行になっている（Step 32 で残したもの。20・21 がこのステップの成果物のため）（21 の分は Step 34b に分けた）
5. テスト: Vitest（主要な操作と出し分け）、E2E（19 で Proceed → M5 で下書き → 21 で答える → M3 で版を保存 → M4 で Go / No-Go。
   別の下書きを M5 で作り、20 の 🕘 の先頭の行の「Undo the whole operation」で取り消すと 13 へ移り、13 の履歴に「Plan draft undone」が残る）（「21 で答える」は Step 34b に分けた）

まだ作らないもの: 22・23・M8（Step 35）。

分けた理由（2026-10-22。Step 34 の無人ループの反復が分けた）: 21 の小項目の型（文章・選択・検証の数字・表・実行管理）と参照の11種類のうち、
実行管理の小項目は design-spec 6.12 が「22 と同じ部品で一覧・追加・編集する」とし、22 の部品の形を決めて作ることになる。20 と M3〜M5 と合わせると、
1チャットに余裕を持って収まる大きさ（このファイルの冒頭）を超える。21 を分けると、20 の項目の行は 21 ができるまで押せない行にする（まだ無い画面への入口を置かない）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 34b: 21 プラン項目の編集

Status: done 2026-10-22

```
プランの項目を編集する画面を作ってください（Step 34 から分けた残り。Step 34 は 20 プランホーム・M3・M4・M5 と、19・13・7 からの入口、
20 のパネル（PNL-1・PNL-2）を作った。20 の項目の行は、21 が無いので押せない行にしてある）。

参照:
- docs/design-spec.md 6.12（21 と小項目の型・項目ごとの扱いの表・21 の状態）・6.13（22 の列・状態・初期行・並べ替え・空の状態。21 の実行管理の小項目は 22 と同じ部品）・
  6.2（11 の部品と状態。21 も同じ部品）・4.1（パターン C）・6.0.2〜6.0.5・6.0.8（文章と表のセルの規則、M5 で写した上限を超える文の扱い）・6.4「主要指標」（数字の小項目と「Edit in validation」の行き先）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章（`/plans/$planId/items/$itemNo` と `?q=&version=`）・5.9（P4・P5・P9〜P11、PlanItem・PlanAnswer・PlanReference・ExecutionItem）・6.3 末尾（画面と節の対応）

やること:
1. 21 プラン項目の編集（パターン C。11 と同じ部品）: 小項目の型ごとの欄（文章・選択・検証の数字・表・実行管理）、各小項目の Example、項目の参照（P4 の `references`。常に最新の検証）、
   表の小項目の行の追加・編集・削除と §13 の持分と出資の合計、検証の数字の「Edit in validation」、版の読み取り専用の表示（`?version=`）、Viewer とアーカイブ済みの読み取り表示、21 の状態（6.12）
2. 実行管理の小項目（§23・25・26・28・29）: 22 と同じデータを、その種類だけ 22 と同じ部品で一覧・追加・編集する。部品は Step 35 の 22 がそのまま使う形で作る
   （「Open in Execution」は 22 ができる Step 35 でつなぐ）
3. 20 の項目の行を 21 へつなぐ。24・25 の入口（21 は apps/web の AiMenu を 11 と同じく置く。範囲の初期値は今の項目）、PNL-1・PNL-2（21。項目の 💬・🕘 と、ヘッダーの一覧）をつなぐ。
   21 のパネルに渡す ScreenComments には、20 と同じく案（`plan`。アーカイブの状態）を渡し、アーカイブ済みの案では PNL-1・PNL-2 の注意を「This plan is archived. Restore it to make changes.」にして、PNL-2 の戻すボタンを出さない（Step 34 が 20 に作った仕組み）。
   8 の通知と 5 の Recent activity から 21 へのリンク（コメントはパネルを開いた状態。lib/links.ts の hrefOf と `PANEL_SCREENS` の comments・history に 21 を足す）
4. テスト: Vitest（小項目の型ごとの欄・表・実行管理・読み取り表示・参照）、E2E（20 から 21 を開いて答え、表に行を足し、実行管理の項目を足す。版を開いた 21 は読み取り専用。
   Step 34 の E2E の流れ（19 で Proceed → M5 → M3 → M4）の「21 で答える」をここで足す）

まだ作らないもの: 22・23・M8（Step 35）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 21 のモックアップは無いので、同じパターン C の s11-form.html と並べて
（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに明らかな違いが無いことを確かめる。
数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 35: Could: 22 実行管理・23 Pitch Deck・M8 テンプレートの移行

Status: done 2026-10-28

```
残りの画面を作ってください（PRD 4章の Could）。これで Web の全画面がそろう（23 は Step 35b、M8 は Step 35c、全遷移の E2E は Step 35d に分けた）。

参照:
- docs/design-spec.md 6.13（22 実行管理）・6.14（23 Pitch Deck）・6.0.7（M8 テンプレートの移行）・4.1（パターン D・I）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.9（P9〜P13）・5.12（T1・T2）

やること:
1. 22 実行管理（マイルストーン・ローンチ計画・KPI・Open Questions・Next Actions。担当・期限・状態）。欄の名前は、Step 34 が PNL-2 の差分の書式のためにカタログに置いた名前を使う。
   一覧・追加・編集の部品は、Step 34b が 21 の実行管理の小項目のために 22 でそのまま使う形で作ったものを使う（design-spec 6.12「22 と同じ部品」）。
   apps/web の components/ExecutionItems.tsx の行（ExecutionRowContent）・区分と Area のまとめ（executionGroups）・行の ⋯（ExecutionItemMenu）・削除の確認（useDeleteExecutionItem）・
   追加（NewExecutionItem）・編集（ExecutionItemEditor）・読み取り（ExecutionItemFacts）・並び（inListOrder）がそれで、21 はこれを ExecutionList で Dialog に並べている。
   22 はパターン D（4.1）なので、同じ部品をリストと詳細のペインに組み、22 にだけあるもの（`?item=` の選択と詳細のペイン、行の ⋯ の並べ替え（6.10 の Dialog）、
   Next Actions の絞り込み）を足す（ExecutionItemMenu に並べ替えの項目を足すなど、部品を広げるのはよい）。21 の「Open in Execution」もつなぐ。
   一覧の横に選ばずに出す項目（先頭）は、パネルで本文が1ペインになっても保つ（design-spec 4.1。Step 33 で 14・16 に入れた apps/web の useKeepShownItem を使う）
2. 23 Pitch Deck（1分版と5分版・版の表示・PDF の書き出し）（Step 35b に分けた）
3. M8 テンプレートの移行（10・13・20 からの入口）（Step 35c に分けた）
4. 20 からの 22・23 の入口、PNL-1（22・23）と PNL-2（22）をつなぐ。8 の通知と 5 の Recent activity・Due soon から 22・23 へのリンク（コメントはパネルを開いた状態。
   lib/links.ts の hrefOf と `PANEL_SCREENS` の comments に 22・23、history に 22 を足す）もつなぐ（Step 32 で残したもの）（23 の分は Step 35b に分けた）
5. テスト: Vitest（主要な操作と出し分け）、E2E（実行管理の項目を足して期限と状態を変える、Pitch Deck を開いて PDF を書き出す、
   M8 で新しい版へ移り、引き継げない回答の表示を確かめ、13 の 🕘 の「Template updated to v{n}」の「Undo the whole operation」で移行を戻す（design-spec 6.0.7。
   Step 32b が作った行と戻すボタンを、実際の移行で通す）、Viewer は読み取りだけ。screen_flow.mermaid の全遷移（29・30 を除く）を辿る E2E）
   （Pitch Deck は Step 35b、M8 は Step 35c、全遷移は Step 35d に分けた）

まだ作らないもの: 23・M8（Step 35b・35c）、PWA（Step 36）。

分けた理由（2026-10-22。Step 35 の無人ループの反復が分けた）: 22（パターン D・5つのタブ・絞り込み・並べ替え・詳細のペイン）、23（パターン I・スライドの4つの型・
収め方の表示・PDF）、M8（3つの画面の帯・引き継げない回答・移行を戻す）、全遷移の E2E は、それぞれが Step 34 の 20 や Step 34b の 21 と同じくらいの大きさで、
まとめると1チャットに余裕を持って収まる大きさ（このファイルの冒頭）を超える。22 を先にするのは、Step 34b が 22 の部品を作ってあり、21 の「Open in Execution」と
5 の Due soon がそこへ移るため。23 と M8 は 22 に依らないので、どちらを先にしてもよい。全遷移の E2E は、全画面がそろってからでないとたどれないので最後にする。

make test-e2e で上の流れ（22 の分）が通り、make test-web・make typecheck・make lint が通る状態をゴールとする（全遷移と全画面が開くことは Step 35d のゴール）。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 作った画面のうち docs/mockups に画面があるもの（README.md の表）は、
モックアップと並べて（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに
明らかな違いが無いことを確かめる。数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と
同じ部品とパターンの組み方で作る。モックアップの無い画面は、同じパターンのモックアップの画面と見た目がそろっていることを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 35b: 23 Pitch Deck

Status: done 2026-10-28

```
Pitch Deck の画面を作ってください（Step 35 から分けた残り。Step 35 は 22 実行管理を作った）。

参照:
- docs/design-spec.md 6.14（23 Pitch Deck）・4.1（パターン I と、パネルで本文が狭いときの並び）・4.5（スライドに使う部品）・6.0.4・6.0.6
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章（`/plans/$planId/pitch` と `?variant=one|five&version=`）・5.9（P12・P13、PitchDeck）・6.3 末尾（画面と節の対応の 23）
- docs/mockups/s23-deck.html

やること:
1. 23 Pitch Deck（パターン I）: 1分版 / 5分版の切り替え、生成元の Picker（Latest と保存済みの版）、番号付きのサムネイルの列と今のスライド、スマホ（とパネルで本文が狭い間）の「‹ n / m ›」、
   話す内容（What to say）、スライドの4つの型（表紙・文章・数字・表。文字の大きさと切り方は API の `shrink`・`overflow`・`figureColumns` のまま出す）、
   「Too long for this slide. Shorten it in the plan.」、Edit source・Edit in validation（出す条件は 6.14）、Download PDF（P13。「Preparing PDF…」、失敗したら再試行）、
   ダークモードでもスライドはライトの配色、ローディング（スライドの骨組み）・エラー（6.0.6）
2. 20 からの 23 の入口（6.12 の [Pitch Deck]。Viewer・アーカイブ中も開ける）、PNL-1（23。スライドの 💬 と、ヘッダーの一覧。画面と節の対応は `pitch` で、変更履歴は無い）、
   8 の通知と 5 の Recent activity から 23 へのリンク（コメントはパネルを開いた状態。lib/links.ts の hrefOf と `PANEL_SCREENS` の comments に 23 を足す）
3. テスト: Vitest（型ごとのスライド・切り替え・生成元・リンクの出し分け・PDF の書き出しと失敗）、E2E（20 から Pitch Deck を開き、5分版に切り替え、版を選び、
   PDF を書き出す。スライドの 💬 でコメントを書く。Viewer は Edit source・Edit in validation が出ない）

まだ作らないもの: M8（Step 35c）。

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: s23-deck.html と並べて
（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに明らかな違いが無いことを確かめる。
数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。画面は /dev/components?screen= の見本と同じ部品とパターンの組み方で作る。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 35c: M8 テンプレートの移行

Status: done 2026-10-28

```
テンプレートの移行（M8）を作ってください（Step 35 から分けた残り）。

参照:
- docs/design-spec.md 6.0.7（M8）・6.0.1（ヘッダーの下の帯）・6.0.5（履歴の「Template updated to v{n}」と Undo the whole operation）・3.8・6.11（10）・6.1（13）・6.12（20 の ⋯）
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章（`?modal=update-template&about=`）・5.12（T1・T2）・5.11（H1・H3）

やること:
1. M8（新しい版の名前、引き継げない回答の一覧、移行、ほかの人が先に移行していたときの「You're already on the latest template」と閉じるボタン、失敗の表示）
2. 10・13・20 の帯（「A newer template is available.」と「Update template」。Owner / Member、自己分析は本人だけ。d1-moon.html の .banner）と、20 の ⋯ の M8
3. テスト: Vitest（帯の出し分け・M8 の一覧と状態）、E2E（運営者が新しい版を公開する → 13 の帯から M8 で新しい版へ移り、引き継げない回答の表示を確かめ、
   13 の 🕘 の「Template updated to v{n}」の「Undo the whole operation」で移行を戻す（design-spec 6.0.7。Step 32b が作った行と戻すボタンを、実際の移行で通す）。
   10 と 20 の帯からも M8 が開く。Viewer には帯が出ず、`?modal=update-template` を URL から開いても何も出ない）

make test-e2e で上の流れが通り、make test-web・make typecheck・make lint が通る状態をゴールとする。

見た目の確かめ（2026-10-18 のユーザーの決定。design-spec 4.5・docs/mockups/README.md）: 帯は d1-moon.html の .banner と、M8 は同じ大きさのモーダルのある画面と並べて
（1440 と 390、スマホは Playwright の hasTouch と isMobile、ライトとダーク）、並び・色・文字の階層・部品の形・文の幅と折り返し・崩れに明らかな違いが無いことを確かめる。
数 px の余白、0.5〜1px の文字の大きさ、アイコンの 2px、太さの1段の違いは追わない。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 35d: screen_flow.mermaid の全遷移の E2E

Status: done 2026-10-28

```
画面遷移図の全遷移をたどる E2E を作ってください（Step 35 から分けた残り。Step 35〜35c で Web の全画面がそろった）。

参照:
- docs/screen_flow.mermaid
- docs/design-spec.md 3章（画面一覧）・5章（画面遷移）・6.1（Next steps）・6.9（5 の各ブロックの押した先）・6.15（7 と 8 の押した先）
- e2e/ の既存のスペック

やること:
1. screen_flow.mermaid の遷移（29・30 を除く）を1本ずつ、既存の E2E が通しているかと突き合わせ、通していない遷移を E2E に足す。
   図の注釈で省いた遷移（共通ナビのタブとメニュー、戻る・パンくず、14〜18 と 11 のセクション切替、8 の通知の押した先の各画面）も、注釈の書き方のとおりにたどる
2. design-spec 3章の全画面・モーダル・パネル（29・30 を除く。Step 42）が開くことを確かめる E2E
3. たどれない遷移や開かない画面が見つかったら、その場で根本の原因を直す（遷移元に入口が無い、ルートが無い、など）

screen_flow.mermaid の全遷移（29・30 を除く）がたどれ、design-spec 3章の全画面・モーダル・パネル（29・30 を除く）が開き、
make test-e2e・make test-web・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 35e: 画面の段階の終わりの点検の直し

Status: done 2026-10-28

```
Step 23〜35d の docs の変更とコミットの本文を、段階の終わりに独立した点検で読み直しました。見つかった点を、下のとおりにすべて直してください。
ユーザーの決定が要った点は「決まったこと」、直し方が docs の文から決まる点は「直すこと」に書きました。ここに無い、ループが決めた細部は
受け入れたので、変えないでください（コミットの本文と PR に一覧がある）。

参照:
- docs/design-spec.md 3章・3.8・4.1（F）・4.5（TableView）・5章・6.0.1・6.0.2・6.0.4〜6.0.7・6.1・6.4・6.12〜6.17
- docs/02-01_system-design-doc.md 4章（ルーティング）・5.2・5.9・5.12・5.13（AD3〜AD6）・P9・W2・C1
- docs/screen_flow.mermaid
- docs/mockups（s05・s06・s09・s11・s17・d1-moon。開き方は docs/mockups/README.md）

決まったこと（ユーザー、2026-10-22）:
1. 18 のシナリオ: デスクトップでは、損益分岐と4シナリオ（Break-even・Conservative・Expected・Strong・Capacity Limit）を列にした表
   （行は件数/日・件数/月・売上・変動費合計・営業利益・営業利益率）にして、入力の列と結果のカードの2列の下に全幅で置く。結果のカードからは
   シナリオだけを外し、ほか（警告・変動費/件・粗利/件・損益分岐・目標利益率の件数・Expected の営業利益・回収期間・ROI）は今のまま残す。スマホは今の行の並び（2026-10-12 の
   ユーザーの決定）のまま。タブレットと、パネルで本文が狭いデスクトップは、TableView の layout auto が幅で選ぶ形に任せる。空のシナリオの列は
   「Empty」、赤字はそのまま見せる（6.4 の状態）。6.4 の図と「Web の並び」を書き直し、「（2026-10-22 のユーザーの決定）」と書く。
   3章・4.5（TableView の「18 シナリオ表」）・6.4 の `scenario_table` は、これで今の文のまま成り立つ。make test-web と E2E（デスクトップの
   表とスマホの行）で確かめ、1440 と 390 で見て崩れが無いことを確かめる

直すこと（docs の文から決まる。弱めない向きに直す）:
2. サイドバーの 9 の名前: モックアップ（s05・s06・s09・s11・s17・d1-moon）はどれも「Workspace Settings」なので、サイドバーもそうする
   （2026-10-17 のユーザーの決定でモックアップが正）。5章のサイドバーの行と、3章の短い名前の一覧から 9 の「Settings」を直す
3. テンプレートの主要指標のキー: SDD 5.2 は `linked_metric` の `metricKeys` を design-spec 6.4 の主要指標のキーとするが、今は 27 でも AD6
   でも確かめず、打ち間違いが公開されて 21 に届く。27 の編集欄は 6.4 の表のキーから選ぶ形（複数選択）にし、AD6 validate に 6.4 に無いキーを
   公開をふさぐエラー（`unknown_metric_key`。nodeId はその設問）として足す（取り込んだファイルの未知のキーもこれで止まる）。SDD 5.13 の AD6 の行・
   design-spec 6.0.8 の 27 の行・6.17 を直し、make openapi で作り直す。API の結合テストと 27 の単体テストで確かめる
4. Step 33（541c654）の本文が直さずに残した「ResizeObserver を差し替えたときだけ見える ← と進むの場合」: 実際のブラウザ（Playwright の
   Chromium）で同じ操作をして、起きるなら直し、起きないならテストの差し替えを実際のブラウザの振る舞いに合わせて、テストが通る形にする
5. 項目の 🕘: 10 と 13 は回答を項目として並べないので、項目の 🕘 は置かず、ヘッダーの 🕘 が全体の履歴を開く（6.0.5 の今の文）。3章の
   PNL-2 の行（「10・11・13〜18・20〜22 の各項目」）と 6.0.1 の「項目ごとの履歴の両方を開ける」に、10 と 13 はヘッダーの履歴だけであることを書く
6. コミットの本文にだけある見た目と振る舞いを docs に書く:
   - 6.17: 26〜28 は最後に開いたワークスペースの枠で出す。Suspend は確かめてから行い、運営者が自分を Suspend するボタンは理由を添えて押せない。
     Invite の Dialog（ワークスペースは任意の ComboBox、ロールはワークスペースを選んだときだけで既定は Member、送ったあとにリンクと「Copy link」）。
     取り込むファイルをブラウザで先に確かめ、問題の場所を5つまで名前で出す。Admin のアイコンは Shield（48597e4 の本文）
   - 3.8 の M7 の行: 文言（「Personal」「Current」、行ごとのロール、「Create」「Go to Dashboard」）と失敗の出し方（02f1313 の本文）
   - 6.13: 22 のタブ・絞り込み・選択の変更は履歴の項目を置き換える（6.14 の「22 のタブと同じ」が指す先）
   - 6.14: Retry のあとフォーカスを Download PDF へ移す。ファイル名を決められないときの「Pitch Deck.pdf」
   - 6.12: 21 の新規の Dialog は、担当の名前が 60 文字を超える間も Add を押せない
   - 6.0.7 か SDD 4章: `?modal=update-template` は、アーカイブ済みのアイデアとプラン、保存した版を開いている 20 では URL から開いても何も出さない。
     開いた後は閉じるまで残す。ALREADY_LATEST と ARCHIVED では画面・コメント・履歴を読み直し、帯が消える。移行したあとの帯は
     「それより新しい版が無ければ消える」（SDD 5.12 は最新でない新しい版へも移れるため）
7. 22 の Assignee の絞り込み: 6.13 は担当で絞り込めるとし、担当は「Owner / Member から選ぶか、名前を自由に書く」。今は名前を書いた担当を
   選べない（SDD 4章と P9 の `assignee` がメンバーだけ）。Picker に、メンバーに加えてこのプランの Next Actions に書かれた名前（大文字と小文字の
   違いだけのものは1つ）を出し、選べばその名前の担当だけに絞る。URL（SDD 4章）と P9 GET に名前で絞る値を足し（項目を足すだけ）、6.13 の
   「名前を書いた担当は Assignee では選べない」を消す。make openapi・API の結合テスト・E2E
8. 13・20 の ⋯ の M8: 6.1 と 6.12 の ⋯ の行に「（新しい版があるときだけ。6.0.7）」を書く。6.12 の 20 の新しい ⋯ の並び（Rename plan・Export for AI・
   Import from AI・Archive plan）に M8 が無ければ、同じ条件で入れる。6.12 の古い「⋯ メニュー: …」の行と新しい並びを1つにそろえる
9. 23 のアーカイブ: 20〜22・24・25 と同じく、アーカイブ済みのアイデアとプランの注意（共有の部品。Restore はその画面と同じ条件）を出す。
   6.14 の「アーカイブで変わるのは編集のリンクを出さないことだけ」は、PNL-1 が読み取りになることと食い違うので直す。生きているアイデアの
   アーカイブ済みのプランでは、20・21 と同じく、検証を編集できる人に「Edit in validation」を出す（6.14 の「遷移先が読み取り専用のため」を直す）
10. 21 の、検証に無い費用行: 数字の小項目も参照と同じく、P4 と同じ引き方でテンプレートの初期行の名前を出し、「Not in validation」（6.0.7）と出す
    （今はキーをそのまま出している）。行はあるが値が空なら「Empty」（6.4）。6.4 の `cost_row:*` の文をこの区別に直す
11. 直さずに残ったレビューの指摘（976e5b6・e02fc41 の本文）:
    - 実行管理の行の保存の失敗を、Dialog の中だけでなく行の横にも「Couldn't save」と Retry で出す（6.0.2「失敗した項目（欄・行）の横にも」）
    - 21 の担当の ComboBox で、メンバーの一覧を読めなかったときに、理由と Retry を出す（今は何も出ない）
    - 20 のコメントの一覧がスレッドの名前のために項目ごとに P4 を読む（最大30回）: C1 のスレッドの一覧に項目の名前（`label`。5.11 の
      HistoryEntry.label と同じ作り方）を足して1回で読む（項目を足すだけ。SDD 5章と make openapi）
12. PNL-2 の行の骨組み（表の項目の列名・メンバーの名前を読み終えるまでの骨組み）: 6.0.6 の決まりどおり、10 秒を超えたら一覧の位置に
    「Taking longer than usual」と Retry を出す（53e293a は一覧には足したが、行の骨組みには足していない）
13. 小さな食い違い:
    - 6.15: 「一覧の列: 日時・アイデア・種類・値・理由の冒頭・記録者」を「一覧に出すもの」にする（TableView は3列）
    - 6.0.4: 15 のカードの ⋯「Comments (n)」が数えるもの（返信を含むコメントの数）と、フッターの 💬（未解決のスレッドの数）の違いを書く
    - screen_flow.mermaid: S13 → S7 を「See all decisions」にし、図の説明の「代表の 11 / 12 / 13 / 20」に 21 を足す
    - 6.0.1: More から開く画面（7・4・9・26）に 28 を足す（6.17 が 28 に「← More」を出すため）
    - 6.12: 20 の図を本文の並び（Version の行に Updated、「{n} items overdue / due in the next 7 days」、「Open Execution」）に合わせる
    - SDD: W2 を読む画面に 21 を足す
14. 書き方: docs に足された「（2026-10-2x に Step N で決めた…）」の形の括弧をすべて消す（決めたことはコミットの本文にある。ユーザーの決定の
    括弧は残す）。6.4 の「そろえた」を「そろえる」に、6.0.7 の「右端に「Update template」（d1-moon.html の .banner）。」を「…を置く（…）。」にする
15. 記録: 9f6bc7f（Step 28）の本文は「どれも仕様を弱めていない」としたが、18 のシナリオをどの幅でも行にしたのは、スマホについてのユーザーの
    決定を広げたもので、ユーザーの決定が要った（上の1）。Step 35 の 22 の Assignee をメンバーだけにしたのも、docs の約束を狭めていた（上の7）。
    このステップのコミットの本文に、これらの訂正を書く

make lint・make typecheck・make doc-lint・make test・make test-e2e・make openapi（作り直したあとに差分が無いこと）が通る状態をゴールとする。
直した画面（18・9 のサイドバー・22・23・21・27）は、docs/mockups にあるものはモックアップと、無いものは同じパターンのモックアップの画面と並べて
（1440 と 390、スマホは hasTouch と isMobile、ライトとダーク）、明らかな違いが無いことを確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 35f: 操作確認の直し（入力欄のエラーの印・コメントのパネル・変更履歴をまとめる）

Status: done 2026-10-29

```
ユーザーが手元で画面を操作して見つけた点を直してください（2026-10-29）。PR #10 をマージする前に、このブランチで直す。

参照:
- docs/design-spec.md 4.3（入力欄の補足とエラー、キーボードの上に入力欄を保つ）・4.5（TextField などの description と FieldError、Panel、InlineAlert）・6.0.4（PNL-1）・6.0.5（PNL-2）・6.9（最近の動きのまとめ方）
- docs/02-01_system-design-doc.md ADR-019・ADR-020・5.1「同時編集」・5.11（HistoryEntry・H1・H2・H3）・6.3 の末尾（change_history の列）
- apps/api/src/history.ts（withHistory）、packages/ui-web/src/internal/FieldHelp.tsx・field.css.ts、packages/ui-web/src/components/Panel.tsx、apps/web/src/components/CommentsPanel.tsx

決まったこと（ユーザー、2026-10-29）:
1. 変更履歴をまとめる。自動保存は今どおり（入力が約1秒止まったら保存。6.0.2）。そのかわり、同じ人が同じ項目を続けて手入力で直して
   いる間は、その項目の最新の履歴の行を1件のまま更新する。
   - まとめる条件: その項目の最新の履歴の行が、同じ人の手入力（`source` が manual。`batch_id` の無い行）で、その行の時刻から10分以内の
     変更であること。ほかの人の変更・元に戻す（revert）・AI 取り込み・テンプレートの移行・複製・下書き作成・作成の取り消しの行が
     最新なら、まとめずに新しい行を書く。行の追加と削除（`action` が create / delete / restore）はまとめない
   - まとめた行: 変更前は最初の変更の前の値、変更後は最新の値、時刻は最新の変更の時刻。変えた欄は、まとめた変更のどれかで変わった欄
     （最初の前と最新の後が等しくなった欄は外す）。すべての欄が元に戻ったら行を消す（値を変えない保存が履歴を書かないのと同じ。ADR-020）
   - 本体の更新と同じトランザクションで書く（ADR-020）。同じ項目に同時に保存が来ても、まとめる行を取り違えない（行のロックか、
     最新の行を確かめる条件付きの更新）
   - H2（その変更の直後の状態に戻す）は、まとめた行では最新の値へ戻す。まとめた途中の状態には戻せない
   - 10分は SDD に名前を付けた値として書く。design-spec 6.0.5 の「記録する変更」の下と SDD ADR-020・5.11・6.3 に、この決まりと
     「（2026-10-29 のユーザーの決定）」を書く。ADR-020 のトレードオフの「更新したら履歴が1件増える」の検査は、まとめる条件に合わせて
     書き直す（まとめない場合は1件増え、まとめる場合は行の数が変わらず中身が更新される）
   - DB のスキーマを変えるなら、足すだけのマイグレーションにする（main にあるマイグレーションは書き換えない）
   - 確かめ: API の結合テスト（続けて直すと1件、10分を超えると2件、ほかの人を挟むと別の行、revert や AI 取り込みを挟むと別の行、
     元に戻ると行が消える、H2 でまとめた行の最新の値に戻る、F/A/U と本文を続けて変えると1件に両方の欄）。E2E で、11 の回答を
     間をあけて3回打つと PNL-2 に1件だけ出て、差分が最初の前から最後まで
2. 「Related research」の「Log research」は今どおり記録だけ（14 で記録し、回答には付けない）。根拠シート（M2）の「New entry」「URL」に
   書いたまま Done を押したときも今どおり（付けずに閉じる）。どちらも変えない

直すこと（docs の文から決まる。弱めない向きに直す）:
3. 入力欄の補足とエラーの印（FieldHelp の CircleAlert・注意の補足の TriangleAlert、ComboBox が自分で出すエラーなど）が、文字の1行目より
   上にずれている（ログインの「Enter an email address」で見える）。印を文字の1行目の高さの中央にそろえる（印の箱を1行の高さにして
   中央に置く）。文が2行以上に折り返しても印は1行目に置く。同じ形の印と文の並び（InlineAlert・AlertBanner・Toast・注意の行など）も
   ui-web の中で確かめ、ずれていれば同じく直す。部品の単体テストか E2E で、印の中心と1行目の中心の差が 1px 以内であることを確かめる
4. PNL-1 のコメントの1件（CommentEntry）が、本文の長さだけの幅しか取らず、⋯ の位置が件ごとに違う。Avatar の右の列がパネルの幅
   いっぱいに広がり、名前と時刻の行の ⋯ が右端にそろうようにする（返信も、字下げした列の右端に）。画面にスタイルは書かないので、
   ui-web の Flex / Stack に、残りの幅を取る子の指定が無ければ足す（4.5 に書く）
5. PNL-1 の新しいスレッドの入力欄（「Add a comment」と、自己分析の「Post to」）が、スレッドの一覧と一緒にスクロールし、スレッドが
   増えると窓の外へ押し出される。6.0.4 の「下に新しいスレッドの入力欄」のとおり、入力欄をパネルの下に留め、スレッドの一覧だけが
   その上でスクロールするようにする。Panel に、スクロールしない下の場所（footer）を足し、CommentsPanel はそこに入力欄を置く。デスクトップの
   右のパネル・タブレットの引き出し・スマホのトレイのどれでも同じ。スマホでキーボードが出たときも入力欄が見えること（4.3）。
   返信の欄（Reply で開くもの）はスレッドの中のままにする。4.5 の Panel の行と 6.0.4 に書く

make lint・make typecheck・make doc-lint・make db-check BASE=main・make test・make test-e2e・make openapi（作り直したあとに差分が無いこと）が
通る状態をゴールとする。3〜5 は、直した所を docs/mockups の同じパターンの画面と並べて（1440 と 390、スマホは hasTouch と isMobile、
ライトとダーク）、明らかな違いが無いことを確かめる。コメントが10件以上あるスレッドで、入力欄が窓の中に見えたままであることを E2E で確かめる。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 35g: 変更履歴のまとめに最初の保存（Added）を含める

Status: done 2026-10-29

```
Step 35f の変更履歴のまとめ（2026-10-29 のユーザーの決定）を、ユーザーに見せた形に合わせてください。ユーザーが合意した例は、
新しい回答を間をあけて打つと「（空）→ 最後の文」の1件になる形だった。35f は、回答や数字の最初の保存（`action = create`、Added）を
まとめの対象から外したので、「Added: 最初の数語」と「Changed: 最初の数語 → 最後の文」の2件になる。これはステップの文の
「行の追加と削除はまとめない」を、回答の最初の保存にも当てはめた結果で、ユーザーの決定より狭い。

参照:
- docs/design-spec.md 6.0.5（「続けて直した変更をまとめる」）・6.9（Recent activity）
- docs/02-01_system-design-doc.md ADR-020（まとめる条件）・5.11（H1・H2）
- packages/db/src/history-merge.ts・apps/api/src/history.ts（mergeIntoLatest）と、そのテスト

直すこと:
1. まとめる先に、同じ人の手入力の追加の行（`action = create`、`source = manual`、`batch_id` が null）も含める。続けて来た手入力の更新
   （`action = update`）は、その項目の最新の行が同じ人の手入力の追加か更新で、その行の時刻から HISTORY_MERGE_WINDOW_MS 以内なら、その行に
   まとめる。まとめた追加の行は `action = create` のまま（Added）で、変更前は無し、変更後は最新の値、時刻は最新の変更の時刻。
   回答・数字の最初の保存も、リストの行（費用行・調査ログ・競合・前提・リスク・実行管理の項目など）の追加も同じ
2. 追加の行は、値が空に戻っても消さない（行を作ったことを残す。リストの行は空でも一覧に残っているため）。更新の行が元に戻ったら
   消す決まりは今どおり。削除・削除の取り消し・上書き（force）・ほかの source の行は、今どおりまとめない
3. 「この時点に戻す」（H2）は、まとめた追加の行では最新の値へ戻す（更新の行と同じ）。H3 と作成の取り消しの行は今どおり
4. docs: design-spec 6.0.5 の「行の追加（Added。回答や数字の最初の保存も含む）・削除・削除の取り消しはまとめない（最初に回答を書いて
   続けて直すと、Added と、その後の直しをまとめた Changed の2件になる）」を、上の決まりに書き直す（追加の行にもまとめる。削除と
   削除の取り消しはまとめない。追加の行は空に戻っても消さない）。6.9 の「行の追加とその後の入力のように変更履歴では別の件になる
   ものもまとめるため」の例を、今の決まりで別の件になるもの（10分を超えて続けた変更、上書きの保存など）に直す。SDD ADR-020 の
   「まとめる条件」と、同じ内容のほかの箇所（5.11 など）も合わせる
5. テスト: packages/db の history-merge の単体テスト、API の結合テスト（回答を新しく書いて続けて直すと1件の Added で変更後が最新、
   リストの行を追加して続けて直すと1件、追加の行が空に戻っても残る、10分を超えると Added と Changed の2件、ほかの人を挟むと別の行、
   H2 でまとめた追加の行の最新の値に戻る）と、35f が足した E2E（11 で間をあけて打つと PNL-2 に1件）を、この決まりに合わせる。
   35f の E2E の「最初に1回打ってから3回打つ」は、新しい回答を間をあけて3回打って1件の Added になる形にする。
   ダッシュボードの最近の動き（D4）のテストも、まとめた追加の行の時刻（first_changed_at）で崩れないことを確かめる

make lint・make typecheck・make doc-lint・make db-check BASE=main・make test・make test-e2e・make openapi（作り直したあとに差分が無いこと）が
通る状態をゴールとする。DB のスキーマは変えない見込み。変えるなら足すだけのマイグレーションにする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 36: PWA

Status: done 2026-10-29

```
docs/02-01_system-design-doc.md ADR-031 に従って、Web を PWA にしてください。

参照:
- docs/02-01_system-design-doc.md ADR-031・ADR-004（静的ファイルの配信とキャッシュの見出し）・7.2（セキュリティヘッダー）・
  2章（WEB_DIST_DIR・PWA の検査のポート 3200）・10章（PWA と配信の行）
- docs/design-spec.md 6.0.6（新しい版がある・ホーム画面への追加の案内）・6.0.1

やること:
1. Service Worker（vite-plugin-pwa の injectManifest）: 画面の外側だけをキャッシュし、/api/* はキャッシュしない。
   ナビゲーションはネットワークを先に使い、オフラインのときだけ _shell.html。新しい版の再読み込みを利用者が選ぶ
2. マニフェストとアイコン（Step 4 の生成物を /manifest.webmanifest と /icons/ に出す）、iPhone の Safari だけの案内
3. API の静的ファイルの配信（ADR-004・ADR-031 の Content-Type とキャッシュの見出し、_shell.html、404、HTML の meta 要素）
4. テスト: 10章の「PWA と配信」の行（Playwright と Bun test。make build-web の結果を WEB_DIST_DIR で渡した API に対して）
5. make test-e2e が PWA の検査の前に make build-web SHA=dev を動かすようにする（SDD 2章「make ターゲット」の test-e2e。
   Step 1 の Makefile には入れていない。build-web は / のルートができる Step 24 まで失敗し、Step 19〜23 の make test-e2e を止めるため）

まだインフラ（Step 40）は作らない。

make build と make build-web が通り、その結果を API から返す形で 10章の PWA と配信の検査（CDP の Page.getInstallabilityErrors が
空など）がすべて通り、make test・make test-e2e・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 37: 仕上げ（1）: E2E の受入スイート

Status: done 2026-10-29

```
E2E の受入スイートを仕上げてください。

参照:
- docs/02-01_system-design-doc.md 10章（E2E の行）
- docs/design-spec.md 2.3（コアフロー）
- docs/01_prd.md 4章

やること:
1. コアフロー（アイデアの作成 → 回答と根拠 → 費用 → 損益 → 判定 → プラン下書き → 版の保存 → Go / No-Go → Pitch Deck の PDF）を
   1本の E2E にする。受入スイートを兼ねるので、実装の内部ではなく仕様の振る舞いで書く
2. 10章の E2E の行のほかの項目（招待からの新規登録、Viewer の読み取り専用、AI 書き出し → 取り込み、アカウントの削除）が、
   各画面のステップの E2E にあるかを確かめ、無いものを足す
3. 主要な画面の axe の検査（@axe-core/playwright）。見つかった違反を直す

まだ作らないもの: Step 40〜44 の対象（Dockerfile・Terraform・CI/CD・29・30・本物の環境での確認）。

make test-e2e がすべて通り、axe の検査に違反が無い状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 38: 仕上げ（2）: カバレッジと性能

Status: done 2026-10-29

```
テストのカバレッジと性能を、docs の目標に合わせてください。

参照:
- docs/02-01_system-design-doc.md 10章（カバレッジの目標）・7.3（性能）

やること:
1. 10章のカバレッジの目標を測る: packages/domain の行 95%、API の行と関数それぞれ 80%、Web の主要な部品 60%。足りなければテストを足す
2. 7.3 の性能の目安のうち、手元で測れるもの（シードのデータでの API の応答時間など）を測り、届かないものは原因を直す。
   本物の環境でしか測れないもの（Cloud Run の0台からの起動、スマホの回線での表示）は Step 43 で測る

まだ作らないもの: Step 40〜44 の対象（Dockerfile・Terraform・CI/CD・29・30・本物の環境での確認）。

10章のカバレッジの目標をすべて満たし、7.3 の手元で測れる目安に届き、make test・make test-e2e・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 38b: 仕上げ（2b）: Web の最初の表示（殻の画面のコードの分割）

Status: done 2026-10-29

```
SDD 7.3「Web の最初の表示」の守る設計のうち「アプリはルートごとにコードを分割」を、殻の画面（`_shell.html`）で効かせてください。
Step 38 で分けた残り（Step 38 はテキストの圧縮を入れ、手元の見積もりで足りない所と原因を見つけた）。

参照:
- docs/02-01_system-design-doc.md 7.3（性能。Web の最初の表示）・ADR-002・ADR-004・ADR-026（i18n）・ADR-031・10章（PWA と配信）
- docs/design-spec.md 6.0.6（ローディング）

Step 38 で分かったこと（`make build-web SHA=dev` の結果を `WEB_DIST_DIR` で API から返し、Chromium で初回・キャッシュなし・CPU 4倍遅く、
シードのデータ）:
- `_shell.html` が 96 の JS のチャンクのうち 54（約 2.29 MB。AdminTemplates・SignUp・QuestionForm などのルートのチャンクを含む）を
  modulepreload し、共有のチャンク（約 1.28 MB。全画面の i18n のカタログ・Zod・Sentry を含む）と 589 KB の CSS を1つずつ読む。
  ランディング（`index.html`）も同じ共有のチャンクを読む
- 圧縮を入れた後の LCP: WebPageTest の 4G（9 Mbps・170 ms）でランディング 0.7秒・/login 2.7秒・5 ダッシュボード 3.1秒。
  Lighthouse の mobile（1.6 Mbps・150 ms）で 1.7秒・4.2秒・4.7秒。殻の画面は、転送（圧縮して約 750 KB）より JS の実行に時間がかかっている

やること:
1. 殻の画面が、開いたルートとその親のルートのチャンクだけを読むようにする（ほかのルートのチャンクを静的に引き込んでいる import を見つけて直す）。
   Sentry・i18n のカタログ・CSS の分け方も、最初の表示に要らないものを後から読む形にできるかを確かめて直す
2. 上と同じ条件の LCP の見積もりを、手元で繰り返せる形（e2e/ の Playwright のスクリプトか検査）にし、ランディング・殻の画面・
   5 ダッシュボードで測る。WebPageTest の 4G の条件で LCP 2.5秒以内に届かせる
3. 10章の PWA と配信の検査（オフラインの殻・Service Worker のプリキャッシュ）が通ることを確かめる

まだ作らないもの: Step 40〜44 の対象。本物の端末とスマホの回線での確認は Step 43。

殻の画面が開いたルートの分のチャンクだけを読み、上の 2 の見積もりで LCP が 2.5秒以内になり、make test・make test-e2e・make typecheck・make lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 39: 仕上げ（3）: docs との突き合わせと README

Status: done 2026-10-29

```
実装全体を docs と突き合わせ、欠けや食い違いを閉じてください。

参照:
- docs/01_prd.md 4章（全ストーリー）
- docs/design-spec.md 3章（全画面・モーダル・パネル）と 6章
- docs/02-01_system-design-doc.md 5.3（全エンドポイント）・7.1・7.2・8章・9章・11章

やること:
1. 独立したレビュアーを観点ごとに分けて同時に起動し（PRD のストーリー・画面と振る舞い・API と権限・セキュリティとエラー・i18n と書式・監視）、
   それぞれが「どの実装とテストで満たしているか」を突き合わせる
2. 見つかった欠けと食い違いを直す。仕様を弱めないと閉じられないものは、自分で決めずに止める
3. README.md（リポジトリの直下。docs への入口だけを書き、docs の中身は写さない）
4. 見つかっている直し: 2 の「Forgot password?」のように単独の行に置いたリンクへキーボードでフォーカスすると、外周線がリンクの文字では
   なく行の幅いっぱいに出る（2026-10-29 の画面の確認で見つけた）。外周線をリンクの文字の幅に合わせ（4.5 の Link）、ほかの単独の行の
   リンク（「Log research」など）も同じか確かめる

まだ作らないもの: Step 40〜44 の対象（Dockerfile・Terraform・監視とアラート・CI/CD・29・30・本物の環境での確認）。
突き合わせではそれらを除き、どのステップが持つかを確かめるだけにする。

突き合わせで見つかった欠けがすべて閉じ、make test・make test-e2e・make typecheck・make lint・make doc-lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 39b: 突き合わせの直し（1）: 振る舞いの直し（エラーの出し方・Sentry・表示・i18n）と失敗の表示のテスト

Status: done 2026-10-29

```
Step 39 の突き合わせで見つかった直しのうち、振る舞いの直しと、その後の失敗の表示のテストを、1つのステップでまとめて閉じてください。Step 39 が書き出した 39b・39c・39g を、トークンの消費を抑えるため1つにまとめた（2026-10-29 のユーザーの決定。中身は変えていない）。下の【もとの Step 39x】は、まとめる前のステップの文で、「39g」などの名前はこの中の部分を指す。もとの 39b の直しを先に行い、もとの 39g のテストはその後に書く。

【もとの Step 39b: 突き合わせの直し（1）: Web のエラーの出し方と Sentry】
Step 39 の突き合わせで見つかった、エラーの出し方（SDD 8.2・design-spec 6.0.6）と Sentry（SDD 8.3・11章）の欠けを閉じてください。
Step 39 が大きすぎたので分けた残り。書いてあるファイルの場所は Step 39 の時点のもので、ずれていることがある。

参照:
- docs/02-01_system-design-doc.md 7.2（セキュリティヘッダー）・8.1・8.2・8.3・9章（カタログ）・10章（Web）・11章（Web のエラー）・ADR-021・ADR-023
- docs/design-spec.md 6.0.2・6.0.4・6.0.5・6.0.6・3.8（M9）・6.8・6.10（14〜16）・6.16（4・9）・6.17（28）

直すもの（振る舞いの欠け）:
1. ブロックごとのエラーの境界: BlockBoundary（apps/web/src/components/ErrorBoundary.tsx）は 5 だけが使い、ほかの画面の描画の失敗は
   _signedIn の SignedInError まで上がって枠とナビごと消える。ハブの画面（13・20 など）の各ブロックに境界を置き、WorkspaceFrame の
   本文にも境界を置いて（または workspace のルートの errorComponent を枠の中に描いて）、ナビを残す。1つのブロックが投げても
   ほかのブロックとナビが残るテストを足す
2. 断られた書き込みの後の表示: ideaActions.tsx の toastFailure を通る送信（14・15・16・17・22 の行の削除、17 の行の追加、アイデアの
   操作、プランのアーカイブと復元）は、409 ARCHIVED と 403 FORBIDDEN / NO_ACCESS でも「Something went wrong」と Ref と Retry を出し、
   画面を読み直さない。6.0.2 の理由（「It's archived」など）を Retry なしで出し、自動保存の onRejected と同じく画面のクエリを
   読み直して、アーカイブ済み・読み取りの表示に変える。14・16・22 の新しい行の入力も、これらのコードで読み直す。
   行の削除・新しい行・自動保存のそれぞれで、ARCHIVED と（ロールが Viewer に変わった後の）FORBIDDEN のテストを足す。
   自動保存のテストは、409 ARCHIVED で断られた後に API がアイデアをアーカイブ済みと返すと、アーカイブの知らせと読み取りの欄に
   なること、403 FORBIDDEN で断られた後に me が Viewer を返すと、読み取りの欄になることを確かめる（QuestionForm か Costs）
3. 401 で文言を出さない: states.tsx の FailureState と SendFailure.tsx は 401 にも想定外のエラーを出す（M9 の後ろに
   「Something went wrong · Ref」が出る）。ModalSendFailure と同じく 401 では何も出さない。テストを足す
4. 業務の決まりの文言のキー: 8.2・9章の `errors:<CODE>` に合わせる。今は多くのコードが画面のキー（例: LAST_OWNER →
   settings:workspace.members.lastOwner ほか2つ、PERSONAL_OWNER、ALREADY_MEMBER、CANNOT_SUSPEND_SELF、DRAFT_EXISTS、EMAIL_TAKEN、
   PASSWORD_ALREADY_SET、REAUTH_REQUIRED など）から引いている。packages/i18n/locales/en/errors.json に無いコードで画面が文言を
   出しているものを、apps/web の failureCode・error.code の分岐からすべて洗い出して移す（Step 39 で見つかったものは、上のほかに
   INVITATION_PENDING・CONFIRMATION_MISMATCH・INVALID_PASSWORD・DECISION_CHANGED・HAS_EMPTY_QUESTIONS・EMPTY_SCOPE・NOT_IMPORTABLE・
   INVALID_MENTION・TEMPLATE_INVALID・ALREADY_LATEST）。8.1 の表のコードの文言が `errors:` の下にあることを確かめるテストを足すdesign-spec が画面ごとに違う文を持つコード（LAST_OWNER は3画面で3つ）は、
   `errors:` の下で i18next の context などで分ける。docs を「画面のキーでもよい」に書き換えて決まりを緩めない
5. 500 の扱い: 8.2 は 500 INTERNAL を「通信・サーバーエラー」と「想定外のエラー」の両方の行に入れていて、実装は読み込み・自動保存・
   フォームの送信で3通りに扱う（lib/autosave.ts・states.tsx・SendFailure.tsx・ModalFailure.tsx・lib/query.ts の isTransient）。
   8.2 で、読み込み・自動保存・フォームの送信のそれぞれで 500（UPSTREAM_UNAVAILABLE 以外の 5xx）がどの行かを決めて書き、
   isTransient の定義をそろえる。design-spec 6.0.6 のモーダルの共通の決まり（「送信に失敗したら…「Couldn't save」と Retry」）にも、
   一時的な失敗と想定外の失敗の分け方を同じ決め方で書く（7・8 と Step 39g の 2・3 はこの分け方を使う）。今の利用者に見えるもの
   （Ref・自動の再送）を減らす決め方は弱める変更なので選ばない
6. 想定外の 4xx を Sentry に送る: 8.2「業務の決まり」のふつうは返らないコードは「想定外のエラー（下）として出す」で、その行は
   「Sentry に送る」、8.3 は「Sentry に送るのは 5xx とクライアントの想定外のエラー」。今の Web は ApiError をどれも送らない
   （states.tsx・ModalFailure.tsx・SendFailure.tsx・ideaActions.tsx・IdeaDialogs.tsx・SwitchWorkspaceDialog.tsx・CommentsPanel.tsx・
   EvidenceSheet.tsx・Decision.tsx・AiImport.tsx・PitchDeck.tsx・routes/_signedIn/w/$workspaceId/route.tsx）。想定外として出す 4xx を、
   requestId をタグにして送る（Ref は requestId のまま）。5xx は API が送るので送り直さない。SDD 11章の Web のエラーの行に、
   タグに requestId を入れることを書く（05 の 4章「Sentry」がタグの名前を 11章で引く）
7. PNL-1 の失敗の出し方: 6.0.6 はモーダル・パネルの中の想定外の失敗を小さなダイアログに出すが、コメントのパネルは Post の想定外を
   その場の「Couldn't post」と Ref、Delete・Resolve・Reopen をトーストで出す。6.0.5 と同じく 6.0.4 に分け方を書き（一時的な失敗と
   6.0.2 の理由はその場、想定外は小さなダイアログ。打った文は残す）、合わせる。テストを足し、今の CommentsPanel.test.tsx の
   「Couldn't post」と Ref を確かめるテストも直す
8. M9 の失敗: 通信の失敗が「Something went wrong」になり、想定外はその場に出る。6.0.6 のモーダルの決まり（一時的な失敗は
   「Couldn't save」と Retry、想定外は小さなダイアログ。Close は cancelSignIn）に合わせ、M9 だけの文（パスワード違い・回数の上限・
   停止）は残す。テストを足す
9. 28 の Invite someone の想定外の失敗を ModalSendFailure に通す（決まった理由の文はその場のまま）。500 のテストを足す
10. 14・15・16 の新しい行の入力: 欄を名指す 422 では「Couldn't save」と理由の行が消え、欄の下の「Check the format」だけになる
    （refusedFields.length === 0 のときだけ出している）。EvidenceSheet と同じく両方出す
11. CSP の connect-src: `https://*.ingest.sentry.io` は、地域のホスト（`o<id>.ingest.us.sentry.io`・`o<id>.ingest.de.sentry.io`）に
    合わないので、Web のイベントが送れない恐れがある。Sentry の今の DSN のホストの形を一次情報で確かめ、合わないなら、
    connect-src に `WEB_SENTRY_DSN` のオリジンを入れる形（DSN が無ければ 'self' だけ）にして、SDD 7.2 の値とテスト
    （app.test.ts・web.test.ts・e2e/pwa.spec.ts の CSP）を直す

足りないテスト（振る舞いはあるが、確かめていない）:
12. client.tsx の Sentry（SDD 10章は E2E で確かめると決めている）: pwa のプロジェクト（WEB_DIST_DIR のビルド）で偽の WEB_SENTRY_DSN を
    与え、page.route でイベントを受け、最初の画面の描画を失敗させて、イベントが届くこと・environment と release・URL の伏せ字・
    画面の Ref がイベント ID の先頭8文字であることを確かめる。ログインしている間はイベントの user が本人の id だけで、ログアウトの
    後は付かないこと（routes/_signedIn.tsx の setReportedUser。SDD 11章・05 の 4章「Sentry」が使う）も確かめる

【もとの Step 39c: 突き合わせの直し（2）: 表示・i18n・振る舞いの残り】
Step 39 の突き合わせで見つかった、表示・i18n・画面の振る舞いの食い違いを閉じてください。
Step 39 が大きすぎたので分けた残り。書いてあるファイルの場所は Step 39 の時点のもので、ずれていることがある。

参照:
- docs/02-01_system-design-doc.md 5.2（UserRef）・5.9（P2）・9章・ADR-026
- docs/design-spec.md 1.2・4.5（Toast・D の並びの変わり方）・6.0.3・6.1・6.4（主要指標・端数）・6.5・6.8・6.10（15）・6.12（項目の状態）・6.16（9 の Members と表）・6.17（27）

直すもの:
1. React Aria の英語: TableView・ListView・CardView（Card.tsx）・Tree は FixedLocale の外で、選んだときの読み上げがブラウザの言語に
   なる（SDD 9章は React Aria の英語）。FixedLocale で包み、navigator.language を ja-JP にしても英語のままのテストを足す
   （overlayfields.test.tsx の同じ形のテストを参考にする）
2. 生の文字列の検査: scripts/check-screens.ts は alt・aria-*・children・description・errorMessage・label・placeholder・title だけを
   見ていて、部品の文言の props（primaryActionLabel・secondaryActionLabel・cancelLabel・actionLabel・heading・unit・caption・detail・
   header・notice・aside など）の生の文字列を通す。部品の文言の props を全部見る（または、識別子の props 以外の文字列を全部見る）
   形にし、テストを足す
3. 入力をそのまま出す主要指標の金額: 6.4 は selling_price・cost_row:* を「入力をそのまま出す指標」とするが、書き方が画面で違う。
   21・23・PDF・AI 書き出しは整数に丸め（packages/domain/src/pitch.ts の formatAs("money")。₱149.50 が ₱150）、18 は打った
   小数を出し、17 は変動費の行をいつも小数2桁で出す（₱77.00）。打った金額を主要指標として出すときの書き方を 6.4「端数」に1つに
   決めて書き（丸めると入力と違う値に見えるので、丸めない形にする）、すべての画面・PDF・AI 書き出しをそれに合わせる。小数のある
   価格と変動費の行のテストを足す
4. 件数の書式: 約70の `{{count}}` の文言と String(n) のセル（AdminUsers.tsx・TemplateVersion.tsx など）が、1,000 以上を区切らない。
   packages/i18n の書式（formatCount などの整数の書式か、i18next の数の書式を LOCALE で）に通す。1,234 件のテストを足す
5. 「Deleted user」: UserRef の badge が deleted のとき、Web は displayName の英語をそのまま出す。UserName でカタログの文を出す。
   置き換えた担当の自由記述（account-deletion.ts の assignee_name）をカタログに通す方法を docs で決めて実装する。DB の形を変えるなら
   ADR-016 の expand / contract に従う。仕様の決定が要るなら止める（blocked と理由）
6. 根拠の消えた Fact の警告の件数: 6.0.3 は F/A/U の内訳で Fact に数え「警告の件数を添える」が、13 の F/A/U の凡例と、19・7 の
   FauCounts（decisionParts.tsx）は factNoEvidence を出さない。添える文を 6.1・6.5 とカタログに書いて出し、テストを足す
7. 15 の New competitor: 6.10 の「履歴は1つ足し、戻るで閉じる」を New competitor の Dialog にもかかると読む（かからないと読むと、
   スマホの全画面のシートで戻ると 15 を離れて入力を失い、14・16 の新しい行の入力（`new=1`）とも食い違う。かからない読み方は弱める
   方なので採らない）。この読み方を 6.10 に書く。今は状態だけで開く。開くときに履歴を足し、戻るで閉じ、作ったら `row=<id>` に
   置き換える。テストを足す
8. プランの隠れた小項目: 21 は表示条件で隠れた小項目を数えないが、20 の P2（apps/api/src/plan-views.ts → packages/domain/src/plan.ts）と
   Part の進み具合は数える。6.12「項目の状態」に、隠れた小項目を数えない（6.2 と同じ）と書き、P2 の今の回答と版の回答の両方で
   同じに数える。表示条件のあるプランのテンプレートでテストする
9. スマホのトースト: 4・8・26〜28 も TabBar を出すが、トーストを TabBar の上に出すのは /w/$workspaceId の下だけ（routes/__root.tsx）。
   TabBar を出す画面すべてで aboveTabBar にし、4 か 8 のスマホでトーストが TabBar の上に出るテストを足す
10. 9 の Remove の確認の本文を 6.16 の表の外れたときの扱いに合わせる（入り直しても共有は戻らない・名前に「(former member)」・通知は
    残り「You no longer have access」で開く）。本文のテストを足す
11. 27: 公開済みの設問 ID でも書式の行を出す。プレビューの主要指標を表示の名前（metricLabel）で出し、何も選んでいないときの1行を
    足す。表示する主要指標を空にしたときは、送らずに欄の下に理由を出す（下書きの側の検査。取り込みのファイルと AD6 の検査は今の
    まま）。オフラインでは ⋯ の操作（設問の追加・並べ替え・削除）を押せなくする。それぞれテストを足す
12. 17・18 の最後の根拠を外す確認の文（6.0.3 の {項目}: cost row・number）のテストを足す（11 の answer はある）
13. 6 の1ペインで `?selected=` の付いた URL を開くと、その要約を出し、← で一覧へ戻る（6.8）。テストを足す

【もとの Step 39g: 突き合わせの直し（6）: 失敗の表示の足りないテスト】
Step 39 の突き合わせで見つかった、送信や読み込みの失敗の表示の、振る舞いはあるが確かめていない決まりにテストを足してください。
Step 39 が大きすぎたので分けた残り（Step 39b の後に行う。39b が失敗の出し方を直すので、その後の形で確かめる）。
テストを書いて実装の誤りが見つかったら、根本原因を直す。

参照:
- docs/02-01_system-design-doc.md 8.2・ADR-021
- docs/design-spec.md 3.8（M1・M7）・6.0.2・6.0.3（M2）・6.0.6・6.1（13）・6.2（11）・6.7（25）・6.8・6.10（14〜16）・6.11（10）

足すテスト:
1. 自動保存の 429: retryAfterSeconds の前には送り直さず、後で送る（apps/web/src/lib/autosave.test.ts）
2. 14・15・16 の新しい行の送信の失敗: 14 は通信の失敗（「Couldn't save」と Retry）・回数の上限（待ち時間）・想定外（「Something went
   wrong」と Ref と Retry）・欄を名指す 422（「Couldn't save」と理由と、欄の下の「Check the format」）。15 の New competitor は 6.0.6 の
   モーダルの決まり（通信の失敗は「Couldn't save」と Retry、断られたら理由、回数の上限は待ち時間、想定外は小さなダイアログの Ref・
   Retry・Close）。16 は 14 と同じ
3. M2 の送信の失敗: 429 の待ち時間、500 の小さなダイアログ（Retry で送り直し、Close で M2 を閉じる）、409 ARCHIVED の「Couldn't save」と
   「It's archived」
4. 6・13 の複製・アーカイブ・Restore・トーストの取り消しの失敗（500 は Ref と Retry、429 は待ち時間。Retry で同じ要求を送る）。作成の
   取り消しの ALREADY_REVERTED（複製は 6、下書きは 13 へ移る）と ARCHIVED（トーストと読み直し）
5. M1 の失敗: 通信・503・500・429 のそれぞれの文。入力が残り、Retry で送り直す。500 の小さなダイアログの Close で M1 を閉じる
6. M7 の新しいワークスペースの失敗: 通信はその場の「Couldn't save」と Retry（Retry で同じ名前を送る）。500 は小さなダイアログの
   「Something went wrong」と「Ref: …」で、Retry で送り直し、Close で M7 を閉じる
7. 10 の Mark as done・Reopen の失敗のトースト（500 は Ref、429 は待ち時間。Retry で送り直す）。11（自己分析）で S1 が
   409 TEMPLATE_NOT_PUBLISHED のとき「Templates aren't ready yet. Ask your administrator.」
8. 25 の反映の失敗: X3 の 429 は「Couldn't apply」と「Too many attempts. Try again in …」と Retry。`applied: 0` はトースト
   「No answers changed」と returnTo への移動。オフラインでは Apply を押せず、取り込んだ文・金額・F/A/U の欄は読み取り

まだ作らないもの: Step 40〜44 の対象。

もとの 39b の 1〜12・39c の 1〜13・39g の 1〜8 がすべて閉じ、make test・make test-e2e・make typecheck・make lint・make doc-lint が通る状態をゴールとする。独立のレビューは観点ごとに分けて同時に起動し（/draft:implement）、この3部のどれも漏らさない。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 39c: 突き合わせの直し（2）: API・domain・画面の足りないテスト

Status: done 2026-11-04

```
Step 39 の突き合わせで見つかった、足りないテストを1つのステップでまとめて足してください。Step 39 が書き出した 39d・39e・39f を、トークンの消費を抑えるため1つにまとめた（2026-10-29 のユーザーの決定。中身は変えていない）。下の【もとの Step 39x】は、まとめる前のステップの文で、「39f」などの名前はこの中の部分を指す。新しい 39b（振る舞いの直し）の後に行うので、テストは 39b の後の振る舞いに合わせる。

【もとの Step 39d: 突き合わせの直し（3）: API と domain の足りないテスト】
Step 39 の突き合わせで見つかった、API と domain の、振る舞いはあるが確かめていない決まりにテストを足してください。
Step 39 が大きすぎたので分けた残り。テストを書いて実装の誤りが見つかったら、根本原因を直す。

参照:
- docs/02-01_system-design-doc.md 5.7（V1・V3・V4・V18）・5.8（S3）・5.9（P2・P5・P8）・5.11（H3・N1 の accessible）・7.2（CSRF）・11章（API のエラー）
- docs/design-spec.md 6.0.7・6.1（Decisions）・6.12（項目の状態・+ changes）

足すテスト:
1. V3: F/A/U を持たない検証の設問への `classification.fau`（unknown・fact・assumption）が 422 VALIDATION_FAILED（path は
   classification.fau）で何も保存しない。`fau: null` は通る（hasFau: false の設問を持つ検証のテンプレートの版を作る）
2. V4: 論理削除した費用の行・競合・前提とリスクへの根拠は 404 NOT_FOUND で何も残さない。固定した版に無い設問 ID は
   422 QUESTION_NOT_FOUND。数字の key が EconomicsField でなければ 422 VALIDATION_FAILED（target.key）
3. V1・V18 の summary: テンプレートの移行で版に無くなった設問の回答と、表示条件で隠れた回答は null（validation.ts の quotedAnswer）
4. V1 の Decisions は新しい順に最大5件（6件入れて5件）
5. N1 の accessible: 自己分析へのコメントの通知で、Viewer に下がったメンバーと、共有を外した後の持ち主自身は false で、題に場所が
   無く excerpt が null
6. P5: 選択肢の小項目を持つプランのテンプレートで、選択肢に無い値は 422 INVALID_CHOICE、ある値は 200
7. H3: 戻す項目が無ければ `{ reverted: 0 }` で、その batchId の行を書かず、後の H3 も ALREADY_REVERTED にならない
8. `/api/auth/*` の CSRF: セッションの Cookie を持った change-password と sign-out の POST が、信頼しない Origin と `Origin: null` で
   Better Auth の形の 403 になり何も変えない。信頼する Origin では通る
9. S3: 回答をすべて消しても自己分析は in_progress のまま（answered は 0）
10. P2 の Part の進み具合（completeItems）: 1つの項目の数える小項目をすべて埋めると、その Part の数が 0 から 1 になる
11. P2 の hasChangesSinceVersion: 版を保存した後、検証の費用の行を変えても false のまま、実行管理の項目を変えると true。回答を
    直した後の P8 は、決定の planVersion が直前に保存した版を指す
12. ログインした人のリクエストの 5xx を Sentry に送るとき、user が本人の userId だけになる（apps/api/src/sentry.test.ts の関数の
    テストはあるが、入口を通した結合のテストが無い。SDD 11章）

【もとの Step 39e: 突き合わせの直し（4）: 画面の足りないテスト（検証・AI・自己分析・プラン・実行管理・Pitch Deck）】
Step 39 の突き合わせで見つかった、検証・AI 往復・自己分析・プラン・実行管理・Pitch Deck の画面の、振る舞いはあるが確かめていない
決まりにテストを足してください。Step 39 が大きすぎたので分けた残り。テストを書いて実装の誤りが見つかったら、根本原因を直す。
happy-dom の日付の欄に Tab で入れない（入れるとスタックがあふれる）。

参照:
- docs/design-spec.md 6.0.3・6.0.4・6.0.8・6.1・6.2・6.4・6.5・6.6・6.10・6.11（12）・6.12・6.13・6.14

足すテスト:
1. 11: アーカイブ中のアイデアの Owner / Member は読み取りの表示（回答の欄・F/A/U・Focus・「Mark it Fact」・Log research・
   Add evidence が無く、Restore がある）。保存エラーの「Couldn't save」と Retry がカードの中に出て、入力が残り、Retry で送る。
   全部回答済みなら最初の設問にフォーカス。OCEAN を変えると隠れた回答を数えず、戻すと出て数える（ヒントは OCEAN に値があると
   消える）。「Related research ({件数})」の数（削除した調査ログは数えない）。前後のセクションの順と端（01 に前が無く、10 に次が
   無い）とスマホの完了カードの「Next:」
2. M2: 「Search research」で大文字と小文字を区別せずに絞り、0件で「No entries match your search」
3. 13: 作ったばかりの状態（主要指標がすべて Empty・確認項目がすべて Not started・F/A/U は Empty だけ・Next steps の最初が
   「Start with 01 Customer & Problem」・Decisions と Plans が「No decisions yet」）と、判定はあるがプランが無いときの Plans の
   「No plans yet. A plan can start after a Proceed decision.」
4. 14・15・16: 欄の理由は欄を変えてから出す（離れただけでは出さない）。Viewer の空の状態は説明だけで追加のボタンが無い。15・16 の
   送っている間の Cancel（作るが開かない）。16 のタブを切り替えると選んでいた行と新しい行の入力を閉じる。並べ替えの Dialog は送って
   いる間 Cancel・Esc・外側のタップで閉じず、500 や通信の失敗では並びを残して 6.0.6 のモーダルの決まりのとおりに出す。15 の題の行の印（0件で新月・1件以上で半月・基準値以上で満月）
5. 17・18: Viewer・アーカイブ中・about の合わない `?modal=evidence` で何も開かない。スマホでシートの ⋯・💬・🕘 を押すとシートを
   閉じてからパネルを開く（6.0.4 のコメントと 6.0.5 の変更履歴の両方）
6. 18: 「Break-even is above capacity」「This margin is not reachable…」「Not recovered…」「using default 30 days」の文。アーカイブ中は
   読み取り（入力欄が無く、F/A/U は読み取り、V.08.WORTH の設問は開いたまま読み取り、知らせと Restore がある）
7. 19: 新しい判定の確認の Cancel（送らず、判断材料を読み直し、その判定を Last decision と次の basedOnDecisionId にする）。判断材料が
   空（各欄 Empty・「6 missing」・記録できる）と「All 6 checks done」
8. 24: 範囲と Options が同じあいだは X1 を送り直さない（Next・Back・Next で1回、Options を変えると2回目）
9. 12: S7 が 403 NOT_SHARED のとき、詳細に「You don't have access to this」を出し、一覧は残る
10. 20・21・M5: M5 の既定の名前（間の空き・26個使ったら「Plan AA」・名前を変えたプランの古い名前）。Hold・アーカイブ中のプラン・
    アーカイブ中のアイデアで Add plan と `?modal=create-plan` が出ない。P1 の 409 TEMPLATE_NOT_PUBLISHED の文と押せない Create draft。
    §24 の注意は Owner / Member だけで、開いた版とアーカイブ中のプランでは出さない。表の小項目で 2,000 文字を超えたセルは、
    下に「Too long. Shorten to 2,000 characters.」を出したまま残り、ほかのセルの変更と行の追加ができて、送る本文にそのセルの値が
    残る。短くすると送る
11. 22: Viewer とアーカイブ中のプランの空のタブは説明だけで Add が無い。アーカイブ中のアイデアの注意（This idea is archived）と読み取り（+ Add・⋯ の Reorder と Delete・編集できる欄が無い）。絞り込みに合わない
    項目を足すと絞り込みを外す。タブを変えると絞り込みと選んでいた項目を外して履歴を置き換える。知らない担当の id は「A former member」
12. 23: オフラインで Download PDF と失敗の後の Retry を押せず、オンラインで戻る。「What to say」が空のときの「Not written yet」・最初の
    スケルトン・10秒の「Taking longer than usual」・PDF の失敗はその長さと元のときだけ出る・ファイル名の「Pitch Deck.pdf」・履歴を
    置き換えてパネルを残す。Economics・Execution plan・Risks のスライドの列の幅（packages/domain/src/pitch.ts の columns 全体）

【もとの Step 39f: 突き合わせの直し（5）: 画面の足りないテスト（共通・入口・ワークスペース・運営者）】
Step 39 の突き合わせで見つかった、共通の部品・入口・アカウント・ワークスペース・運営者の画面の、振る舞いはあるが確かめていない
決まりにテストを足してください。Step 39 が大きすぎたので分けた残り。テストを書いて実装の誤りが見つかったら、根本原因を直す。

参照:
- docs/design-spec.md 3.8（M9）・6.0.4・6.0.5・6.0.6・6.0.8・6.8・6.15・6.16・6.17

足すテスト:
1. PNL-2: 戻す操作は一度に1つ（送っている間はほかの Revert・Undo を押せない）、オフラインでは押せない、429 は待ち時間をその行の下に出す
2. PNL-1: Post は何か打つまで押せず、5,000 文字を超えると押せずに入力欄の下に理由を出し、送っている間は二度送らない
3. 6: 空の状態（Owner は + New idea、Viewer は説明だけ）。絞り込みを変えても履歴を足さない（戻るで 5 に戻る）
4. 7: Choose dates で To が From より前なら文を出して適用できない。URL の日付がどの選択肢にも合わなければその範囲を選択肢に出す。
   絞り込みを変えると選んでいた記録を外して最初を出す
5. 8: 50件ずつ読み、Show more で続きを読んで足す
6. 4: Leave の LAST_OWNER・もう抜けている（404・NO_ACCESS も抜けたものとして扱う）・送っている間の Cancel（答えが来てから閉じる）・
   今開いていないワークスペース（4 に残り、行が消え、トースト「You left {ワークスペース名}」）。Set password の
   PASSWORD_ALREADY_SET で文言なしに Change password の形に変わる。アカウントの削除のパスワード違い「Password is incorrect」
7. 2・3: 新規登録の途中で同じメールのアカウントができたら（EMAIL_TAKEN と accountExists）`/login?next=/invite/<token>` へ移る。
   3 の Log out は招待のリンクを開き直す
8. M9 の 429（待ち時間を M9 の中に出して開いたまま、Esc で閉じない）とログアウトの 429（トーストの待ち時間）
9. 9: 役割の Picker が失敗で元に戻り、一覧の下に「Couldn't save」と Retry。LAST_OWNER と PERSONAL_OWNER の文と読み直し。招待の
   Resend と Cancel が受諾済みの招待に当たったときの「Already accepted」と読み直し。送信の一時的な失敗（「Couldn't save」と Retry、
   メールは残る）。期限切れの招待の Resend への ALREADY_MEMBER と INVITATION_PENDING。「Invitation sent again to {email}」の
   トースト。All で0件の「No invitations yet」
10. 26・28: 28 のタブの切り替えは履歴を足さず（Users → Invitations → 戻るで 28 を離れる）、26 と 28 の間の移動は足す（28 →
    Templates → 戻るで 28）。スマホで `/admin/templates?kind=validation` を直接開くと、← で一覧へ、続く戻るで離れる。デスクトップの
    2列で2つ選んでも履歴を足さない（戻るで 26 を離れる）。スマホで 28 の行を開くと、ブラウザの戻るでも ← でも一覧へ戻る（選んだ行は
    履歴の項目に持つ）。26 の取り込みの検査（「At the top of the file」・「And {n} more」・5件まで・UTF-8 でないファイルは送らない）
11. 27: 公開済みの下書きへの保存の PUBLISHED_READ_ONLY（「It's published」と「Couldn't save」、Retry まで送らない）。保存の失敗・断られた
    入力・検査の読み込み中は Publish を押せず、警告だけなら押せる。26・27 の読み込みエラーとオフライン（27 の欄は読み取り、Import・
    New draft・Publish を押せない）

【39b のあとで見つかったもの】
1. E2E の pwa の「Reload with input unsaved」が、make test-e2e を全部流したときの負荷で2回落ちた（69ec002 の本文。39b より前から
   負荷のかかったときに不安定だった）。1件だけなら通る。落ちる原因（待ち方・タイミング・共有の状態）を突き止めて直し、全部の実行で
   続けて通ることを確かめる

まだ作らないもの: Step 40〜44 の対象。

もとの 39d の 1〜12・39e の 1〜12・39f の 1〜11 のテストがあり、【39b のあとで見つかったもの】の 1 が閉じ、make test・make test-e2e・make typecheck・make lint が通る状態をゴールとする。独立のレビューは観点ごとに分けて同時に起動し（/draft:implement）、この3部のどれも漏らさない。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 39d: PWA と仕上げの段階の終わりの点検の直し

Status: done 2026-11-04

```
PWA と仕上げの段階（Step 36〜39c）の終わりの点検で見つかったものを、1つのステップで閉じてください。点検は3つで行った: 段階全体の
docs の差分の監査（新しいサブエージェント1体）、make lint・typecheck・doc-lint・db-check BASE=main・build・test・test-e2e（どれも
通り、E2E は 438 件）、main と今の画面の撮り比べ（モックアップのある画面の変化は、意図した 17 の金額の書き方と 7・19 の F/A/U の印
だけ。ビルドした Web と開発サーバーの画面は同じ）。2 と 3 の直し方は、docs に今ある決まり（SDD 4章の M8、design-spec 6.16 の
Leave）と同じ形にそろえると決めてある（2026-11-04）。

参照:
- docs/02-01_system-design-doc.md 2章（make ターゲット）・4章（モーダルと検索パラメータ・M8）・ADR-004・8.2・8.3・11章
- docs/design-spec.md 3.8・6.0.2・6.0.6・6.10・6.13・6.16
- docs/03_dev-setup.md 7章
- docs/05_operation-runbook.md 1章（Ref の探し方）
- docs/README.md（所有権マップ）

直すもの:
1. apps/web の依存の漏れ: apps/web/src の約30のファイルが @moonx/domain を読むのに、apps/web/package.json の dependencies に無い。
   手元では古いリンク（apps/web/node_modules/@moonx/domain）が残っていて動くが、依存を入れ直したばかりの環境では解決できない
   （main を git worktree で出して bun install --frozen-lockfile したら、vite dev が「Cannot find module '@moonx/domain'」で起動
   しなかった）。Step 40 の Docker のビルドと Step 41 の CI がこれにあたる。"@moonx/domain": "workspace:*" を足して bun.lock を
   更新する。確かめ方: このリポジトリを git worktree で別の場所に出し、.env を写して bun install --frozen-lockfile のあと
   make build-web が通る（確かめたら作業ツリーを消す）。ほかのワークスペースのパッケージにも、読んでいるのに宣言していない
   @moonx/* が無いことを確かめる（点検では apps/web の domain だけだった）。bun.lock を変えた直後の最初の make test-e2e は、
   Vite の依存の最適化のやり直し（504 Outdated Optimize Dep）で落ちることがある。そのときはまず流し直す
2. 開けない `?modal=` が URL に残り、後で開ける状態になると押していないのに開く: 画面は検索パラメータのモーダルを権限と状態で
   出し分ける（ValidationHome.tsx と PlanHome.tsx の create-plan、PlanHome.tsx の save-version と go-no-go、Ideas.tsx の new-idea、
   Costs・Economics・AssumptionsRisks・Competitors の evidence、TemplateUpdate.tsx の update-template など。全部を探す）が、出さない
   ときに `modal` と `about` を URL から外さない。そのため Restore、ほかの人が記録した Proceed の読み直し、Viewer からの役割の
   変更などで条件が変わると、そのモーダルが開く。条件が変わって開けなくなると、開いていたモーダルが入力ごと消える。SDD 4章の
   M8 の決まり（開けない人・状態では何も出さない。開いた後は、開いている間に操作できなくなっても閉じるまで残す）を、検索
   パラメータで開くモーダル全部の決まりとして SDD 4章に書き、実装をそろえる。次のとおり決めてある:
   - 開けない人・状態の画面で `?modal=` を開いたら、何も出さず、判断に要るデータを読み終えた時点で、今の履歴の項目から `modal` と
     `about` を外す（置き換える。履歴を足さない）。読み込み中には外さない（読み終えると開けるモーダルを消さないため）
   - 開いた後に開けなくなったら、閉じるまで残す（送れば 6.0.6 のモーダルの決まりのとおり、断られた理由をモーダルの中に出す）。
     SelfAnalysisHome.tsx の share（wasSharing）がこの形
   - design-spec 3.8 と 6.x がモーダルごとに別の決まりを持つときは、そちらに従う（読んで、合わせた所を完了報告に挙げる）
   モーダルごとにテストを足す（開けない状態で開くと URL から外れ、その後で開ける状態になっても開かない。読み込み中は外さない。
   開いた後に開けなくなっても閉じるまで残る）
3. 送っている間に Cancel で閉じた新しい行の送信が、後で失敗しても何も出ない: 14（ResearchLog.tsx の submit。onError は断られた
   ときだけを扱う）・15（Competitors.tsx の新しい競合）・16（AssumptionsRisks.tsx。14 と同じ）。design-spec はどれも「送っている
   間の Cancel は閉じても作る」と書くが、その送信が失敗したときを書いていない。行は作られず、打った文も消え、利用者は知らされない。
   6.16 の Leave（送っている間に Cancel を押した後の失敗は、閉じたうえで 6.0.6 の画面の行やボタンから送る操作の失敗の決まりの
   とおりトーストに出す。LeaveWorkspaceDialog.tsx の isCancelled と useToastFailure）と同じ形にする: 閉じた後に失敗したら、6.0.6 の
   行やボタンの送信の決まりのとおりトーストに出す（一時的な失敗は「Couldn't save」と Retry で、Retry は同じ入力を送り直す。断られた
   ら理由を出し、Retry を出さずに画面を読み直す。429 は待ち時間。ほかは「Something went wrong」と Ref）。6.0.6 に「送っている間に
   Cancel で閉じた送信の失敗」の決まりを1つ書き、14・15・16 と 6.16 の Leave はそこを指す。21 と 22 の Dialog、ほかのフォームと
   モーダルにも、送っている間に Cancel で閉じられる送信があれば同じにする（探して、見つけたものを完了報告に挙げる）。画面ごとに
   テストを足す
4. docs の食い違いと持ち主の直し（点検の指摘。どれも意味を変えず、弱めない）:
   a. SDD 8.2 の「何かを保存するフォーム・モーダル・パネル・トーストの送信: 「Couldn't save」と Retry」と、一時的な失敗の段落が、
      画面が別の文を持つとき（PNL-1 の「Couldn't post」、25 の「Couldn't apply」）を落としている。文言は design-spec が持つので、
      8.2 は design-spec 6.0.6 の決まりと各画面の文を指す形にする
   b. SDD 8.3 の「探し方」が、すべての Ref を Cloud Logging で探す書き方のまま。API の答えが無い Web 自身の失敗の Ref は moonx-web
      の Sentry のイベント ID で、Cloud Logging には無い（8.2・runbook と同じ）ことを足す
   c. 「一時的な失敗」の意味: SDD 8.2 は「応答の無い通信の失敗と UPSTREAM_UNAVAILABLE」と決めたが、design-spec 6.0.2（「通信や
      サーバーの一時的な失敗は「Couldn't save」と Retry」と、見出しの「一時的な失敗の再送の間隔」）と 6.16（9 の役割・Remove・招待の
      段落）は、サーバーの失敗すべての意味で使っている。8.2 の言葉に合わせ、自動保存が再送する「ほかの 5xx と 429」を書き分ける。
      6.16 のその段落には、想定外の失敗（500）の出し方を書く
   d. design-spec 6.16 の Leave: 「失敗はその操作の近くに出し（…Leave は確かめの中）」と、39c が足した「Cancel を押した後の失敗は
      トースト」が並ぶ。前の文に「送っている間に Cancel で閉じた後の失敗は除く」と限定を足し、3 で 6.0.6 に書く決まりを指す
   e. design-spec 6.13 の 22 の Dialog が、「6.0.6 のモーダルの決まりのとおり」（断られても理由と Retry を残す）と「14・16 の新しい
      行と同じ」（断られたら読み取りにし、Add と Retry を押せなくする）の両方を指している。実装（ExecutionItems.tsx の isLocked）は
      後者なので、後者をはっきり書く（欄を読み取りにし、決定のボタンと Retry を押せなくする）。「21 の Dialog も同じ」も実装と
      見比べて書く
   f. SDD 8.2 が、2 の送信（ログイン・新規登録・パスワードの再設定の依頼と設定）と 4 の Log in again の、通信の失敗の文言
      （「Something went wrong」と Retry、503 は Ref も）を決めているが、design-spec 6.16 に無い。画面の文言は design-spec が持つので、
      design-spec 6.16 の 2 と 4 に書き、8.2 はそこを指す
   g. 同じ仕組みが2か所にある: SDD 2章（PWA の検査の API のポート 3200・.data/e2e/web・.data/e2e/api-pwa.log、coverage と
      first-paint が何をするか）と 03 7章。make ターゲットの中身は SDD 2章が持つ（CLAUDE.md の Commands）。03 は使い方だけを残して
      SDD 2章を指す
   h. design-spec が SDD の持つ事実を書いている: 6.0.6 の「5xx は API が Sentry に送るので Web は送らない」（監視は SDD 11章・8.3）
      と、「API は、アイデアか下書きの案のどちらかがアーカイブ済みなら返す」（API の振る舞いは SDD 5.11・7.1）。SDD を指す形にする
      （SDD に無ければ SDD に書く）
   i. ルートの README.md が docs/README.md の所有権マップに無く、3行目の説明が CLAUDE.md・docs/README.md と違う（「スマホと Web で
      迷わず」が抜けた3つ目の写し）。docs/README.md に派生の入口として足し、説明を同じ文にする
   j. runbook 1章の「API の応答が無い画面の描画の失敗だけは moonx-web の Sentry のイベント ID」: apps/web/src/lib/failure.ts の
      unexpectedReference は、想定外として出す Web 自身の失敗すべてにイベント ID を付ける。「API の答えが無い Web 自身の失敗（描画の
      失敗など）」に直す
   k. design-spec 6.10（15）: New competitor を開くと Name にフォーカスする（実装は Competitors.tsx の autoFocus。M1 と 6.17 と同じ）
      ことが書かれていない。書く
   l. ADR-004: 見つからないファイルの 404 の本文が書かれていない（実装は 8.1 の NOT_FOUND）。書く

まだ作らないもの: Step 40〜44 の対象。

直すものの 1〜4 が閉じ、make test・make test-e2e・make typecheck・make lint・make doc-lint が通る状態をゴールとする。独立のレビューは
観点ごとに分けて同時に起動し（/draft:implement）、1〜4 のどれも漏らさない。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 40: インフラ（Dockerfile と Terraform）

Status: done 2026-11-04

```
Web と API を1つにしたイメージと、Google Cloud の資源を Terraform で作ってください。
実際のクラウドへの apply は Step 43 で人が行う。このステップでは本番の資格情報を使わない。

参照:
- docs/02-01_system-design-doc.md 2章（インフラ管理・環境と命名・環境変数・make ターゲット）・ADR-004・ADR-007・ADR-013・
  ADR-015（image と traffic の変更を無視する・bootstrap）・ADR-023（ソースマップ）・ADR-024（sharp を最初のイメージで確かめる）・
  ADR-027（WIF は main だけ）・ADR-028・10章（バックアップのテスト）・11章（監視とアラート）
- docs/03_dev-setup.md 5章（IaC と初回のセットアップ。I・J の uptime_check_enabled）
- docs/05_operation-runbook.md（Artifact Registry の整理・アラートの確かめ方）

やること:
1. apps/api の Dockerfile（oven/bun。Web のビルドを入れる。WEB_DIST_DIR・APP_VERSION）と make build-web（release の SHA）・
   make build-api-image（イメージを上げ、ソースマップを Sentry に上げる。SENTRY_AUTH_TOKEN）。
   Step 39 の時点の make build-web（apps/web/vite.config.ts）はソースマップを出さないので、Makefile の moonx-web への
   sourcemaps upload は何も上げない。Web のソースマップも作って上げ、配る静的ファイルには入れない（SDD 11章「Web のエラー」）
2. infra/terraform/modules/ と envs/{shared,staging,production}/: Artifact Registry（古いイメージを消す決まり）・
   Workload Identity Federation（このリポジトリの main だけ）・バックアップと写真のバケット・予算アラート・
   Cloud Run（image と traffic の変更を無視する）・Secret Manager の入れ物・サービスアカウント・ドメインマッピング・
   Monitoring（production だけ。uptime_check_enabled）・初回の bootstrap。tfstate のバケットは backend の部分設定で渡す（backend に変数は使えない）
3. make infra-plan・make infra-apply（ENV ごと）、make deploy-api、make db-backup の中身
4. バックアップのテスト（make test-api。SDD 10章: PostgreSQL 17 のテスト用の DB から pg_dump -Fc で取り、pg_restore で別の DB に戻せる）
5. 確かめ方（本番の資格情報なしで行う。make に無い次のコマンドは確かめるためだけに使ってよい）:
   - docker build と docker run でイメージを手元で起動し、/・/api/health・/manifest.webmanifest が返ること、イメージの中で sharp
     （写真）と react-pdf のフォント（PDF）が動くこと。起動に要る環境変数は SDD 2章のとおりに与え、外部サービスの値は
     テスト用の値にする（何を与えたかを完了報告に書く）
   - 各 envs で terraform fmt の検査と terraform init -backend=false ＋ terraform validate。plan は Step 43 で人が行う

まだ GitHub Actions のワークフロー（Step 41）は作らない。

手元で作ったイメージが上のとおりに動き、3つの envs で terraform validate が通り、バックアップのテストが通り、
make test・make typecheck・make lint が通る状態をゴールとする。{GCP_PROJECT_ID} はまだ未定（SDD 2章）なので、変数のまま書く。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 41: CI/CD（GitHub Actions と昇格の仕組み）

Status: done 2026-11-04

```
docs/04_deployment-procedure.md 2章のワークフローと、昇格・ロールバックの仕組みを作ってください。

参照:
- docs/04_deployment-procedure.md 2章（パイプライン・ワークフロー・deploy.yml の順番）・4章・5章
- docs/02-01_system-design-doc.md 2章（make ターゲットの promote・promote-check・db-check・kpi、CI のシークレットと変数）・
  ADR-016・ADR-027・11章（KPI）
- docs/01_prd.md 5章（KPI）
- docs/03_dev-setup.md 9章（ブランチ戦略・コミットの件名）

やること:
1. .github/workflows/: ci.yml・build.yml・deploy.yml・db-backup.yml・kpi.yml を 04 2章のとおりに作る。
   ci.yml は promote-check が先で、deploy/ だけの PR はそこまで、ほかは make install の直後に make db-check（BASE は promote-check と同じ）。
   build.yml の make test にも PostgreSQL 17 のサービスコンテナとクライアントを用意する。build.yml の make test は、id-token: write を
   持たないジョブで動かす（04 2章の build.yml の行）。deploy.yml は検査のジョブとデプロイのジョブ、
   concurrency の queue: max、後の昇格が先に入ったときに終える処理、/api/health の版の確認。pull_request_target と workflow_run は使わない（ADR-027）
2. make promote と make promote-check（scripts/ に TypeScript で。SDD 2章の決まりをすべて）。promote-check は make install の前に動くので、
   Bun に入っている機能だけを使う
3. packages/db/queries/kpi.sql と make kpi（件数だけを数える。SDD 11章・PRD 5章）
4. テスト: promote-check と promote の決まり（一時的な Git のリポジトリで、gh と gcloud は差し替える。正しい昇格・戻す・2つの環境・
   ほかのファイルとの混在・staging に無い SHA・その環境に無い戻し先・最初の昇格・省いた SHA で止まる場合・残っているブランチ）、
   make kpi をテスト用の DB で動かすこと、ワークフローを actionlint（本家の Docker のイメージ。concurrency の queue の値は deploy.yml を読むテストで確かめる。ADR-022）で検査すること

まだ実際のクラウドには出さない（Step 43）。

make test（scripts と kpi のテストを含む）が通り、make kpi がテスト用の DB で件数の表を出し、actionlint がワークフローに検出を出さず、
make typecheck・make lint・make doc-lint が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 41b: インフラと CI の段階の終わりの点検の直し

Status: done 2026-11-05

```
インフラと CI の段階（Step 40・41）の終わりの点検で見つかったものを、1つのステップで閉じてください。点検は2つで行った: 段階全体の
docs の差分とコミットの本文の監査（新しいサブエージェント1体）と、make lint・typecheck・doc-lint・db-check BASE=main・build・
3つの envs の terraform fmt と validate・test・test-e2e（どれも通り、E2E は 438 件。make test-api のバックアップのテストは、03 1章の
PostgreSQL 17 のクライアントを PATH に置いて通った）。1〜3 はユーザーが 2026-11-04 に決めた。

参照:
- docs/02-01_system-design-doc.md 2章（環境変数・make ターゲット・CI のシークレットと変数）・ADR-016・ADR-022・ADR-024・ADR-027・
  ADR-028・6.5（論理削除）・11章（KPI の数え方）
- docs/04_deployment-procedure.md 2章・4.1
- docs/03_dev-setup.md 1章・5.4 K・10章
- docs/05_operation-runbook.md 3.14・6.2
- docs/01_prd.md 5章（KPI）

直すもの:
1. actionlint を本家にする（ユーザーの決定）: 今の @kjanat/actionlint（個人のフォーク）をやめ、本家 rhysd/actionlint の最新の
   リリース（1.7.12）を、本家が配る公式の Docker イメージ rhysd/actionlint を digest で固定して make lint から動かす（ShellCheck も
   イメージに入っているので、PATH に無くても毎回動く）。本家は concurrency.queue を知らない（Issue #654 は開いたまま）。その誤検出
   だけを、そのキーの文だけに当たる狭い -ignore で外す。queue の値は actionlint が見なくなるので、deploy.yml の concurrency
   （group と queue: max）をテストで確かめる（promote が読むジョブとステップの名前を deploy.yml と結ぶ既存のテストの隣）。
   package.json と bun.lock から @kjanat/actionlint を消し、ADR-022・03 1章（make lint に Docker が要ること）・03 10章・SDD 2章の
   lint の行と、Step 41 の本文の「concurrency.queue を知っている版」を今の形に書き直す（「保守のフォーク」という語も消える）。
   本家が queue を知る版を出したら -ignore を外す、とどこに書くかも決めて書く
2. Google Cloud のトークンを持つジョブで、依存のコードを動かさない（ユーザーの決定）: 04 2章の「make test は開発用の依存の
   コードを動かすので、そこで Google Cloud のトークンを作れないようにする」と同じ理由が、build.yml のイメージのジョブ（認証の後に
   make build-api-image が Vite とそのプラグイン・sentry-cli を動かす）と、deploy.yml のデプロイのジョブ（id-token: write のジョブ
   で make install と make db-migrate を動かす）にも当たる。id-token: write はジョブのどのステップからでもトークンを作れるので、
   ジョブを分ける:
   - build.yml: トークンの無いジョブで、依存を入れて Web と API をビルドし、ソースマップを Sentry に上げ、イメージを作って成果物に
     する。トークンを持つジョブは、そのイメージを Artifact Registry に push するだけにし、make install・bun・リポジトリの依存の
     コードを動かさない（make のターゲットを build と push に分けてよい。Makefile はリポジトリのコードで、依存ではない）
   - deploy.yml: マイグレーション（make install と make db-migrate）は id-token の無いジョブで動かし、gcloud run deploy と
     /api/health の版の確認はトークンを持つ別のジョブにする。production に出す経路は、どれも GitHub の環境 production の承認を
     通ったままにする（ジョブを分けても、再実行でも、承認を通らずにデプロイのジョブが動かないこと。どう守るかを 04 2章に書く）。
     concurrency の queue: max と、後の昇格が先に入ったときに終える処理は、分けた後も同じに働かせる。deploy-api の中身（SDD 2章。
     戻すときは戻し先の版の Makefile が動く）を変えるなら、その決まりとの関係を書く（まだどの環境にも出していない）
   - db-backup.yml・kpi.yml・deploy.yml の check のジョブも同じ決まりで見直す（依存を動かしていなければそのまま）
   - バックアップのバケットは、書くアカウントに作成だけを許す（削除を外す）。同じ日に取り直しても上書きにならないよう、
     オブジェクトの名前に時刻（UTC）も入れる。ADR-028・SDD 2章の db-backup の行・05 3.14 と 6.2（戻すときは一番新しいものを選ぶ）・
     Terraform・バックアップのテストを合わせる
   - 04 2章と ADR-027 に、決まりを1つ書く（Google Cloud のトークンを作れるジョブでは、リポジトリの依存のコードを動かさない）
3. API のイメージを NODE_ENV=production で動かす（ユーザーの決定）: Dockerfile で NODE_ENV=production にし、SDD 2章「環境変数」の
   段落（設定しない理由）を書き直す。ビルドを返す E2E（ポート 3200 の API。test-e2e の PWA の検査と first-paint）と、イメージを
   手元で動かす確かめも NODE_ENV=production で動かし、本番の分岐をテストが通るようにする。production で変わるもの（Bun.serve の
   development、Elysia の入力の検査のエラー、Better Auth、PDF の React）が、docs の決まり（8章のエラーの形、ログイン、P13 の PDF）
   どおりに動くことを確かめる。手元の http://localhost の E2E で production の分岐が Cookie などを変えるときは、決まりを弱めずに
   合わせる方法を選び、書く
4. KPI の確認用のワークスペース: SDD 11章は「登録（K-11・K-12）は、確認だけに使うアカウントも1人として数える」とするが、
   その活動は数えないので、いつまでも「始めなかった登録」として数えられる。03 5.4 K と 04 6章を読み、確認に使うのが運営者（K-11・
   K-12 からもう外れている）なら、その文を正す。確認だけのアカウントを別に作るなら、それも登録から外し、どう見分けるかを
   書いてテストする。staging で make kpi を動かすときに CHECK_WORKSPACE_ID をどこから渡すかを書く。Step 44 に、CHECK_WORKSPACE_ID
   を入れた後で kpi.yml を手で1回動かして成功を確かめることを足す（db-backup.yml と同じ形）
5. 昇格の一覧（04 4.1）: deploy/{env}/version の履歴にあるのに、deploy.yml のデプロイの記録が見つからない版（実行が消えた・
   読めない）を、promote が「出していない」と扱わないようにする。マイグレーションを当てたかもしれない版として扱い（両方の一覧に
   入れる）、4.1 に書き、テストを足す（ADR-016: DB は戻せないので、分からないときは安全な側に倒す）
6. Bun の版が2か所にある: apps/api/Dockerfile の FROM oven/bun:1.4.2-slim と、package.json の packageManager（03 1章・04 2章は
   後者を正とする）。どちらかを変えたら食い違いが分かるよう、2つが同じ版であることをテストで確かめる。Dockerfile のベースの
   イメージは digest でも固定する
7. DB のパスワードをコマンドの引数に出さない: make db-backup と make kpi は、パスワードを含む DATABASE_URL_DIRECT を pg_dump と
   psql の引数に渡している（Cloud Storage のトークンは Step 40 で引数から外した）。接続の情報を環境変数か権限 0600 の一時の
   ファイルで渡し、引数に出さない。バックアップと KPI のテストを合わせる
8. 語の衝突: ADR-024 と ADR-028 の「論理削除（soft delete）」は Cloud Storage の機能で、SDD 6.5 の論理削除（`deleted_at` の行）と
   別のもの。Cloud Storage の機能だと分かる名前にする

まだ作らないもの: Step 42〜44 の対象（直すものの 4 の Step 44 への書き足しは除く）。

直すものの 1〜8 が閉じ、make test・make test-e2e・make typecheck・make lint（本家の actionlint で検出なし）・make doc-lint が通り、
3つの envs で terraform fmt の検査と validate が通り、手元で作ったイメージが NODE_ENV=production で /・/api/health・
/manifest.webmanifest を返し、写真と PDF が動く状態をゴールとする。make test-api のバックアップと KPI のテストには PostgreSQL 17 の
クライアントが要る（03 1章）。この Mac の PATH の pg_dump は Homebrew の 14 なので、Step 41 と同じく 17 のクライアントを PATH の先に
置いて動かす（Homebrew の PostgreSQL 14 には触れない）。独立のレビューは観点ごとに分けて同時に起動し（/draft:implement）、
1〜8 のどれも漏らさない。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 41c: GitHub Actions の記録が90日で消えることへの対応

Status: done 2026-11-05

```
Step 41b の独立レビュー（2026-11-05）で見つかった問題を、ユーザーの決定に沿って閉じてください。

問題: GitHub の 2026-08-27 の changelog「Actions retention will cover checks, workflow runs, and statuses」のとおり、
2026-10-01 から、check・workflow run・status は、リポジトリの Actions の保持期間（既定 90日。公開のリポジトリは最大 90日。
非公開は組織と enterprise の上限まで）を過ぎると消える。それより前は保持期間に関わらず 400日以上残っていた。このリポジトリは
公開で、保持期間は 90日（gh api repos/{owner}/{repo}/actions/permissions/artifact-and-log-retention）。make promote
（scripts/promote.ts）は gh run list と実行のジョブで次を決めているので、90日より古いものは記録が無くなる:
- 出す SHA の build.yml が成功したこと（SDD 2章 promote の行）。90日より前にビルドした SHA は、ADR-007 の決まりで
  イメージが残っていても「build.yml has not run」で止まる（04 5.1 の戻す先も同じ）
- production なら、その SHA を deploy/staging/version に書いたコミットの deploy.yml のデプロイのジョブが成功したこと。
  staging への書き込みが 90日より古い SHA は、production に出すことも戻すこともできず、staging に出し直すよう求められる
  （ADR-016「production を戻すときに staging を先に戻さなくてよい」と食い違う）
- いちばん先まで出した版・直前の版・マイグレーションが当たったかもしれない版（04 4.1）。Step 41b で、記録が見つからない版は
  マイグレーションが当たったかもしれない版とし、直前の版はたどる途中に記録の無い書き込みがあれば分からないとした（安全な側）。
  その結果、90日昇格しなかった環境では、いちばん先まで出した版が「分からない」になり、どの昇格の本文もマイグレーションを
  すべて出し、どの戻し方も 5.1 の 3 の確かめを求める

決めた直し方（ユーザーが 2026-11-05 に決めた。消えない記録に替える）:
- ビルド: 出す SHA を作れたことは、Artifact Registry にその SHA のイメージがあることで確かめる。build.yml の push のジョブだけが、
  テストが通った後に上げる（Step 41b の形）ので、今の「build.yml が成功した」と同じ強さになる。ADR-007 の決まりで古いイメージが
  消えた SHA は、今と同じく出せない
- デプロイ: deploy.yml が Cloud Storage に記録を書く。マイグレーションを始める前に「当てたかもしれない」、/api/health の版の確認が
  通った後に「出した」を、環境と SHA ごとに書く（前の記録が書けなければ、マイグレーションを始めない）。書くのは Google Cloud のトークンを持つジョブだけで、そのジョブでは依存のコードを
  動かさない（Step 41b の決まり）。記録のバケットは Terraform で作り、書くアカウントには作成だけを許す（消せない・上書きできない）。
  記録は自動では消さない（SHA と時刻だけで、個人情報を持たない）
- make promote は、いちばん先まで出した版・直前の版・当てたかもしれない版（04 4.1）を、この記録から決める。人の gcloud で読む
  （実装のセッションに本番の資格情報を渡さない。テストでは gcloud を差し替える）。記録が読めないときは止める
- 使わないもの: GitHub の Deployments（保持期間の対象かが changelog に書かれていない）と、Cloud Run のリビジョンの履歴
  （マイグレーションの後に失敗したデプロイが残らない）。理由を ADR-016 に書く
- 同じ強さで確かめられることを ADR-016 と 04 4.1 に書く。まだどの環境にも出していないので、GitHub の実行の記録からの移し替えは要らない
  （Step 41b が足した「記録が見つからない版」の扱いは、この記録が読めないときの扱いに置き換える）

決まったら、SDD 2章（promote の行）・ADR-016・04 4.1・5.1・10章（昇格の行）と scripts/promote.ts・テストを合わせる。
まだ作らないもの: Step 42〜44 の対象。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 41d: インフラと CI の直しの点検の直し

Status: done 2026-11-05

```
Step 41b と 41c の docs の差分の監査（新しいサブエージェント1体）で見つかったものを、1つのステップで閉じてください。そのときの
make lint・typecheck・doc-lint・db-check BASE=main・build・3つの envs の terraform fmt と validate・test-e2e（442 件）はどれも通った
（make test-api は、PostgreSQL 17 のクライアントを PATH に置いて動かす。03 1章）。1 はユーザーが 2026-11-05 に決めた。デプロイ後の
確認（04 6章）は今のとおり運営者のアカウントで行う（同じ日のユーザーの決定。変えない）。

参照:
- docs/02-01_system-design-doc.md 2章（make ターゲット・CI のシークレットと変数）・ADR-007・ADR-015・ADR-016・ADR-027・10章（昇格の行）
- docs/04_deployment-procedure.md 2章（デプロイの記録・production の承認）・4.1・4.2・5.1
- docs/03_dev-setup.md 5.4 H・5.4 K・9章（リリースフロー）
- docs/05_operation-runbook.md 3章（3.7・3.8・3.12）
- docs/README.md（所有権マップ）

直すもの:
1. production の承認を1回に戻す（ユーザーの決定）: 今の deploy.yml は migrate のジョブと deploy のジョブがどちらも環境を使うので、
   1回の昇格と1回の戻しで2回の承認が要る。「マイグレーション中」の記録も承認の前に image のジョブが書くので、承認しなかった版まで
   当たったかもしれない版に数えられる。次の形にする:
   - マイグレーションは、環境を使う1つのデプロイのジョブの中で、別のコンテナで動かす。コンテナに渡すのは DB の接続だけにし、
     OIDC のトークンを作る値（ACTIONS_ID_TOKEN_REQUEST_URL・ACTIONS_ID_TOKEN_REQUEST_TOKEN）も、google-github-actions/auth が書く
     認証のファイルも、それを置いた作業ディレクトリも渡さない（Step 41b の決まり「Google Cloud のトークンを作れるジョブでは、依存の
     コードを動かさない」は、依存のコードがトークンに届かないことで守る。ランナーの上では依存を動かさない）。コンテナのイメージは
     digest で固定し、Bun の版は package.json の packageManager に合わせる（Step 41b の検査と同じ）
   - 順番: 承認 → 「マイグレーション中」の記録 → マイグレーションのコンテナ → gcloud run deploy → /api/health の版の確認 →
     「出した」の記録。記録が書けなければ、次へ進まない。承認しなかった実行・承認の前に後の昇格に追い越された実行は、記録を
     残さない
   - そのため「出した」の記録がある版は当たっている、「マイグレーション中」だけの版は分からない、と分けられる。Step 41c が消した
     昇格の PR の本文の区別（当たっている / 分からない）を戻し、04 4.1・5.1 と ADR-016 を合わせる
   - deploy のジョブだけを再実行しても、環境の承認を通る（今と同じ）。concurrency の queue: max と、後の昇格が先に入ったときに
     終える処理も今と同じに働かせる
   - 承認の回数を書いた所（ADR-027 のトレードオフ、04 2章「production の承認」・4.2・5.1、03 5.4 H・5.4 K・9章のリリース
     フロー、05 3.7・3.8）を1回に直す
   - テスト（workflows.test.ts）: マイグレーションのコンテナにトークンの値と認証のファイルが渡らないこと、トークンを持つジョブが
     ランナーの上で bun・make install・依存のキャッシュを使わないこと、記録の順番
2. 記録を読む確かめに、動かせるステップが無い: cfee381 は Step 43 の 4 と 03 5.4 K に「次の make promote がそれを読めること」を
   足したが、Step 43 は staging の最初の昇格だけで、その昇格は記録を読まない。記録を実際に読む最初の機会は、Step 44 の
   production の最初の昇格（staging の「出した」の記録を読む）。Step 43 の 4 と 03 5.4 K からその文を外し、Step 44 に、
   make promote ENV=production が staging の記録を読んで PR を作れること（gcloud storage objects list の本物の出力で）を確かめる
   項目を足す
3. どの書き込みのものか分からない記録で promote が止まると、戻す手段が無い: 04 2章は、そのとき promote が止まるとし、記録は
   「手でも消さない」とする。05 3章に、そのときの手順を足す（その記録を誰がいつ書いたかを Cloud Storage と deploy.yml の実行から
   調べ、deploy.yml が書いたものでないと確かめたときだけ、運用の担当が自分のアカウントでその記録を消して、原因を直す。デプロイの
   アカウントは今のとおり消せない）。04 2章の「手でも消さない」に、この手順のときだけを除くと書く
4. （push のジョブの再実行で上書きしないことはこのステップで閉じ、immutable_tags と ADR-007 の両立は Step 41e に分けた）
   ビルドの記録の強さ: ADR-016 は「人は Artifact Registry に手で上げない」とするが、リポジトリ moonx はタグを上書きできる
   （envs/shared の main.tf に immutable_tags が無い）。immutable_tags を有効にし、build.yml の push のジョブを再実行したときに
   その SHA のタグがもうあれば、上書きせずに止めるか、同じ digest なら成功とする（どちらにしたかを書く）。ADR-007 の古い
   イメージを消す決まりと両立することを確かめる
5. ADR-015 の shared の資源の並びに、デプロイの記録のバケットが無い（2章の表には足してある）。足す
6. 同じ事実の重複（所有権マップ）: 記録をどのジョブがいつ書くかが ADR-016 の決定・SDD 2章の deploy-record の行・04 2章
   「デプロイの記録」・04 4.1 に、記録の名前の形が 05「その他」にもある。持ち主を1つにし（CI のジョブの順番は 04 2章、決めた理由と
   トレードオフは ADR-016、make ターゲットの中身は SDD 2章）、ほかはそこを指す。04 4.1 の設計の経緯の文（「前に読んでいた GitHub
   の実行の記録と同じ強さで決められる」「その段が動いた実行を数えていた前より」）は ADR-016 に移すか消す
7. 「書き込み」が定義の無い用語として使われている（コードの WRITE。その SHA を deploy/{env}/version に書いた main のコミット）。
   記録を決める所で1回定義する。SDD 10章の「staging のいちばん新しい書き込みに出した記録があること」は、staging の書き込みの
   中で一番新しいものとも読める。promote の行（その SHA を書いたいちばん新しいコミット）と同じ意味に書き直す
8. 05 3.12 の curl は、printf で JSON を作るので、パスワードに " か \ があると壊れる。パスワードを引数と履歴に出さない今の決まり
   （Step 41b）を保ったまま、どの文字でも正しい JSON になる作り方にする

まだ作らないもの: Step 42〜44 の対象（直すものの 2 の Step 43・44 の書き直しは除く）。

直すものの 1〜8 が閉じ、make test（PostgreSQL 17 のクライアントを PATH の先に置く。Homebrew の PostgreSQL 14 には触れない）・
make test-e2e・make typecheck・make lint・make doc-lint が通り、3つの envs で terraform fmt の検査と validate が通る状態を
ゴールとする。独立のレビューは観点ごとに分けて同時に起動し（/draft:implement）、1〜8 のどれも漏らさない。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 41e: Artifact Registry のタグの上書き（ADR-007 との両立）

Status: done 2026-11-05
決めたこと: B（ユーザーが 2026-11-05 に決めた。ADR-016 の状態・捨てた案・トレードオフに書いた）

```
Step 41d の直すものの 4 を切り出した。Step 41d の 4 は「immutable_tags を有効にし、build.yml の push のジョブを再実行したときに
その SHA のタグがもうあれば、上書きせずに止めるか、同じ digest なら成功とする。ADR-007 の古いイメージを消す決まりと両立することを
確かめる」だった。確かめると両立しない。

見つけたこと（Google Cloud の Artifact Registry の docs、2026-11-05）:
- https://docs.cloud.google.com/artifact-registry/docs/repositories/cleanup-policy:「If a repository has immutable tags enabled,
  tagged artifacts can't be deleted.」（削除のポリシーの tagState の説明。create-repos の Terraform の TAG_STATE の説明にも同じ文）
- https://docs.cloud.google.com/artifact-registry/docs/repositories/update-repo-settings: immutable tags のとき「Delete a tagged
  image.」「Remove a tag from an image.」「Push an image with a tag that is already used by another version of the image」は
  できない。消せるのはタグの無いイメージだけ（docs/docker/names）
- 同じ digest を同じタグでもう一度 push したときの扱いは、どの docs にも書かれていない
- moonx のイメージはどれも SHA のタグが付く（make push-api-image）ので、immutable_tags を有効にすると、ADR-007 の
  「最新の30個と90日以内を残し、それより古いものを自動で消す」（envs/shared の cleanup_policies）は何も消さなくなる

元の問題（Step 41d の監査）: ADR-016 は「人は Artifact Registry に手で上げない」とし、イメージがあることを build.yml が成功した
ことの代わりにしているが、リポジトリ moonx はタグを上書きできる（同じ SHA のタグが別のイメージに移ると、staging で確かめた
イメージと production に出すイメージが違うものになりうる。ADR-016「staging で確かめたイメージをそのまま production に出す」）。

Step 41d で閉じたこと: make push-api-image は、push の前に Artifact Registry の API にその SHA のタグを尋ね、404 のときだけ上げる
（タグがある・ほかの答えのときは上書きせずに失敗する。scripts/workflows.test.ts）。これで build.yml の push のジョブの再実行は
上書きしない。残るのは、Artifact Registry に書ける人（プロジェクトのオーナーなど）の手の push で、これを Artifact Registry の
設定で止めるかどうか。

選択肢（ユーザーが決める）:
A. immutable_tags を有効にし、ADR-007 の古いイメージを消す決まりをやめる。タグの付いたイメージは消えず、戻せる範囲（ADR-007 の
   トレードオフ・04 5.1 の 1）は無期限になる。保存の費用は、イメージ1つの大きさ × main への取り込みの数で増え続ける（無料枠の
   0.5 GB を超えた分）。cleanup_policies はタグの無いイメージだけを消すものに直す。管理者は immutable_tags を外せば上書きできる
B. immutable_tags は使わず、ADR-007 のまま古いイメージを消す。人の push は ADR-016 の決まりで止めるだけにし、Artifact Registry に
   書ける人は上書きできることを ADR-016 のトレードオフに書く
（推すのは B。ADR-007 の費用と戻せる範囲の決まりを変えずに済み、CI が自分で上書きする経路は Step 41d で閉じた。A でも管理者は
  immutable_tags を外して上書きできる）

決まったら、A なら envs/shared の main.tf（docker_config の immutable_tags と cleanup_policies）・ADR-007・ADR-016・04 5.1 の 1・
03 5.4 I、B なら ADR-016 のトレードオフを直す。どちらでも Step 43 で、build.yml の push のジョブを再実行して、上書きせずに止まる
ことを本物の Artifact Registry で確かめる（Step 43 の 4 に書いた）。
まだ作らないもの: Step 42〜44 の対象。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 41f: GitHub のランナーで ci.yml の E2E を通す

Status: done 2026-11-05

```
PR #12（feature/infra）で、ci.yml が GitHub の上で初めて動き、make test-e2e で落ちた（実行 42009500685、2026-11-05。make install・
db-check・lint・typecheck・test・build は通った）。手元の make test-e2e は同じコミットで 442 件すべて通る。原因を突き止め、ci.yml が
GitHub のランナー（ubuntu-latest。4 vCPU・16 GB）で通るようにしてください。

参照:
- docs/02-01_system-design-doc.md 2章（make ターゲットの test-e2e・環境変数）・10章（テスト）・ADR-022
- docs/04_deployment-procedure.md 2章（ci.yml）
- docs/03_dev-setup.md 7章（テスト）

分かっていること（実行のログ。gh run view 42009500685 --log-failed で読める）:
- 258 件が通り、約 176 件が落ち、8 件が動かなかった（admin-publish と template-migration は chromium のプロジェクトに依存する）。
  手元は約 14 分、CI は 34 分
- 落ちたのはほとんどが components.spec.ts（/dev/components のギャラリー）で、openGallery の「heading Components（level 1）が
  5 秒のうちに見えない」と、axe の evaluate が 30 秒のテストの時間を超えるもの。同じ spec の中で通るものと落ちるものが、実行の最初から
  最後まで混ざっていて、通ったものも 6〜10 秒かかっている。ほかに mockup-screens.spec.ts:679 と validation.spec.ts:853 が1件ずつ
- Playwright の workers は指定が無い（既定は CPU の数の半分）。ci.yml は失敗したときの test-results（トレース）を残さない

やること:
1. 原因を確かめる: ランナーと同じ条件（Linux、4 CPU・16 GB に絞ったコンテナ、CI=true、Vite の依存のキャッシュが無い状態）を手元に
   作って make test-e2e を動かし、CI と同じ落ち方を再現する。ギャラリーを開くのに何が時間を使っているか（Vite の変換・依存の
   最適化と読み込み直し・モジュールの数・ブラウザの解析・ワーカーの取り合い）を測って、根本の原因を書く
2. 原因を直す。検査が確かめる中身（見えるもの・axe・振る舞い）は減らさない。待ち時間を延ばすのは、ページが正しく、遅いだけだと
   測って示せたときに限り、どこで何秒にしたかと理由を書く。CI の時間（今は 34 分）が大きく延びる直し方なら、その理由も書く
3. ci.yml で、E2E が落ちたときに test-results（トレースと error-context）をアーティファクトとして残す（保持は短く。秘密の値が
   入らないことを確かめる）。04 2章の ci.yml の行に書く
4. 手で ci.yml の手順（make install から make test-e2e まで）を、1 の条件でもう一度通しで動かし、すべて通ることを確かめる

まだ作らないもの: Step 42〜44 の対象。GitHub への push はしない（ユーザーのセッションが行う）。

1 の条件で ci.yml の手順が通しで通り、手元の make test・make test-e2e・make typecheck・make lint・make doc-lint も通る状態をゴールとする
（make test-api には PostgreSQL 17 のクライアントが要る。03 1章。Homebrew の PostgreSQL 14 には触れない）。独立のレビューは観点ごとに
分けて同時に起動する（/draft:implement）。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 41g: CI の E2E の axe のコントラストの不安定な失敗

Status: done 2026-11-06

```
PR #12 の最後の ci.yml（実行 42043974539、847ec68、2026-11-05）で、E2E の1件が落ちた: validation.spec.ts:1469「17, 18 and 19 on
a phone › 17: a row in a sheet; the totals from the summary bar」の expectNoAxeViolations（e2e/fixtures.ts）が color-contrast を出した。
同じコードの前の実行（42036028923、dfdb1bd）では通っている。遅いランナーでときどき落ちる検査を、原因を突き止めて直してください。

分かっていること（実行のアーティファクト e2e-test-results のトレース。gh run download 42043974539 -n e2e-test-results で取れる）:
- 対象: .moon_labelColor_unclassified、p、SegmentedControl の3つの item（role=radio）、.FauPicker_evidence > span:nth-child(1)。どれも
  シート「Edit cost row」の F/A/U の選択の中
- 時刻: 行を押す → 約0.45秒後に Amount を fill → 約0.25秒後に F/A/U の group が見える → expectNoAxeViolations の待ち（live region・
  [data-entering]/[data-exiting]・走っている CSSTransition）が通る → axe の runPartial（約0.7秒）。自動保存（1秒の待ち）より前
- 待ちは、走っている CSSTransition をその瞬間に1回だけ見る。CSSAnimation と、待ちの後に始まる変化は見ない。SegmentedControl の
  選択の印は inset-inline-start・width・height・background-color を transition する（choice.css.ts）
- expectNoAxeViolations は、違反の対象の要素だけを出し、axe が測った色とコントラスト比を出さない

やること:
1. ランナーと同じ条件（Step 41f の 4 CPU のコンテナ）で、この検査を繰り返して再現し、axe が測った前景・背景の色とコントラスト比を
   出して、何が色を変えていたかを突き止める。expectNoAxeViolations は、落ちたときに色とコントラスト比も出すようにする
2. 原因を直す。axe の検査の範囲と規則は減らさない。待つなら、何が終わるのを待つかをはっきりさせ、ほかの axe の検査にも同じ
   原因が無いかを確かめる（同じ待ちを使うすべての呼び出し）
3. 1 の条件で、その spec と components.spec.ts の axe の検査を繰り返して、落ちないことを確かめる

まだ作らないもの: Step 42〜44 の対象。GitHub への push はしない（ユーザーのセッションが行う）。

1〜3 が閉じ、make test・make test-e2e・make typecheck・make lint・make doc-lint が通る状態をゴールとする（make test-api には
PostgreSQL 17 のクライアントが要る。03 1章）。独立のレビューは観点ごとに分けて同時に起動する（/draft:implement）。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 42: 29 プライバシーポリシー・30 サポート

Status: done 2026-11-06

```
29 プライバシーポリシーと 30 サポートのページを作り、ほかの画面からのリンクをつないでください。
本文は apps/web/src/content/privacy.md と support.md にある（SDD 9章「規約のページの本文」。2026-11-05 のユーザーの決定で、運営者を dwnfrc と書き、
問い合わせのメールアドレスは載せない）。本文の文は変えない。本文の事実がこの版の決まりやコードと違うと分かったら、コードが決まりと
違うならコードを直し、決まりが変わっていたら本文を直して、直した所を完了報告とコミットの本文に挙げる。

参照:
- docs/design-spec.md 3.1（29・30）・6.16（アカウントの削除）・6.17
- docs/screen_flow.mermaid
- docs/02-01_system-design-doc.md 4章・5.4（U7）・5.5・7.2（個人情報）・9章（規約のページの本文）・ADR-004（/privacy・/support をビルドのときに HTML にする）
- docs/03_dev-setup.md 1章（29・30 に使うデザインのスキル）

やること:
1. apps/web/src/content/ の Markdown から、ビルドのときに 29・30 の HTML を作る
2. 1・2 のフッターと 4 からのリンクをつなぐ
3. テスト: E2E（1・2・4 から 29・30 が開く。29・30 の axe の検査。SDD 10章の「主要な画面」）、make build-web で HTML ができること
4. アカウントの削除の欠けを直す: design-spec 6.16 はアカウントを消すとメールアドレスを消すとし、29 の本文も「Your email address is
   also removed from invitations sent to you.」と書くが、apps/api/src/account-deletion.ts は、その人が送った招待を取り消すだけで、
   その人あてに送られた招待（invitations の行）のメールアドレスを残す。その人あての招待からもメールアドレスを消すか、行を消す
   （運営者の 28 と W4 の招待の一覧での見え方を design-spec 6.16・6.17 と SDD 5.5 に合わせて決め、書く）。U7 のテストを足す
5. 29・30 の本文の事実を、この版の docs とコードに1つずつ突き合わせる（預かる情報・見える人・委託先と地域・残す期間・削除で
   消えるもの・Cookie と端末に残すもの・画面の文言）。合わない所の扱いは上のとおり

まだ staging には出さない（Step 43）。

make build-web で 29・30 の HTML ができ、4 と 5 が閉じ、make test・make test-e2e・make typecheck・make lint・make doc-lint が通る状態を
ゴールとする（make test-api には PostgreSQL 17 のクライアントが要る。03 1章）。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 42b: Cloud Run のリクエストのログに残る URL

Status: done 2026-11-18
決まったこと: 案 A（ユーザーが 2026-11-06 に決めた）。リクエストのログを _Default のバケットに入れず、5xx のアラートは Cloud Run の組み込みの指標に替える
実装で替えなかったもの: 5xx のアラートは SDD 11章のログベースの指標のまま（ユーザーが定義したログベースの指標は除外したログも数え、組み込みの request_count はインスタンスに届かずに Cloud Run が返した 5xx を数えないため。弱めない方を Step 42b のループが選んだ。ADR-023 の捨てた案）。2026-11-18 にユーザーがログベースの指標のままにすると決めた（Step 42d が同じ2つの指標を staging にも作った）

```
Step 42 の 29 の本文の突き合わせで分かった食い違いを、選ばれた案で直してください。

食い違い: Cloud Run は、リクエストごとのログ（`run.googleapis.com/requests`。runbook 1章「ログ構成」の「Cloud Run のリクエストのログ」）に、
URL をクエリ文字列ごと、User-Agent・Referer・IP と一緒に残す。URL には利用者が書いた語とトークンが入る:
- 検索と絞り込み: 6 の `q`（I1）、14 の検索（V6 の `q`）、22 の `assigneeName`（P9）、28 の Users の `q`（AD7。表示名かメールで探すので、運営者が
  探したメールが残る）。ページを開き直したときの画面の URL（SDD 4章の検索パラメータ）も同じ
- トークン: 招待の `/invite/{token}` と U4〜U6 の `/api/v1/invitations/by-token/{token}`、パスワードの再設定の `/reset-password?token=`
  （と、A7 の Referer）
一方、SDD 7.2「個人情報」は「ログと Sentry には本文・回答・メールを出さない（userId だけ）」とし、29 の本文（Technical records）は
「These logs do not contain what you write or your email address.」と書く。アプリが書くログ（ADR-023。`route` はルートの型でクエリを
持たない）は合っている。リクエストのログは、5xx のアラートの指標（infra/terraform/modules/monitoring の `google_logging_metric`）と、
runbook 1章の「アプリのログが出ない失敗（起動の失敗・タイムアウト・メモリ不足）もここに出る」が使っている。

案（ユーザーが選ぶ。推奨は A）:
- A: リクエストのログを `_Default` のバケットに入れない（ログのルーターの除外フィルター。Terraform）。5xx のアラートは、Cloud Run の
  組み込みの指標 `run.googleapis.com/request_count`（`metric.label.response_code_class`）の 5xx の割合に替える（閾値と時間の幅は
  SDD 11章のまま）。失うもの: アプリのログが出ない失敗の URL を1件ずつ追う手段（件数は組み込みの指標に出て、起動の失敗とメモリ不足は
  Cloud Run の system のログに出る）。runbook 1章・4章、SDD 11章を直す。トークンもログに残らなくなる
- B: 書いた語とトークンを URL に載せない（検索と絞り込みを本体で送る形にし、画面の URL にも持たない。招待と再設定のトークンも URL から
  外す）。リクエストのログとアラートは今のまま。SDD 4章・5章、画面、メールのリンクの作りが変わる
- C: リクエストのログに URL（書いた語とトークンを含む）が残ることを認め、SDD 7.2 と 29 の本文にそう書く（SDD 7.2 の約束を弱める）

決めた案のとおりに実装し、ソースの docs（SDD 7.2・11章、runbook 1章・4章、B なら SDD 4章・5章と design-spec、C なら 29 の本文）を直す。
A と B は、29 の本文の「These logs do not contain what you write or your email address.」が事実になる。Step 43 の staging で、
選んだ案のとおりにログに残ること・残らないことを確かめる項目を Step 43 に足す（Step 43 がもう終わっていれば、staging でこの
Step の中で確かめる）。

この Step を閉じる前に production に出さない（29 の本文の事実が合わないまま出すことになる。Step 44 の 1）。

make lint・make test・make test-e2e・make typecheck・make doc-lint が通る状態をゴールとする（make test-api には PostgreSQL 17 の
クライアントが要る。03 1章）。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 42c: 復元のあとにアカウントの削除を当て直す

Status: done 2026-11-18
決まったこと: 削除は当て直し、ほかにメンバーのいるワークスペースの最後の Owner に戻っていた人のワークスペースは、Owner のいないワークスペースとして残す（28 の停止した最後の Owner と同じ。design-spec 6.17。ユーザーが 2026-11-06 に決めた）

```
production の DB を過去の時点に戻すと（runbook 5章「データが消えた・壊れたとき」の 2（過去のブランチから行を戻す）・3（Neon の復元）・
4（6.2 の pg_dump から戻す））、
戻した時点より後に削除したアカウントが、メール・表示名・写真の URL・自己分析ごと戻る。29 の本文はアカウントの削除でそれらが消えるとし、
design-spec 6.16 は元に戻せないとする。runbook には、戻した後に削除を当て直す手順も、そのための道具も無い。Step 42 の 29 の本文の
突き合わせで分かった。戻した後に、その時点より後の削除を当て直せるようにしてください。

参照:
- docs/design-spec.md 6.16「アカウントの削除」
- docs/02-01_system-design-doc.md 5.4 U7・7.1「実装」（lock の順番）・7.2「個人情報」・8.3（アクセスログの項目）・2章「make ターゲット」
- docs/05_operation-runbook.md 4章（Cloud Logging）・5章・6.2
- docs/04_deployment-procedure.md（本番の DB に触れる操作の手順。実装のセッションは本番に触れない。CLAUDE.md）
- apps/api/src/account-deletion.ts（`deleteAccount`）

やること:
1. 当て直す対象の見つけ方を決めて runbook に書く（例: 戻す前の DB の `users.status = 'deleted'` の id、戻した時点より後に U7 が 204 を
   返したアクセスログの `userId`。Cloud Logging の保持は30日で、バックアップも30日で消える）。戻す前の DB から読むなら、runbook 5章の 3 が
   戻す前の状態のブランチを消すより前に読む手順にする
2. 運営者が、見つけた id のアカウントを U7 と同じ処理（`deleteAccount`。本人のセッションは要らない）で消し直す make のターゲットを作る。
   すでに消えている id は何もしない。写真のファイルはもう無いので、消せないことを失敗にしない。
   戻した状態で、ほかにメンバーのいるワークスペースの最後の Owner に戻っている人（削除の前に Owner を譲った記録も、戻した時点より後なら
   消えている）の扱いは、ユーザーが決める（案: Owner のいないワークスペースとして残す（28 の停止した最後の Owner と同じ。design-spec 6.17）、
   残ったメンバーのだれかを Owner にする、その人の削除を当て直さずに運営者が本人に知らせる）。決めた扱いを design-spec 6.16 と runbook に書く
3. runbook 5章の 2・3・4 と 6.2「本番に戻すとき」に、戻した後に 1・2 を行う手順を足す（2 は、戻した行に削除したアカウントの行が入っていないかを確かめる）
4. テスト: 実際の PostgreSQL で、消し直したアカウントが U7 の後と同じになること、消えている id で何も変わらないこと、2 の止まる人の扱い

make test・make typecheck・make lint・make doc-lint が通る状態をゴールとする（make test-api には PostgreSQL 17 のクライアントが要る。03 1章）。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 42d: 公開の段階の点検の直し

Status: done 2026-11-18

```
Step 42〜42c の docs の差分の監査（新しいサブエージェント1体）で見つかったものを、1つのステップで閉じてください。そのときの
make lint・typecheck・doc-lint・db-check BASE=main・build・3つの envs の terraform fmt と validate・make test はどれも通った
（make test-api は、PostgreSQL 17 のクライアントを PATH に置いて動かす。03 1章）。1〜3 はユーザーが 2026-11-18 に決めた。4〜5 は
点検で、docs と既存の決まりから決めた。

参照:
- docs/02-01_system-design-doc.md ADR-023・ADR-028・2章（make ターゲット・CI のシークレットと変数）・5.4「セッション」・7.2「個人情報」・11章
- docs/04_deployment-procedure.md 6章
- docs/05_operation-runbook.md 4章「Cloud Monitoring（リクエストの件数）」・5章「データが消えた・壊れたとき」・6章
- docs/03_dev-setup.md 5.4（人が行う初期設定を足すとき）
- docs/design-spec.md 4.5（PublicPattern）・5章の「認証」・6.16（1 と 29・30）
- docs/01_prd.md OW-03
- apps/web/src/content/privacy.md
- infra/terraform/modules/monitoring・envs/staging・envs/production

直すもの:
1. 5xx の指標（ユーザーの決定: ログベースの指標のまま）: Step 42b で、Cloud Run のリクエストのログを両方の環境で保存しなくなった。
   staging にはログベースの指標が無いので、Cloud Run がインスタンスに渡さずに返した 5xx を、デプロイ後の確認（04 6章「Cloud Logging に
   エラーが増えていない」の行）で見られない。staging にも production と同じ2つのログベースの指標（`moonx-api-staging-requests` と、
   ラベル `status` を持つ `moonx-api-staging-5xx`）を作る。アラートは production だけのまま。runbook 4章「Cloud Monitoring（リクエストの
   件数）」は、両方の環境でこの指標を読む形にする（staging の `request_count` の段落を消す）。ADR-023 の捨てた案には、`request_count` に
   替える案は 2026-11-06 にユーザーが選んだもので、Step 42b のループが替えず、2026-11-18 にユーザーがログベースの指標のままにすると
   決めたことを書く。Step 42b の「実装で替えなかったもの」の行に 2026-11-18 の決定を足す。Step 43 の確かめに、staging の2つの指標に
   件数が出ることを足す
2. 期限の切れたセッション（ユーザーの決定: 消す）: 今は、期限（最後に使ってから30日。SDD 5.4「セッション」）が切れたまま使われなかった
   `session` の行が、IP と User-Agent ごとアカウントの削除まで残る（SDD 7.2、29 の本文の How long we keep it）。期限の切れた行を1日に
   1回まとめて消す。どこで動かすか（API の中・定期実行のワークフロー・ほか）はこのステップで決め、SDD（5.4「セッション」・7.2、仕組みを
   足すなら 2章と ADR）と runbook に書く。決めるときの制約:
   - Google Cloud のトークンを持つジョブで、リポジトリの依存のコードを動かさない（2026-11-04 のユーザーの決定。04 2章）
   - DB のアカウントには、要る権限だけを渡す（ADR-028 の読み取り専用のロールと同じ考え方）
   - Cloud Run は既定でリクエストの間だけ CPU を割り当てる。リクエストの無い時間に動くタイマーは当てにできない
   - 利用者のいない日が続いても、期限の切れた行が残り続けない
   人が行う初期設定（ロール・シークレットなど）が要るなら、03 5.4 と Step 43・44 の確かめに足す。29 の本文（Your sign-ins と How long we
   keep it）と SDD 7.2 を、消す決まりに合わせて直す（29 の Last updated の日付も）。テスト: 実際の PostgreSQL で、期限の切れた行だけが
   消え、期限内の行は残る
3. 29・30 をログインしている人が開いたとき（ユーザーの決定）: 今は上のバーに [Log in] が出て、押すとログインしたままログインの画面が
   出る。ログインしている人には、[Log in] の代わりに「Back to moonx」（[Log in] と同じ Button の secondary）を出し、押すと、ログイン
   済みで 1 を開いたときと同じ先（最後に開いたワークスペースの 5）へ移る。ログインしているかの確かめは 1 と同じものを使い、確かめが
   失敗したら [Log in] を出す。確かめが終わる前の出し方は決めて記録する。design-spec 6.16 の 29・30（「上のバーは 1 と同じ」）と i18n の
   カタログを直す。E2E: ログインしている人としていない人で、29 と 30 の上のバーのボタンとその行き先
4. 戻す前のブランチ: runbook 5章の 3（Neon の復元の前の状態が残ったブランチ）と 6.2「本番に戻すとき」の 5（古い production の
   ブランチ）は、今は確かめた後すぐに消す。消すと、戻した時点より後に書かれた行を後から取り出せなくなる。戻した日から30日まで残し、
   それから消す（バックアップと同じ30日。ADR-028・SDD 7.2「個人情報」。29 の本文の「Deleted information leaves our backups within
   30 days.」に合う）。そのあいだに行を取り出すときは、5章の 2 の手順（比べる前に削除を当て直す）で行う。30日で消すことを runbook の
   定期の作業（6.1 の一覧）に入れ、SDD 7.2 にも戻す前のブランチを30日以内に消すことを書く。5章の 2 の比べるためのブランチは、使い終わったら
   消すまま
5. PRD OW-03 の「9 の操作では最後の Owner はいなくならない」を「アプリの操作では」にする（4 の Leave と U7 も最後の Owner を残す。
   例外の括弧は残す）

1〜4 で書き換えた後、29 の本文・SDD 7.2・runbook・04 6章のあいだに食い違いが無いことを確かめる。

make lint・make test・make test-e2e・make typecheck・make doc-lint、3つの envs の terraform fmt と validate が通る状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 42e: 42d の点検の直し

Status: done 2026-11-28

```
Step 42d（c896874）の docs の差分の監査（新しいサブエージェント1体）で見つかったものを、1つのステップで閉じてください。1 の30日は
ユーザーが 2026-11-28 に決めた（戻す前のブランチは、確かめた後すぐには消さず30日残す）。2〜6 は点検で、docs と既存の決まりから決めた。

参照:
- docs/02-01_system-design-doc.md ADR-029・ADR-032・5.4「セッション」・7.2「個人情報」・10章（CI の行）
- docs/05_operation-runbook.md 5章「データが消えた・壊れたとき」と「戻した後にアカウントの削除を当て直す」・6.1・6.2
- docs/03_dev-setup.md 5.4 K（期限の切れたセッションを消すロール）
- docs/04_deployment-procedure.md 2章・4.1（expand / contract）
- apps/web/src/content/privacy.md
- apps/api/src/rate-limit.ts・apps/api/src/auth.ts（回数制限の窓とセッションの updateAge）・apps/api/src/session-cleanup.test.ts
- .github/workflows/session-cleanup.yml・scripts/workflows.test.ts・Makefile

直すもの:
1. 戻す前のブランチにマイグレーションを当てる手順: runbook「行だけを戻すとき」の 2 は「マイグレーションは足すだけなので、ブランチの行を
   壊さない」と書くが、04 4.1 の contract のマイグレーションは列や表を消す。戻す前のブランチは、戻した時点より後に書かれた行の唯一の写し
   なので、そのブランチそのものには当てない。Neon でそのブランチから子のブランチを作り、子に当てて行を取り出す（子は使い終わったら消す）。
   「足すだけ」の文は消す。SDD 7.2 と runbook 5章・6.2 に、30日残すのが 2026-11-28 のユーザーの決定であることを書く
2. 期限の切れたセッションを消すロールの権限: `GRANT DELETE ON sessions` なので、`production-session-cleanup` の接続が漏れると、
   期限の切れていない行も消せる（全員がログアウトする。トークン・IP・User-Agent は読めない）。これを ADR-032 のトレードオフに書く。
   期限の切れた行だけに絞る案（このロールだけに効く行単位のセキュリティのポリシーなど）は、捨てた案に理由と一緒に書く。理由は
   PostgreSQL の文書で確かめる（例: pg_dump は既定で row_security を off にし、行単位のセキュリティがかかる表を読むロールではエラーで
   止まるので、6.2 のバックアップが取れなくなるか）。確かめた結果、バックアップ・6.2 の戻し方・API を壊さずに絞れると分かったら、
   絞る方を実装し、その判断を記録する
3. 回数制限の行（`rate_limits`。Better Auth の分のキーは IP を含む）: 次のリクエストが来たときにしか消えない（apps/api/src/rate-limit.ts の
   sweep）。利用者のいない日が続くと残り続け、SDD 7.2「持つもの」にも 29 の本文にも、残す期間が無い。2026-11-18 のユーザーの決定
   （期限の切れたセッションを消す）と同じ扱いにする: 毎日の定期実行（session-cleanup.yml）で、どの窓（今は長くて1時間）よりも長い
   決まった時間を過ぎた行を消す。消してもどの判定も変わらない（窓を過ぎた行は無い行と同じに数える。rate-limit.ts の TSDoc）。
   ロールには `rate_limits` の最後のリクエストの時刻の列の SELECT と DELETE だけを足し、キー（IP）は読めないままにする。窓をその時間より
   長くしたら定期実行の時間も伸ばす決まりを ADR-029 か ADR-032 に書き、長い窓を足すと落ちるテストを置く。SDD 7.2「持つもの」・ADR-032・
   03 5.4 K・29 の本文（Your sign-ins の回数の文、How long we keep it、How we protect it の「can see only when each session ends」）を
   直す。ワークフロー・環境・ロールの名前は、セッション以外も消すことで誤解を招くなら直し、直すかどうかを記録する。テスト: 実際の
   PostgreSQL で、決まった時間を過ぎた行だけが消え、ロールがキーを読めない
4. ADR-032 と SDD 2章 `session-cleanup` の「Bun も依存のコードも動かさない」を、scripts/workflows.test.ts で確かめる（トークンを持つ
   ジョブの検査と同じ形）。SDD 10章の CI の行にこの検査を書く
5. セッションの期限の書き方: Better Auth の `updateAge` は1日（apps/api/src/auth.ts）なので、期限は最後に使ってからちょうど30日では
   なく、最後に期限を延ばした日から30日（最後に使ってから29〜30日）。29 の本文の Your sign-ins と How long we keep it、SDD 7.2・
   ADR-032 の「最後に使ってから30日」を、事実に合う書き方にする
6. Step 43 の 4 の「staging の練習なので、05 5章の 3 の30日を待たずに消す」: 30日の決まりの例外なので、理由（staging には利用者の
   データが無く、練習の後に残す理由が無い）を Step 43 に書き、コミットの本文で報告する

ワークフローの `timeout-minutes` は足さない（db-backup.yml・kpi.yml も持たない。そろえる）。

make lint・make test・make test-e2e・make typecheck・make doc-lint、3つの envs の terraform fmt と validate が通る状態をゴールとする
（make test-api には PostgreSQL 17 のクライアントが要る。03 1章）。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 43: staging に公開する

Status: done 2026-12-15

```
docs/03_dev-setup.md 5.4 のチェックリストに沿って、staging に Web を公開してください。
このステップはユーザーの操作が要る（アカウントの作成・課金・{GCP_PROJECT_ID} の決定・DNS・シークレットの値の入力）。
シークレットと本番の資格情報はこのセッションに渡さず、ユーザーが自分の端末で入れる（CLAUDE.md）。
無人ループでは動かさない（blocked にする）。アカウントの審査や証明書の発行に日をまたぐことがあるので、5.4 A は早めに始めてもらう。

参照:
- docs/03_dev-setup.md 3.5（スマホの実機での確かめ方）・5.4（A〜K の staging の分）・6章（OAuth）
- docs/04_deployment-procedure.md 3章・4章（チェックリスト・昇格の PR）・6章（デプロイ後の確認）
- docs/05_operation-runbook.md（アラートとバックアップの確かめ方）
- docs/02-01_system-design-doc.md 7.3（性能）・2章（プレースホルダ）

やること:
1. 始める前に、ユーザーが {GCP_PROJECT_ID} を決める。決まったら SDD 2章のプレースホルダの表に書く。
   各 envs の terraform.tfvars（03 5.4 G・I）をコミットするかもユーザーが決める（アラートの通知先のメールと請求先アカウントの ID が
   入るので、リポジトリを公開するならそれも公開になる。Step 40 は値の無いまま変数だけを作った）。決めたら 03 5.4 G に書く。
   コミットしないと決めたら、変数だけの変更（I の bootstrap・api_image、J の uptime_check_enabled、K の mail_allowlist）は
   03 5.2 の「PR に make infra-plan の結果を貼る」を通らないので、03 5.2 もそれに合わせて直す
2. 5.4 の A〜K を staging について順に、ユーザーと一緒に進める（コマンドを示し、結果を確かめる）
3. staging への最初の昇格（make promote ENV=staging）、運営者の作成、テンプレートの取り込みと公開、04 6章の確認。
   最初の昇格の後で make infra-plan ENV=staging に差分が無いことも確かめる（CI の gcloud run deploy が書き換えて Terraform が
   戻してしまうものがあれば、modules/environment の lifecycle.ignore_changes に足し、ADR-015 の無視するものの一覧にも理由と一緒に
   書く。Step 40 が入れたのは image・traffic・client・client_version と、gcloud がリビジョンに付ける nonce のラベル（template の labels））
4. 手元で差し替えて確かめた外部の経路を本物で確かめる: Google ログイン、Resend のメール（許可リスト）、Cloud Storage の写真、
   Web と API の Sentry（7.2 のとおり中身が削られて届くこと。release が SHA で、ソースマップが当たって元のソースの行で読めること）、
   deploy.yml が Cloud Storage に書くデプロイの記録（作成だけの権限で2つとも書けること。03 5.4 K）、
   make push-api-image がタグを尋ねる Artifact Registry の API（build.yml の push のジョブを再実行して、タグがあると上書きせずに
   失敗すること）、Cloud Run のリクエストのログを保存しないこと（Step 42b。SDD 7.2・11章。6 と 14 の検索に語を、28 の Users の検索に
   メールを入れて開き、招待のリンクとパスワードの再設定のリンクを開いた後で、gcloud logging read 'LOG_ID("run.googleapis.com/requests")'
   --freshness=1h が何も返さず、その語・メール・トークンで探しても（gcloud logging read '"<語>"' --freshness=1h）staging のどのログにも
   当たらないこと。同じリクエストのアプリのアクセスログ（jsonPayload.message="request"。route はルートの型でクエリを持たない）は
   残っていること）、Cloud Trace の API が止まっていて（03 5.4 B）トレースが残っていないこと、
   DB を戻した後の削除の当て直し（Step 42c。05 5章「戻した後にアカウントの削除を当て直す」の「staging での練習」）: 時刻を控え、その後に
   招待から1つアカウントを作り、前からあるアカウントと合わせて U7 で消し、控えた時刻の staging から練習用のブランチを作って（staging のブランチ
   そのものは戻さない。戻すと、戻す前の状態のブランチが staging の下に残って消せなくなる。2026-12-15 に確かめた）、
   05 の SQL とアクセスログで id が集まること、make account-redelete が練習用のブランチのプール接続で通り、前からあるアカウントが消し直され、
   後から作ったアカウントあての招待のメールが消えること、当て直した後に練習用のブランチを消せること。production のブランチを丸ごと戻す
   やり方（05 5章の 3）で戻す前のブランチを消せることは、使い捨ての Neon のプロジェクトで確かめる（staging は production と作られ方が違う）、
   staging の2つのログベースの指標（Step 42d。SDD 11章）: 05 4章「Cloud Monitoring（リクエストの件数）」のコマンドを staging の名前で
   動かし、moonx-api-staging-requests に件数が出ること（5xx が無ければ moonx-api-staging-5xx は何も出さない）、
   期限の切れた行の削除（Step 42d・42e。ADR-032）: 03 5.4 K のロール moonx_cleanup と GitHub の環境
   staging-db-cleanup を作り、そのロールでトークンと回数制限のキーが読めないこと、db-cleanup.yml を手で動かして staging のジョブが
   成功し、ログに2つの削除の文とそれぞれの DELETE <件数> が出て、その後の staging のブランチで、ジョブの削除のステップが
   始まった時刻（UTC。<時刻>）より前に切れた行が残っていないこと（所有者のロールで
   select count(*) from sessions where expires_at < '<時刻>' と
   select count(*) from rate_limits where last_request <= extract(epoch from timestamptz '<時刻>') * 1000 - 86400000 がどちらも 0。
   ジョブの後に切れた行は数えない）
   （production のジョブは、Step 44 で production の分を作るまで接続が無くて失敗する）
5. 7.3 の性能の目安のうち本物の環境で測るもの（Cloud Run の0台からの起動・スマホの回線での表示）、PWA の実機での確認（03 3.5）。
   スマホの回線での表示は、ログインした画面（5 ダッシュボードなど）を初めて開いたときも測る。`load` の後に始まる Service Worker の
   事前のキャッシュ（日本語の書体を除くビルドのすべて）が、データを読む画面の表示と回線を取り合っていないかを見る（手元の
   `make first-paint` は、Chromium の通信の制限が Service Worker に効かないので Service Worker を止めて測り、この分を測れない。Step 38b）。
   測り方: ログインの Cookie を付けて 5 ダッシュボードを本物の回線で初めて開く（WebPageTest の setCookie など）。そのままと、`/sw.js` を
   止めたもの（WebPageTest の block など）で LCP の中央値を比べ、ウォーターフォールで事前のキャッシュの読み込みが `/api/v1/` の応答と
   重なっているかを見る。取り合って 2.5秒を超えるなら、登録を最初のルートのデータを読み終えた後に遅らせるかを決める
6. 手順どおりに進まなかった所は、03・04・05 の該当の手順を直す（合意の上で）

まだ production には出さない（Step 44）。

staging で 04 6章のチェックリストがすべて通り、上の 4・5 の確認が済んだ状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```

---

## Step 43b: CI で時々落ちる2つのテスト

Status:

```
main の CI（ci.yml・build.yml）で、変更と関係なく時々落ちるテストが2つある。原因を突き止めて直してください。
手元では再現していない（下の「分かっていること」）ので、まず、次に落ちたときにどこで止まったかがログで分かるようにする。

参照:
- packages/db/src/test-database.ts・test-database.test.ts（recreateTestDatabase）
- apps/web/src/screens/PitchDeck.test.tsx
- docs/03_dev-setup.md 7章（テスト実行）

分かっていること（2026-12-15 の時点）:
- packages/db/src/test-database.test.ts の「recreateTestDatabase > creates the database when it does not exist, then empties it on the
  next run」が、GitHub の runner で上限まで止まって落ちた: build.yml の実行 49493747914（84e15a3。上限は60秒。失敗したジョブを
  動かし直して通った）と、PR #13 の ci.yml の1回目（edfb16c。当時の上限は Bun の既定の5秒）。ふだんは1秒かからないので、遅いのでは
  なく何かを待って止まっている。手元（WSL2・Docker の PostgreSQL 17）では、このテストだけを Bun 1.4.4 で15回・1.4.2（package.json の
  版。CI と同じ）で20回、make test-api の全体（1242件）を1回動かして、一度も止まらなかった。テストは、2回目の recreateTestDatabase
  （DROP DATABASE ... WITH (FORCE) と CREATE DATABASE）の間、接続 before を開いたままにし、その後で before.close() を呼ぶ。
  2026-12-20 にも、PR #27 の ci.yml の実行 50587674154（39f6aa0）で同じテストが上限の60秒で止まって落ち、
  失敗したジョブを動かし直して make test が通った
- apps/web/src/screens/PitchDeck.test.tsx の「23 Pitch Deck (design-spec 6.14) > offline, Download PDF and a failure's Retry cannot be
  pressed; back online they can」が、build.yml の実行 49495599971（13ba056）で「expected [ ... ] to have a length of 2 but got 3」
  （記録したリクエストが1つ多い）で落ちた。手元では単独で通る

やること:
1. 次に落ちたとき、止まった・数が合わなかった場所がログで分かるようにする（recreateTestDatabase のテストでは段ごとの時刻と、
   止まった段。PitchDeck のテストでは、落ちたときに記録したリクエストの中身）
2. 原因が分かったら直す。上限を延ばしたり、テストを飛ばしたりして症状だけを消さない（CLAUDE.md「場当たり的な修正をしない」）
3. 1 を入れても原因が分かるまで閉じられないときは、Status を blocked にし、何を待っているか（次に落ちたときのログ）を書く

2つのテストが落ちる原因が分かって直り、ci.yml と build.yml で通っている状態をゴールとする。
```

## Step 44: production に公開する

Status: done 2026-12-16

```
staging で確かめた版を production に公開してください。ユーザーの操作が要る（GitHub の環境 production の承認・シークレットの値の入力）。
無人ループでは動かさない（blocked にする）。

参照:
- docs/03_dev-setup.md 5.4（A〜K の production の分）
- docs/04_deployment-procedure.md 4章（チェックリスト・昇格の PR）・6章
- docs/05_operation-runbook.md 6.2（バックアップ）
- docs/02-01_system-design-doc.md 9章「規約のページの本文」・docs/04_deployment-procedure.md 4.1（29・30 の本文）

やること:
1. 29・30 の本文が入っていて、その事実が合っていること（Step 42・42b・42c・42d・42e）を確かめる（無いまま、合わないまま production に出さない。04 4.1）
2. 5.4 の production の分を、ユーザーと一緒に進める
3. production への昇格（make promote ENV=production）、運営者の作成、テンプレートの取り込みと公開、04 6章の確認。昇格では、本物の実行で
   次を確かめる（ADR-016・ADR-027。03 5.4 K）: GitHub の環境 production の承認を求められるのが1回だけであること。承認を待っている
   間は、その書き込みの記録が gs://{GCP_PROJECT_ID}-moonx-deploys/production/ に無いこと。承認の後に「マイグレーション中」
   （-migrating）と「出した」（-deployed）の記録が1つずつできること
4. make promote ENV=production が、staging のデプロイの記録を gcloud storage objects list の本物の出力で読み、止まらずに PR を作れる
   ことを確かめる（記録を実際に読む最初の機会: Step 43 の staging の最初の昇格は記録を読まない。staging の記録が読めないときと、
   その SHA を staging に書いたいちばん新しいコミットに出した記録が無いとき（the staging deployment of ... is not known to have
   succeeded）は止まる。03 5.4 K）
5. db-backup.yml を手で1回動かし、バックアップができることを確かめる（05 6.2）。03 5.4 K の production の期限の切れた行を
   消すロールと GitHub の環境 production-db-cleanup のシークレットを入れた後で、db-cleanup.yml を手で1回動かし、
   両方の環境のジョブが成功することを確かめる（ADR-032）
6. kpi.yml を手で1回動かし、成功して実行の要約に件数の表が出ることを確かめる（03 5.4 K。db-backup.yml と同じ形）。
   production の確認はデータを書かないので、確認用のワークスペースは作らず、KPI から外すものも無い（04 6章・SDD 11章）。
   このステップの PR をマージした後で、GitHub の環境 production-backup に残っている変数 CHECK_WORKSPACE_ID を消し
   （04 4.1。main の kpi.yml がもう読まないことを確かめてから）、kpi.yml をもう一度動かして成功を確かめる
7. Cloud Run のリクエストのログを保存しない production でも、エラー率のアラートのログベースの指標に件数が出ることを確かめる（Step 42b。
   ユーザーが定義したログベースの指標は除外したログも数える。SDD 11章）: 05 4章「Cloud Monitoring（リクエストの件数）」のコマンドを、
   filter を moonx-api-production-requests にして動かし、3 の確認の後で件数が出ること
8. 手順どおりに進まなかった所は、03・04・05 の該当の手順を直す（合意の上で）

これで初期リリースのプロンプト集は終わる。このあとの変更は /draft:feature で行う。

production で 04 6章のチェックリストがすべて通り、3 の承認と記録の確かめと 4 の記録の読み取りが期待どおりで、db-backup.yml・
db-cleanup.yml・kpi.yml の1回目が成功し、7 の指標に件数が出た状態をゴールとする。

完了の前に、参照した docs の決まりを節ごとに実装とテストに突き合わせ、合わない所は実装を直す（docs を実装に合わせて弱めない）。
仕様を弱める変更は、無人ループでも自分で決めずに止める（blocked と理由）。弱めずに直せる docs の欠けや食い違いは CLAUDE.md と /draft:implement の決まりに従う。
完了報告とコミットの本文に、自分で決めたこと（決めたこと・理由・ほかの選択肢と採らなかった理由・読んだのに書かれていなかった docs の箇所）をすべて書く。
```
