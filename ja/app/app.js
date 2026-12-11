// 面談メモ帳: 暗号化と復号は Edge Function `note-vault` が行う。ブラウザは鍵を持たない。
// 「DBに実際に入っている形」は、同じ行を REST API で直接読んで見せる（RLS で自分の行だけ）。
const { url, publishableKey } = window.APP_CONFIG;
const sb = supabase.createClient(url, publishableKey);
const $ = (id) => document.getElementById(id);
let current = null;   // 選択中の生徒 { id, name }
let isOffice = false; // 事務局か（cn_office に自分の行があるか）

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
  msg($('stuMsg'), '読み込み中…');
  try {
    const { students } = await call({ action: 'students' });
    $('students').innerHTML = students.map((s) => `<li><button data-id="${s.id}" data-name="${esc(s.name)}">${esc(s.name)}</button></li>`).join('');
    msg($('stuMsg'), students.length ? '' : '担当の生徒はいません');
  } catch (e) { msg($('stuMsg'), '読み込めませんでした: ' + e.message, 'err'); }
  loadVersions();
}

async function loadNotes() {
  if (!current) return;
  $('notes').innerHTML = '<p class="muted">復号中…</p>';
  try {
    const [{ notes }, raw] = await Promise.all([
      call({ action: 'read', student_id: current.id }),
      sb.from('cn_notes').select('id, body_enc, key_version').eq('student_id', current.id),
    ]);
    const byId = new Map((raw.data ?? []).map((r) => [r.id, r]));
    // 1件ずつ「読める形」と「DBに入っている形」を横に並べる
    $('notes').innerHTML = notes.length ? notes.map((n) => { const r = byId.get(n.id);
      return `<div class="two notecard"><div><div class="meta">${new Date(n.created_at).toLocaleString('ja-JP')} ・ 鍵 ${esc(n.key_version)}</div>${
        n.text === null ? `<p class="msg err">読めません: ${esc(n.error)}</p>` : `<div>${esc(n.text)}</div>`}</div>`
        + `<div><div class="meta">body_enc（鍵 ${esc(r?.key_version ?? '?')}）</div><div class="cipher">${esc(r ? r.body_enc.slice(0, 90) + '…' : '(見えません)')}</div></div></div>`; }).join('')
      : '<p class="muted">メモはまだありません</p>';
  } catch (e) { $('notes').innerHTML = `<p class="msg err">読み込めませんでした: ${esc(e.message)}</p>`; }
}

async function loadVersions() {
  const { data, error } = await sb.from('cn_notes').select('key_version');
  if (error) { $('versions').textContent = '取得できません'; return; }
  const c = {}; for (const r of data) c[r.key_version] = (c[r.key_version] ?? 0) + 1;
  $('versions').textContent = Object.keys(c).length ? Object.entries(c).sort().map(([k, n]) => `${k}: ${n}件`).join(' / ') : 'メモなし';
}

$('students').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  document.querySelectorAll('#students button').forEach((x) => x.classList.toggle('on', x === b));
  current = { id: Number(b.dataset.id), name: b.dataset.name };
  $('stuName').textContent = current.name + ' のメモ';
  $('notesCard').hidden = false; msg($('saveMsg'), '');
  loadNotes();
});

$('save').addEventListener('click', async () => {
  const text = $('text').value.trim();
  if (!text) { msg($('saveMsg'), 'メモが空です', 'err'); return; }
  $('save').disabled = true;            // 二重クリックで2件保存されないように
  msg($('saveMsg'), '暗号化して保存中…');
  try {
    const r = await call({ action: 'save', student_id: current.id, text });
    $('text').value = '';
    msg($('saveMsg'), `保存しました（鍵 ${r.key_version}）`, 'good');
    await loadNotes(); loadVersions();
  } catch (e) {
    const why = /row-level security/.test(e.message) ? 'この生徒のメモを書く権限がありません' : e.message;
    msg($('saveMsg'), '保存できませんでした: ' + why, 'err');
  }
  finally { $('save').disabled = false; }
});

$('rotate').addEventListener('click', async () => {
  $('rotate').disabled = true; msg($('rotMsg'), '暗号化し直しています…');
  try {
    const r = await call({ action: 'reencrypt' });
    const text = `今の鍵 ${r.current}: 更新 ${r.done}件 / 権限がなく更新できなかった ${r.skipped}件 / 失敗 ${r.failed}件`;
    msg($('rotMsg'), text, r.skipped || r.failed ? 'err' : 'good');
    loadVersions(); loadNotes();
  } catch (e) { msg($('rotMsg'), '実行できませんでした: ' + e.message, 'err'); }
  finally { $('rotate').disabled = false; }
});

$('login').addEventListener('submit', async (ev) => {
  ev.preventDefault(); msg($('loginMsg'), 'ログイン中…');
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  if (error) { msg($('loginMsg'), 'ログインできませんでした: ' + error.message, 'err'); return; }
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
  $('listTitle').textContent = isOffice ? '全生徒（事務局）' : '担当の生徒';
  $('writer').hidden = isOffice; $('readonly').hidden = !isOffice; $('rotCard').hidden = !isOffice;
  loadStudents();
}
show();
