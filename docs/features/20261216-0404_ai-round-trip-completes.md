# Feature Design Doc: AI との往復で検証とプランを完成させる

> 原則: 1ユーザーストーリー = 1 Feature Design Doc

ストーリー: 外部の AI と調べて書いた返信を1回取り込めば、検証は確認項目と F/A/U まで、プランは表と実行管理まで埋まる。判定だけは人が記録する。

## 背景と目的

2026-12-16 に、ユーザーが production で検証（アイデア「Healthy Food x Space」）を、24 の書き出し → 外部の AI（Claude）→ 25 の取り込みで進めた。起きたこと:

- 書き出しは `scope: all` と名乗ったが、入ったのは設問型のセクション（01・02・04 のパターン・08・10）の27問だけだった。OCEAN が空だったので、RED_1〜4 と BLUE_1〜3 の7問も隠れて入らなかった。
- AI と1問ずつ調べて書いた27件を取り込んだ。27件はすべて未分類になり、確認項目6つは Not started のまま、調査ログ0件、競合0件、費用 0/24 行、数字 0/7 だった。
- AI が調べた出典（1問に最大23件）、家賃、単価、競合、費用の前提は、すべて回答の本文に埋もれた。How to reply は F/A/U を付けないよう指示していたので、事実と仮説の区別も渡せなかった。
- How to reply は書式だけを指示し、調べることを求めていなかった。AI は調べれば分かる箇所を仮定で埋めた。
- 損益分岐（V.02.SHARE）と投資の見合い（V.08.WORTH）を、数字が空のまま問われた。費用の前提が変わるたびに、損益分岐の答えを3回作り直した。文章に書いた数字は Key numbers に入らない。
- 短文の上限（200字）は書き出しに書かれておらず、③で初めて分かった。
- 検証のテンプレートは34問すべてで EXAMPLE もヒントも空で、パターンの2問は問いが題と同じ文だった。
- How to reply は「私が使った言語で、翻訳しない」と指示していた。利用者は日本語で AI と話し、英語で残したかった。

原因は設計の前提にある。24・25 は PRD の MB-10「行き詰まった設問を AI に渡す」を前提にし、設問の文章だけを往復させていた。一方、検証の完成を測るのは確認項目6つと F/A/U で、その材料（競合・価格・費用・数字・調査ログ・根拠）は取り込めない。実際の使い方は、AI を調べ物の相手にして全部を一緒に埋めることだった。この前提は使う前の想定で決めたもので、価値を示す使用の記録は無かった。

目的: AI と調べた結果を1つの返信にまとめて取り込めば、検証とプランが完成するようにする。完成は、今の画面の表示（プランは実行管理の初期行の欄も）で次のように定める。

- 検証の完成: 13 で、確認項目6つがすべて Done。F/A/U の内訳で Empty・Unclassified・「without evidence」がどれも0。対象は、表示中の設問・費用の行・数字の入力（9つ）。
- プランの完成: 20 で、全項目が「{n}/{n} answered」（数え方は design-spec 6.12「項目の状態」。数字の小項目は数えない）。加えて、実行管理の初期行（§23 のマイルストーン・§25 のローンチ・§26 の KPI）の中身と期限が埋まっている。中身と期限は、マイルストーンが Goal・Exit condition・期限、ローンチが Actions・Completion criteria・期限、KPI が Target・Review frequency（KPI は期限を持たない）。担当・状態・KPI の Actual は人が決めるので含めない。

## Goal / Non-Goal

### Goal

対象は検証とプラン。自己分析の振る舞いは変えない。

- 書き出しに、アプリが作る指示（調べ方、F/A/U と根拠の決まり、返す形、欄ごとの決まり、計算式、確認項目の達成の条件、言語、返信の長さの上限）を入れる。運営者がテンプレートの版ごとに足す指針（`aiPrompt`）も入れる。外部の AI にはファイル1つを渡せば足りる。
- 書き出しの範囲は、選んだセクション（検証）・項目（プラン）のすべての入力を含む。
  - 検証: 設問（出し分けで隠れる設問も条件を添えて）、調査ログ、競合、前提、リスク、費用の行、数字の入力。読み取り専用で、主要指標と確認項目の状態。
  - プラン: 文章の小項目、表（§11・§13・§21・§22）、実行管理（§23・§25・§26・§28・§29）。読み取り専用で、検証の数字と、21 が参照として出す物。
- 返信（Markdown と JSON の両方）で、次を取り込める。
  - 検証: 回答と F/A/U・確信度・根拠。調査ログの追加と更新（裏付ける確認項目を含む）。競合・前提・リスクの追加と更新。費用の行の金額と F/A/U と根拠（行の追加を含む）。数字の入力と F/A/U と根拠。
  - プラン: 文章の小項目。表の更新と行の追加。実行管理の行の追加と更新（中身と期限。担当は空）。
- ③の差分確認をセクション（プランは項目）ごとにまとめ、AI の F/A/U を選んだ状態で出す。新しい行と更新する行の欄も、③で直せる。根拠の無い Fact は未分類にして理由を出す。
- 反映の後に④の結果の画面を出し、セクションごとの件数・残ったもの・確認項目（プランは項目の埋まり方）の変化を示す。
- 検証の設問のうち数字に依存するものは、テンプレートの参照（`metrics`）で決めた主要指標の今の値を横に出す。参照する数字が回答の後に変わったら、その回答に知らせを出し、13 の Next steps にも出す。
- 18 に「Reachable customers / month」と「Purchases per customer / month」の入力（どちらも F/A/U 付き）を足す。到達できる販売数（顧客数 × 回数）を損益分岐の販売数と、損益分岐に要る顧客数（損益分岐の販売数 ÷ 回数）を到達できる顧客数と並べて出す。
- AI と話す言語は利用者が自由に選び、取り込む中身はテンプレートの言語で書かせる。

### Non-Goal

- 判定（Proceed / Hold / Drop、Go / No-Go）、プランの版の保存、コメントの取り込み。判定は記録した人の名前で決定ログに残る（PRD MB-11・MB-23）。
- 取り込みによる行の削除。消すのは人が決める。分からない費用の行は Unknown にすれば確認項目3を達成できる。
- 人の名前を外部の AI に渡すこと。実行管理の担当は書き出さず、取り込まない。プランの §11 Founder Roles・§13 Ownership の Name の列は「Founder 1」のように伏せて書き出し、取り込みでは変えない（新しい行の Name は空で作り、人が入れる）。
- アプリからの AI の呼び出し（PRD 6章のまま）。
- 自己分析の書き出しと取り込みの振る舞い（今のまま。共通の部品を変えても回帰させない）。
- セクションの順番と設問 ID の変更。
- BCDX のテンプレートの文（EXAMPLE・ヒント・問いの文）の書き直し。運営者が直す中身で、この FDD の外で進める。この FDD は、それを書き出しに出す仕組みと、検証とプランの `aiPrompt` と検証の `reference` までを持つ。
- 27 での `reference` の編集。今の決まり（SDD 5.13 AD4。参照はファイルの取り込みだけで変える）のまま、検証にも同じ決まりを当てる。
- Claude のスキルとしての配布。

## 影響範囲

| 影響箇所 | 変更内容 |
|----------|----------|
| フロントエンド | 24: 範囲の選択肢を 13 のセクション（検証）と全項目（プラン）にし、プレビューは v2 の書き出し。25: ②に行・数字・表のブロック、③をセクションごとの差分確認に作り直す（行のカードの欄も直せる）、④に結果の画面を足す。11・15・18: 設問の横に参照する主要指標と「数字が変わった」の知らせと「Mark as reviewed」。18: 2つの入力と、並べて出す2組の数。13: Next steps の新しい項目、06〜08 の入力の数（9つ）。20・21: プランの表と実行管理も取り込みの対象。27: 検証とプランの版の `aiPrompt` を編集できる |
| バックエンドAPI | X1・X2・X3 を v2 にする（下の「API変更」）。V2・V8・V15 に参照の値と `numbersChanged`、V3 に「Mark as reviewed」、V15・V16 に2つの入力、V1 に Next steps の新しい項目、I3 と H3 に `numbers_seen_at` の扱い。テンプレート: ファイルの書式・AD3・AD6・AD10 で、検証とプランの `aiPrompt` と、検証の設問の `reference`（`metrics`）を受け付ける |
| packages/domain | 書き出しの組み立て（v2）、指示の文、返信の読み方（v2 の Markdown と JSON。v1 も読む）、振り分け（行の短い ID と UUID の対応、`NEW_n`、同じ返信の OCEAN を当てた後の出し分け）、③の数え方（根拠の数え方を含む）、主要指標（2つの入力の値と、到達できる販売数・損益分岐に要る顧客数）、主要指標ごとの材料の一覧（「数字が変わった」に使う） |
| packages/schemas | 書き出しと返信の v2 の型、X1・X2・X3 の入出力、V3 の新しい本体、`EconomicsField`・主要指標のキー、テンプレートのファイルの書式 |
| DBスキーマ | `economics_field` の列挙の末尾に `reachable_customers_month` と `purchases_per_customer_month` を足し、`validation_answers` に `numbers_seen_at` を足す（下の「データマイグレーション」）。`template_versions.ai_prompt`、`template_questions.reference`、`evidence_links` は既にある |
| 認証・認可 | 呼べる人は変えない（X1〜X3 は Owner / Member、自己分析は本人。V3 の「Mark as reviewed」も V3 と同じ O,M）。X3 は、行・数字・表・実行管理の書き込みごとに、それぞれの V・P 系の API と同じ確かめ方（ワークスペース・アーカイブ・削除済み）を中で行う。SDD 7.1 の表駆動テストに足す |
| インフラ | 変えない |
| テンプレート（data/templates/bcdx） | 検証とプランの `aiPrompt` に調べ方の指針を書き、検証の設問に `reference` を付ける（下の「参照の対応」）。新しい版として公開する（ロールアウト計画） |
| ソースDoc（実装後に /draft:feature-implement が更新） | PRD: MB-10・MB-21 の文。6章の「アプリへの AI の組み込み」の行に「外部の AI が付けた F/A/U を利用者が取り込むのは組み込みにあたらない」と添える。design-spec: 1.2 の AI の行、6.0.3（AI 取り込みの F/A/U と根拠）、6.0.8（2つの入力の範囲）、6.1（06〜08 の入力の数、Next steps）、6.2（参照する主要指標と知らせ）、6.4（2つの入力と主要指標）、6.6・6.7（全面）、6.10（15 の参照）、6.12（プランの取り込み）、6.17（27 の `aiPrompt`）、8.4（AI 用プロンプト）。SDD: ADR-019・ADR-020・5.1（「Mark as reviewed」の例外）、5.2、5.6 I3、5.7、5.9、5.10、5.11 H3、5.13、6.3、6.5（AI 用プロンプト）、8.1、10章。04: 4.2（改訂した版のテンプレートを公開する手順） |

## 実装アプローチ

決めたこと（2026-12-16 の壁打ちとレビューの後でユーザーと合意）:

- 指示の渡し方: 書き出しのファイルの中にプロンプトとして入れる。Claude のスキルは採らない。スキルは Claude でしか使えず、メンバーごとに入れる必要があり、テンプレートの版が変わるたびに配り直さないと取り込みとずれる。
- 指示の持ち主: 返す形・F/A/U と根拠の決まり・調べ方の基本・計算式・確認項目の条件はアプリが作る（取り込みと一致させるため）。地域の調べ先などの指針は、運営者がテンプレートの版の `aiPrompt` として足す。自己分析の対話用プロンプトと同じ扱いにする（2026-10-02 の「検証とプランにプロンプトを持たせない」決定を改める）。
- 返す形: Markdown と JSON の両方を受け付ける（今と同じ）。指示は Markdown で返すよう求め、JSON の書き出しを渡されたときに使う JSON の返信の例も載せる。
- F/A/U: ③で AI の F/A/U と確信度を選んだ状態で出し、利用者は直したいものだけ直して反映する。1件ずつの確定は求めない。
- 根拠の無い Fact: 未分類にして理由を出す。反映は止めない。自動で Assumption に下げることはしない（AI の主張を黙って変えないため）。
- 行の扱い: 追加と更新だけ。削除は人。
- 判定: 人だけが記録する。
- 人の名前: 実行管理の担当と §11・§13 の Name は外部の AI に渡さない。
- 言語: AI と話す言語は自由。取り込む中身はテンプレートの言語（BCDX は English）で書くよう指示する。書き出しに言語の選択は置かない。
- 出し分け: 条件を添えて全設問を書き出し、取り込みはクライアントもサーバー（X3）も、同じ返信の OCEAN を当てた後の出し分けで判断する。
- 数字に依存する設問: 問いの横に今の主要指標を出す。セクションの順番は変えない。指示は数字を先に埋めさせ、計算式を渡して、文章の数字と主要指標を一致させる。
- 数字が変わったとき: 回答に知らせを出し、Next steps にも出す。
- 到達できる数: 18 に顧客数と1人の月の購入回数の2つの入力を足し、販売数どうし・顧客数どうしで損益分岐と並べる。損益分岐は月の販売数（件）なので、顧客数（人）だけでは比べられないため（モックで見つけ、ユーザーが選んだ）。比率や判定は出さない（点数を付けない原則）。
- ③: セクション（プランは項目）ごとにまとめる。行のカードの欄も直せる。④: 結果の画面を出す。
- プランの表: 表の小項目を1つのブロック（`[P.11.1]` など）として書き出し、取り込む。表の行には ID も版も無く、保存は小項目ごと（SDD 5.9 P5）なので、今の保存と同じ形で受ける。データの移行は要らない。
- プランの完成: 20 の表示で定める（「背景と目的」）。

採らなかった案:

- セクションの順番を変えて SHARE を数字の後へ移す: 設問 ID と原本の構成が変わり、既存の回答の移行も要る。横に数字を出せば、手で答える人にも数字が見える。
- JSON だけ、Markdown だけに絞る: ユーザーの選択で両方を残す。
- 取り込みで行を削除する: 人が入れた行を AI が消すことになる。完成に削除は要らない。
- プランの表の行に ID を持たせる: 既存の行と版のスナップショットの埋め直し、P5・写す処理・変更履歴の変更が要る。表ごとのブロックで足りる。
- 創業者の名前を AI に渡す: 実行管理の担当と同じく、人の名前を外部に出さない。
- ③の行のカードを読むだけにする: 決まりに合わない欄が1つあると行ごとチェックを外すしかなく、その調査ログを根拠にした Fact がまとめて未分類になる。

自分で決めた細部（docs に書かれていなかったもの。実装で変えるときはここを直す）:

- 範囲のキー: 検証の範囲は 13 のセクションのキー（`01`・`02`・`03`・`04`・`05`・`06-08`・`09`・`10`）で選ぶ。テンプレートのセクション（01・02・04・08・10）との対応は、04 がパターンの2問、06-08 が V.08.WORTH を持つ。プランは今と同じ（全体・Part・項目）。
- 書き出しの ID（AI が書き写す物）:
  - 設問と小項目は今の設問 ID。プランの表は小項目の設問 ID（`P.11.1`）のブロック1つ。
  - 既存の行は `{種類}.{UUID の先頭8桁を大文字}`。種類は `RL`（調査ログ）・`CP`（競合）・`AS`（前提）・`RK`（リスク）・`CO`（費用の行）・`EX`（実行管理）。取り込み先（範囲によらず、その検証かプランの全行）の同じ種類に先頭8桁が同じ行が2つ以上あれば、その種類はすべて12桁にする。X1 と X2 は同じ関数で作る。
  - テンプレートの初期行の費用は `CO.` とテンプレートのキーを大文字にした物（`CO.INITIAL.PERMITS`）。同じキーの行が2つ以上あれば（テンプレートの移行の後に戻したときなど）、その行は UUID の形にする。
  - 数字の入力は `NU.` とキーを大文字にした物（`NU.SELLING_PRICE`）。
  - 新しい行は `{種類}.NEW_{連番}`。連番は種類ごとに一意。費用の行は `**Category:**`（Startup / Monthly fixed / Variable）、実行管理は `**Type:**`（Milestone / Launch / KPI / Open question / Next action）を必ず書く。実行管理の新しい行が入る項目は Type で決まる（Milestone は §23、Launch は §25、KPI は §26、Open question は §28、Next action は §29）。
  - 今の設問 ID の決まり（英大文字・数字・`_`・`.`、大文字小文字を問わない）に揃える。ほかの案: 書き出しごとの連番は、書き出してから取り込むまでに行が増減するとずれる。UUID 全体は長く、AI が書き写し損ねやすい。
  - 短い ID は書き出しと②の振り分けでだけ使う。②は、返信の ID の16進の部分を、X2 が返す取り込み先の行の UUID の先頭と照らす（書き出しの後に行が増えて桁が変わっても照らせるように、桁ではなく先頭の一致で見る）。一致が1つなら振り分け済み、0なら「No row {ID} here」、2つ以上なら「{ID} matches more than one row」の未振り分け。クライアントは UUID に直して X3 に送る（サーバーは短い ID を読まない）。
- 新しい数字の入力のキー: `reachable_customers_month`（表示名「Reachable customers / month」。0以上の整数）と `purchases_per_customer_month`（表示名「Purchases per customer / month」。0より大きく、小数2桁まで。6.0.8 の販売数と同じ桁）。06〜08 の入力の数は9つになる。
- 新しい主要指標のキー（6.4 の表に足す）: 入力をそのまま出す `reachable_customers_month`・`purchases_per_customer_month`（`selling_price` と同じ扱い）と、計算する `reachable_units_month`（Reachable sales / month = 顧客数 × 回数。小数2桁に四捨五入）と `break_even_customers_month`（Customers needed / month = 損益分岐の販売数 ÷ 回数。切り上げて整数）。材料が無ければ、6.4 の計算できない値と同じく理由（「Needs reachable customers」「Needs purchases per customer」、損益分岐が計算できなければ損益分岐の理由）を出す。
- Next steps の新しい項目: 「Review answers after number changes (n)」。優先2（Classify answers）の次に置く（数字が変わった回答は、内容が古い可能性がある回答で、未分類の次に確かめる物だから）。1件目に添える理由の文は「{n} answers may use old numbers.」（1件は「1 answer may use old numbers.」）。押した先は優先1と同じ開き方（その回答の画面を開き、フォーカスする）。この項目がある間は優先7（Ready to record a decision）を出さない（上のどれかがあるので、今の決まりのまま）。
- 「数字が変わった」の判定:
  - 回答に「数字を見た時刻」（`validation_answers.numbers_seen_at`）を持たせる。null のときは `updated_at` を使う（昇格の途中や古い版が作った回答のため）。
  - 知らせを出すのは、本文のある回答で、その回答の参照する主要指標の材料に、この時刻より後（`changed_at > numbers_seen_at`）の変更履歴があるとき。
  - 材料は、packages/domain の主要指標の計算が読む入力（数字の入力のキーと、費用の行の種類）として関数で決める。数える変更履歴は、それらの行の値に効く変更（金額・%・入力方式・費用の区分・行の追加・削除・削除の取り消し、数字の値）。F/A/U だけの変更は数えない。変更元（`source`）は問わない（`duplicate` は下の決まりで同じ時刻になるので数えない）。
  - 時刻を今（その操作の時刻。変更履歴の `changed_at` に入れる `at` と同じ値）にするのは、本文の内容が変わる保存（V3・X3・H2・H3）、複製（I3。写した回答）、「Mark as reviewed」。同じ操作の数字の変更履歴も同じ時刻なので、数字と回答を一緒に取り込んだ直後には知らせが出ない。テンプレートの移行（T2）は変えない。（実装で変えた: 当初は DB の `now()` としたが、変更履歴の `changed_at` はアプリの `at` を入れるので、DB の時計を使うと同じ操作でも時刻がずれて知らせが出る。）
  - 「Mark as reviewed」は、画面が知らせに使った材料の変更のうち最も新しい時刻を `numbersSeenThrough` として送り、サーバーは今の値とその時刻の大きい方を入れる。画面を開いた後の変更の知らせは残る。値を変えない操作なので、版・`updated_at`・変更履歴を変えない（SDD V17 の並べ替えと同じ扱いで、ADR-019・ADR-020・5.1 に例外として書く）。`numbers_seen_at` は変更履歴の値（history-values）に入れない。
  - 受け入れる tradeoff: null の回答は `updated_at` を使うので、F/A/U だけを変えた回答は知らせが少なめに出る。
- 根拠:
  - 根拠を付けられるのは今の5種類（検証の回答・費用の行・数字の入力・競合・前提。`evidence_target_type`）だけ。ほかの種類のブロックの `**Evidence:**` は無視し、③に「Ignored: Evidence」と出す。
  - 取り込む根拠は足すだけ。既にある根拠と同じ物（同じ調査ログ、同じ URL）は変更に数えず、エラーにもしない。外すのは人（V5）。
  - Fact の根拠に数えるのは、既にある有効な根拠と、この取り込みで足す根拠（チェックを付けた新しい調査ログと URL）。③と X3 で同じ数え方をする。
  - 返信に無い `RL.NEW_n` や、取り込み先に無い調査ログの ID を引いたときは、その根拠を外して③に「Evidence not found: {ID}」と出す。ほかに数える根拠が無い Fact は未分類になる。
- F/A/U の読み方の境界（③で未分類にし、理由を出す。④の「Still needs you」の「items without F/A/U」に数える）:
  - 確信度の無い Assumption: 「Assumption needs a confidence」。
  - 値のある数字・費用の行の Unknown: 値を残して「Unknown can't have a value」。
  - 読めない表記: 「Couldn't read F/A/U」。
  - 内容が変わったのに F/A/U が無い: 「No F/A/U from your AI」。
  - F/A/U を持たない対象（競合・調査ログ・前提・リスク・プラン）に付いた F/A/U: 無視して「Ignored: F/A/U」。
- 値の変わった費用の行と数字は、F/A/U を送らなければ未分類にする（今の X3 の回答と同じ扱い）。
- 行のブロックの知らない欄と取り込めない欄（担当・状態・Name など）は、その欄だけを落とし、③に「Ignored: {欄}」と出す。ブロックは取り込む。
- 返信の長さ: 指示に全体の上限（6.0.8 の 200,000 字）を書き、超えそうならセクションごとに分けて返すよう求める。25 の表示は今のまま（「This is too long. Import fewer questions at a time.」）。
- % の書き方: 返信では百分率（`15%`）で書く。0〜1 の小数への換算は packages/domain の読み方で行う（API は今どおり 0〜1。5.1）。
- 指示の節の名前: アプリの指示は `# Instructions`、運営者の指針は `# Prompt`（自己分析と同じ名前。JSON は `instructions` と `prompt`）。
- JSON の `version` は書き出しと返信のどちらも2。取り込みは `version: 1` の返信（回答だけ）も読む。書き出しのヘッダーのコメントは `moonx-export v2`。

## 詳細設計

### 書き出し（24。design-spec 6.6 を置き換える）

Markdown の構成（検証の例）:

```markdown
<!-- moonx-export v2 | kind: validation | scope: all | idea: Healthy Food x Space | exported: 2026-12-16T00:27+09:00 -->

# Instructions
（アプリが作る。下の「指示の中身」）

# Prompt
（テンプレートの版の aiPrompt。空なら節を出さない）

# Current state

## 01 Customer & Problem

### [V.01.WHO] WHO
**Question:** Who is the primary paying customer?
**Example:** …（あれば）
**Hint:** …（あれば）
**Max length:** 20000
**Current answer:**
> (empty)
**F/A/U:** …（あれば）
**Evidence:** …（あれば）

## 02 Market

### [V.02.OCEAN] OCEAN
**Question:** Red, Blue, or Mixed?
**Choices:** Red / Blue / Mixed
**Max length:** 200
…

### [V.02.RED_1] RED 1
**Shown when:** V.02.OCEAN is Red or Mixed
…

### [V.02.SHARE] SHARE
**Uses numbers:** Break-even units / month, Customers needed / month, Reachable customers / month
…

## 03 Research Log
### [RL.A1B2C3D4] Store observation: …
**Date:** 2026-12-12
**Source type:** Store Observation
**Supports check:** Demand or problem signal
**Observation:**
> …

## 04 Competitors
## 05 Costs
### [CO.INITIAL.PERMITS] Permits / Registration
**Category:** Startup
**Amount:** (empty)
## 06–08 Unit Economics
### [NU.SELLING_PRICE] Price
**Value:** (empty)
### [V.08.WORTH] …
## 09 Assumptions & Risks

# Reference (read-only)
（主要指標の今の値、確認項目の状態）

# How to reply
（返す形の例。下の「返信の形」）
```

プランは同じ形で、`## {番号} {項目名}` の下に小項目と表と実行管理を並べる。表は Markdown の表で書き、Name の列は「Founder 1」から順に伏せる。`# Reference (read-only)` には、検証の数字と、21 が参照として出す物（検証の回答・競合・調査ログ・費用の行・前提とリスク。共有された自己分析は人の個人的な内容なので入れない）を入れる。

- 範囲: 検証は 13 のセクション、プランは全体・Part・項目を選べる（部分の範囲も残す。行き詰まったセクションだけを渡す使い方のため）。部分の範囲では、その範囲の入力だけを書き出す。新しい調査ログ（`RL.NEW_n`）は根拠のために要るので、どの範囲でも返信で書いてよく、取り込む。範囲の外の既存の行・数字・設問のブロックは②で未振り分け（今の「Not in this import. Choose a question, or it is discarded.」）。
- `EMPTY_SCOPE`（422）は、範囲に取り込める物（設問・行・数字・表・実行管理）が1つも無いとき。
- Options は今の3つを残し、初期値もオンのままにする。意味は v2 に合わせる。
  - 「Include empty questions」: 設問に加えて、空の行の欄と数字にも効く。
  - 「Include examples」: EXAMPLE とヒントを入れる。今はヒントを JSON にだけ入れているが、Markdown にも入れる。
  - 「Include reference」: `# Reference (read-only)`（今の値）を入れる。計算式と確認項目の達成の条件は指示に入っているので、このオプションでは外れない。取り込める行と数字は、このオプションにかかわらず入れる。
- 欄ごとの決まり（`**Max length:**` など）: 字数の上限（6.0.8。短文200・理由とコメント5,000・長文20,000、行の欄はそれぞれの上限）、金額と数字の書式と単位（通貨、% は百分率、販売数は1日あたり）、選択肢、出る条件、日付の書式（ISO 8601）。
- 隠れた設問: 出し分けで隠れる設問も `**Shown when:**` を添えて書き出す。テンプレートの移行で隠れた設問は書き出さない（今と同じ）。
- 書き出しは記録しない（今と同じ）。回数の上限も今と同じ（X1）。

指示の中身（アプリが作り、取り込みの読み方と一緒にテストする）:

- 共通:
  - 言語: 会話は利用者の言語でよい。返信の中身はテンプレートの言語（`English`）で書く。
  - 変えてよい物: 既存の行は更新してよい。行を消さない。判定・版・担当・状態・Name の列は書かない。
  - 返し方: How to reply の形で、変える物だけを返す。全体の上限（200,000 字）を超えそうなら、セクション（項目）ごとに分けて返す。
- 検証:
  - 役割: 利用者と一緒に、この検証を調べて完成させる。完成の条件（「背景と目的」）と、足りない物（Current state の空の欄・確認項目の状態）を書く。
  - 調べ方: 事実で答えられることは調べて出典を付ける。出典は調査ログの新しい行（`RL.NEW_n`）として書き、回答・費用の行・数字・競合・前提の `**Evidence:**` から引く。調べても分からないことは推測と明記し、Assumption（確信度付き）か Unknown にする。推測を Fact にしない。
  - F/A/U: Fact は根拠を1件以上付けたときだけ。Assumption は確信度（Low / Medium / High）を付ける。Unknown は、何が分からないかを書いてよい。数字と費用の行の Unknown は値を持たない。
  - 順番: 費用と数字（05・06〜08）を先に埋め、数字に依存する設問（`**Uses numbers:**`）は、計算式で出した値を使って答える。計算式（6.4）を書く。
  - 確認項目: 6つの確認項目の達成の条件（6.1 の表。基準値はその版の物）と、調査ログの「Supports check」のタグの意味を書く。
- プラン:
  - 役割: 利用者と一緒に、このプランを完成させる。完成の条件（「背景と目的」）を書く。
  - 数字: プランの数字は検証の物で、プランからは変えない（Reference に出す）。文章の数字は Reference の値と一致させる。
  - 表: 今の行を消さない・並べ替えない。直す行は今の位置のまま、足す行は末尾に書く。Name の列は書かない。
  - 実行管理: 中身と期限（`YYYY-MM-DD`）を書く。担当と状態は書かない。KPI は期限を持たない。

### 返信の形（25 で読む物）

Markdown（指示が求める形）:

```markdown
## [V.01.WHO]
**F/A/U:** Fact
**Evidence:** RL.NEW_1; https://psa.gov.ph/… (2020 census)

Office workers in Bacolod who …

## [RL.NEW_1]
**Date:** 2026-12-15
**Topic:** Census of working population, Bacolod
**Source type:** Public Data
**Source URL:** https://psa.gov.ph/…
**Supports check:** Demand or problem signal
**Observation:**
…
**What it supports:**
…

## [CO.MONTHLY.RENT]
**Amount:** 24000
**F/A/U:** Assumption (Medium)
**Evidence:** RL.NEW_2

## [CO.NEW_1]
**Category:** Variable
**Name:** Packaging
**Amount:** 6%
**F/A/U:** Assumption (High)

## [NU.SELLING_PRICE]
**Value:** 280
**F/A/U:** Assumption (Medium)
**Evidence:** RL.NEW_3

## [P.11.1]
| Name | Role | Responsibilities | Authority | Time |
|---|---|---|---|---|
| Founder 1 | Operations lead | … | … | Full-time |
| Founder 2 | … | … | … | … |
|  | Kitchen lead | … | … | Part-time |

## [EX.NEW_1]
**Type:** Milestone
**Title:** Sign the lease
**Goal:** …
**Exit condition:** …
**Due:** 2027-02-15
```

- ブロックは `## [ID]` の見出しで始まる（今と同じ）。ID の種類で、設問・行・数字・表を見分ける。
- ブロックの先頭の `**{欄}:**` の行が欄。設問のブロックでは、欄の後の空の行から次の見出しまでが回答の本文。行のブロックでは、長文の欄（Observation など）は次の `**{欄}:**` の行か見出しまで（引用の `> ` は1段外す）。欄の名前は書き出しと同じ表示名で、大文字小文字を問わない。
- 既存の行のブロックは、書いた欄だけを更新する（書かない欄は今の値のまま）。空にするときは `(empty)` と書く。
- 表のブロックは、Markdown の表を1つ読む。列は見出しの名前で表の列に対応させる（知らない列は落として③に「Ignored: {列}」）。行は上から今の行に順に当て、今の行の数より多い行を末尾に足す。今の行の数より少なければ、表のブロックを取り込まない（③に「This table has fewer rows than now. Rows can't be removed by import.」を出し、チェックを外した状態にする）。Name の列は取り込まない（新しい行の Name は空）。今の位置の行は、返信に無い列・Name の列・テンプレートの移行で消えた列（P4 が返す物）を今の値のまま X3 に送る（P5 と同じく、送り返さない値は消えるため）。
- `**Evidence:**` は `; ` で区切った、調査ログの ID（既存か `NEW_n`）か URL（括弧の中はメモ）。
- 金額は今の読み方（6.7 ①）、% は百分率（`6%`）。変動費の行は `%` が付けば価格の%、付かなければ金額として読む（ほかの区分の `%` は③で「Use an amount for this row」）。
- JSON（`moonx-reply` v2）:

```ts
interface MoonxReplyV2 {
  format: "moonx-reply"; version: 2;
  answers?: { id: string; text?: string | null; amount?: number | string | null; reason?: string | null; fau?: string; confidence?: string; evidence?: string[] }[];
  tables?: { id: string; rows: Record<string, string | number | null>[] }[];        // id はプランの表の小項目の設問 ID。列のキーは表示名
  rows?: { id: string; fields: Record<string, string | number | string[] | null>; fau?: string; confidence?: string; evidence?: string[] }[];  // id は書き出しの行の ID か {種類}.NEW_n。fields のキーは表示名
  numbers?: { id: string; value: number | string | null; fau?: string; confidence?: string; evidence?: string[] }[];
}
```

  `evidence` の要素は Markdown の `**Evidence:**` の1件と同じ書き方。`version: 1` の返信は `answers` だけとして読む。書き出しの JSON（`moonx-export` v2）は、上の Markdown の各節を同じ名前の配列（`questions`・`researchLog`・`competitors`・`assumptions`・`risks`・`costRows`・`numbers`・`tables`・`executionItems`・`reference`）で持ち、各要素は書き出しの ID・表示名の欄・今の値・F/A/U・根拠を持つ。型は packages/schemas に置き、design-spec 6.6 に書き写す。

### 取り込み（25。design-spec 6.7 を置き換える）

② 振り分け:

- 今の状態（振り分け済み・未振り分け・取り込めない・隠れている・重複）を、行・数字・表のブロックにも使う。
- 既存の行の ID が取り込み先に無い（削除した行・別のアイデアの行・先頭が一致しない）: 未振り分け（「No row {ID} here. It is discarded.」。行のブロックは別の行に付け替えられないので、操作は Discard だけ）。新しい行は振り分け済み。
- 出し分け: 同じ返信の、表示条件が名指す設問（検証は OCEAN。プランの小項目の表示条件も同じ）のブロックを先に当てて、出る・隠れるを決める。そのブロックを捨てたときは今の回答で決め直す。
- 取り込めない: 判定・版、テンプレートの移行で隠れた設問（今と同じ）。担当・状態などは欄の単位で落とす（「自分で決めた細部」）。

③ 差分確認（UI変更のモックで合意した形）:

- セクション（プランは項目）ごとにまとめる。検証の並び: 01 → 02 → 03 → 04（競合とパターンの2問）→ 05 → 06〜08（数字の入力と V.08.WORTH）→ 09（前提とリスク）→ 10。プラン: 項目の番号順。
- 設問: 今の差分の枠（Current と Imported の2列、DiffText / DiffTextArea）。F/A/U は AI の物を選んだ状態で出す。
- 新しい行と更新する行: カードで、欄を入力欄で出す（直せる）。
- 費用と数字: 表で、取り込む値は入力欄（直せる）。費用の行で取り込むのは、金額か %・F/A/U・根拠と、新しい行の Name と区分だけ（ほかの欄（Why needed・Can reduce・Notes・一括払い）は「Ignored: {欄}」）。新しい行は Row の列に「NEW」の印と Name の入力欄、その下に区分の Picker を出す。
- 表示条件の決め直し: ③で、表示条件が名指す設問（OCEAN）のチェックを外すか値を直すと、出し分けを決め直す。隠れた設問の変更は②の「隠れている」と同じく、チェックを外した状態にして「This question is hidden」を出し、チェックできなくする。
- プランの表: 表の差分（下の UI変更）。
- Fact を選んだとき（今の 6.7 ③と同じ決まり）: 数える根拠があればそのまま Fact。無ければ、保存済みの値がある項目は M2 を開いてその場で根拠を付け（今と同じく、M2 は保存済みの値を Fact にする）、値が無い項目（新しい行を含む）は「Apply first, then attach evidence」を出す。
- 新しい調査ログのチェックを外すと、それを根拠にしていた項目からその根拠が外れ、ほかに数える根拠が無い Fact は未分類になる。チェックを付け直すと、AI の F/A/U に戻す（利用者がその項目の F/A/U を変えていればそのまま）。
- 字数や範囲の決まりに合わない欄: 今と同じく、直すかチェックを外すまで反映できない。理由は欄の下に出す。
- 下に留めた操作の行: 「Apply {n} changes」。n はチェックがあり内容の変わる項目の数（行の追加を含む）。

④ 反映と結果:

- 全部反映するか、何もしないか（今と同じ。1つのトランザクション）。
- 変更履歴は1つの `batchId` の `ai_import`。作った行は `before` が null の行として残り、H3 で操作全体を戻すと論理削除される。プランの表は小項目（`plan_answer`）の変更なので、H3 は表を取り込みの前に戻す（今の H3 の決まりのまま）。根拠の紐づけも同じ操作に入る。
- 反映したら④の結果の画面を出す（UI変更）。結果の画面は1回だけ出す。後からは変更履歴のその操作（PNL-2）で見る。
- 確認項目（プランは項目の埋まり方）の前と後は、クライアントが③に入ったときと反映の後に読む V1（プランは P2 の 20 の読み込みと、実行管理の初期行のための P9 GET）から作る。X3 の応答には入れない（SDD 5.1「保存の応答では計算結果を返さない」のまま）。
- 「Still needs you」の中身は、クライアントが②・③の状態と反映の後の読み込みから作る。種類と並び（④の UI変更と同じ）:
  1. 根拠の無い Fact（未分類のまま）: 「{n} Facts without evidence」。
  2. F/A/U の無い項目（AI が付けなかった・読めなかった・確信度が無い・値のある Unknown）: 「{n} items without F/A/U」。
  3. 空のまま残った費用の行（検証）: 「{n} cost rows left Empty」。プランは、完成していない項目: 「{n} items not complete」。
  4. ③でチェックを外して反映しなかった変更: 「{n} changes not applied」。
  5. ②で捨てたブロック: 「{n} blocks not imported」。

### 参照の対応（BCDX の検証のテンプレートの `reference`）

| 設問 | 参照する主要指標 |
|---|---|
| V.02.REACHABLE | `reachable_customers_month`・`reachable_units_month`・`break_even_units_month` |
| V.02.SHARE | `break_even_units_month`・`break_even_customers_month`・`reachable_customers_month` |
| V.08.WORTH | `initial_cost_total`・`expected_operating_profit`・`payback_months`・`simple_roi` |

`aiPrompt` の文（検証とプランの指針）は、実装の PR で /draft:feature-implement が案を `data/templates/bcdx/` に書き、ユーザーの合意を取る。

### 検証の画面の追加

- 11・15・18 の設問のカード: `reference`（`metrics`）で決めた主要指標を、問いの下に「Uses: Customers needed 140 / month · Reachable 420 / month」の形で出す（21 の参照の出し方を使う）。値が無ければ「Fill 05–08 first」（17・18 へのリンク）。
- 数字が変わった回答: カードに「Numbers changed after this answer」と「Mark as reviewed」。13 の Next steps に「Review answers after number changes (n)」。
- 18: 数字の入力に「Reachable customers / month」と「Purchases per customer / month」（F/A/U と根拠は他の数字と同じ）。主要指標の損益分岐の行の下に「Reachable sales / month」と「Customers needed / month」の行を足す。

### API変更

- X1（GET）:
  - 応答の `markdown`・`json` を v2 にする（検証とプラン。自己分析は今のまま）。
  - `sections` は検証では 13 のセクションのキー（「自分で決めた細部」）。そのどれでもない値は今と同じ `422 VALIDATION_FAILED`（`details[0].path` は `sections`）。
  - 応答に `itemCount`（範囲の取り込める物の数）を足す。`questionCount`（設問の数）と `allEmpty`（取り込める物がすべて空）は残す。
- X2（GET）:
  - `ImportContext.sections` を、検証では 13 のセクションのキーにする。`importable` は取り込める物を1つ以上持つこと。
  - 設問に `displayCondition` と `reference` を足す。プランの表の小項目は `importable: true` にし、今の行（`rows`）を持たせる。
  - 取り込み先の行を足す: `rows: { kind; id: UUID; shortId: string; sectionKey; current: Record<string, unknown>; classification: Classification | null; evidence: Evidence[]; lockVersion }[]`（kind は下の X3 と同じ）と、`numbers: { field: EconomicsField; shortId; current: number | null; classification; evidence; lockVersion }[]`（行が無い入力は `lockVersion: 0`）。
- X3（POST）: 検証とプランは次の本体にする。自己分析と、`version` の無い本体は今の形（`changes`）のまま受け付ける。

```ts
interface ImportApplyV2 {
  version: 2;
  target: { type: "validation" | "business_plan"; id: UUID };
  answers: {                                         // 設問と、プランの表の小項目
    questionKey: string;
    text?: string | null;                            // 文章・選択
    rows?: Record<string, string | number | null>[]; // プランの表（今の行は位置を保ち、足す行は末尾）
    classification?: ClassificationInput;
    evidence?: EvidenceRef[];                        // 検証の F/A/U を持つ設問だけ
    baseLockVersion: number;
  }[];
  rows: {
    kind: "research_log_entry" | "competitor" | "assumption" | "risk" | "cost_item" | "execution_item";
    id?: UUID; baseLockVersion?: number;             // 既存の行（両方必須）
    newRef?: string;                                  // 新しい行（"NEW_1"。kind の中で一意）
    category?: CostCategory;                          // 新しい cost_item に必須
    executionType?: ExecutionType;                    // 新しい execution_item に必須
    fields: Record<string, unknown>;                  // 書いた欄だけ。欄の名前と値は V6・V8・V10・V13/V14・P9 の入力と同じ
    classification?: ClassificationInput;             // cost_item だけ
    evidence?: EvidenceRef[];                         // cost_item・competitor・assumption だけ
  }[];
  numbers: { field: EconomicsField; value: number | null; classification?: ClassificationInput; evidence?: EvidenceRef[]; baseLockVersion: number }[];  // 行が無い入力は 0
}
type EvidenceRef = { researchLogId: UUID } | { newResearchLog: string } | { url: string; note?: string };
```

  - 3つの配列の合計が1件以上（0件は `422 VALIDATION_FAILED`）。
  - 確かめる順（今の 5.1「同時編集」の順）:
    1. 各変更の値: 欄と値はそれぞれの V・P 系の API と同じスキーマで確かめる。根拠を付けられない対象の `evidence`、`newRef` の重複、引いた `newResearchLog` が本体に無い、新しい行の必須の欄（`category`・`executionType`・Name / title）が無い → `422 VALIDATION_FAILED`（`details[0].path` で名指す。`rows.{i}.evidence` など）。
    2. 版: 設問・行・数字・表のどれかの `baseLockVersion` が古ければ `409 CONFLICT_MULTI`。`error.conflicts` は `{ target: TargetRef; current: ConflictCurrent }[]`（`TargetRef` は 5.1、`current.value` は history-values の対象ごとの形）。v1 の本体には今の形（`questionKey`）で返す。
    3. 保存されている内容: 出し分けは、この本体で、表示条件が名指す設問（検証の OCEAN、プランの小項目の表示条件）への変更を当てた後の値で決める（変更が無ければ保存されている値）。隠れる設問への変更は `422 NOT_IMPORTABLE`。行が無い・削除済み・別の検証やプランの行 → `422 VALIDATION_FAILED`（`details[0].path` は `rows.{i}.id`）。プランの表で保存済みの行より少ない → `422 VALIDATION_FAILED`（`answers.{i}.rows`）。表のセルの検査は P5 と同じ関数（上限を超えたセル・消えた列）。`fact` は数える根拠（既にある有効な根拠と、この本体で足す根拠）が無ければ `422 FACT_REQUIRES_EVIDENCE`。
  - 値の変わった回答・費用の行・数字は、`classification` を送らなければ未分類にする。本文の変わった回答の `numbers_seen_at` を今にする。
  - 応答: `200 { applied: number; added: number; needsClassification: number; batchId: UUID; sections: { key: string; updated: number; added: number }[] }`。
  - 回数の上限は今と同じ（7.2。X1 と X3 を合わせて数える）。
- V1（13 の読み込み）: Next steps の新しい種類 `review_numbers`（`count` と、最初の回答への `link`）。
- V2・V8: 設問（`TemplateQuestion`）に `reference` を足し、応答に参照するキーの主要指標の値（`metrics: Record<string, MetricValue>`）を足す。V15 は `result` から引く。`ValidationAnswer` に `numbersChanged: boolean` と、知らせに使った材料の変更の最も新しい時刻 `numbersChangedAt: DateTime | null` を足す。
- V3（回答の保存）: 本文の内容が変わる保存で `numbers_seen_at` を今にする。「Mark as reviewed」用の本体 `{ numbersSeenThrough: DateTime; lockVersion: number }` を受け付ける。サーバーは今の値と送った時刻の大きい方を入れ、版・`updated_at`・変更履歴を変えない。版が古ければ `409 CONFLICT`（`force` は受けない）。
- V15・V16: `inputs` を9つにし、2つの新しいキーを受け付ける（範囲は 6.0.8 に足す）。
- I3（複製）: 写した回答の `numbers_seen_at` を今にする。
- H2・H3: 回答の本文を戻したら `numbers_seen_at` を今にする。
- テンプレート:
  - ファイルの書式（TemplateFile）・AD10: 検証とプランの `aiPrompt`（長文）と、検証の設問の `reference`（`metrics` だけ）を受け付ける。
  - AD3（版の PATCH）: 検証とプランの `aiPrompt` を受け付ける（今は空でない値を 422 にしている）。
  - AD4: 今のまま `reference` を送らない。
  - AD6: `unknown_metric_key` を検証の `reference` にも当てる。主要指標のキーに4つ（2つの入力と2つの計算した値）を足す。

### UI変更

新しい見た目を決めるのは4つ。FDD の承認の前にモックを描いて合意する。モックの場所: `docs/features/mocks/20261216-0404_ai-round-trip-completes/`。

- 25 ③ 検証（`s25-review`）と ④ 検証（`s25-result`）。
- 25 ③ プラン（`s25-review-plan`）と ④ プラン（`s25-result-plan`）。

4つとも 2026-12-16 に合意した（検証の2つは、レビューの後に行のカードを入力欄にし、文言と数え方を揃えて描き直した物で合意し直した）。

ほかの変更は既存の部品で足りるので描かない: 24（範囲の選択肢が増えるだけ）、11・15・18 の参照の行（21 の参照の出し方を使う）、18 の入力（既存の数字の入力と同じ）、13 の Next steps（既存の行）、27（既存の長文の欄）。

25 ③（検証。`s25-review.png`・`-dark`・`-phone`）:

- 今の 25 ③の枠（設問の差分の2列、DiffText / DiffTextArea、FauButtons、下に留めた操作の行）をそのまま使い、その上にセクションのまとまりを置く。
- 頭の文: 「**{n} changes** in {m} sections, with the F/A/U your AI chose. Change anything you disagree with.」（`{n} changes` は太字）。根拠の無い Fact があれば、その下に琥珀色の菱形と「{n} Facts have no evidence. They will stay Unclassified.」（1件は「1 Fact has no evidence. It will stay Unclassified.」）。
- セクションの見出しの行: 一括のチェック（一部だけ選ばれていれば途中の印）、畳む操作、「{番号} {13 のセクションの名前}」（06〜08 は「06–08 Unit Economics」）、件数（等幅の小さな文字）、右端に内訳。
  - 件数の文: 01・02・10 とプランの項目は「{n} changes」。03 は「{n} new · {n} updated」。04 は「{n} new · {n} updated · {n} patterns」。05 は「{n} rows」。06〜08 は「{n} inputs · {n} answer」。09 は「{n} assumptions · {n} risks」で、すべて新しい行なら「, all new」を足す。0 の部分は出さない。
  - 右端の内訳: F/A/U を持つ物（01・02・04 のパターン・05・06〜08・10）は「{n} Fact · {n} Assumption · {n} Unknown」（AI が付けた状態。根拠の無い Fact は入れない。0 の区分は出さない）と、琥珀色の「{n} needs evidence」（2件以上は「need」）。02 は OCEAN が変わるとき、頭に「OCEAN: {値} · {n} questions shown by it」。03 は「Supports: Local price {n} · Permits {n} · Demand {n}」（0 の部分は出さない）。05 は「{n} left Empty」も出す。09 は出さない。
  - 件数と内訳は、チェックにかかわらず差分のある物を数える。根拠の無い Fact の数だけは、チェックを変えるたびに数え直す（新しい調査ログのチェックを外して根拠を失った物を含む）。
- 最初の開閉: 手を入れる必要がある物（根拠の無い Fact、決まりに合わない欄、F/A/U の無い項目、「Ignored」の欄、表の行が少ない）を持つセクションだけを開き、ほかは畳む（モックは利用者が 03・04・06〜08 を開いた後の状態）。開いたセクションでは、手を入れる必要がある物を先に、残りはテンプレートの順で、カードは2件・表は4行まで出し、残りは「{n} more changes in {番号}」の行に畳む（今の「unchanged」の行と同じ形）。変わらない物は最後に「{n} unchanged items」にまとめる。
- 設問のカード: AI の F/A/U を選んだ状態の FauButtons と、その横に「From your AI」（tertiary）。下に「Evidence」と根拠のタグ。根拠の無い Fact は、未分類の印（FauButtons の左）と選ばれていない FauButtons に、警告のアイコンと琥珀色の文を添える。文は、保存済みの値がある項目では「Your AI marked this Fact, but gave no evidence. Choose Fact to attach evidence, or choose another.」、値が無い項目（新しい行を含む）では「Your AI marked this Fact, but gave no evidence. Choose another, or apply and attach evidence in the question.」。「From your AI」と Evidence の行は出さない。F/A/U の無い項目は、未分類の印と理由（「自分で決めた細部」の F/A/U の境界の文）を琥珀色で出す。
- 根拠のタグ: 調査ログはトピック（この取り込みで作る物は頭に枠付きの等幅の「NEW」の印）、URL は `https://` と `www.` を省き、長ければ途中を「…」にした形（ホストと最後の部分を残す）。タグの幅を超える文は末尾を「…」で切る。URL のメモはタグに出さない。
- 新しい行のカード: 頭の行にチェック・「NEW」の印・行の題（調査ログはトピック、競合は名前、前提とリスクは文）。下に欄を「ラベル・入力欄」の2列で並べる（題にした欄も入力欄で直せる。値の無い欄も入力欄を出す）。Supports check は TagGroup の選択。調査ログは下に「Used as evidence by {n} items」。チェックを外すと、その行を琥珀色の警告のアイコンと「Unchecked. {n} items used it as evidence and will lose it: {番号 · コード, …} go back to Unclassified.」に替える（未分類に戻る物が無ければ「Unchecked. {n} items used it as evidence and will lose it.」、1件は「goes back」）。
- 更新する行のカード: 頭の行にチェック・等幅の「Updated」の文（枠なし）・行の題。下に変わる欄だけを「ラベル・今の値 → 入力欄」で並べる（今の値は消える語に取り消し線。今の値が空なら「→」を出さず入力欄だけ）。根拠は最後の欄「Evidence」。
- 「Ignored: {欄}」は、そのカードの下に tertiary の文で出す。
- 費用と数字の表: 列は「Row」（数字は「Input」）・「Current」・「Imported」・「F/A/U」・「Evidence」。行の名前の下に種類の文（「Startup」「Monthly fixed」「Variable, % of price」）。新しい行は Row の列に「NEW」の印と Name の入力欄、その下に区分の Picker。Current が空なら tertiary の「Empty」。Imported は入力欄。F/A/U は閉じた FauPicker で「Fact · {n} source(s)」「Assumption · {確信度}」「Unknown」、根拠の無い Fact と F/A/U の無い行は琥珀色の枠の「Unclassified」。Evidence はタグで、無ければダッシュ記号、根拠の無い Fact は琥珀色の「Fact without evidence」。06〜08 は表の後に V.08.WORTH の設問のカードを置く。
- 下に留めた操作の行の注記: 「Each change is saved in history as one AI import. You can undo it as a whole.」。
- スマホ: 見出しの件数と内訳は名前の下の行へ。設問のカードはコードの下に問いを折り返し、2列は上下に、「From your AI」は FauButtons の下の行。行のカードの欄は縦に。費用と数字の表は、行ごとにチェックを左に置いた縦の並び（各値の前にラベル）。下に留めた操作の行は注記を出さず、主の操作を幅いっぱいにする。

25 ④（検証。`s25-result.png`・`-dark`・`-phone`）:

- Steps の④は「Applied」（チェックの印）にして、今のステップにする。①〜③は済みの印。スマホは今のステップにだけ名前を出す（今の 25 と同じ）。
- 頭: 「{n} changes applied」（見出しの大きさ）と、その下に「{n} updated · {n} added · {n} still need you」（secondary。`still need you` の n は「Still needs you」の行の数で、0 ならこの部分を出さない）。
- 2列（スマホは1列）。左に「Checks」、右に「Still needs you」・「By section」・History の行。
- Checks: 13 の確認項目と同じ行の形で6つを並べる（リンクにはしない）。行は名前、その下に今の理由の文（13 と同じ文。損益分岐の行は、到達できる数があれば「{損益分岐の販売数} sales / month · {要る顧客数} customers needed, {到達できる顧客数} reachable」）、右端に「前の状態 → 後の状態」（前は tertiary の MoonGlyph と文、後は primary の MoonGlyph と文）。状態が変わらない行は後の状態だけを出す。スマホでは「前 → 後」を理由の文の下の行に置く。
- Still needs you: 「取り込み（25）④」の種類の順に、残った物ごとに1行。左に印（1〜3 は琥珀色の菱形、4・5 は secondary の info のアイコン）、題、その下に対象の文、右端に矢印。
  - 対象の文: 1・2 は対象を「, 」でつないで末尾に「Left Unclassified.」。3 は行の名前を「, 」でつなぐ。4 は対象を「, 」でつなぎ、表は理由を括弧で添える（「22 · Key Risks (fewer rows than now)」）。対象の書き方は、設問は「{セクションの番号} · {コード}」（「01 · PROOF」）、行は「{セクションの番号} · {行の題}」（「05 · Equipment」「03 · Facebook group posts…」）、プランの小項目と表は「{項目の番号} · {項目名}」。5 は最初の行を引用符で囲み、理由と「Discarded on Match.」（例「“Delivery partners” had no ID. Discarded on Match.」）。
  - 矢印の先: 1〜3 は最初の対象を開いてフォーカスする（13 の Next steps と同じ開き方）。4・5 はアプリの中に直す先が無いので、矢印を出さない。
  - 残った物が無ければ、この見出しごと出さない。
- By section: セクションごとに名前・件数（「{n} updated · {n} added」。0 の部分は出さない。等幅の小さな文字）・そのセクションへの矢印。変わらなかったセクションは出さない。
- History の行: 右の列の最後に、History のアイコンと「This import is in History. You can undo it as a whole there.」。
- 下に留めた操作の行は「Back to validation」だけ（スマホは幅いっぱい）。

25 ③（プラン。`s25-review-plan.png`・`-dark`・`-phone`。2026-12-16 に合意）:

- 検証の③と同じ枠で、セクションの代わりに項目（「{番号} {項目名}」）でまとめ、項目の番号順に並べる。最初の開閉の決まりも検証と同じ（手を入れる必要がある物を持つ項目だけを開く。モックは利用者が 11 と 23 を開いた後の状態）。
- 頭の文: 「**{n} changes** in {m} items. Change anything you disagree with.」（F/A/U の文は無い）。行が少ない表があれば、その下に琥珀色の菱形と「{n} table has fewer rows than now. It is left out.」（2件以上は「tables have」「They are」）。
- 項目の見出しの件数: 文章の小項目と表は「{n} changes」、表だけの項目は「{n} table · {n} change」、実行管理は「{n} new · {n} updated」（0 の部分は出さない）。右端の内訳は、行が少ない表があるときだけ琥珀色の「Fewer rows than now」。
- 文章の小項目: 検証の設問と同じ差分の枠（F/A/U の行は無い）。
- 表: 枠の頭の行にチェック・「{番号} · {設問 ID}」・小項目の名前、右端に「{n} updated · {n} new row」。下に表で、左の列に行の番号（新しい行は「NEW」の印）、列は表の列。変わった行のセルは入力欄で、消える語に取り消し線、足す語に下線。変わらない行は入力欄にせず secondary の文字。Name の列は入力欄にせず、今の名前（アプリの中なので伏せない）、新しい行は tertiary の「You add the name after applying」。表の下に tertiary の「Names stay with you: your AI saw them as Founder 1, Founder 2.」（Name の列を持つ表だけ）。
- 行が少ない表: 枠のチェックを外した状態で出し、下に琥珀色の警告のアイコンと「This table has fewer rows than now ({返信の行の数} of {今の行の数}). Rows can't be removed by import.」。チェックを付けられない。
- 実行管理: 検証の行のカードと同じ（入力欄の欄、新しい行は「NEW」、更新は「Updated」）。欄は種類ごとの物（マイルストーンは Title・Goal・Exit condition・Due）。落とした欄は「Ignored: Assignee, Status」。
- スマホ: 表は行ごとに欄を縦に並べ、各値の前に列の名前を出す。ほかは検証の③と同じ。

25 ④（プラン。`s25-result-plan.png`・`-dark`・`-phone`。2026-12-16 に合意）:

- 検証の④と同じ枠で、左の列を「Items」にする。
- Items: 1行目と2行目に「Part A · Business Case」「Part B · Execution Plan」（下に「{n} items」）と、右端に「{前} / {n} → {後} / {n}」（20 の Part の進み具合と同じ数え方）。続けて、状態の変わった項目を番号順に、名前と右端の「{前の MoonGlyph} {記入済み}/{小項目の数} → {後の MoonGlyph} {記入済み}/{小項目の数} answered」（21 と同じ数え方）。状態の変わらない項目は出さない。
- Still needs you: 1つ目が「{n} items not complete」（対象は「{番号} {項目名} · {記入済み}/{小項目の数} answered」を「, 」でつなぐ。実行管理の初期行の中身か期限が埋まっていない項目も入れ、その項目は「{番号} {項目名} · {n} rows to fill」と書く。20 の数え方では記入済みでも完成の条件を満たさないため）。矢印の先は最初の項目の 21。2つ目以降は検証と同じ（反映しなかった変更、取り込まなかったブロック）。
- By item: 検証の By section と同じ形で、項目の番号順。
- 下に留めた操作の行は「Back to plan」だけ。

### データマイグレーション

昇格を2回に分ける（04 4.1 の expand / contract。列挙の値と JSON の中の値を足すときは、読めるようにする昇格と、書き始める昇格を分ける）。PR も2つにし、それぞれ staging → production の順で出す。

- 昇格 A（expand。読めるようにする）:
  - スキーマ差分: `economics_field` の列挙の末尾に `reachable_customers_month` と `purchases_per_customer_month` を足す（pgEnum と `economicsFieldSchema` の両方で末尾。drizzle-kit は `BEFORE` の付かない `ALTER TYPE … ADD VALUE` を作る）。`validation_answers` に `numbers_seen_at timestamptz`（null を許す。既定値なし）を足す。
  - `make db-generate` で作り、`make db-check BASE=origin/main` で足すだけになっていることを確かめる。
  - `make db-migrate` はその昇格のマイグレーションを1つのトランザクションで当てる。PostgreSQL 17 ではトランザクションの中でも `ADD VALUE` は通るが、足した値は同じトランザクションの中では使えない（55P04）。そのため、足した値を同じ昇格のマイグレーションで使わない。
  - 既存データの埋め直しはしない（`numbers_seen_at` が null なら `updated_at` を使う決まりにしたため）。
  - `numbers_seen_at` を書く処理（本文の変わる保存の V3・X3（v1 も）・H2・H3 と、I3）も A に入れる。B から A へ戻した間も時刻が進み、B をもう一度出したときに古い時刻で知らせが余計に出ないようにするため。
  - コード: 新しい値を読む側だけを入れる。`LinkTarget`・変更履歴のラベル・H2・H3 が2つの新しいキーを読める。テンプレートの `aiPrompt`（検証・プラン）と検証の `reference`、新しい主要指標のキーを、読む側（X1・27 の表示・AD6・T1・T2）が受けても壊れない。新しい値を書く側（V15 は7つのまま、V16・X3・AD3・AD10 は新しい値を断る）は今のまま。
- 昇格 B（書き始める）: 2つの入力（V15・V16）と主要指標、X1〜X3 の v2、知らせ（V2・V8 の `numbersChanged`、V1 の `review_numbers`、V3 の「Mark as reviewed」）、テンプレートの受け付け（AD3・AD10）、画面。運営者がテンプレートの新しい版を公開するのは、その環境に B を出した後。
- ロールバック: B から A へは戻せる（A は新しい値を読める）。A より前へ戻すのは、B で書き始めた値が 04 5.1 の contract にあたるので出さない。列挙の値は消せない（PostgreSQL に `ALTER TYPE … DROP VALUE` は無い）。
- 既存データ:
  - 2つの数字の入力: 既存の検証にはこの行が無く、無い行は未入力として読む（他の数字の入力と同じ）。
  - 既存の検証は今のテンプレートの版のままでも、v2 の書き出しと取り込み（行・数字・アプリの指示）が使える。M8 で新しい版に移ると、参照の表示と運営者の指針（`# Prompt`）が出る。

## テスト方針

| テスト種別 | 対象 |
|-----------|------|
| Unit（packages/domain） | v2 の書き出し（検証とプラン。範囲のキー、隠れた設問の条件、欄の決まり、行の ID と12桁・初期行のキーの重複、Name を伏せる、指示の文、Options の効き方）。返信の読み方（Markdown と JSON の v2、v1 の互換、欄、`(empty)`、Evidence、% と金額、表の列と行、知らない欄）。振り分け（短い ID と UUID の対応、`NEW_n`、同じ返信の OCEAN による出し分け、範囲の外）。③の数え方（根拠の数え方、チェックを外したときと付け直したとき、F/A/U の境界）。書き出しをそのまま貼ったときに今の値を読み戻すこと。主要指標の新しい4つ（材料が無いときの理由、回数の小数、顧客数の切り上げ）。主要指標ごとの材料の一覧 |
| Unit（apps/web） | ③のセクション分け・最初の開閉・件数と内訳の文・一括のチェック・F/A/U を選んだ状態・根拠の無い Fact・Fact を選んだときの M2・新しい調査ログのチェックを外したときと付け直したとき・行のカードの欄の編集・字数の検査・「Ignored」・プランの表の差分。④の結果の画面（Checks の前と後、Still needs you の種類と順、By section、プランの Items）。設問の横の参照・「数字が変わった」・「Mark as reviewed」。18 の新しい入力と2組の数。13 の Next steps の新しい項目と 06〜08 の入力の数（9つ） |
| Integration（apps/api） | X3 v2: 1つのトランザクション、行の追加と更新、プランの表（行の追加と、行が少ないときの 422、P5 と同じセルの検査）、実行管理、根拠（足すだけ、既にある物は数えない、5種類だけ、`FACT_REQUIRES_EVIDENCE` の数え方）、値が変わったときの未分類、OCEAN が空の検証に OCEAN と RED_1〜4 を1回で取り込めること・OCEAN を送らないと `NOT_IMPORTABLE`、`CONFLICT_MULTI` の `target`、422 の名指し、権限（SDD 7.1 の表駆動テストに足す）、変更履歴の `batchId`、H3 で作った行が論理削除されプランの表が戻ること。X1・X2 v2（範囲のキー、`EMPTY_SCOPE`、`itemCount`）。V15・V16 の新しいキー。V3 の `numbers_seen_at` と「Mark as reviewed」（版・履歴を変えない、409）。`numbersChanged`（材料の変更、F/A/U だけの変更、同じ取り込み、複製、H3、null の回答）。V1 の `review_numbers`。テンプレートのファイルと AD3 の `aiPrompt`（検証とプラン）・検証の `reference`・AD6。マイグレーション（列挙の順、列が null を許すこと） |
| E2E | 検証: 書き出し → 用意した返信（AI の代わり）を貼る → ③ → 反映 → ④ → 13 が「背景と目的」の完成の条件を満たす。根拠の無い Fact を含めた返信では、Unclassified がその件数と同じで、ほかの条件は満たす。プラン: 同じ流れで 20 が完成の条件を満たす。数字を変える → 回答に知らせ → 「Mark as reviewed」で消える。自己分析の往復が今のまま動く |

## ロールアウト計画

1. Step 44（production に公開する）を閉じてから実装する（/draft:feature-implement）。PR は2つ（昇格 A と B。「データマイグレーション」）。どちらも CI を通して squash マージする。
2. 昇格 A を staging → production に出す（`make promote`。両方が main に入っているときは、04 4.2 のとおり `SHA=<A のコミット>` を付ける）。
3. 昇格 B を staging に出す。
4. staging でテンプレートを公開する（運営者）:
   1. その環境の最新の公開版に、27 で入れた直しがあれば、先に `data/templates/bcdx/` に写して PR で入れる（ファイルの取り込みは前の版から何も写さないので、写さないと消える）。
   2. 下書きが無いことを確かめる（あれば `409 DRAFT_EXISTS` になる）。
   3. `data/templates/bcdx/` のファイルを取り込み（AD10）、AD6 の validate を通してから、検証 → プランの順で公開する。
5. 合否は手元で決める（2026-12-20 のユーザーの指示「実装後の staging などの検証に時間をかけすぎ」で改めた）。手元の E2E で、アプリが書き出したファイルに返信を書いて取り込み、検証が「背景と目的」の完成の条件を満たす（Unclassified は根拠の無い Fact の件数までは残ってよく、ほかの条件は満たす）ことと、プランも同じく完成することを確かめる。返信は2通り用意する: テストに固定した返信と、実装したエージェントが外部の AI の役になり、書き出したファイルだけを読んで書いた返信。満たさなければ、指示の文（コード）か指針（`aiPrompt`）を直してやり直す。staging と production のデプロイの後は、読むだけの確認（版・DB・デプロイの記録・エラー）だけを行う（この変更はログイン・メール・インフラに触れないため）。本物の外部の AI（Claude と ChatGPT）での確認は、production に出た後にユーザーが普段の使い方で行い、昇格の条件にしない。
6. 昇格 B を production に出す（GitHub の環境 `production` の承認）。運営者が production でも手順4のとおりテンプレートを公開する。
7. 既存の「Healthy Food x Space」: もう一度書き出して取り込めば、今のテンプレートの版のままでも行と数字が埋まる。M8 で新しい版に移ると、参照と運営者の指針も出る。③は AI の回答の変更を選んだ状態で出すので、今の回答を残したい設問はチェックを外す。

## 実装の進捗

- 昇格 A（expand）: 実装済み（ブランチ `feature/ai-round-trip-expand`）。列挙の2つの値と `numbers_seen_at` の列、その書き込み（V3・X3・H2・H3・I3）、読む側が新しい値と、B が計算する主要指標のキー（読むと Empty）を受けても壊れないこと。
- 昇格 B: 実装済み（同じブランチ。A のコミットの後に B のコミットを積む）。合否はロールアウト計画の手順5のとおり手元の E2E で確かめた（`e2e/ai.spec.ts`。検証とプランがそれぞれ1通の返信で完成すること、根拠の無い Fact を含む返信、数字の知らせと「Mark as reviewed」）。

## 実装で決めたこと

実装のエージェントが外部の AI の役になり、アプリが書き出したファイルだけを読んで返信を書いた（`e2e/replies/validation-ai.md`・`e2e/replies/plan-ai.md`。E2E がそのまま使う）。そこで見つかった書き出しの不足を、次のとおり埋めた。

- 書き出しの「How to reply」の後に「## Fields of each row」を置き、範囲が持つ行の種類ごとに欄の名前・書き方・選べる値を並べる（検証の調査ログはどの範囲でも、プランは範囲の項目が見せる実行管理の種類ごと）。行がまだ無い種類は Current state に欄が出ないため、AI が競合の Typical Price などを書けなかった。選べる値は引用符で囲む（「Google Maps / Reviews」のように値の名前に「/」を含む物があり、区切りと読み違えた）。
- プランの「What complete means」に、実行管理の一覧（マイルストーン・ローンチ・KPI・Open question・Next action）がそれぞれ1件以上あることを足した。20 は行の無い実行管理の小項目を未記入と数えるため。
- プランの返信の例の表は Name の列を書かない形にした（指示の「Name の列は書かない」と例が食い違っていた。Name の列は書いても取り込まない）。
- 選べる値と欄の名前は、ハイフンと各種のダッシュ（U+2010〜U+2015、マイナス記号 U+2212）を同じ文字として読む（ハイフンで書いた「T-30」「Days 31-90」を、アプリの名前のマイナス記号と en dash の値として読む）。
- 「Unknown can't have a value」は、「F/A/U の読み方の境界」のとおり数字と費用の行だけに出す。文章の回答は Unknown のまま何が分からないかを残せる（6.0.3）。

画面と読み方の細部:

- ② は、振り分けた行・数字・新しい行のブロックも、設問と同じく「[ID] 題」で名前を出す（行は今の題、新しい行は返信の題の欄、数字は 18 の名前）。
- ①の「Continue without IDs」を v2 にも置く（今の 25 と同じ）。
- ③の入力欄は、AI が書いた金額をアプリの書き方に直して出す（「₱24,000」「15%」）。「(empty)」は空の入力欄にする。読めない値は書いたままにして理由を出す。
- ③の行のカードの入力欄は欄の種類に合わせる: 選択は Picker、複数の選択（Supports check）は選べる TagGroup、日付は DatePicker、長文は TextArea、ほかは TextField。新しい行は題にする欄（Topic・Name・Assumption・Risk・Title）を先頭に置く。
- 数字の名前は行と同じく「06–08 · Price」とする（④の対象の文と ③のチェックの名前）。
- ④は、反映を押したときの③の状態から作る。反映の後に X2 を読み直すと変更が保存済みになり、③をもう一度作ると何も変わらないと読んでしまうため。
- ④の損益分岐の行の「{n} sales / month · {n} customers needed, {n} reachable」は、反映の後の V12 の値からクライアントが 18 と同じ計算で出す（V1 の主要指標には、この3つが無い）。
- ④の「Still needs you」の3つ目（検証の「cost rows left Empty」、プランの「items not complete」）は、③が持った X2 と反映した変更から数える（1つのトランザクションなので、反映の後の状態と同じ）。プランの記入済みの数は反映の後の P2 の値を使う。
- 11・15・18 の設問のカードは、静かな状態でも抜粋の下に琥珀色の「Numbers changed after this answer」を出す。開いた状態では「Uses: …」の行の下に知らせと「Mark as reviewed」を出す。
- 25 を離れた後に反映が終わったときと失敗したときは、v1 と同じくトーストと 6.0.6 の失敗の扱いにする。
- X2 の `rows` は、FDD の一列の配列ではなく、種類ごとの配列（`researchLog`・`competitors`・`assumptions`・`risks`・`costItems`・`executionItems`）で返す。各行は 14〜17・22 の行の形に `shortId` を足した物で、クライアントがそのまま欄を読める。

独立レビューの指摘を直すときに決めたこと:

- 文章の回答の中の Markdown の表は、回答の文として残す。表の設問だけが表を行として読む。欄の行のすぐ後に表があれば、そこから回答とする。
- 根拠の URL のメモは、括弧の前に空白がある物だけをメモとして読む（URL 自身の括弧「Bacolod_(city)」を切らない）。メモが M2 の短文の上限（200文字）を超えるときは、199文字に「…」を付けて縮める。URL は根拠として付ける（断ると Fact が根拠を失うため）。X3 もメモを短文の上限で検査する。
- 根拠の調査ログの ID は、書き出しと同じく8桁以上の16進だけを読む（短い ID がたまたま1件に当たって、別の観察を根拠にしないため）。同じ根拠が返信に2回あれば1回だけ付ける（③とX3の両方）。
- 費用の行の Fact の根拠の数え方を、回答・数字と同じ（付いている有効な根拠と、この取り込みで足す根拠）にした。
- 割合で入れた変動費の行の金額を返信で空にしたら、`percent` を空にして送る（`amount` を空にしても、割合の行は変わらなかった）。
- ④の「items not complete」の行の数は、実行管理のテンプレートの初期行（`fromPreset`）だけを数える。完成の条件が初期行で決まるため。
- 「Mark as reviewed」で送った時刻が今より後なら、今の時刻にする（先の時刻で、まだ起きていない変更の知らせを消さないため）。
- 数字の最初の保存は、値が無かった状態と比べる。値を入れずに Unknown だけを付けた保存は「数字が変わった」に数えない。費用の行の追加・削除・戻しは、今までどおり数える。
- テンプレートの移行で隠れた設問は、X2 が `displayCondition` を null で返し、25 は ② で隠れたままにする（返信の OCEAN の回答で出し分けを決め直さない）。X3 v2 は、保存済みの回答がある移行で隠れた設問への変更を、版を確かめた後に `422 NOT_IMPORTABLE` で断る（v1 と同じ）。
- 返信の実行管理の欄は、書き出しの名前（Title・Due）のほかに、22 が種類ごとに出す名前（Milestone・Deadline・Target Date など）でも読む。
- ② の重なったブロックに「Use this one」を置く（v1 と同じ。同じ行き先のほかのブロックを Discard にする）。
- X3 v2 で実行管理の種類に無い欄を断るときの場所は `rows.{i}.fields.{欄}` にする（P9 の検査をそのまま呼ぶと欄の名前だけになっていた）。
- 既存の費用の行の Name は取り込まない（FDD の「新しい行の Name と区分だけ」）。返信が今と同じ名前を写しただけなら何も出さず、違う名前なら「Ignored: Name」を出す。
- テンプレートの移行で隠れた設問は、②で設問を選ぶ一覧に出さず、③でも隠れたままにする（②と③が同じ判定 `isShownAfterImport` を使う）。X2 と X3 は、表の行だけを持つ回答も保存済みの回答として扱う。
- BCDX の検証とプランの `aiPrompt` は、プロンプトの書き方の指針（Anthropic と OpenAI の公開の指針: 前提と目的を先に書く、何をするかを理由と一緒に書く、具体的に書く、分からない前提は聞かせる）に沿って書いた（2026-12-20 のユーザーの指示）。アプリの指示（返す形・F/A/U・計算式）と重ねない。書き出しのブロックと読み違えないよう、見出しではなく「Who you are helping:」のような文の頭のラベルで分ける。
- 18 の数字と 17 の費用の行の変更履歴は、主要指標を参照する設問の回答がその間に数字を見たら、10分以内でもまとめない（2026-12-20 のユーザーの決定。ADR-020）。まとめると、F/A/U だけの変更で「Numbers changed after this answer」が出たり、値を戻したときに出なかったりしたため。ほかの案は、値の変わった時刻の列を足す（マイグレーションと書き込みの経路すべてに手が入る）、数字と費用の行はまとめない（自動保存のたびに履歴が増える）だった。

ui-web に足した物（design-spec 4.5）: `ImportWarning`（警告のアイコンと琥珀色の文）、`ImportSummaryParts`（セクションの見出しの内訳を分けて並べる）、`ImportCard` の `code`（「01 · PROOF」）と `end`（表の「1 updated · 1 new row」）、`ImportTable` の `layout`（`values`: 費用と数字の表の固定の列、`rows`: プランの表をカードの幅に収める）、`ImportResultRow` の `href`（行全体のリンクと矢印）と `isEndNumeric`、`TagGroup` の選択（`selectionMode="multiple"`）、`Steps` の `isFinished`（④の「Applied」のチェックの印）、`FauPicker` の `layout="popover"`（シートの無い ③の表ではスマホでも閉じた形）、`QuestionCard` の `notice`。
