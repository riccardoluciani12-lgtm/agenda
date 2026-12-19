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
  ghToken: '', gistId: '', speak: true, continuous: true, voiceURI: '',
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
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** Lunedì della settimana che contiene la data. */
const weekStart = (s) => { const d = parseYmd(s); return addDays(d, -((d.getDay() + 6) % 7)); };

function isOverdue(it) {
  if (it.done || !it.date) return false;
  const t = todayStr();
  return it.date < t || (it.date === t && it.time && it.time < nowHM());
}
function dayName(s, opts = { weekday: 'long', day: 'numeric', month: 'long' }) {
  return parseYmd(s).toLocaleDateString('it-IT', opts);
}
/** "Oggi", "Domani", "Ieri" oppure null. */
function relDay(s) {
  const t = new Date();
  if (s === ymd(t)) return 'Oggi';
  if (s === ymd(addDays(t, 1))) return 'Domani';
  if (s === ymd(addDays(t, -1))) return 'Ieri';
  return null;
}
function whenLabel(it, showDay = true) {
  if (!it.date) return '';
  if (!showDay) return it.time ? it.time : 'Tutto il giorno';
  const day = relDay(it.date) || dayName(it.date, { weekday: 'short', day: 'numeric', month: 'short' });
  return it.time ? `${day} alle ${it.time}` : day;
}
const sortKey = (it) => `${it.date || '9999-99-99'} ${it.time || '00:00'} ${it.important ? 0 : 1} ${it.createdAt}`;
const byTime = (a, b) => sortKey(a).localeCompare(sortKey(b));
const pendingSorted = () => data.items.filter((i) => !i.done).sort(byTime);
const itemsOn = (s) => data.items.filter((i) => i.date === s)
  .sort((a, b) => (a.done - b.done) || byTime(a, b));
const undated = () => data.items.filter((i) => !i.done && !i.date)
  .sort((a, b) => (b.important - a.important) || (a.createdAt - b.createdAt));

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
  const limit = Date.now() - 60 * 864e5;
  const before = data.items.length;
  data.items = data.items.filter((i) => !(i.done && (i.doneAt || 0) < limit));
  if (data.items.length !== before) commit();
}

// ───────────────────────── Interfaccia ─────────────────────────
let sel = todayStr();        // giorno selezionato
let view = 'day';            // 'day' | 'week'
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function goTo(dateStr, newView) {
  sel = dateStr;
  if (newView) view = newView;
  render();
  window.scrollTo({ top: 0 });
}

function render() {
  const s = parseYmd(sel);
  $('#monthLabel').textContent = cap(s.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }));
  $('#jumpDate').value = sel;
  $('#btnToday').hidden = sel === todayStr() && view === 'day';
  $('#tabDay').classList.toggle('on', view === 'day');
  $('#tabWeek').classList.toggle('on', view === 'week');
  renderWeekStrip();
  $('#list').innerHTML = view === 'day' ? dayHtml() : weekHtml();
}

function renderWeekStrip() {
  const start = weekStart(sel);
  const t = todayStr();
  let html = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(start, i);
    const s = ymd(d);
    const pending = data.items.filter((x) => x.date === s && !x.done);
    const late = pending.some(isOverdue);
    html += `<button class="wd ${s === sel ? 'sel' : ''} ${s === t ? 'today' : ''}" data-day="${s}">
      <span class="wd-name">${d.toLocaleDateString('it-IT', { weekday: 'short' }).slice(0, 3)}</span>
      <span class="wd-num">${d.getDate()}</span>
      <span class="wd-dot ${pending.length ? (late ? 'late' : 'has') : ''}"></span>
    </button>`;
  }
  $('#weekDays').innerHTML = html;
}

function section(title, color, items, opts = {}) {
  if (!items.length) return '';
  return `<section class="section"><h2 style="color:${color}">${title}</h2>
    <div class="card">${items.map((i) => itemHtml(i, opts)).join('')}</div></section>`;
}

function dayHtml() {
  const t = todayStr();
  const rel = relDay(sel);
  const title = rel ? `${rel} <span class="muted">· ${dayName(sel)}</span>` : cap(dayName(sel));
  let html = `<div class="day-head">
      <button class="arrow" data-shift="-1" aria-label="Giorno precedente">‹</button>
      <h1>${title}</h1>
      <button class="arrow" data-shift="1" aria-label="Giorno successivo">›</button>
    </div>`;

  const items = itemsOn(sel);
  const pend = items.filter((i) => !i.done).length;
  html += `<p class="summary muted">${pend === 0 ? (items.length ? 'Tutto fatto ✓' : 'Niente in programma') :
    pend === 1 ? '1 cosa da fare' : `${pend} cose da fare`}</p>`;

  if (sel === t) {
    html += section('In ritardo', 'var(--red)', pendingSorted().filter((i) => isOverdue(i) && i.date < t));
  }
  html += items.length
    ? `<section class="section"><div class="card">${items.map((i) => itemHtml(i, { showDay: false })).join('')}</div></section>`
    : `<div class="empty-day">Nessun impegno.<br><span class="small">Tocca <b>＋</b> o dai due colpetti dietro al telefono.<br>Tieni premuto un impegno per spostarlo su un altro giorno.</span></div>`;
  if (sel === t) html += section('Da ricordare', 'var(--orange)', undated());
  return html;
}

function weekHtml() {
  const start = weekStart(sel);
  const end = addDays(start, 6);
  const t = todayStr();
  let html = `<div class="day-head">
      <button class="arrow" data-shift="-7" aria-label="Settimana precedente">‹</button>
      <h1>${start.getDate()} – ${end.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}</h1>
      <button class="arrow" data-shift="7" aria-label="Settimana successiva">›</button>
    </div>`;
  for (let i = 0; i < 7; i++) {
    const s = ymd(addDays(start, i));
    const items = itemsOn(s);
    const rel = relDay(s);
    html += `<section class="section week-day ${s === t ? 'is-today' : ''} ${s < t ? 'past' : ''}">
      <h2><button data-open-day="${s}">${cap(dayName(s, { weekday: 'long', day: 'numeric' }))}
        ${rel ? `<span class="badge">${rel}</span>` : ''}</button></h2>
      ${items.length ? `<div class="card">${items.map((it) => itemHtml(it, { showDay: false })).join('')}</div>`
                     : `<div class="card none" data-open-day="${s}">—</div>`}
    </section>`;
  }
  html += section('Da ricordare', 'var(--orange)', undated());
  return html;
}

function itemHtml(it, { showDay = true } = {}) {
  const when = whenLabel(it, showDay);
  return `<div class="item ${it.done ? 'done' : ''}" data-id="${it.id}">
    <button class="check-btn" data-check="${it.id}" aria-label="${it.done ? 'Riapri' : 'Segna come fatto'}">${it.done ? '✓' : ''}</button>
    <div class="body">
      <div class="title">${it.important && !it.done ? '<span class="bang">❗</span>' : ''}${esc(it.title)}</div>
      ${when ? `<div class="when ${isOverdue(it) ? 'late' : ''}">${it.time ? '🕒' : '📅'} ${esc(when)}</div>` : ''}
      ${it.notes ? `<div class="notes">${esc(it.notes)}</div>` : ''}
    </div></div>`;
}

$('#list').addEventListener('click', (e) => {
  if (Date.now() < ignoreClickUntil) { e.preventDefault(); e.stopPropagation(); return; }
  const check = e.target.closest('[data-check]');
  if (check) {
    const it = findItem(check.dataset.check);
    if (it) { setDone(it, !it.done); commit(); toast(it.done ? 'Fatto ✓' : 'Riaperto'); }
    return;
  }
  const shift = e.target.closest('[data-shift]');
  if (shift) { goTo(ymd(addDays(parseYmd(sel), Number(shift.dataset.shift)))); return; }
  const open = e.target.closest('[data-open-day]');
  if (open) { goTo(open.dataset.openDay, 'day'); return; }
  const row = e.target.closest('.item');
  if (row) openEditor(findItem(row.dataset.id));
});
$('#weekDays').addEventListener('click', (e) => {
  const b = e.target.closest('[data-day]');
  if (b) goTo(b.dataset.day, view === 'week' ? 'day' : view);
});
$('#prevWeek').onclick = () => goTo(ymd(addDays(parseYmd(sel), -7)));
$('#nextWeek').onclick = () => goTo(ymd(addDays(parseYmd(sel), 7)));
$('#btnToday').onclick = () => goTo(todayStr(), 'day');
$('#tabDay').onclick = () => goTo(sel, 'day');
$('#tabWeek').onclick = () => goTo(sel, 'week');
$('#jumpDate').addEventListener('change', (e) => { if (e.target.value) goTo(e.target.value, 'day'); });

// Scorri a destra/sinistra sulla lista per cambiare giorno (o settimana).
let touchX = null, touchY = null;
$('#list').addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; }, { passive: true });
$('#list').addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY;
  touchX = null;
  if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    const step = view === 'week' ? 7 : 1;
    goTo(ymd(addDays(parseYmd(sel), dx < 0 ? step : -step)));
  }
});

// ───────────────────────── Sposta tenendo premuto e trascinando ─────────────────────────
// Tieni premuto un impegno (mezzo secondo), poi trascinalo su un giorno della striscia in alto
// o, nella vista Settimana, sul giorno che vuoi. Sulle frecce ‹ › della striscia cambia settimana.
let ignoreClickUntil = 0;
(function setupDrag() {
  const css = document.createElement('style');
  css.textContent = `
    .item { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
    .drag-ghost { position: fixed; z-index: 2000; pointer-events: none; left: 0; top: 0;
      background: var(--card, #1c1c1e); border-radius: 14px; box-shadow: 0 12px 34px rgba(0,0,0,.45);
      transform: scale(1.04); opacity: .95; width: min(86vw, 420px); }
    .item.drag-source { opacity: .3; }
    body.dragging { overflow: hidden; touch-action: none; }
    body.dragging .wd, body.dragging .week-day, body.dragging #prevWeek, body.dragging #nextWeek { transition: background .12s; }
    .drop-hover { background: var(--accent, #0a84ff) !important; border-radius: 12px; }
    .drop-hover .wd-num, .drop-hover .wd-name, .drop-hover h2 button { color: #fff !important; }
    .drag-hint { position: fixed; left: 50%; transform: translateX(-50%); bottom: calc(env(safe-area-inset-bottom) + 96px);
      z-index: 2001; background: rgba(0,0,0,.8); color: #fff; padding: 8px 14px; border-radius: 16px;
      font: 500 15px -apple-system, system-ui, sans-serif; pointer-events: none; }`;
  document.head.append(css);

  let timer = null, startX = 0, startY = 0, itemId = null, srcEl = null;
  let ghost = null, hint = null, target = null, overArrow = null, arrowTimer = null;

  const targetAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const arrow = el.closest('#prevWeek, #nextWeek');
    if (arrow) return { arrow };
    const wd = el.closest('#weekDays [data-day]');
    if (wd) return { el: wd, day: wd.dataset.day };
    const wk = el.closest('.week-day');
    if (wk) { const d = wk.querySelector('[data-open-day]')?.dataset.openDay; if (d) return { el: wk, day: d }; }
    return null;
  };

  function begin(x, y) {
    const it = findItem(itemId);
    if (!it || !srcEl) return;
    touchX = null;                                   // niente cambio giorno con lo swipe durante il trascinamento
    navigator.vibrate?.(15);
    document.body.classList.add('dragging');
    srcEl.classList.add('drag-source');
    ghost = srcEl.cloneNode(true);
    ghost.classList.remove('drag-source');
    ghost.classList.add('drag-ghost');
    document.body.append(ghost);
    hint = document.createElement('div');
    hint.className = 'drag-hint';
    hint.textContent = view === 'week' ? 'Lascia su un giorno per spostarlo' : 'Portalo su un giorno in alto';
    document.body.append(hint);
    move(x, y);
  }

  function move(x, y) {
    if (!ghost) return;
    ghost.style.transform = `translate(${x - ghost.offsetWidth / 2}px, ${y - 28}px) scale(1.04)`;
    const t = targetAt(x, y);
    if (target?.el) target.el.classList.remove('drop-hover');
    target = t && t.day ? t : null;
    if (target) {
      target.el.classList.add('drop-hover');
      hint.textContent = 'Sposta a ' + (relDay(target.day) || dayName(target.day, { weekday: 'long', day: 'numeric', month: 'long' })).toLowerCase();
    }
    // Fermo sopra una freccia: cambia settimana.
    const a = t && t.arrow ? t.arrow : null;
    if (a !== overArrow) {
      clearTimeout(arrowTimer); overArrow = a;
      if (a) arrowTimer = setTimeout(function flip() {
        sel = ymd(addDays(parseYmd(sel), a.id === 'nextWeek' ? 7 : -7));
        renderWeekStrip();
        arrowTimer = setTimeout(flip, 900);
      }, 600);
    }
  }

  function finish(drop) {
    clearTimeout(timer); timer = null;
    clearTimeout(arrowTimer); overArrow = null;
    if (!ghost) { itemId = null; srcEl = null; return; }
    const day = drop && target ? target.day : null;
    ghost.remove(); hint?.remove(); ghost = hint = null;
    target?.el?.classList.remove('drop-hover'); target = null;
    document.body.classList.remove('dragging');
    srcEl?.classList.remove('drag-source');
    ignoreClickUntil = Date.now() + 450;
    const it = findItem(itemId);
    itemId = null; srcEl = null;
    if (it && day && day !== it.date) {
      it.date = day;
      it.kind = 'impegno';
      if (it.done && day >= todayStr()) setDone(it, false);
      commit();
      toast('Spostato a ' + (relDay(day) || dayName(day, { weekday: 'long', day: 'numeric', month: 'long' })).toLowerCase());
    } else {
      render();
    }
  }

  function press(e, x, y) {
    const row = e.target.closest('.item');
    if (!row || e.target.closest('[data-check]')) return;
    itemId = row.dataset.id; srcEl = row; startX = x; startY = y;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; begin(startX, startY); }, 450);
  }
  function drag(e, x, y) {
    if (ghost) { e.cancelable && e.preventDefault(); move(x, y); return; }
    if (timer && Math.hypot(x - startX, y - startY) > 10) { clearTimeout(timer); timer = null; itemId = null; srcEl = null; }
  }

  // Dita (iPhone)
  $('#list').addEventListener('touchstart', (e) => { if (e.touches.length === 1) press(e, e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
  document.addEventListener('touchmove', (e) => drag(e, e.touches[0].clientX, e.touches[0].clientY), { passive: false });
  document.addEventListener('touchend', () => finish(true));
  document.addEventListener('touchcancel', () => finish(false));
  // Mouse (computer)
  $('#list').addEventListener('mousedown', (e) => { if (e.button === 0) press(e, e.clientX, e.clientY); });
  document.addEventListener('mousemove', (e) => drag(e, e.clientX, e.clientY));
  document.addEventListener('mouseup', () => finish(true));
  // Niente menu di sistema con la pressione lunga.
  $('#list').addEventListener('contextmenu', (e) => { if (e.target.closest('.item')) e.preventDefault(); });
})();

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), Math.max(2200, msg.length * 75));
}

// ── Editor manuale
let editing = null;
function openEditor(it) {
  editing = it || null;
  $('#editTitle').textContent = it ? 'Modifica' : 'Nuovo';
  $('#fTitle').value = it?.title || '';
  // Un elemento nuovo parte dal giorno che stai guardando.
  $('#fDate').value = it ? (it.date || '') : (view === 'day' ? sel : '');
  $('#fTime').value = it?.time || '';
  $('#fImportant').checked = !!it?.important;
  $('#fNotes').value = it?.notes || '';
  const kind = it?.kind || (it ? 'promemoria' : (view === 'day' ? 'impegno' : 'promemoria'));
  document.querySelector(`input[name=kind][value=${kind}]`).checked = true;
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
// Spiega in parole semplici perché GitHub ha rifiutato.
function ghError(status) {
  if (status === 401) return 'Token GitHub non valido o scaduto: creane uno nuovo e incollalo in ⚙︎.';
  if (status === 403 || status === 404) return 'Il token GitHub non ha il permesso "Gists: Read and write" (o l\'ID del Gist è sbagliato).';
  if (status === 422) return 'GitHub ha rifiutato i dati: riprova tra poco.';
  return `GitHub ha risposto con errore ${status}.`;
}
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
      if (!r.ok) throw new Error(ghError(r.status));
      settings.gistId = (await r.json()).id;
      store.set('settings', settings);
      toast('Sincronizzazione attivata');
    } else {
      const r = await fetch(`https://api.github.com/gists/${settings.gistId}`, {
        method: 'PATCH', headers: ghHeaders(), body: JSON.stringify({ files: { [GIST_FILE]: { content } } }),
      });
      if (!r.ok) throw new Error(ghError(r.status));
    }
    setSync('ok');
  } catch (err) {
    console.warn('push', err); setSync('err');
    toast(err.message.startsWith('Failed to fetch') ? 'Sincronizzazione: niente connessione.' : err.message);
  }
}

/** Scarica la copia online se è più recente (es. aperta da Safari invece che dall'icona). */
async function pull() {
  if (!settings.ghToken || !settings.gistId) return;
  try {
    setSync('busy');
    const r = await fetch(`https://api.github.com/gists/${settings.gistId}`, { headers: ghHeaders(), cache: 'no-store' });
    if (!r.ok) throw new Error(ghError(r.status));
    const file = (await r.json()).files?.[GIST_FILE];
    if (file?.content) {
      const remote = JSON.parse(file.content);
      if ((remote.updatedAt || 0) > (data.updatedAt || 0)) { data = remote; store.set('agenda', data); render(); }
      else if ((remote.updatedAt || 0) < (data.updatedAt || 0)) { await push(); }
    }
    setSync('ok');
  } catch (err) {
    console.warn('pull', err); setSync('err');
    toast(err.message.startsWith('Failed to fetch') ? 'Sincronizzazione: niente connessione.' : err.message);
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
- Risolvi le date relative ("domani", "venerdì", "tra due settimane"; "stasera" = 20:00 se non specificato)
  usando il calendario nel <contesto>: copia da lì la data del giorno nominato.
- Per date più lontane ("il 14 del mese prossimo", "il 3 marzo") parti da oggi; una data senza anno è la prossima
  volta che arriva (a dicembre, "il 14 gennaio" è dell'anno prossimo). Mai una data già passata, salvo richiesta esplicita.
- Se l'utente nomina un giorno o una data, "date" NON deve mai essere null né la data di oggi (a meno che dica "oggi").
  "date" nel formato YYYY-MM-DD, "time" nel formato HH:MM (24 ore) oppure null.
- Il titolo usa SOLO le parole dell'utente, senza aggiungere niente: "aggiornamento curriculum lunedì" → "Aggiornamento curriculum".
  Massimo 5 parole. Non inventare dettagli, scopi o note: "notes" è null se l'utente non detta una nota esplicita.
- Puoi fare più azioni insieme.
- Se ti chiede cosa ha in programma (oggi, domani, questa settimana, un giorno preciso), rispondi elencando a voce
  gli impegni di quei giorni, in ordine di orario.
- "reply" viene letta ad alta voce: frasi brevi in italiano parlato, niente elenchi puntati, niente emoji, niente id.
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
    // Calendario già calcolato: il modello non deve fare conti sui giorni della settimana.
    'Calendario dei prossimi giorni (usa queste date, non calcolarle):'];
  for (let k = 0; k < 15; k++) {
    const d = addDays(now, k);
    const tag = k === 0 ? ' (oggi)' : k === 1 ? ' (domani)' : k === 2 ? ' (dopodomani)' : '';
    lines.push(`${d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })}${tag} = ${ymd(d)}`);
  }
  lines.push('"Lunedì", "martedì" ecc. senza altre indicazioni = il primo giorno con quel nome DOPO oggi.',
    'Lista attuale (da fare):');
  const p = pendingSorted();
  if (!p.length) lines.push('(vuota)');
  for (const i of p) {
    let l = `- [${i.id}] ${i.title} | ${i.kind}`;
    if (i.date) l += ` | ${dayName(i.date, { weekday: 'long' })} ${i.date}${i.time ? ' ' + i.time : ''}`;
    if (i.important) l += ' | importante';
    if (i.notes) l += ` | note: ${i.notes}`;
    lines.push(l);
  }
  const done = data.items.filter((i) => i.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)).slice(0, 8);
  if (done.length) { lines.push('Completati di recente:'); done.forEach((i) => lines.push(`- [${i.id}] ${i.title}`)); }
  lines.push('</contesto>');
  return lines.join('\n');
}

// Accetta anche i formati che il modello a volte restituisce (2026-12-21T11:30, 21/12/2026, 21-12-2026),
// così una data detta a voce non va persa e l'impegno non finisce senza giorno.
function validDate(s) {
  if (typeof s !== 'string') return null;
  s = s.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (m) return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  return null;
}
// Accetta "11:30", "11.30", "11:30:00", "T11:30".
function validTime(s) {
  if (typeof s !== 'string') return null;
  const m = s.match(/(\d{1,2})[:.](\d{2})/);
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return `${pad(+m[1])}:${m[2]}`;
}
// Se il modello mette l'ora dentro "date" (es. 2026-12-21T11:30) e lascia "time" vuoto, la recupera.
const timeFrom = (a) => validTime(a.time) || (typeof a.date === 'string' && /T\d/.test(a.date) ? validTime(a.date.split('T')[1]) : null);

// ───── Lettura diretta di giorno e ora dalla frase (rete di sicurezza se l'AI sbaglia la data) ─────
const WEEKDAYS = ['domenica', 'lunedi', 'martedi', 'mercoledi', 'giovedi', 'venerdi', 'sabato'];
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
function parseWhen(text) {
  const t = ' ' + String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') + ' ';
  const now = new Date(); now.setHours(0, 0, 0, 0);
  let date = null, m;
  if (/\bdopodomani\b/.test(t)) date = addDays(now, 2);
  else if (/\bdomani\b/.test(t)) date = addDays(now, 1);
  else if (/\b(oggi|stasera|stamattina|stanotte)\b/.test(t)) date = now;
  if (!date) {
    m = t.match(/\b(\d{1,2})\s*(?:di\s+)?(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/);
    if (m) {
      date = new Date(now.getFullYear(), MONTHS.indexOf(m[2]), +m[1]);
      if (date < now) date.setFullYear(date.getFullYear() + 1);
    }
  }
  if (!date && (m = t.match(/\b(?:il|lo|l')\s*(\d{1,2})\b(?!\s*[:.]\d)(?!\s*(?:e|ore))/))) {
    const day = +m[1];
    if (day >= 1 && day <= 31) {
      const nextMonth = /\bmese prossimo\b|\bprossimo mese\b/.test(t);
      date = new Date(now.getFullYear(), now.getMonth() + (nextMonth ? 1 : 0), day);
      if (!nextMonth && date < now) date = new Date(now.getFullYear(), now.getMonth() + 1, day);
    }
  }
  if (!date) {
    for (let w = 0; w < 7; w++) {
      if (new RegExp('\\b' + WEEKDAYS[w] + '\\b').test(t)) {
        let diff = (w - now.getDay() + 7) % 7;
        if (diff === 0) diff = 7;
        if (/\b(settimana prossima|prossima settimana)\b/.test(t) && diff < 7) diff += 7;
        date = addDays(now, diff);
        break;
      }
    }
  }
  let time = null;
  m = t.match(/\b(?:alle|all'|ore|per le|verso le)\s*(\d{1,2})(?:\s*[:.,]\s*(\d{2})|\s+e\s+(mezza|mezzo|un quarto|tre quarti|\d{1,2}))?/);
  if (m) {
    let h = +m[1], min = 0;
    if (m[2]) min = +m[2];
    else if (m[3]) min = /mezz/.test(m[3]) ? 30 : m[3] === 'un quarto' ? 15 : m[3] === 'tre quarti' ? 45 : +m[3];
    if (h >= 1 && h < 12 && /\b(pomeriggio|sera|stasera)\b/.test(t)) h += 12;
    if (h <= 23 && min <= 59) time = `${pad(h)}:${pad(min)}`;
  }
  if (!time && (m = t.match(/\b(\d{1,2})[:.](\d{2})\b/)) && +m[1] <= 23 && +m[2] <= 59) time = `${pad(+m[1])}:${m[2]}`;
  return { date: date ? ymd(date) : null, time };
}

// Frase di conferma scritta dall'app (non dall'AI): niente ragionamenti strani nel riquadro.
function whenWords(date, time) {
  if (!date) return '';
  const day = (relDay(date) || dayName(date, { weekday: 'long', day: 'numeric', month: 'long' })).toLowerCase();
  return ` ${day}${time ? ' alle ' + time : ''}`;
}

function applyActions(actions, userText = '') {
  let changed = 0, lastDate = null;
  const done = [];
  for (const a of actions || []) {
    if (a.op === 'add') {
      if (!a.title?.trim()) continue;
      let date = validDate(a.date);
      let time = date ? timeFrom(a) : null;
      // Se nella frase c'è un giorno chiaro e l'AI ha messo un'altra data (o nessuna), vince la frase.
      const adds = (actions || []).filter((x) => x.op === 'add').length;
      if (adds === 1 && userText) {
        const w = parseWhen(userText);
        if (w.date && w.date !== date) { date = w.date; time = w.time || time; }
        else if (w.time && date && !time) time = w.time;
        if (w.date) a.kind = 'impegno';
        // Niente libertà: se l'AI ha inventato il titolo, usa le tue parole e scarta le sue note.
        if (titleInvented(a.title, userText)) {
          const mine = titleFrom(userText);
          if (mine) { a.title = mine; a.notes = null; }
        }
      }
      addItem({ title: a.title.trim(), kind: a.kind === 'impegno' ? 'impegno' : 'promemoria', date,
                time: date ? time : null, notes: a.notes?.trim() || null, important: !!a.important });
      done.push(`Segnato: ${a.title.trim()}${whenWords(date, date ? time : null)}.`);
      if (date) lastDate = date;
      changed++;
      continue;
    }
    const it = findItem(a.id);
    if (!it) continue;
    if (a.op === 'done') { setDone(it, true); done.push(`Fatto: ${it.title}.`); }
    else if (a.op === 'undone') { setDone(it, false); done.push(`Riaperto: ${it.title}.`); }
    else if (a.op === 'delete') { removeItem(it); done.push(`Cancellato: ${it.title}.`); }
    else if (a.op === 'update') {
      if (a.title?.trim()) it.title = a.title.trim();
      if (a.kind === 'impegno' || a.kind === 'promemoria') it.kind = a.kind;
      if (a.clearDate) { it.date = null; it.time = null; }
      if (validDate(a.date)) { it.date = a.date; it.time = ('time' in a || /T\d/.test(a.date)) ? timeFrom(a) : it.time; lastDate = a.date; }
      else if ('time' in a && it.date) it.time = validTime(a.time);
      if ('notes' in a) it.notes = a.notes?.trim() || null;
      if (typeof a.important === 'boolean') it.important = a.important;
      done.push(`Aggiornato: ${it.title}${whenWords(it.date, it.time)}.`);
    }
    changed++;
  }
  // Dopo la conversazione mostra il giorno dell'ultimo impegno aggiunto o spostato.
  if (lastDate) { sel = lastDate; view = 'day'; }
  if (changed) commit();
  return done;
}

// Estrae l'oggetto JSON anche se il modello ci mette del testo intorno.
function extractJSON(text) {
  try { return JSON.parse(text); } catch {}
  const start = text.indexOf('{"reply"') >= 0 ? text.indexOf('{"reply"') : text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) { try { return JSON.parse(text.slice(start, end + 1)); } catch {} }
  return null;
}
// Una risposta che sembra un ragionamento interno del modello, non una frase per te.
const looksLikeThinking = (r) => !r || r.length > 300 ||
  /\b(wait|let's|let me|the user|contesto|context|calendario fornito|json|actions?)\b/i.test(r);

// Se l'AI non ha dato azioni utilizzabili ma la frase contiene un giorno, segna l'impegno lo stesso.
function fallbackAdd(userText) {
  const w = parseWhen(userText);
  if (!w.date || /\?|\b(cosa|che cosa|quando|quali|ho in programma)\b/i.test(userText)) return null;
  const title = titleFrom(userText);
  if (!title) return null;
  return [{ op: 'add', title, kind: 'impegno', date: w.date, time: w.time }];
}

/** Titolo preso dalle tue parole: toglie solo "aggiungimi", giorno e ora. */
function titleFrom(userText) {
  // Confini di parola che funzionano anche con le lettere accentate (lunedì, martedì…).
  const W = (x) => new RegExp(`(?<![\\p{L}\\d])(?:${x})(?![\\p{L}\\d])`, 'giu');
  let title = ' ' + userText + ' ';
  title = title
    .replace(W(`(?:alle|all'|ore|per le|verso le)\\s*\\d{1,2}(?:\\s*[:.,]\\s*\\d{2}|\\s+e\\s+(?:mezza|mezzo|un quarto|tre quarti|\\d{1,2}))?`), ' ')
    .replace(W(`\\d{1,2}[:.]\\d{2}`), ' ')
    .replace(W(`(?:il|lo|l'|per il|del)?\\s*\\d{1,2}(?:\\s*(?:di\\s+)?(?:gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre))?`), ' ')
    .replace(W(`(?:del|il)?\\s*(?:mese|settimana)\\s+prossim[oa]|prossim[oa]\\s+(?:mese|settimana)`), ' ')
    .replace(W(`oggi|domani|dopodomani|stasera|stamattina|luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica|prossim[oa]`), ' ')
    .replace(W(`aggiungimi|aggiungi|segnami|segna|mettimi|metti|ricordami di|ricordami|inserisci|scrivimi|scrivi`), ' ')
    .replace(W(`del pomeriggio|di pomeriggio|di sera|di mattina|la mattina|il pomeriggio`), ' ')
    .replace(/[\s,.:;]+/g, ' ').trim()
    .replace(W(`il|lo|la|per|di|del|a|e`) , (m, off, str) => (off === 0 || off + m.length >= str.length ? '' : m))
    .replace(/\s+/g, ' ').trim();
  if (!title) return '';
  return title[0].toUpperCase() + title.slice(1);
}

/** true se il titolo dell'AI aggiunge parole che non hai detto, o è troppo lungo. */
function titleInvented(aiTitle, userText) {
  const words = (x) => String(x).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) || [];
  const said = new Set(words(userText));
  const extra = words(aiTitle).filter((w) => w.length > 3 && !said.has(w) && !said.has(w.slice(0, -1)) &&
    ![...said].some((s) => s.length > 3 && (s.startsWith(w.slice(0, 5)) || w.startsWith(s.slice(0, 5)))));
  return words(aiTitle).length > 6 || extra.length > 1;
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
    if (r.status === 503 || /overloaded|high demand/i.test(msg)) throw new Error('Gemini è pieno in questo momento (succede soprattutto la sera): riprova tra qualche minuto. Le aggiunte nuove funzionano lo stesso.');
    if (r.status === 429) throw new Error('Limite gratuito di Gemini raggiunto: riprova tra un minuto (o domani se è il limite giornaliero). Intanto puoi aggiungere a mano con ＋.');
    if (r.status === 400 && /API key/i.test(msg)) throw new Error('La chiave Gemini non è valida.');
    if (r.status === 404) throw new Error(`Il modello “${settings.model}” non è disponibile: scegline un altro nelle Impostazioni.`);
    throw new Error(`Gemini: ${msg}`);
  }
  const text = (json.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  let out = extractJSON(text);
  const garbled = !out || (!(out.actions || []).length && looksLikeThinking(out.reply));
  if (!out) out = { reply: '', actions: [] };
  if (garbled) out.actions = fallbackAdd(userText) || [];
  aiHistory.push(turn, { role: 'model', parts: [{ text: JSON.stringify(out) }] });
  const done = applyActions(out.actions, userText);
  // Con delle modifiche la conferma la scrive l'app; per le domande usa la risposta dell'AI, se è pulita.
  if (done.length) return done.join(' ');
  if (!looksLikeThinking(out.reply)) return out.reply.trim();
  return 'Non ho capito bene, puoi ripetere?';
}

// ───────────────────────── Voce: sintesi (l'assistente parla) ─────────────────────────
const TTS = 'speechSynthesis' in window;
let ttsUnlocked = false;
let voices = [];

function loadVoices() {
  if (!TTS) return;
  voices = speechSynthesis.getVoices().filter((v) => (v.lang || '').replace('_', '-').toLowerCase().startsWith('it'));
}
if (TTS) { loadVoices(); speechSynthesis.addEventListener?.('voiceschanged', loadVoices); }

function chosenVoice() {
  if (!voices.length) loadVoices();
  return voices.find((v) => v.voiceURI === settings.voiceURI)
    || voices.find((v) => /premium|enhanced|avanzat/i.test(v.name))
    || voices.find((v) => /alice|federica|luca|paola/i.test(v.name))
    || voices[0] || null;
}

/** Safari su iPhone fa parlare la pagina solo dopo un tocco: va "sbloccata" dentro un gesto. */
function unlockTTS() {
  if (!TTS || ttsUnlocked) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  speechSynthesis.speak(u);
  ttsUnlocked = true;
}

function speakRaw(text, onDone) {
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'it-IT';
  const v = chosenVoice();
  if (v) u.voice = v;
  u.rate = 1;
  let finished = false;
  const done = () => { if (finished) return; finished = true; clearTimeout(watchdog); onDone?.(); };
  u.onend = done;
  u.onerror = done;
  // Se iOS "dimentica" di avvisare la fine, andiamo avanti comunque.
  const watchdog = setTimeout(done, 4000 + text.length * 85);
  // Piccola pausa: dopo il microfono iOS deve rimettere l'audio sull'altoparlante.
  setTimeout(() => { speechSynthesis.speak(u); if (speechSynthesis.paused) speechSynthesis.resume(); }, 300);
}

function speak(text) {
  if (!settings.speak || !TTS) { afterReply(); return; }
  setPhase('speaking');
  speakRaw(text, () => { if (phase === 'speaking') afterReply(); });
}

// ───────────────────────── Voce: ascolto ─────────────────────────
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
  if (TTS) speechSynthesis.cancel();
  liveText = '';
  $('#live').textContent = '';
  rec = new SR();
  rec.lang = 'it-IT';
  rec.interimResults = true;
  rec.continuous = false;
  rec.onresult = (e) => {
    liveText = Array.from(e.results).map((r) => r[0].transcript).join('');
    $('#live').textContent = liveText;
    armSilence(1600);   // pausa dopo l'ultima parola = frase finita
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

function afterReply() {
  if (settings.continuous && SR && $('#assistant').open) listen(); else setPhase('idle');
}

function updateVoiceToggle() {
  $('#btnVoiceToggle').textContent = settings.speak ? '🔊' : '🔇';
  $('#btnVoiceToggle').setAttribute('aria-label', settings.speak ? 'Voce attiva' : 'Voce disattivata');
}

function openAssistant() {
  unlockTTS();
  aiHistory = [];
  $('#chat').querySelectorAll('.bubble').forEach((b) => b.remove());
  $('#hints').hidden = false;
  updateVoiceToggle();
  $('#assistant').showModal();
  setPhase('idle');
  if (SR) listen(); else setTimeout(() => $('#typeInput').focus(), 100);
}
function closeAssistant() {
  stopListening();
  if (TTS) speechSynthesis.cancel();
  setPhase('idle');
  $('#assistant').close();
  render();
}

$('#btnTalk').onclick = openAssistant;
// Il pulsante Parla non serve più: si parla con il doppio tocco sul retro (Comando Rapido). Resta solo ＋.
$('#btnTalk').style.display = 'none';
document.querySelector('nav.bottom').style.justifyContent = 'flex-end';
$('#btnCloseAssistant').onclick = closeAssistant;
$('#assistant').addEventListener('cancel', (e) => { e.preventDefault(); closeAssistant(); });
$('#btnVoiceToggle').onclick = () => {
  unlockTTS();
  settings.speak = !settings.speak;
  store.set('settings', settings);
  updateVoiceToggle();
  if (!settings.speak && TTS) speechSynthesis.cancel();
  toast(settings.speak ? 'Risposte a voce attive' : 'Risposte solo scritte');
};
$('#btnMic').onclick = () => {
  unlockTTS();
  if (phase === 'listening') { rec ? rec.stop() : setPhase('idle'); }
  else if (phase === 'speaking') { speechSynthesis.cancel(); listen(); }
  else if (phase === 'idle') listen();
};
$('#typeForm').addEventListener('submit', (e) => {
  e.preventDefault();
  unlockTTS();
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
  sel.innerHTML = all.map((m) => `<option value="${esc(m)}">${esc(m)}${m === 'gemini-flash-lite-latest' ? ' (consigliato)' : ''}</option>`).join('');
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

function fillVoices() {
  loadVoices();
  const current = chosenVoice();
  $('#sVoice').innerHTML = voices.length
    ? voices.map((v) => `<option value="${esc(v.voiceURI)}">${esc(v.name)}</option>`).join('')
    : '<option value="">Voce italiana predefinita</option>';
  if (current) $('#sVoice').value = current.voiceURI;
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
  fillVoices();
  loadModels(settings.geminiKey);
  $('#settings').showModal();
};
$('#sGeminiKey').addEventListener('change', (e) => loadModels(e.target.value.trim()));
$('#sVoice').addEventListener('change', (e) => { settings.voiceURI = e.target.value; });
$('#btnTestVoice').onclick = () => {
  unlockTTS();
  settings.voiceURI = $('#sVoice').value;
  if (!TTS) { toast('Questo browser non può leggere ad alta voce'); return; }
  speakRaw('Ciao! Sono l\'assistente di Agenda. Domani alle dieci hai il dentista.');
};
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
    voiceURI: $('#sVoice').value || settings.voiceURI,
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

// ───────────────────────── Comando Rapido ─────────────────────────
// Il Comando Rapido dell'iPhone detta la frase e apre .../agenda/?say=<frase>.
// Qui la pagina scarica prima la copia online, poi la manda all'AI e mostra la risposta.
function showSayCard(title, text, isError) {
  document.getElementById('sayCard')?.remove();
  const card = document.createElement('div');
  card.id = 'sayCard';
  card.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(env(safe-area-inset-top) + 12px);z-index:1000;' +
    'padding:16px 18px;border-radius:18px;background:' + (isError ? '#ff3b30' : '#0a84ff') + ';color:#fff;' +
    'font:500 17px/1.35 -apple-system,system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35)';
  const t = document.createElement('div'); t.style.cssText = 'font-size:13px;opacity:.85;margin-bottom:4px'; t.textContent = title;
  const b = document.createElement('div'); b.textContent = text;
  card.append(t, b);
  card.onclick = () => card.remove();
  document.body.append(card);
  if (!isError) setTimeout(() => card.remove(), 9000);
}

/** true se la frase chiede di modificare qualcosa che c'è già, o è una domanda. */
function needsAI(text) {
  const t = ' ' + text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') + ' ';
  return /\?/.test(t) ||
    /\b(sposta|spostami|sposti|rimanda|rinvia|anticipa|posticipa|cambia|cambiami|modifica|correggi|rinomina|cancella|cancellami|elimina|togli|toglimi|rimuovi|annulla|annullato|annullata|completato|completata|segna come|ho fatto|ho finito|ho gia|fatto il|fatta la|fatto la|fatti|non devo piu|non c'e piu|salta|saltato)\b/.test(t) ||
    /^\s*(cosa|che cosa|cos'|quando|quali|quale|quanti|dimmi|leggimi|ho qualcosa|ho impegni|che ho)\b/.test(t.trim());
}

/** Aggiunge senza passare da Gemini: giorno, ora e titolo li legge l'app dalla frase. */
function addLocally(text) {
  const w = parseWhen(text);
  const title = titleFrom(text) || text.trim();
  const done = applyActions([{ op: 'add', title, kind: w.date ? 'impegno' : 'promemoria', date: w.date, time: w.time }], text);
  render();
  return done.join(' ') || 'Non ho capito, puoi ripetere?';
}

async function handleSay(text) {
  showSayCard('Hai detto', `“${text}”`);
  try {
    await pull();                       // prima i dati aggiornati, così non sovrascrivi niente
    // Le aggiunte le fa l'app da sola (veloce, funziona anche se Gemini è pieno).
    // Gemini serve solo per spostare, cancellare, segnare come fatto o rispondere a domande.
    const reply = needsAI(text) ? await askAI(text) : addLocally(text);
    render();
    showSayCard(`Hai detto: “${text}”`, reply);
    if (settings.speak && TTS) { try { speakRaw(reply); } catch {} }
  } catch (err) {
    showSayCard('Non ci sono riuscito', err.message || String(err), true);
  }
}

const sayParam = new URLSearchParams(location.search).get('say');
if (sayParam && sayParam.trim()) {
  history.replaceState(null, '', location.pathname);
  handleSay(sayParam.trim());
} else {
  pull();
}
// Quando riapri l'app: torna a oggi se era cambiato il giorno, e controlla la copia online.
let lastToday = todayStr();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (todayStr() !== lastToday) { lastToday = todayStr(); sel = lastToday; view = 'day'; }
  render(); pull();
});
setInterval(() => { if (!$('#editor').open) render(); }, 60_000);
// Apertura diretta dell'assistente: .../#parla (usato dal widget).
if (location.hash === '#parla') { history.replaceState(null, '', location.pathname); setTimeout(openAssistant, 300); }
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
