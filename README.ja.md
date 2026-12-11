# encrypt-notes-ja-demo

[English](README.md) | 日本語

**面談メモのような「見られたくない文章」を、データベースを見られても読めない形で保存する**ための、Supabaseでの学習用サンプルです（架空の塾：講師2人、事務局1人、生徒3人）。

- **そのまま保存**（`sql/lab/01-plain.sql`）：RLSで講師は分けられますが、ダッシュボードやSQLエディタ（`postgres` の役割）からは全部読めます。「保存時の暗号化」はここを変えません。
- **DBの中で暗号化**（`sql/lab/02-db-side.sql`）：pgcrypto＋Vaultの鍵。表は暗号文になりますが、SQLを実行できる人は復号でき、別の行に移した暗号文もそのまま読め、**失敗した**SQLは平文（や直接書いた鍵）ごとPostgresのログに残りました。
- **DBの外で暗号化**（`supabase/functions/note-vault/`、`sql/lab/04-app-side.sql`）：Edge FunctionがAES-GCMで暗号化し、鍵は関数の秘密の設定に置きます。SQLからは暗号文しか見えず、メモIDと生徒IDを関連データに入れて行に結びつけ、だれが読めるかはRLSが決めます。`key_version` 列で鍵の入れ替えもできます。
- 小さな **面談メモ帳** のWebアプリ（日本語の画面は `ja/app/`、英語は `app/`）：講師は担当の生徒のメモを書いて読み、事務局は全部読めて鍵の入れ替えを行います。各メモの横に「DBに実際に入っている形」を並べて表示します。

> **個人の学習記録で、非公式です。** どの会社の公式ツールでもありません。料金や機能の状態は変わります。すべて2026-12-11に確認しました。pgsodium の「透過的な列の暗号化」は**使っていません**（Supabaseのドキュメントで、新しく使うことは推奨しないとされているため）。

Qiitaの日本語記事2本（手順編・Webアプリ編）のコードです。

画面の文言とコードのコメントは英語です。日本語のコピー（日本語のコメントと画面）は [`ja/`](ja/) にあります。サンプルデータはすべて架空です（日本語のメモ、メールは `@example.com`）。

## ファイル

| パス | 内容 |
|---|---|
| `sql/lab/01-plain.sql` | 生徒と平文のメモ、RLS（講師は担当の生徒だけ） |
| `sql/lab/02-db-side.sql` | 方法1：Vaultの鍵 `cn_note_key`、`cn_private.encrypt_note()` / `decrypt_note()`（pgcrypto）、表 `cn_notes_db` |
| `sql/lab/03-seed-ja.sql` | 架空の生徒3人とメモ（デモユーザーが必要） |
| `sql/lab/04-app-side.sql` | 方法2：表 `cn_notes`（暗号文＋`key_version`）、事務局の名簿 `cn_office`、講師・事務局のRLS |
| `sql/lab/cleanup.sql` | 上の全部とVaultの秘密を削除 |
| `supabase/functions/note-vault/index.ts` | Edge Function：`students`・`save`・`read`・`reencrypt`（AES-GCM、WebCrypto） |
| `app/` | Webアプリ（素のHTML/JS、supabase-jsはCDN） |
| `ja/` | 日本語のコピー（コメントと画面） |

## 必要なもの

- 消してよいSupabaseのプロジェクト（Proプラン・Microで確認）
- Supabase CLI（2.117.0で確認）。自分のアカウントでログイン。鍵の作成に `openssl`
- `pgcrypto` と `supabase_vault` は、プロジェクトに最初から入っていました（スキーマ `extensions` / `vault`）

## 手順

1. ダッシュボードの **Authentication → Users → Add user → Create new user**（Auto Confirm）で、`demo-tutor-a@example.com`・`demo-tutor-b@example.com`・`demo-office@example.com` をランダムなパスワードで作る
2. SQLエディタ（または `supabase db query --linked --project-ref <PROJECT_REF> -f <ファイル>`）で `01-plain.sql`・`02-db-side.sql`・`03-seed-ja.sql`・`04-app-side.sql` を実行し、次を実行
   `insert into public.cn_office (user_id) select id from auth.users where email = 'demo-office@example.com';`
3. 鍵をファイルに直接書き、画面には出さない
   ```bash
   umask 077
   { echo "NOTE_KEY_V1=$(openssl rand -base64 32)"; echo "NOTE_KEY_CURRENT=v1"; } > keys.env
   supabase secrets set --project-ref <PROJECT_REF> --env-file keys.env
   ```
   **`keys.env` の控えを安全な場所（パスワード管理ツールなど）に置いてください。** ダッシュボードや `supabase secrets list` にはSHA-256のハッシュしか出ず、値は取り出せません。鍵がなければメモは復号できません。
4. デプロイ：`supabase functions deploy note-vault --project-ref <PROJECT_REF> --use-api`（Verify JWTはオンのまま）
5. 方法1をSQLエディタで確認：`select cn_private.decrypt_note(body_enc) from public.cn_notes_db;` で全部のメモが平文で出ます
6. アプリ（下）を使うか、ログインしたユーザーのトークンで関数を呼ぶ
   ```bash
   curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/note-vault" \
     -H "apikey: <PUBLISHABLE_KEY>" -H "Authorization: Bearer <USER_ACCESS_TOKEN>" \
     -H "content-type: application/json" -d '{"action":"read","student_id":1}'
   ```
7. 鍵の入れ替え：`NOTE_KEY_V2` を足して `NOTE_KEY_CURRENT=v2` にする（`supabase secrets set --env-file`）→ 事務局でログインして「今の鍵で暗号化し直す」を押す（または `{"action":"reencrypt"}`）→ 全部の行が `v2` になったのを確かめて**から** `supabase secrets unset NOTE_KEY_V1`。古い鍵を先に消すと、古いメモは全部読めなくなります（実際に試しました）
   鍵は必ず `openssl rand -base64 32`（ふつうのbase64、32バイト）で作ってください。ほかの形（`-` や `_` を含むURL用のbase64など）は `key vN has the wrong format (expected: openssl rand -base64 32)` で断ります（2026-12-11に追加。URL用のbase64の鍵で関数がCORSヘッダー無しの500で落ち、ブラウザには「Failed to send a request to the Edge Function」としか出なかったため）。

## アプリ（`ja/app/`・`app/`）

1. `ja/app/config.example.js` を `ja/app/config.js` にコピーし、プロジェクトのURLと**publishable key** を入れる（`config.js` は git に入れません）
2. `cd ja/app && python3 -m http.server 8730 --bind 127.0.0.1` で開き、`http://127.0.0.1:8730/` を表示
3. 講師（担当の生徒だけ・書いて読める）か、事務局（全生徒・読むだけ・鍵の入れ替え）でログイン

2026-12-11に確認したこと（`ja/app/` をきれいなコピーから実行）：3人のログイン、保存（二重クリックでも1件）、講師Bには講師Aの生徒もメモも出ない、事務局は全部読めて書けない（RLS）、古い鍵がない状態での v2→v3 の入れ替え（更新0件・失敗5件、データは無事）と、鍵を戻したあと（更新5件）。

## 費用

| 項目 | 料金（ドキュメント、2026-12-11） | 私の検証 |
|---|---|---|
| pgcrypto、Vault | 別の料金は見当たらず | $0 |
| Edge Function の呼び出し | Free：月50万回まで含む。Pro：月200万回まで含み、超えた分は100万回あたり$2（[料金](https://supabase.com/docs/guides/functions/pricing)） | 数十回：追加$0（計算） |
| プロジェクト | Proは組織あたり月$25から、Microの計算資源は1時間あたり約$0.01344（[料金ページ](https://supabase.com/pricing)） | 使い捨てのプロジェクト（検証後に削除） |

アプリが関数を呼ぶのは、生徒一覧で1回、生徒を開くたびに1回、保存で2回（保存＋一覧の読み直し）、入れ替えで1〜2回です。講師20人が1日に生徒5人を開いて2件書くと、1人あたり10回で、月20日で約4,000回です（見積もり）。

速さ（curlで計測、2026-12-11）：日本からムンバイのプロジェクトへ、ほとんどの呼び出しが0.4〜0.8秒（通信を含む）。デプロイ直後の最初の1回は2〜3秒。

## セキュリティの注意

- **ブラウザは暗号の鍵を持ちません。** `config.js` に入れるのは publishable key だけです。
- **だれが読めるかを決めるのは暗号化ではなくRLSです。** 関数は呼んだ人のトークンのまま読むので、RLSが返した行だけを復号します。このデモでは事務局が全部読めます（画面にもそう書いています）。
- **新しいAPIキーでは Verify JWT だけでは足りません。** Verify JWT がオンでも、公開鍵だけの呼び出し（`apikey` ヘッダーのみ、`Authorization` なし）が関数まで届きました。関数の中で `auth.getUser()` を確かめて401を返しています。このチェックは消さないでください。ドキュメントは、新しいキーでは `verify_jwt = false` にしてコードの中で確かめることをすすめていて、JWTの署名鍵を入れ替えると Verify JWT がオンの関数が動かなくなることがある、とも書いています（ここは試していません）。このデモはオンのままです。
- **方法2が守れるのは、SQLで読むだけの人からです**（ダンプ、ログ、読み取り専用の接続）。`postgres` として書き換えられる人は、自分を `cn_office` に足してログインすれば関数に復号してもらえます。Edge Functionをデプロイできるメンバーは、鍵を読む関数を置けます。どちらも試していません。
- **SQLに平文や鍵を直接書かないでください**（SQLエディタ・スクリプト・AIのツール）。失敗したSQLは全文がPostgresのログに残ります。REST API経由の値は、私の検証では `$1` になっていました。
- 方法1（pgcrypto＋Vault）は、`postgres` としてSQLを実行できる人からは守れません。ダッシュボードではVaultの値も表示できます。
- デモ用の省略：メール＋パスワードのデモユーザー、ページは `127.0.0.1` だけで表示、関数の `Access-Control-Allow-Origin: *`（実際には自分のサイトのURLに）。

## 確かめていないこと

- データベースの `pg_dump` に何が入るか（データベースのパスワードを扱わないため）。Vaultの鍵の扱いと、ディスクの暗号化はドキュメントを読んだだけです。
- 大量のメモ、同時に多くの利用者、スマホ、ほかのログイン方法、Freeプラン。
- 方法2を、SQLで**書き換えられる**人や関数をデプロイできる人から守れるか（「セキュリティの注意」参照）。JWTの署名鍵を入れ替えたあとの Verify JWT の動き。

## 片付け

1. Edge Function `note-vault` を削除（ダッシュボード）し、秘密の設定も消す：`supabase secrets unset NOTE_KEY_CURRENT NOTE_KEY_V1 ... --project-ref <PROJECT_REF>`
2. `sql/lab/cleanup.sql` を実行
3. デモユーザー3人を削除
4. `keys.env` を削除（本物のデータを守る鍵なら、安全な場所へ移す）

## ライセンス

MIT（[LICENSE](LICENSE)）
