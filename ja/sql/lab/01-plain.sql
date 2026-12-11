-- 実験用（LAB ONLY）。出発点: 面談メモを平文のまま保存している状態。
create table if not exists public.cn_students (
  id bigint generated always as identity primary key,
  name text not null,
  tutor_id uuid not null              -- 担当講師の auth.users の id
);
create table if not exists public.cn_notes_plain (
  id bigint generated always as identity primary key,
  student_id bigint not null references public.cn_students(id),
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.cn_students enable row level security;
alter table public.cn_notes_plain enable row level security;
-- 講師は自分の担当の生徒と、そのメモだけを見られる
drop policy if exists "tutor reads own students" on public.cn_students;
create policy "tutor reads own students" on public.cn_students for select to authenticated
  using (tutor_id = (select auth.uid()));
drop policy if exists "tutor reads own notes" on public.cn_notes_plain;
create policy "tutor reads own notes" on public.cn_notes_plain for select to authenticated
  using (student_id in (select id from public.cn_students where tutor_id = (select auth.uid())));
