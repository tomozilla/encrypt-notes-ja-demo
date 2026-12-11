-- LAB ONLY. Route 1: encrypt inside the database with pgcrypto, key kept in Vault.
create schema if not exists cn_private;           -- not exposed through the API
revoke all on schema cn_private from public, anon, authenticated;

-- a random 32-byte key, stored as a Vault secret (encrypted with the project's root key)
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64'), 'cn_note_key', 'topic 30 demo key')
where not exists (select 1 from vault.secrets where name = 'cn_note_key');

create table if not exists public.cn_notes_db (
  id bigint generated always as identity primary key,
  student_id bigint not null references public.cn_students(id),
  body_enc bytea not null,
  created_at timestamptz not null default now()
);
alter table public.cn_notes_db enable row level security;

create or replace function cn_private.encrypt_note(plain text) returns bytea
language sql security definer set search_path = '' as $$
  select extensions.pgp_sym_encrypt(plain, (select decrypted_secret from vault.decrypted_secrets where name = 'cn_note_key'));
$$;
create or replace function cn_private.decrypt_note(enc bytea) returns text
language sql security definer set search_path = '' as $$
  select extensions.pgp_sym_decrypt(enc, (select decrypted_secret from vault.decrypted_secrets where name = 'cn_note_key'));
$$;
revoke execute on function cn_private.encrypt_note(text), cn_private.decrypt_note(bytea) from public, anon, authenticated;
