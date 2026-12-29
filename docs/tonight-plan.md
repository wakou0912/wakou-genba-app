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
  - db/main に古い日報（rows）と月目標が残っていても、新しい版は使わない（読まない・書かない）ので、そのままで正しく動く。
  - 練習用データで動かす `npm run dev:emu`（本番にはつながない）。
- ルール
  - `firestore.rules`（新しいもの）
  - `storage.rules`（今のまま）
  - `firestore.payroll.rules`（本人だけ）
- スクリプト
  - `scripts/migrate-reports/migrate.mjs`（backup / plan / apply / verify / crew / gate / cleanup / to-main / restore-main）
  - `scripts/compare-rules.mjs`

## 今夜やらないこと
- **控えの比較（compare-rules）**：控えは取ってあるので飛ばす。
- **cleanup（db/main から古い日報と月目標を消す）**：新しい版を数日問題なく使えたら、別の日に「後日やること」の手順でやる。

> ⚠ cleanup までの間、db/main には移しかえ前の日報（全員分・請求金額入り）と全員の月目標が残っています。新しい版の画面には出しませんが、db/main は作業員も読めるので、詳しい人が調べれば見えます。作業員から見えないように分けた効果が出るのは、cleanup の後です。

## 手順（今夜）

| # | どこで | やること | うまくいったかの見方 |
|---|---|---|---|
| 1 | りょう | 作業員に「今夜◯時〜◯時はアプリを使わないで」と連絡する | — |
| 2 | — | 今の本番ルール3つの控え（①wakou-genba の Firestore、②wakou-genba の Storage、③kabusikigaisya-wakou の Firestore）が手元にあるか確かめる。**戻すときはこれを貼り戻す** | 3つある（取ってあるので済み） |
| 3 | FB | wakou-genba → プロジェクトの設定 → サービスアカウント → 「新しい秘密鍵を生成」。ダウンロードした JSON はリポジトリの外（ダウンロードフォルダ）に置く | 鍵の JSON がある |
| 4 | CC | `cd scripts/migrate-reports` → `export GOOGLE_APPLICATION_CREDENTIALS=<鍵のパス>` → `node migrate.mjs backup` → `node migrate.mjs members`（読むだけ。ログインできる人が新しいルールでも通る形か確かめる） | 「本番 Firestore（wakou-genba）」と出る。サイズと日報の件数が出る（12/28 の時点で約848KB・1,390件）。members は「全員、新しいルールでログイン・端末チェックが通る形です」（NG が出たら、ルールを出す前にログイン管理タブで直す） |
| 5 | CC | `node migrate.mjs gate 2 --yes`（古いアプリを止める。止めている間は誰も日報を書けない） | アプリを開くと「アプリが古くなっています」と出る |
| 6 | CC | もう一度 `node migrate.mjs backup`（止めた後の最終の状態を保存） | backups/ にファイルが増える |
| 7 | CC | `node migrate.mjs plan` | 「問題なし」。同じ id の3件は「-2」を付けて移す、目印 約1,382件・請求金額 約1,159件・月目標 4人分、と出る |
| 8 | CC | `node migrate.mjs apply --yes`（日報・同じ現場の目印・請求金額・月目標を書く。db/main は変えない） | 「完了」。途中で止まったら 9 には進まない |
| 9 | CC | `node migrate.mjs verify` | 全部の月と、目印・請求金額・月目標が OK、「全部一致しました」 |
| 10 | FB | wakou-genba → Firestore → ルールに `firestore.rules` の中身を貼って「公開」。**アプリを出す前に入れる**（今の本番ルールには reports/ がないので、新しい版は日報を読めない） | 公開できる（文法のエラーが出ない） |
| 11 | FB | wakou-genba → Storage → ルールを見る。`storage.rules` と違えば貼って公開（同じなら何もしない） | — |
| 12 | CC | りょうさんの OK をもらってから、`reports-split` を main に入れて push する。GitHub Actions のデプロイを待つ（2〜3分） | Actions が成功。本番に新しい版が出る |
| 13 | アプリ | アドレスの最後に `?v=1` を付けて開き直す。管理者で、今月と昔の月（例：6月）の件数・金額が前と同じか見る。そのあと管理者と作業員で確かめる：①日報を開く・直す・保存、②出退勤の打刻、③経費精算、④情報共有の写真、⑤見積・請求（管理者）、⑥作業員で8日前の出退勤を直そうとして止まる、⑦作業員でロック中の日報が「🔒 請求済み」になり直せない、⑧作業員の一覧にほかの人の日報が出ない、⑨作業員の「📡 同じ現場に反映」で「◯件に反映しました」、⑩管理者の請求金額の合計が前と同じ・月目標タブに全員分、⑪作業員には自分の月目標だけ、⑫管理者で設定（営業編集など）を変えて保存できる、⑬作業員が登録済みの端末でログインできる（端末管理タブに今までの登録が全部残っている） | 全部動く。赤い帯（保存できませんでした）が出ない |
| 14 | FB | kabusikigaisya-wakou → Authentication → ユーザーで、wakou0912@gmail.com の UID が `PHnAJhmqP0eyzRWmPj8FdznAc8x2`（10文字目は数字の0）か確かめる | 同じ |
| 15 | アプリ | 給与明細タブで、給与アプリと同じアカウントでログインして開けるか確かめる | 従業員と明細が出る |
| 16 | FB | kabusikigaisya-wakou → Firestore → ルールに `firestore.payroll.rules` の中身を貼って公開（「誰でも読み書きOK」の特例がなくなる） | 公開できる |
| 17 | アプリ | 給与明細タブと、給与明細アプリ（Netlify）を開き直す | 両方とも今まで通り見られる |
| 18 | FB | Google Cloud コンソール → IAM と管理 → サービスアカウント → firebase-adminsdk → 鍵 → 3 で作った鍵を削除する。ダウンロードフォルダの鍵ファイルも消す（後日の cleanup のときにまた作る） | 鍵の一覧から消えている |
| 19 | りょう | 作業員に「アプリを開き直してね（更新ボタンが出たら押す）」と連絡する | — |

## 後日やること（新しい版を数日問題なく使えたら）

| # | どこで | やること | うまくいったかの見方 |
|---|---|---|---|
| A | FB | 3 と同じように鍵を作る | — |
| B | CC | `node migrate.mjs backup` | 保存できる |
| C | CC | `node migrate.mjs cleanup --later`（まだ消さない。件数を見るだけ） | 「db/main の古い日報 / reports の日報」の件数と、「reports にないもの」の件数が出る（新しい版で消した日報の数くらいなら正しい） |
| D | CC | `node migrate.mjs cleanup --later --yes`（消す前の db/main を backups/ に保存してから、db/main の rows と workerTargets を消す） | 「残りのサイズ: 約 34 KB」くらい |
| E | アプリ | 管理者と作業員で開いて、日報・月目標・設定が今まで通りか見る | — |
| F | FB | A の鍵を削除する | — |

※ 「cleanup --later」は一致を見ません（新しい版で日報を足したり直したりしているため）。代わりに、reports/・reportMoney/・workerTargets/ に中身があるか、reports にない日報が1割を超えていないかを確かめてから消します。

## 失敗したときの戻し方

> 打刻の位置を分けた版（APP_VERSION 3。docs/geo-split-plan.md）を本番に出した後は、下の「gate 3」「APP_VERSION を 3」は使えません（新しい版が止まらない）。今の番号より1つ大きい数に読みかえてください。

今夜は db/main を消さないので、移しかえ前の日報は db/main にそのまま残っています。

| どこで失敗したか | 戻し方 |
|---|---|
| 4〜9（ルールもアプリもまだ前のもの） | `node migrate.mjs gate 1 --yes` で、前の版のアプリをまた使えるようにする。これだけで元どおり（db/main は変えていない）。`reports/` などに書いた分は前の版では使わないので、残しておいて害はない。やり直すときは、Firebase コンソールで `reports`・`reportCrew`・`reportMoney`・`workerTargets` コレクションを消してから 8 から。 |
| 10〜11（新しいルールを出した。アプリはまだ前の版） | FB で Firestore・Storage のルールに **2 の控え** を貼って公開する。そのあと `node migrate.mjs gate 1 --yes`。 |
| 12〜13 と、その後の数日（新しい版のアプリを出した後におかしい）。cleanup の後でも同じ | ① `node migrate.mjs gate 3 --yes` で全員の書き込みを止める。② `node migrate.mjs to-main` で件数を見てから `node migrate.mjs to-main --yes`（今の reports/ と請求金額・月目標を、前の版の形で db/main に書き戻す。新しい版で入力した日報もそのまま戻る。先に今の db/main を backups/ に保存する）。③ FB で Firestore ルールを **2① の控え** に戻す。④ CC で main を前の版に戻す（`git revert` で戻すコミットを作る）。そのとき `src/UpdateGate.jsx` の APP_VERSION を **3** にして、りょうさんの OK をもらってから push する。⑤ デプロイが終わったら、みんなに開き直してもらう（requiredVersion 3 なので、APP_VERSION 3 の前の版だけが動く）。 |
| 16〜17（給与のルール） | FB で kabusikigaisya-wakou の Firestore ルールに **2③ の控え** を貼って公開する。 |
| 作業員が「同じ現場に反映」で「読めませんでした」になる | `node migrate.mjs crew` で目印の数を比べる。違っていたら `node migrate.mjs crew --yes` で reports/ から作り直す（日報そのものは変えない）。 |
| 全部だめなとき | `node migrate.mjs restore-main backups/<6のファイル> --yes` で、止めた時点の日報を db/main に書き戻せる（その後に入力された分は消える）。アプリの「データ管理 → バックアップから復元」で `genba_backup_2026-12-28.json` を読み込むこともできる。Firestore の Point-in-time recovery が有効なら、REST の `readTime` で直前のデータも読める（CLAUDE.md 参照）。 |

## 練習用データで見る（本番にはつながない）
- エミュレーター（Firestore 8181・Auth 9099・Storage 9199、プロジェクト demo-wakou）を動かしてから `npm run dev:emu` → http://localhost:5180/wakou-genba-app/
- `npm run dev:emu` のときは、アプリは demo-wakou（エミュレーター）にだけつなぐ。給与明細タブも空っぽの demo-payroll（エミュレーター）につなぐ。本番のビルドにはこの設定は入らない。

## 参考
- エミュレーター（このPCの中だけ）で、12/28 のバックアップを使って 4〜9 を本番と同じ順に試した。1,390件・目印1,382件・請求金額1,159件・月目標4人分が全部一致した。
- cleanup をしないまま（db/main に古い日報が残ったまま）新しい版を動かし、管理者の件数・金額（12月 188件・予定¥2,526,176・請求¥2,502,190）、設定の保存、作業員の表示・ロックを確かめた。
- `to-main` で戻すと、1,390件が中身も並びもバックアップと同じになった。`cleanup --later` は、新しい版で日報を足した・消した後でも消せる。一致を見る `cleanup` は止まる。
- 新しいルールは、エミュレーターで 119 通り（C案の22通り、請求金額・月目標の16通り、db/main に古い日報が残っているときの6通りを含む）試して全部想定どおりだった。
- ログイン（members・gate）と端末の登録（attendance_devices）は、移しかえでもルールの反映でも書きかえたり消したりしない。新しいルールでの端末チェック（登録済み・1台目の登録・4台目は止まる・追加の依頼→管理者の承認・次の1台を許可・管理者端末）は練習用データの画面で全部確かめた。
- 前の版のキャッシュ（全員分の日報）は、新しい版が設定を読めた時点で、その端末から消す。
