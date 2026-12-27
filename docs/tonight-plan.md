# 今夜の手順：日報の月分け・日報ロック・ルール固め

**本番に効く操作が入っています。上から順に、1つずつ確かめながら進めます。**
「どこで」の欄の意味は次のとおりです。
- **CC**：Claude Code（このPC）
- **FB**：Firebase コンソール（ブラウザ）
- **アプリ**：本番のアプリ（ブラウザ）
- **りょう**：りょうさんがやること

準備したもの（ブランチ `reports-split`。まだ main には入れていない）は次のとおりです。

- アプリ
  - 日報を `reports/{yyyy-mm}/rows/{id}` に1件ずつ保存する。開いたときに読むのは今月と先月だけ。作業員は自分の日報だけ読む。
  - 日報ロック（請求書になった日報は、作業員は直せない）。
  - 作業員に見せない項目を分ける：請求金額は `reportMoney/{日報id}`（管理者だけ）、月目標は `workerTargets/{名前}`（作業員は自分の分だけ）。
  - 同じ現場に反映（C案）：作業員は、自分の日報がある日・同じ現場のほかの人の日報だけ読めて、点検の数などだけ書ける。目印 `reportCrew/{yyyy-mm}/marks/{日付__現場__名前}` を使う。
  - `APP_VERSION = 2`。
- ルール
  - `firestore.rules`（新しいもの）
  - `storage.rules`（今のまま）
  - `firestore.payroll.rules`（本人だけ）
- スクリプト
  - `scripts/migrate-reports/migrate.mjs`（backup / plan / apply / verify / crew / gate / cleanup / restore-main）
  - `scripts/compare-rules.mjs`

## 手順

| # | どこで | やること | うまくいったかの見方 |
|---|---|---|---|
| 1 | りょう | 作業員に「今夜◯時〜◯時はアプリを使わないで」と連絡する | — |
| 2 | FB | 今の本番ルールを3つコピーして、メモ帳で保存する。①wakou-genba の Firestore ルール、②wakou-genba の Storage ルール、③kabusikigaisya-wakou の Firestore ルール。**戻すときはこれを貼り戻す** | 3つのファイルができている |
| 3 | CC | `node scripts/compare-rules.mjs <①のファイル>` で、docs/ の控えと同じか確かめる（②③も同じように） | 「同じ」か、違う行が出る |
| 4 | FB | wakou-genba → プロジェクトの設定 → サービスアカウント → 「新しい秘密鍵を生成」。ダウンロードした JSON はリポジトリの外（ダウンロードフォルダ）に置く | 鍵の JSON がある |
| 5 | CC | `cd scripts/migrate-reports` → `export GOOGLE_APPLICATION_CREDENTIALS=<鍵のパス>` → `node migrate.mjs backup` | 「本番 Firestore（wakou-genba）」と出る。サイズと日報の件数が出る（12/28 の時点で約848KB・1,390件） |
| 6 | CC | `node migrate.mjs gate 2 --yes`（古いアプリを止める。止めている間は誰も日報を書けない） | アプリを開くと「アプリが古くなっています」と出る |
| 7 | CC | もう一度 `node migrate.mjs backup`（止めた後の最終の状態を保存） | backups/ にファイルが2つ増える |
| 8 | CC | `node migrate.mjs plan` | 「問題なし」。同じ id の3件は「-2」を付けて移す、同じ現場の目印は約1,382件、請求金額は約1,159件、月目標は4人分、と出る |
| 9 | CC | `node migrate.mjs apply --yes`（日報・同じ現場の目印・請求金額・月目標を書く） | 「完了」。途中で止まったら 10 には進まない |
| 10 | CC | `node migrate.mjs verify` | 全部の月と、目印・請求金額・月目標が OK、「全部一致しました」 |
| 11 | CC | `node migrate.mjs cleanup --yes`（db/main から日報と月目標を消す。もう一度全部比べて、一致したときだけ消す。消す前の db/main は backups/ に保存される） | 「残りのサイズ: 約 34 KB」くらい |
| 12 | FB | wakou-genba → Firestore → ルールに `firestore.rules` の中身を貼って「公開」。**アプリを出す前に入れる**（今の本番ルールには reports/ がないので、新しい版は日報を読めない） | 公開できる（文法のエラーが出ない） |
| 13 | FB | wakou-genba → Storage → ルールを見る。`storage.rules` と違えば貼って公開（同じなら何もしない） | — |
| 14 | CC | りょうさんの OK をもらってから、`reports-split` を main に入れて push する。GitHub Actions のデプロイを待つ（2〜3分） | Actions が成功。本番に新しい版が出る |
| 15 | アプリ | アドレスの最後に `?v=1` を付けて開き直す。管理者で、今月と昔の月（例：6月）の件数・金額が前と同じか見る。そのあと管理者と作業員（「作業員として」でも可）で確かめる：①日報を開く・直す・保存、②出退勤の打刻、③経費精算、④情報共有の写真、⑤見積・請求（管理者）、⑥作業員で8日前の出退勤を直そうとして止まる、⑦作業員でロック中の日報に🔒が付き、直せない、⑧作業員の一覧にはほかの人の日報が出ない、⑩管理者の画面で請求金額の合計が前と同じ・月目標タブに全員分が出る、⑪作業員の画面に自分の月目標だけが出る、⑨作業員がほかの人と同じ日・同じ現場の自分の日報を開き、点検 →「📡 同じ現場に反映」で「◯件に反映しました」と出る（請求書の日報には反映しない） | 全部動く。赤い帯（保存できませんでした）が出ない |
| 16 | FB | kabusikigaisya-wakou → Authentication → ユーザーで、wakou0912@gmail.com の UID が `PHnAJhmqP0eyzRWmPj8FdznAc8x2`（10文字目は数字の0）か確かめる | 同じ |
| 17 | アプリ | 給与明細タブで、給与アプリと同じアカウントでログインして開けるか確かめる | 従業員と明細が出る |
| 18 | FB | kabusikigaisya-wakou → Firestore → ルールに `firestore.payroll.rules` の中身を貼って公開（「誰でも読み書きOK」の特例がなくなる） | 公開できる |
| 19 | アプリ | 給与明細タブと、給与明細アプリ（Netlify）を開き直す | 両方とも今まで通り見られる |
| 20 | FB | Google Cloud コンソール → IAM と管理 → サービスアカウント → firebase-adminsdk → 鍵 → 4 で作った鍵を削除する。ダウンロードフォルダの鍵ファイルも消す | 鍵の一覧から消えている |
| 21 | りょう | 作業員に「アプリを開き直してね（更新ボタンが出たら押す）」と連絡する | — |

## 失敗したときの戻し方

どこまで進んだかで戻し方が変わります。

**戻すときに気をつけること**
- 新しい版（APP_VERSION 2）を出した後に入力された日報は、`reports/` にしか入っていません。戻す前に、`node migrate.mjs verify --file backups/<7のファイル>` で、どの日報が違うかを見ておきます。
- 前の版のアプリに戻すときは、ルールも前のもの（2の控え）に戻します。新しいルールは「db/main に rows を書く」ことを止めるので、前の版のアプリは保存できません。

| どこで失敗したか | 戻し方 |
|---|---|
| 5〜10（まだ何も消していない） | `node migrate.mjs gate 1 --yes` で、前の版のアプリをまた使えるようにする。`reports/` に書いた分は前の版では使わないので、残しておいて害はない（やり直すときは Firebase コンソールで `reports`・`reportCrew`・`reportMoney`・`workerTargets` コレクションを消してから 9 から）。 |
| 11（db/main から日報を消した。ルールとアプリはまだ前のもの） | `node migrate.mjs restore-main backups/db-main_before-cleanup_<日時>.json --yes` で日報（請求金額入り）と月目標を db/main に書き戻してから、`node migrate.mjs gate 1 --yes`。 |
| 12〜13（新しいルールを出した。アプリはまだ前の版） | FB で Firestore・Storage のルールに **2 の控え** を貼って公開する。そのあと上の 11 の戻し方（restore-main → gate 1）。 |
| 14〜15（新しい版のアプリを出した後におかしい） | ① CC で main を前の版に戻す（`git revert` で戻すコミットを作る）。そのとき `src/UpdateGate.jsx` の APP_VERSION を **3** にして push する。② FB でルールを 2 の控えに戻す。③ `restore-main` で日報を db/main に書き戻す。④ デプロイが終わったら `node migrate.mjs gate 3 --yes`（新しい版で開きっぱなしの画面を止める）。⑤ 新しい版で入力された日報があれば、手で前の版に入れ直す（`verify --file` で違いを見る）。 |
| 18〜19（給与のルール） | FB で kabusikigaisya-wakou の Firestore ルールに **2③ の控え** を貼って公開する。 |
| 作業員が「同じ現場に反映」で「読めませんでした」になる | `node migrate.mjs crew` で目印の数を比べる。違っていたら `node migrate.mjs crew --yes` で reports/ から作り直す（日報そのものは変えない）。 |
| 全部だめなとき | アプリの「データ管理 → バックアップから復元」で `genba_backup_2026-12-28.json` を読み込む。新しい版では、日報を `reports/` に書き直し、バックアップにない日報は消す（件数を確認してから実行）。Firestore の Point-in-time recovery が有効なら、REST の `readTime` で直前のデータも読める（CLAUDE.md 参照）。 |

## 参考
- エミュレーター（このPCの中だけ）で、12/28 のバックアップを使って 5〜13 を本番と同じ順に試した。1,390件が全部一致し、cleanup 後の db/main は約34KB になった。
- 新しいルールは、エミュレーターで 113 通り（C案の22通り、請求金額・月目標の16通りを含む）（作業員・管理者・ログインしていない人、ロック、7日、db/main、Storage、給与）を試して全部想定どおりだった。作業員の「同じ現場に反映」も画面で試し、ほかの人の日報では点検の項目だけが変わることを確かめた。
- 前の版のキャッシュ（全員分の日報）は、新しい版が設定を読めた時点で、その端末から消す。
