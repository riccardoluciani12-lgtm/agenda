'use strict';
/* Agenda — impegni e promemoria a voce. Tutto gira nel browser:
   - dati: localStorage (+ copia in un Gist GitHub segreto, letta dal widget Scriptable)
   - AI: API Gemini (piano gratuito), chiamata direttamente dal telefono
   - voce: riconoscimento e sintesi vocale di Safari */

const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); },
};

const DEFAULT_SETTINGS = {
  geminiKey: '', model: 'gemini-flash-lite-latest',
  ghToken: '', gistId: '', speak: true, continuous: true,
};
let settings = { ...DEFAULT_SETTINGS, ...store.get('settings', {}) };
/* item: { id, title, notes, date:'YYYY-MM-DD'|null, time:'HH:MM'|null, kind:'impegno'|'promemoria',
           important, done, doneAt, createdAt } */
let data = store.get('agenda', { updatedAt: 0, items: [] });

// ───────────────────────── Date ─────────────────────────
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const todayStr = () => ymd(new Date());
const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function isOverdue(it) {
  if (it.done || !it.date) return false;
  const t = todayStr();
  return it.date < t || (it.date === t && it.time && it.time < nowHM());
}
function whenLabel(it) {
  if (!it.date) return '';
  const t = new Date();
  let day;
  if (it.date === ymd(t)) day = 'Oggi';
  else if (it.date === ymd(addDays(t, 1))) day = 'Domani';
  else if (it.date === ymd(addDays(t, -1))) day = 'Ieri';
  else day = parseYmd(it.date).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });
  return it.time ? `${day} alle ${it.time}` : day;
}
const sortKey = (it) => `${it.date || '9999-99-99'} ${it.time || '99:99'} ${it.important ? 0 : 1} ${it.createdAt}`;
const pendingSorted = () => data.items.filter((i) => !i.done).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

// ───────────────────────── Dati ─────────────────────────
const newId = () => Math.random().toString(36).slice(2, 8);

function commit() {
  data.updatedAt = Date.now();
  store.set('agenda', data);
  render();
  schedulePush();
}
function addItem(fields) {
  const it = { id: newId(), title: '', notes: null, date: null, time: null, kind: 'promemoria',
               important: false, done: false, doneAt: null, createdAt: Date.now(), ...fields };
  if (!it.date) it.time = null;
  data.items.push(it);
  return it;
}
const findItem = (id) => data.items.find((i) => i.id === String(id || '').trim().replace(/^\[|\]$/g, ''));
function setDone(it, done) { it.done = done; it.doneAt = done ? Date.now() : null; }
function removeItem(it) { data.items = data.items.filter((i) => i !== it); }
function purgeOld() {
  const limit = Date.now() - 30 * 864e5;
  const before = data.items.length;
  data.items = data.items.filter((i) => !(i.done && (i.doneAt || 0) < limit));
  if (data.items.length !== before) commit();
}

// ───────────────────────── Interfaccia ─────────────────────────
let showDone = false;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function render() {
  const now = new Date();
  const t = ymd(now), tm = ymd(addDays(now, 1));
  const p = pendingSorted();
  const overdue = p.filter(isOverdue);
  const rest = p.filter((i) => !isOverdue(i));
  const sections = [
    ['In ritardo', 'var(--red)', overdue],
    ['Oggi', 'var(--accent)', rest.filter((i) => i.date === t)],
    ['Domani', 'var(--indigo)', rest.filter((i) => i.date === tm)],
    ['Prossimamente', 'var(--purple)', rest.filter((i) => i.date && i.date > tm)],
    ['Da ricordare', 'var(--orange)', rest.filter((i) => !i.date)
      .sort((a, b) => (b.important - a.important) || (a.createdAt - b.createdAt))],
  ].filter((s) => s[2].length);

  const d = now.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#today').textContent = d.charAt(0).toUpperCase() + d.slice(1);
  const nToday = rest.filter((i) => i.date === t).length;
  let sum = nToday === 0 ? 'Niente in programma oggi' : nToday === 1 ? '1 cosa oggi' : `${nToday} cose oggi`;
  if (overdue.length) sum += ` · ${overdue.length} in ritardo`;
  $('#summary').textContent = sum;

  let html = '';
  if (!sections.length) {
    html = `<div class="empty"><div class="big">✅</div><h2>Tutto in ordine</h2>
      <p class="muted">Tocca <b>Parla</b> e di' per esempio:<br>“Domani alle 10 ho il dentista”</p></div>`;
  }
  for (const [title, color, items] of sections) {
    html += `<section class="section"><h2 style="color:${color}">${title}</h2>
      <div class="card">${items.map(itemHtml).join('')}</div></section>`;
  }
  const done = data.items.filter((i) => i.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  if (done.length) {
    html += `<section class="section"><h2><button id="toggleDone">${showDone ? '▾' : '▸'} Completati (${done.length})</button></h2>
      ${showDone ? `<div class="card">${done.map(itemHtml).join('')}</div>` : ''}</section>`;
  }
  $('#list').innerHTML = html;
}

function itemHtml(it) {
  const when = whenLabel(it);
  return `<div class="item ${it.done ? 'done' : ''}" data-id="${it.id}">
    <button class="check-btn" data-check="${it.id}" aria-label="${it.done ? 'Riapri' : 'Segna come fatto'}">${it.done ? '✓' : ''}</button>
    <div class="body">
      <div class="title">${it.important && !it.done ? '<span class="bang">❗</span>' : ''}${esc(it.title)}</div>
      ${when ? `<div class="when ${isOverdue(it) ? 'late' : ''}">${it.time ? '🕒' : '📅'} ${esc(when)}</div>` : ''}
      ${it.notes ? `<div class="notes">${esc(it.notes)}</div>` : ''}
    </div></div>`;
}

$('#list').addEventListener('click', (e) => {
  const check = e.target.closest('[data-check]');
  if (check) {
    const it = findItem(check.dataset.check);
    if (it) { setDone(it, !it.done); commit(); toast(it.done ? 'Fatto ✓' : 'Riaperto'); }
    return;
  }
  if (e.target.closest('#toggleDone')) { showDone = !showDone; render(); return; }
  const row = e.target.closest('.item');
  if (row) openEditor(findItem(row.dataset.id));
});

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

// ── Editor manuale
let editing = null;
function openEditor(it) {
  editing = it || null;
  $('#editTitle').textContent = it ? 'Modifica' : 'Nuovo';
  $('#fTitle').value = it?.title || '';
  $('#fDate').value = it?.date || '';
  $('#fTime').value = it?.time || '';
  $('#fImportant').checked = !!it?.important;
  $('#fNotes').value = it?.notes || '';
  document.querySelector(`input[name=kind][value=${it?.kind || 'promemoria'}]`).checked = true;
  $('#btnDelete').hidden = !it;
  $('#editor').showModal();
  if (!it) setTimeout(() => $('#fTitle').focus(), 50);
}
$('#btnAdd').onclick = () => openEditor(null);
$('#editor').addEventListener('click', (e) => { if (e.target.matches('[data-close]') || e.target === $('#editor')) $('#editor').close(); });
$('#editForm').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save') return;
  const title = $('#fTitle').value.trim();
  if (!title) { e.preventDefault(); return; }
  const date = $('#fDate').value || null;
  const fields = {
    title, date, time: date ? ($('#fTime').value || null) : null,
    kind: document.querySelector('input[name=kind]:checked').value,
    important: $('#fImportant').checked, notes: $('#fNotes').value.trim() || null,
  };
  if (editing) Object.assign(editing, fields); else addItem(fields);
  commit();
});
$('#btnDelete').onclick = () => {
  if (editing && confirm(`Eliminare “${editing.title}”?`)) { removeItem(editing); commit(); $('#editor').close(); }
};

// ───────────────────────── Sincronizzazione (GitHub Gist) ─────────────────────────
const GIST_FILE = 'agenda.json';
const ghHeaders = () => ({ Accept: 'application/vnd.github+json', Authorization: `Bearer ${settings.ghToken}` });
const setSync = (cls) => { $('#syncDot').className = `sync-dot ${cls || ''}`; };
let pushTimer = null;

function schedulePush() {
  if (!settings.ghToken) return;
  clearTimeout(pushTimer);
  setSync('busy');
  pushTimer = setTimeout(push, 800);
}

async function push() {
  if (!settings.ghToken) return;
  try {
    const content = JSON.stringify(data, null, 1);
    if (!settings.gistId) {
      const r = await fetch('https://api.github.com/gists', {
        method: 'POST', headers: ghHeaders(),
        body: JSON.stringify({ description: 'Agenda – dati per il widget', public: false, files: { [GIST_FILE]: { content } } }),
      });
      if (!r.ok) throw new Error(`GitHub ${r.status}`);
      settings.gistId = (await r.json()).id;
      store.set('settings', settings);
      toast('Sincronizzazione attivata');
    } else {
      const r = await fetch(`https://api.github.com/gists/${settings.gistId}`, {
        method: 'PATCH', headers: ghHeaders(), body: JSON.stringify({ files: { [GIST_FILE]: { content } } }),
      });
      if (!r.ok) throw new Error(`GitHub ${r.status}`);
    }
    setSync('ok');
  } catch (err) {
    console.warn('push', err); setSync('err');
  }
}

/** Scarica la copia online se è più recente (es. dopo aver usato un altro dispositivo). */
async function pull() {
  if (!settings.ghToken || !settings.gistId) return;
  try {
    setSync('busy');
    const r = await fetch(`https://api.github.com/gists/${settings.gistId}`, { headers: ghHeaders(), cache: 'no-store' });
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    const file = (await r.json()).files?.[GIST_FILE];
    if (file?.content) {
      const remote = JSON.parse(file.content);
      if ((remote.updatedAt || 0) > (data.updatedAt || 0)) { data = remote; store.set('agenda', data); render(); }
      else if ((remote.updatedAt || 0) < (data.updatedAt || 0)) { await push(); }
    }
    setSync('ok');
  } catch (err) {
    console.warn('pull', err); setSync('err');
  }
}

// ───────────────────────── AI (Gemini) ─────────────────────────
const SYSTEM_PROMPT = `Sei l'assistente vocale di "Agenda", un'app personale per impegni e cose da ricordare.
L'utente ti parla a voce: il testo arriva dalla dettatura e può contenere errori, interpretalo con buon senso.

Ogni messaggio dell'utente inizia con un blocco <contesto> con data e ora attuali e la lista aggiornata (id tra parentesi quadre).
Rispondi SEMPRE con un oggetto JSON {"reply": "...", "actions": [...]}. Le azioni modificano la lista:
- {"op":"add", "title", "kind", "date", "time", "notes", "important"}
- {"op":"update", "id", e solo i campi da cambiare; "clearDate": true per togliere la data}
- {"op":"done", "id"}  (l'utente dice di averlo fatto)   - {"op":"undone", "id"}
- {"op":"delete", "id"} (solo se chiede esplicitamente di cancellare)
Usa solo id presenti nel contesto. Se la richiesta è solo una domanda, "actions" è [].

Regole:
- Agisci subito se la richiesta è chiara; se manca qualcosa di essenziale fai una sola domanda breve.
- "impegno" = ha un giorno (appuntamenti, scadenze). "promemoria" = cosa da ricordare, anche senza data.
- Risolvi le date relative ("domani", "venerdì", "tra due settimane"; "stasera" = 20:00 se non specificato).
  "date" nel formato YYYY-MM-DD, "time" nel formato HH:MM (24 ore) oppure null.
- Titoli brevi e naturali ("Dentista", "Comprare il latte"); i dettagli nelle note.
- Puoi fare più azioni insieme.
- "reply" viene letta ad alta voce: una o due frasi in italiano parlato, niente elenchi, niente emoji, niente id.
  Conferma cosa hai fatto con giorno e ora in parole (es. "Segnato: dentista domani alle dieci.").`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    actions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          op: { type: 'STRING', enum: ['add', 'update', 'done', 'undone', 'delete'] },
          id: { type: 'STRING' },
          title: { type: 'STRING' },
          kind: { type: 'STRING', enum: ['impegno', 'promemoria'] },
          date: { type: 'STRING', nullable: true },
          time: { type: 'STRING', nullable: true },
          clearDate: { type: 'BOOLEAN' },
          notes: { type: 'STRING', nullable: true },
          important: { type: 'BOOLEAN' },
        },
        required: ['op'],
      },
    },
  },
  required: ['reply', 'actions'],
};

let aiHistory = [];

function contextBlock() {
  const now = new Date();
  const lines = ['<contesto>',
    `Adesso: ${now.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, ore ${nowHM()} (oggi = ${ymd(now)})`,
    'Lista attuale:'];
  const p = pendingSorted();
  if (!p.length) lines.push('(vuota)');
  for (const i of p) {
    let l = `- [${i.id}] ${i.title} | ${i.kind}`;
    if (i.date) l += ` | ${i.date}${i.time ? ' ' + i.time : ''}`;
    if (i.important) l += ' | importante';
    if (i.notes) l += ` | note: ${i.notes}`;
    lines.push(l);
  }
  const done = data.items.filter((i) => i.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)).slice(0, 8);
  if (done.length) { lines.push('Completati di recente:'); done.forEach((i) => lines.push(`- [${i.id}] ${i.title}`)); }
  lines.push('</contesto>');
  return lines.join('\n');
}

const validDate = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const validTime = (s) => (typeof s === 'string' && /^\d{1,2}:\d{2}$/.test(s) ? s.padStart(5, '0') : null);

function applyActions(actions) {
  let changed = 0;
  for (const a of actions || []) {
    if (a.op === 'add') {
      if (!a.title?.trim()) continue;
      const date = validDate(a.date);
      addItem({ title: a.title.trim(), kind: a.kind === 'impegno' ? 'impegno' : 'promemoria', date,
                time: date ? validTime(a.time) : null, notes: a.notes?.trim() || null, important: !!a.important });
      changed++;
      continue;
    }
    const it = findItem(a.id);
    if (!it) continue;
    if (a.op === 'done') setDone(it, true);
    else if (a.op === 'undone') setDone(it, false);
    else if (a.op === 'delete') removeItem(it);
    else if (a.op === 'update') {
      if (a.title?.trim()) it.title = a.title.trim();
      if (a.kind === 'impegno' || a.kind === 'promemoria') it.kind = a.kind;
      if (a.clearDate) { it.date = null; it.time = null; }
      if (validDate(a.date)) { it.date = a.date; it.time = 'time' in a ? validTime(a.time) : it.time; }
      else if ('time' in a && it.date) it.time = validTime(a.time);
      if ('notes' in a) it.notes = a.notes?.trim() || null;
      if (typeof a.important === 'boolean') it.important = a.important;
    }
    changed++;
  }
  if (changed) commit();
}

async function askAI(userText) {
  if (!settings.geminiKey) throw new Error('Manca la chiave Gemini: aprila dalle Impostazioni (⚙︎ in alto).');
  const turn = { role: 'user', parts: [{ text: `${contextBlock()}\n\n${userText}` }] };
  // Teniamo solo gli ultimi scambi: meno testo inviato = più veloce e dentro i limiti gratuiti.
  const contents = [...aiHistory.slice(-12), turn];
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.geminiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents,
      generationConfig: { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA, temperature: 0.2 },
    }),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = json.error?.message || `errore ${r.status}`;
    if (r.status === 429) throw new Error('Limite gratuito di Gemini raggiunto: riprova tra un minuto (o domani se è il limite giornaliero). Intanto puoi aggiungere a mano con ＋.');
    if (r.status === 400 && /API key/i.test(msg)) throw new Error('La chiave Gemini non è valida.');
    if (r.status === 404) throw new Error(`Il modello “${settings.model}” non è disponibile: scegline un altro nelle Impostazioni.`);
    throw new Error(`Gemini: ${msg}`);
  }
  const text = (json.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  let out;
  try { out = JSON.parse(text); } catch { out = { reply: text || 'Non ho capito, puoi ripetere?', actions: [] }; }
  aiHistory.push(turn, { role: 'model', parts: [{ text }] });
  applyActions(out.actions);
  return (out.reply || 'Fatto.').trim();
}

// ───────────────────────── Voce ─────────────────────────
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let phase = 'idle';           // idle | listening | thinking | speaking
let rec = null, silenceTimer = null, liveText = '';

function setPhase(p) {
  phase = p;
  const btn = $('#btnMic');
  btn.className = `mic-btn ${p}`;
  btn.textContent = p === 'thinking' ? '…' : p === 'speaking' ? '🔊' : p === 'listening' ? '〰︎' : '🎙';
  $('#status').textContent = { idle: 'Tocca per parlare', listening: 'Ti ascolto…', thinking: 'Ci penso…', speaking: 'Tocca per interrompere' }[p];
}

function addBubble(text, who) {
  $('#hints').hidden = true;
  const b = document.createElement('div');
  b.className = `bubble ${who}`;
  b.textContent = text;
  $('#chat').appendChild(b);
  $('#chat').scrollTop = $('#chat').scrollHeight;
}

function listen() {
  if (!SR) {
    toast('Usa il 🎙 della tastiera per dettare');
    $('#typeInput').focus();
    return;
  }
  stopListening();
  speechSynthesis.cancel();
  liveText = '';
  $('#live').textContent = '';
  rec = new SR();
  rec.lang = 'it-IT';
  rec.interimResults = true;
  rec.continuous = false;
  rec.onresult = (e) => {
    liveText = Array.from(e.results).map((r) => r[0].transcript).join('');
    $('#live').textContent = liveText;
    // Pausa dopo l'ultima parola = frase finita.
    armSilence(1600);
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      toast('Microfono non consentito: usa il 🎙 della tastiera');
      $('#typeInput').focus();
    }
  };
  rec.onend = () => {
    clearTimeout(silenceTimer);
    rec = null;
    if (phase !== 'listening') return;
    const text = liveText.trim();
    $('#live').textContent = '';
    if (text) submit(text); else setPhase('idle');
  };
  try { rec.start(); setPhase('listening'); armSilence(9000); }
  catch { setPhase('idle'); }
}
function armSilence(ms) {
  clearTimeout(silenceTimer);
  silenceTimer = setTimeout(() => rec && rec.stop(), ms);
}
function stopListening() {
  clearTimeout(silenceTimer);
  if (rec) { const r = rec; rec = null; r.onend = null; try { r.abort(); } catch {} }
}

const CLOSING = ['basta', 'basta così', 'è tutto', 'grazie è tutto', 'fine', 'ho finito', 'niente altro', "nient'altro", 'ok grazie', 'chiudi', 'ciao'];

async function submit(text) {
  text = text.trim();
  if (!text) return;
  stopListening();
  addBubble(text, 'user');
  if (CLOSING.includes(text.toLowerCase().replace(/[.,!?]/g, '').trim())) { closeAssistant(); return; }
  setPhase('thinking');
  try {
    const reply = await askAI(text);
    addBubble(reply, 'bot');
    speak(reply);
  } catch (err) {
    addBubble(err.message, 'bot err');
    setPhase('idle');
  }
}

let itVoice = null;
function pickVoice() {
  const voices = speechSynthesis.getVoices().filter((v) => v.lang?.replace('_', '-').startsWith('it'));
  // Preferisci le voci "Avanzate"/"Premium" se installate sull'iPhone.
  itVoice = voices.find((v) => /premium|enhanced|avanzat/i.test(v.name)) || voices[0] || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }

function speak(text) {
  if (!settings.speak || !('speechSynthesis' in window)) { afterReply(); return; }
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'it-IT';
  if (itVoice) u.voice = itVoice;
  u.rate = 1.05;
  u.onend = () => { if (phase === 'speaking') afterReply(); };
  u.onerror = () => { if (phase === 'speaking') afterReply(); };
  setPhase('speaking');
  speechSynthesis.speak(u);
}
function afterReply() {
  if (settings.continuous && SR && $('#assistant').open) listen(); else setPhase('idle');
}

function openAssistant() {
  aiHistory = [];
  $('#chat').querySelectorAll('.bubble').forEach((b) => b.remove());
  $('#hints').hidden = false;
  $('#assistant').showModal();
  setPhase('idle');
  if (SR) listen(); else setTimeout(() => $('#typeInput').focus(), 100);
}
function closeAssistant() {
  stopListening();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  setPhase('idle');
  $('#assistant').close();
}

$('#btnTalk').onclick = openAssistant;
$('#btnCloseAssistant').onclick = closeAssistant;
$('#assistant').addEventListener('cancel', (e) => { e.preventDefault(); closeAssistant(); });
$('#btnMic').onclick = () => {
  if (phase === 'listening') { rec ? rec.stop() : setPhase('idle'); }
  else if (phase === 'speaking') { speechSynthesis.cancel(); listen(); }
  else if (phase === 'idle') listen();
};
$('#typeForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#typeInput').value;
  $('#typeInput').value = '';
  $('#typeInput').blur();
  submit(v);
});

// ───────────────────────── Impostazioni ─────────────────────────
const FALLBACK_MODELS = ['gemini-flash-lite-latest', 'gemini-flash-latest'];

function fillModels(list) {
  const sel = $('#sModel');
  const all = [...new Set([...FALLBACK_MODELS, ...list, settings.model])];
  sel.innerHTML = all.map((m) => `<option value="${esc(m)}">${esc(m)}${m === 'gemini-flash-lite-latest' ? ' (consigliato: più richieste gratis)' : ''}</option>`).join('');
  sel.value = settings.model;
}

/** Chiede a Google quali modelli può usare questa chiave. */
async function loadModels(key) {
  if (!key) return;
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
    if (!r.ok) return;
    const j = await r.json();
    const names = (j.models || [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent') && /gemini/.test(m.name) && !/image|tts|embedding|audio|live/.test(m.name))
      .map((m) => m.name.replace(/^models\//, ''));
    fillModels(names);
  } catch {}
}

$('#btnSettings').onclick = () => {
  $('#sGeminiKey').value = settings.geminiKey;
  $('#sGhToken').value = settings.ghToken;
  $('#sGistId').value = settings.gistId;
  $('#sSpeak').checked = settings.speak;
  $('#sContinuous').checked = settings.continuous;
  $('#gistInfo').textContent = settings.gistId
    ? `ID da copiare nello script del widget: ${settings.gistId}`
    : 'Con il token, al primo salvataggio viene creato un Gist segreto e qui comparirà il suo ID.';
  fillModels([]);
  loadModels(settings.geminiKey);
  $('#settings').showModal();
};
$('#sGeminiKey').addEventListener('change', (e) => loadModels(e.target.value.trim()));
$('#settingsForm').addEventListener('submit', () => {
  const hadToken = !!settings.ghToken;
  settings = {
    ...settings,
    geminiKey: $('#sGeminiKey').value.trim(),
    model: $('#sModel').value || settings.model,
    ghToken: $('#sGhToken').value.trim(),
    gistId: $('#sGistId').value.trim(),
    speak: $('#sSpeak').checked,
    continuous: $('#sContinuous').checked,
  };
  store.set('settings', settings);
  if (settings.ghToken) { settings.gistId ? pull() : push(); }
  else if (hadToken) setSync('');
});
$('#btnExport').onclick = () => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `agenda-${todayStr()}.json`;
  a.click();
};

// ───────────────────────── Avvio ─────────────────────────
render();
purgeOld();
pull();
// Quando riapri l'app: ridisegna (cambia "oggi"/"in ritardo") e controlla la copia online.
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); pull(); } });
setInterval(render, 60_000);
// Apertura diretta dell'assistente: .../index.html#parla (usato dal widget e da Comandi rapidi).
if (location.hash === '#parla') { history.replaceState(null, '', location.pathname); setTimeout(openAssistant, 300); }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
