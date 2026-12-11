-- LAB ONLY. Remove everything the topic 30 lab files created. Delete the Edge Function, its NOTE_KEY_* secrets
-- and the demo users separately (see the README).
drop table if exists public.cn_notes, public.cn_notes_db, public.cn_notes_plain, public.cn_office;
drop table if exists public.cn_students;
drop function if exists cn_private.encrypt_note(text), cn_private.decrypt_note(bytea), cn_private.is_office();
drop schema if exists cn_private;
delete from vault.secrets where name = 'cn_note_key';
select 'topic 30 lab objects removed' as done;
