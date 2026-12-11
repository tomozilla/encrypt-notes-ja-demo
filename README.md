# encrypt-notes-ja-demo

English | [日本語](README.ja.md)

A small learning demo for **storing sensitive text (interview notes) so that someone who can read the database cannot read the notes**, on Supabase (a fictional tutoring school: two tutors, one office user, three students):

- **Plain text** (`sql/lab/01-plain.sql`): RLS separates the tutors, but the dashboard / SQL editor (role `postgres`) reads every note. "Encrypted at rest" does not change that.
- **Encrypt inside the database** (`sql/lab/02-db-side.sql`): pgcrypto with the key in Vault. The table holds ciphertext, but anyone who can run SQL decrypts it, a ciphertext copied to another row still decrypts, and a **failed** SQL statement that contains the plain text (or a literal key) is stored in the Postgres logs.
- **Encrypt outside the database** (`supabase/functions/note-vault/`, `sql/lab/04-app-side.sql`): an Edge Function encrypts with AES-GCM; the keys live in the function's secrets. SQL users see only ciphertext; the note id and student id are bound in as associated data; RLS still decides who reads which rows. Key rotation with a `key_version` column.
- A tiny **interview notes** web app (`app/`, Japanese UI in `ja/app/`): tutors write and read notes for their own students; the office reads all and runs the key rotation; each note is shown next to what the database actually stores.

> **A personal learning project.** Not an official tool of any company. Prices and feature status change; everything here was checked on 2026-12-11. pgsodium's Transparent Column Encryption is **not** used: the Supabase docs say they do not recommend new usage of pgsodium.

This is the code for two Japanese articles on Qiita: a how-to and a web-app article.

Page/UI texts and code comments are English. Japanese copies (Japanese comments and UI) are in [`ja/`](ja/). All sample data is fictional (Japanese notes, emails `@example.com`).

## Files

| Path | What it is |
|---|---|
| `sql/lab/01-plain.sql` | Students and plain-text notes with RLS (tutor reads own students) |
| `sql/lab/02-db-side.sql` | Route 1: Vault key `cn_note_key`, `cn_private.encrypt_note()` / `decrypt_note()` (pgcrypto), table `cn_notes_db` |
| `sql/lab/03-seed-ja.sql` | Three fictional students and notes (needs the demo users) |
| `sql/lab/04-app-side.sql` | Route 2: table `cn_notes` (ciphertext + `key_version`), office list `cn_office`, RLS for tutors / office |
| `sql/lab/cleanup.sql` | Drops everything above and the Vault secret |
| `supabase/functions/note-vault/index.ts` | Edge Function: `students`, `save`, `read`, `reencrypt` (AES-GCM, WebCrypto) |
| `app/` | The web app (plain HTML/JS, supabase-js from a CDN) |
| `ja/` | Japanese copies (comments and UI) |

## Prerequisites

- A Supabase project you can throw away (tested on a Pro-plan project, Micro compute).
- Supabase CLI (tested with 2.117.0), logged in with your own account. `openssl` for key generation.
- `pgcrypto` and `supabase_vault` were already installed in the project (schema `extensions` / `vault`).

## Steps

1. In the dashboard: **Authentication → Users → Add user → Create new user** (Auto Confirm) for `demo-tutor-a@example.com`, `demo-tutor-b@example.com`, `demo-office@example.com` with random passwords.
2. SQL editor (or `supabase db query --linked --project-ref <PROJECT_REF> -f <file>`): run `01-plain.sql`, `02-db-side.sql`, `03-seed-ja.sql`, `04-app-side.sql`, then
   `insert into public.cn_office (user_id) select id from auth.users where email = 'demo-office@example.com';`
3. Keys, written to a file and never printed:
   ```bash
   umask 077
   { echo "NOTE_KEY_V1=$(openssl rand -base64 32)"; echo "NOTE_KEY_CURRENT=v1"; } > keys.env
   supabase secrets set --project-ref <PROJECT_REF> --env-file keys.env
   ```
   **Keep a copy of `keys.env` somewhere safe** (a password manager). The dashboard and `supabase secrets list` show only a SHA-256 digest; a secret cannot be read back. Without the key, the notes cannot be decrypted.
4. Deploy: `supabase functions deploy note-vault --project-ref <PROJECT_REF> --use-api` (Verify JWT stays on).
5. Try route 1 in the SQL editor: `select cn_private.decrypt_note(body_enc) from public.cn_notes_db;` returns every note.
6. Use the app (below), or call the function with a signed-in user's access token:
   ```bash
   curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/note-vault" \
     -H "apikey: <PUBLISHABLE_KEY>" -H "Authorization: Bearer <USER_ACCESS_TOKEN>" \
     -H "content-type: application/json" -d '{"action":"read","student_id":1}'
   ```
7. Key rotation: add `NOTE_KEY_V2` and set `NOTE_KEY_CURRENT=v2` (`supabase secrets set --env-file`), sign in as the office and press "Re-encrypt with the current key" (or call `{"action":"reencrypt"}`), check that every row is `v2`, **then** `supabase secrets unset NOTE_KEY_V1`. Removing the old key first makes every old note unreadable (we tried it).
   Make every key with `openssl rand -base64 32` (standard base64, 32 bytes). A key in another format (for example URL-safe base64 with `-` and `_`) is refused with `key vN has the wrong format (expected: openssl rand -base64 32)` (added on 2026-12-11 after a URL-safe key made the function crash with a bare 500 without CORS headers, which the browser showed only as "Failed to send a request to the Edge Function").

## The app (`app/`)

1. Copy `app/config.example.js` to `app/config.js` and fill in the project URL and the **publishable** key (`config.js` is git-ignored).
2. `cd app && python3 -m http.server 8730 --bind 127.0.0.1`, open `http://127.0.0.1:8730/`.
3. Sign in as a tutor (own students only, write + read) or as the office (all students, read only, key rotation).

Verified on 2026-12-11 (Japanese UI in `ja/app/`, run from a clean copy): sign-in for all three users, save (a double click stored one note), tutor B sees neither tutor A's students nor their notes, office reads all and cannot write (RLS), rotation v2 → v3 with the old key missing (0 updated / 5 failed, nothing lost) and after putting it back (5 updated).

## Cost

| Item | Price (docs, 2026-12-11) | In my run |
|---|---|---|
| pgcrypto, Vault | no separate price found | $0 |
| Edge Function invocations | Free: 500,000/month included. Pro: 2 million/month included, then $2 per 1 million ([pricing](https://supabase.com/docs/guides/functions/pricing)) | a few dozen calls: $0 extra (calculated) |
| The project | Pro from $25/month per organization; Micro compute about $0.01344/hour ([pricing](https://supabase.com/pricing)) | a throwaway project, deleted afterwards |

The app makes one function call for the student list, one per opened student, two per save (the save and the re-read of the list) and one or two per rotation. 20 tutors opening 5 students and writing 2 notes a day is 10 calls each, about 4,000 calls in a 20-day month (an estimate).

Timing in my run (curl, 2026-12-11): 0.4-0.8 s for most calls from Japan to a Mumbai project (network included); the first call after a deploy took 2-3 s.

## Security notes

- **The browser never holds the encryption key.** Only the publishable key is in `config.js`.
- **Encryption does not decide who reads.** RLS does: the function uses the caller's own token, so it decrypts exactly the rows RLS returns. In this demo the office reads every note; the page says so.
- **Verify JWT is not enough with the new API keys:** a request with only the publishable key (`apikey` header, no `Authorization`) reached the function although Verify JWT was on. The function checks `auth.getUser()` itself and answers 401. Keep that check. The docs recommend `verify_jwt = false` plus a check in code for the new keys, and say that rotating the JWT signing keys can break functions with Verify JWT on (not tested here); this demo left it on.
- **Route 2 protects against people who can only read with SQL** (a dump, the logs, a read-only connection). Someone who can write as `postgres` can add themselves to `cn_office`, sign in and let the function decrypt; a project member who can deploy Edge Functions can deploy one that reads the key. Neither was tested here.
- **Do not write plain text or keys as literals in SQL** (SQL editor, scripts, AI tools): a failed statement is stored in the Postgres logs with its full text. Values sent through the REST API appeared as `$1` in my test.
- Route 1 (pgcrypto + Vault) does not protect against anyone who can run SQL as `postgres`, and the dashboard can reveal Vault secrets.
- Demo shortcuts: email + password demo users, the page served on `127.0.0.1` only, `Access-Control-Allow-Origin: *` on the function (set it to your own origin in real use).

## Not verified

- What a `pg_dump` of the database contains (I did not handle the database password); Vault's key handling and the platform's disk encryption are from the docs only.
- Large numbers of notes, many concurrent users, phones, other sign-in methods, the Free plan.
- Route 2 against someone who can **write** with SQL or deploy functions (see Security notes), and Verify JWT after a JWT signing-key rotation.

## Cleanup

1. Delete the Edge Function `note-vault` (dashboard) and its secrets: `supabase secrets unset NOTE_KEY_CURRENT NOTE_KEY_V1 ... --project-ref <PROJECT_REF>`.
2. Run `sql/lab/cleanup.sql`.
3. Delete the three demo users.
4. Delete `keys.env` (or move it to safe storage if the key protects real data).

## License

MIT (see [LICENSE](LICENSE)).
