-- 検証専用。トピック30の検証用ファイルが作ったものを全部消します。Edge Function、その NOTE_KEY_* の秘密の設定、
-- デモユーザーは別に削除してください（README参照）。
drop table if exists public.cn_notes, public.cn_notes_db, public.cn_notes_plain, public.cn_office;
drop table if exists public.cn_students;
drop function if exists cn_private.encrypt_note(text), cn_private.decrypt_note(bytea), cn_private.is_office();
drop schema if exists cn_private;
delete from vault.secrets where name = 'cn_note_key';
select 'topic 30 lab objects removed' as done;
