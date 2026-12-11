-- ルート2: データベースには暗号文だけを保存する。暗号化は Edge Function `note-vault` が行い、
-- その鍵はデータベースの外、関数のシークレットに置く。
create table if not exists public.cn_notes (
  id uuid primary key,                                  -- 関数が生成する（関連データの一部）
  student_id bigint not null references public.cn_students(id),
  body_enc text not null,                               -- base64(iv) || '.' || base64(暗号文 + 認証タグ)
  key_version text not null,                            -- どの鍵で暗号化したか: 'v1', 'v2', ...
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.cn_notes enable row level security;

-- 事務局（すべてのメモを見られる。鍵の入れ替えを行う）
create table if not exists public.cn_office (user_id uuid primary key);
alter table public.cn_office enable row level security;
drop policy if exists "see own office row" on public.cn_office;   -- 画面が「自分は事務局か」を知るためのもの
create policy "see own office row" on public.cn_office for select to authenticated using (user_id = (select auth.uid()));

create schema if not exists cn_private;
create or replace function cn_private.is_office() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cn_office where user_id = (select auth.uid()));
$$;
revoke execute on function cn_private.is_office() from public, anon;
grant usage on schema cn_private to authenticated;
grant execute on function cn_private.is_office() to authenticated;

drop policy if exists "tutor reads own students" on public.cn_students;
create policy "tutor reads own students" on public.cn_students for select to authenticated
  using (tutor_id = (select auth.uid()) or (select cn_private.is_office()));

drop policy if exists "read own students' notes" on public.cn_notes;
create policy "read own students' notes" on public.cn_notes for select to authenticated
  using (student_id in (select id from public.cn_students where tutor_id = (select auth.uid()))
         or (select cn_private.is_office()));
drop policy if exists "write notes for own students" on public.cn_notes;
create policy "write notes for own students" on public.cn_notes for insert to authenticated
  with check (created_by = (select auth.uid())
              and student_id in (select id from public.cn_students where tutor_id = (select auth.uid())));
drop policy if exists "office re-encrypts" on public.cn_notes;
create policy "office re-encrypts" on public.cn_notes for update to authenticated
  using ((select cn_private.is_office())) with check ((select cn_private.is_office()));
