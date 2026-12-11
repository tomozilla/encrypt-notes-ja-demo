// Interview notes: encryption and decryption happen in the Edge Function `note-vault`. The browser never holds the key.
// "What the database actually stores" reads the same rows directly through the REST API (RLS: only your own rows).
const { url, publishableKey } = window.APP_CONFIG;
const sb = supabase.createClient(url, publishableKey);
const $ = (id) => document.getElementById(id);
let current = null;   // the selected student { id, name }
let isOffice = false; // office staff? (whether cn_office has a row for you)

function msg(el, text, kind = '') { el.textContent = text; el.className = 'msg ' + kind; }
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function call(body) {
  const { data, error } = await sb.functions.invoke('note-vault', { body });
  if (error) {
    let detail = error.message;
    try { detail = (await error.context.json()).error ?? detail; } catch { /* not JSON */ }
    throw new Error(detail);
  }
  return data;
}

async function loadStudents() {
  msg($('stuMsg'), 'Loading…');
  try {
    const { students } = await call({ action: 'students' });
    $('students').innerHTML = students.map((s) => `<li><button data-id="${s.id}" data-name="${esc(s.name)}">${esc(s.name)}</button></li>`).join('');
    msg($('stuMsg'), students.length ? '' : 'No assigned students');
  } catch (e) { msg($('stuMsg'), 'Could not load: ' + e.message, 'err'); }
  loadVersions();
}

async function loadNotes() {
  if (!current) return;
  $('notes').innerHTML = '<p class="muted">Decrypting…</p>';
  try {
    const [{ notes }, raw] = await Promise.all([
      call({ action: 'read', student_id: current.id }),
      sb.from('cn_notes').select('id, body_enc, key_version').eq('student_id', current.id),
    ]);
    const byId = new Map((raw.data ?? []).map((r) => [r.id, r]));
    // one note per row: the readable form and the stored form side by side
    $('notes').innerHTML = notes.length ? notes.map((n) => { const r = byId.get(n.id);
      return `<div class="two notecard"><div><div class="meta">${new Date(n.created_at).toLocaleString('en-US')} · key ${esc(n.key_version)}</div>${
        n.text === null ? `<p class="msg err">Cannot read: ${esc(n.error)}</p>` : `<div>${esc(n.text)}</div>`}</div>`
        + `<div><div class="meta">body_enc (key ${esc(r?.key_version ?? '?')})</div><div class="cipher">${esc(r ? r.body_enc.slice(0, 90) + '…' : '(not visible)')}</div></div></div>`; }).join('')
      : '<p class="muted">No notes yet</p>';
  } catch (e) { $('notes').innerHTML = `<p class="msg err">Could not load: ${esc(e.message)}</p>`; }
}

async function loadVersions() {
  const { data, error } = await sb.from('cn_notes').select('key_version');
  if (error) { $('versions').textContent = 'Not available'; return; }
  const c = {}; for (const r of data) c[r.key_version] = (c[r.key_version] ?? 0) + 1;
  $('versions').textContent = Object.keys(c).length ? Object.entries(c).sort().map(([k, n]) => `${k}: ${n}`).join(' / ') : 'No notes';
}

$('students').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  document.querySelectorAll('#students button').forEach((x) => x.classList.toggle('on', x === b));
  current = { id: Number(b.dataset.id), name: b.dataset.name };
  $('stuName').textContent = 'Notes for ' + current.name;
  $('notesCard').hidden = false; msg($('saveMsg'), '');
  loadNotes();
});

$('save').addEventListener('click', async () => {
  const text = $('text').value.trim();
  if (!text) { msg($('saveMsg'), 'The note is empty', 'err'); return; }
  $('save').disabled = true;            // so a double click does not save two notes
  msg($('saveMsg'), 'Encrypting and saving…');
  try {
    const r = await call({ action: 'save', student_id: current.id, text });
    $('text').value = '';
    msg($('saveMsg'), `Saved (key ${r.key_version})`, 'good');
    await loadNotes(); loadVersions();
  } catch (e) {
    const why = /row-level security/.test(e.message) ? 'You have no permission to write notes for this student' : e.message;
    msg($('saveMsg'), 'Could not save: ' + why, 'err');
  }
  finally { $('save').disabled = false; }
});

$('rotate').addEventListener('click', async () => {
  $('rotate').disabled = true; msg($('rotMsg'), 'Re-encrypting…');
  try {
    const r = await call({ action: 'reencrypt' });
    const text = `Current key ${r.current}: updated ${r.done} / could not update (no permission) ${r.skipped} / failed ${r.failed}`;
    msg($('rotMsg'), text, r.skipped || r.failed ? 'err' : 'good');
    loadVersions(); loadNotes();
  } catch (e) { msg($('rotMsg'), 'Could not run: ' + e.message, 'err'); }
  finally { $('rotate').disabled = false; }
});

$('login').addEventListener('submit', async (ev) => {
  ev.preventDefault(); msg($('loginMsg'), 'Signing in…');
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  if (error) { msg($('loginMsg'), 'Could not sign in: ' + error.message, 'err'); return; }
  $('password').value = ''; show();
});
$('logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

async function show() {
  const { data: { user } } = await sb.auth.getUser();
  $('login').hidden = !!user; $('app').hidden = !user; $('who').hidden = !user;
  if (!user) return;
  $('me').textContent = user.email;
  const { data: office } = await sb.from('cn_office').select('user_id').eq('user_id', user.id);
  isOffice = (office ?? []).length > 0;
  $('listTitle').textContent = isOffice ? 'All students (office)' : 'My students';
  $('writer').hidden = isOffice; $('readonly').hidden = !isOffice; $('rotCard').hidden = !isOffice;
  loadStudents();
}
show();
