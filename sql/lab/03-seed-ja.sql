-- LAB ONLY. Fake students and notes (no real people). Tutors are the demo users.
insert into public.cn_students (name, tutor_id)
select v.name, u.id from (values
  ('生徒A（中2）', 'demo-tutor-a@example.com'),
  ('生徒B（高1）', 'demo-tutor-a@example.com'),
  ('生徒C（小6）', 'demo-tutor-b@example.com')) as v(name, email)
join auth.users u on u.email = v.email
where not exists (select 1 from public.cn_students);

insert into public.cn_notes_plain (student_id, body)
select s.id, v.body from (values
  ('生徒A（中2）', '数学の文章題が苦手。保護者から、家庭の事情で来月から週2回に減らしたいと相談あり。'),
  ('生徒B（高1）', '志望校を変更したい意向。本人は親に言えていないので、次回の三者面談まで伏せる。'),
  ('生徒C（小6）', '最近、学校を休みがち。保健室登校の日もあると本人談。担任と連携するか要相談。')) as v(sname, body)
join public.cn_students s on s.name = v.sname
where not exists (select 1 from public.cn_notes_plain);

-- route 1: the same notes, encrypted inside the database (needs 02-db-side.sql)
insert into public.cn_notes_db (student_id, body_enc)
select student_id, cn_private.encrypt_note(body) from public.cn_notes_plain
where not exists (select 1 from public.cn_notes_db);
