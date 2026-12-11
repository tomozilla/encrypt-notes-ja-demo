// note-vault: encrypts interview notes before they reach the database, decrypts them for whoever RLS lets read the row.
// The keys live in this function's secrets (NOTE_KEY_V1, NOTE_KEY_V2, ...: base64 of 32 random bytes) and NOTE_KEY_CURRENT.
// The function never logs note text. It uses the caller's own token, so every read and write goes through RLS.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

const te = new TextEncoder();
const td = new TextDecoder();
const toB64 = (u8: Uint8Array) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const keys = new Map<string, CryptoKey>();
async function getKey(version: string): Promise<CryptoKey> {
  if (!keys.has(version)) {
    const raw = Deno.env.get(`NOTE_KEY_${version.toUpperCase()}`);
    if (!raw) throw new Error(`key ${version} is not configured`);
    // a key must be standard base64 of 32 bytes; anything else gets a clear error instead of a crash
    let bytes: Uint8Array;
    try { bytes = fromB64(raw); } catch { bytes = new Uint8Array(); }
    if (bytes.length !== 32) throw new Error(`key ${version} has the wrong format (expected: openssl rand -base64 32)`);
    keys.set(version, await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']));
  }
  return keys.get(version)!;
}
// associated data: the ciphertext only opens in the row it was written for
const aad = (id: string, studentId: number) => te.encode(`cn_notes/${id}/${studentId}`);

async function seal(text: string, id: string, studentId: number, version: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(id, studentId) }, await getKey(version), te.encode(text));
  return `${toB64(iv)}.${toB64(new Uint8Array(ct))}`;
}
async function open(stored: string, id: string, studentId: number, version: string) {
  const [iv, ct] = stored.split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: aad(id, studentId) }, await getKey(version), fromB64(ct));
  return td.decode(pt);
}

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const current = Deno.env.get('NOTE_KEY_CURRENT') ?? 'v1';
  // the publishable key (SUPABASE_ANON_KEY is the deprecated legacy name) + the caller's token: RLS applies
  const publishable = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}')['default'] ?? Deno.env.get('SUPABASE_ANON_KEY');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, publishable, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: { user } } = await db.auth.getUser();
  if (!user) return json({ error: 'sign in first' }, 401);

  let body: { action?: string; student_id?: number; text?: string };
  try { body = await req.json(); } catch { return json({ error: 'JSON body expected' }, 400); }

  if (body.action === 'students') {
    const { data, error } = await db.from('cn_students').select('id, name').order('id');
    return error ? json({ error: error.message }, 400) : json({ students: data });
  }

  if (body.action === 'save') {
    const text = (body.text ?? '').trim();
    const studentId = Number(body.student_id);
    if (!Number.isInteger(studentId) || text.length < 1 || text.length > 2000) return json({ error: 'student_id and 1-2000 characters of text are required' }, 400);
    const id = crypto.randomUUID();
    const body_enc = await seal(text, id, studentId, current);
    const { error } = await db.from('cn_notes').insert({ id, student_id: studentId, body_enc, key_version: current });
    if (error) return json({ error: 'not saved: ' + error.message }, 403);   // the message never contains the note
    return json({ saved: id, key_version: current });
  }

  if (body.action === 'read') {
    const { data, error } = await db.from('cn_notes')
      .select('id, student_id, body_enc, key_version, created_at')
      .eq('student_id', Number(body.student_id)).order('created_at', { ascending: false });
    if (error) return json({ error: error.message }, 400);
    const notes = [];
    for (const r of data ?? []) {
      try { notes.push({ id: r.id, created_at: r.created_at, key_version: r.key_version, text: await open(r.body_enc, r.id, r.student_id, r.key_version) }); }
      catch (e) { notes.push({ id: r.id, created_at: r.created_at, key_version: r.key_version, text: null, error: e instanceof Error && e.message.startsWith('key ') ? e.message : 'cannot decrypt (wrong key or the value was changed)' }); }
    }
    return json({ notes });   // RLS decided which rows came back; an empty list can also mean "not yours"
  }

  if (body.action === 'reencrypt') {
    // key rotation: rewrite every row the caller may update (office only, by RLS) with the current key
    const { data, error } = await db.from('cn_notes').select('id, student_id, body_enc, key_version').neq('key_version', current);
    if (error) return json({ error: error.message }, 400);
    let done = 0, failed = 0, skipped = 0;
    for (const r of data ?? []) {
      let text: string;
      try { text = await open(r.body_enc, r.id, r.student_id, r.key_version); } catch { failed++; continue; }
      const { data: upd, error: e2 } = await db.from('cn_notes')
        .update({ body_enc: await seal(text, r.id, r.student_id, current), key_version: current })
        .eq('id', r.id).eq('key_version', r.key_version).select('id');
      if (e2) failed++; else if (!upd || upd.length === 0) skipped++; else done++;
    }
    return json({ current, done, failed, skipped, remaining: (data?.length ?? 0) - done });
  }

  return json({ error: 'unknown action' }, 400);
}

// without this catch an unexpected error becomes a bare 500 with no CORS headers, and the browser only shows "Failed to send a request"
Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    console.error('note-vault failed:', m.startsWith('key ') ? m : 'unexpected error');
    return json({ error: m.startsWith('key ') ? m : 'internal error' }, 500);
  }
});
