const $ = (s, r = document) => r.querySelector(s);
const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
async function api(url, body) {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && ME && !url.startsWith('/api/login')) sessionLost();
  if (!r.ok) throw new Error(j.error || r.status); return j;
}
// ---------- session: when it has expired, ask for the password on top of the page instead of losing the editor tabs ----------
let ME = null, sessChk = 0;
function sessionLost() {
  const l = $('#login'); if (!l.hidden) return;
  l.classList.add('wd-relogin'); $('.wd-lead').textContent = 'Deine Sitzung ist abgelaufen. Melde dich wieder an. Offene Editor-Tabs bleiben erhalten.';
  $('#lu').value = ME; $('#lp').value = ''; $('#le').textContent = ''; l.hidden = false; $('#lp').focus();
}
async function checkSession() { // called when a terminal connection drops
  if (!ME || Date.now() - sessChk < 5000) return; sessChk = Date.now();
  try { const me = await api('/api/me'); if (!me.user) sessionLost(); } catch {}
}
let toastT; function toast(msg, ms = 2500, kind = 'info') { const t = $('#toast'); t.textContent = msg; t.dataset.k = kind; t.hidden = false; clearTimeout(toastT); if (ms) toastT = setTimeout(() => t.hidden = true, ms); }

// ---------- look: fonts, icons (inline SVG on a 24px grid), terminal colours ----------
const MONO = '"Atkinson Hyperlegible Mono", ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace';
const TERM_THEME = {
  background: '#0a0f0d', foreground: '#dcdccf', cursor: '#e2ab4b', cursorAccent: '#0a0f0d', selectionBackground: 'rgba(226,171,75,.3)',
  scrollbarSliderBackground: 'rgba(150,163,155,.18)', scrollbarSliderHoverBackground: 'rgba(150,163,155,.32)', scrollbarSliderActiveBackground: 'rgba(226,171,75,.45)',
  black: '#1a2521', red: '#f07565', green: '#8ecf8a', yellow: '#e2ab4b', blue: '#7fb4dc', magenta: '#c9a0dc', cyan: '#6fc9b8', white: '#cfd2c6',
  brightBlack: '#64746c', brightRed: '#f79a8c', brightGreen: '#abe0a6', brightYellow: '#f0c577', brightBlue: '#a3ccea', brightMagenta: '#dcbdea', brightCyan: '#97ddd0', brightWhite: '#f4f2e8',
};
const FILE = '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>';
const FOLDER = '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>';
const IC = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  file: FILE, doc: FILE + '<path d="M9 13h6M9 17h6"/>', filePlus: FILE + '<path d="M12 12v6M9 15h6"/>',
  folder: FOLDER, folderPlus: FOLDER + '<path d="M12 11v6M9 14h6"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>', upload: '<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-4.5-4.5L7 20"/>',
  video: '<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
  template: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 9v12"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>',
  up: '<path d="m6 14.5 6-6 6 6"/>', down: '<path d="m6 9.5 6 6 6-6"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M4 4l16 16M9.9 5.2A9.5 9.5 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.3 6.3C3.6 8.1 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 4.6-1.2M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  back: '<path d="m14.5 6-6 6 6 6"/>', fwd: '<path d="m9.5 6 6 6-6 6"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  expand: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>', minimize: '<path d="M5 18h14"/>',
  save: '<path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8V3M7 21v-7h10v7"/>',
  wrap: '<path d="M4 6h16M4 12h13a3 3 0 0 1 0 6h-4M4 18h5M15 15.5 12.5 18l2.5 2.5"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  grip: '<g fill="currentColor" stroke="none"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></g>',
};
function icon(name, cls) { const s = el('span', 'wd-ico' + (cls ? ' ' + cls : '')); s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${IC[name] || IC.file}</svg>`; return s; }
document.querySelectorAll('[data-ico]').forEach((e) => e.prepend(icon(e.dataset.ico)));
const KINDS = [
  ['k-code', 'code', /\.(m?js|cjs|tsx?|jsx|py|sh|bash|zsh|c|h|cpp|hpp|cs|rs|go|java|kt|rb|php|html?|s?css|json|ya?ml|toml|xml|sql|lua|vue|svelte|ini|conf|env)$/i],
  ['k-img', 'image', /\.(png|jpe?g|gif|svg|webp|bmp|ico|avif)$/i], ['k-av', 'music', /\.(mp3|wav|flac|ogg|m4a|opus)$/i], ['k-av', 'video', /\.(mp4|mkv|webm|mov|avi)$/i],
  ['k-arc', 'archive', /\.(zip|tar|gz|tgz|bz2|xz|zst|7z|rar|deb|rpm|xpi|jar|iso)$/i], ['k-doc', 'doc', /\.(txt|md|pdf|docx?|odt|rtf|log|csv|xlsx?|pptx?)$/i],
];
const kindOf = (it) => (it.dir ? ['k-dir', 'folder'] : KINDS.find((k) => k[2].test(it.name)) || ['k-file', 'file']);

// ---------- dialogs (replace the browser's prompt/confirm) ----------
// value given -> text input, resolves to the string or null; otherwise resolves to true/false
function dialog({ title, text, value, ok = 'OK', danger = false }) {
  return new Promise((done) => {
    const prev = document.activeElement, ask = value != null;
    const ov = el('div', 'wd-dlg'), box = el('form', 'wd-dlgbox'), inp = ask ? el('input') : null;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title);
    box.append(el('h2', '', title)); if (text) box.append(el('p', '', text));
    if (inp) { inp.value = value; inp.spellcheck = false; inp.autocomplete = 'off'; inp.setAttribute('aria-label', title); box.append(inp); }
    const btns = el('div', 'wd-dlgbtns'), no = el('button', '', 'Abbrechen'), yes = el('button', 'wd-primary' + (danger ? ' wd-danger' : ''), ok);
    no.type = 'button'; btns.append(no, yes); box.append(btns); ov.append(box); document.body.append(ov);
    const fin = (v) => { removeEventListener('keydown', key, true); ov.remove(); prev && prev.focus && prev.focus(); done(v); };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fin(ask ? null : false); }
      else if (e.key === 'Tab') { const f = [...box.querySelectorAll('input,button')], i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); }
    };
    addEventListener('keydown', key, true);
    box.onsubmit = (e) => { e.preventDefault(); fin(ask ? inp.value : true); };
    no.onclick = () => fin(ask ? null : false);
    ov.onmousedown = (e) => { if (e.target === ov) fin(ask ? null : false); };
    if (inp) { inp.focus(); const dot = value.lastIndexOf('.'); inp.setSelectionRange(0, dot > 0 ? dot : value.length); } else (danger ? no : yes).focus();
  });
}
const fmt = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';
const join = (a, b) => (a === '/' ? '' : a) + '/' + b;
const parent = (p) => p.replace(/\/[^/]*$/, '') || '/';
let HOME = '/';

// ---------- upload (drag&drop, incl. folders) ----------
async function entriesFromDrop(dt) {
  const out = [];
  const walk = async (en, pre) => {
    if (en.isFile) await new Promise((ok) => en.file((f) => { out.push({ f, rel: pre + f.name }); ok(); }, ok));
    else { const rd = en.createReader(); let all = []; for (;;) { const b = await new Promise((ok, no) => rd.readEntries(ok, no)); if (!b.length) break; all = all.concat(b); } for (const c of all) await walk(c, pre + en.name + '/'); }
  };
  const ens = [...dt.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  for (const e of ens) await walk(e, '');
  return out;
}
function upload(dest, list) {
  return new Promise((ok) => {
    if (!list.length) return ok();
    const fd = new FormData(); list.forEach(({ f, rel }) => fd.append('f', f, rel));
    const x = new XMLHttpRequest(); x.open('POST', '/api/upload?path=' + encodeURIComponent(dest));
    x.upload.onprogress = (e) => toast(`Lade hoch… ${Math.round(100 * e.loaded / e.total)}% (${list.length} Datei${list.length > 1 ? 'en' : ''})`, 0);
    x.onload = () => { if (x.status === 401) sessionLost(); x.status < 300 ? toast('Hochgeladen', 2500, 'ok') : toast('Hochladen fehlgeschlagen (Fehler ' + x.status + ')', 5000, 'err'); ok(); };
    x.onerror = () => { toast('Hochladen fehlgeschlagen. Verbindung prüfen und erneut versuchen.', 5000, 'err'); ok(); };
    x.send(fd);
  });
}

// ---------- file browser ----------
const instances = new Set();
// view settings shared by both file browsers, remembered in this browser
let SHOW_HIDDEN = localStorage.wdHidden === '1', SORT = { key: 'name', dir: 1 }, HOMEDIRS = null;
try { const o = JSON.parse(localStorage.wdSort); if (['name', 'size', 'mtime'].includes(o.key) && (o.dir === 1 || o.dir === -1)) SORT = { key: o.key, dir: o.dir }; } catch {}
const cmpName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const setHidden = (v) => { SHOW_HIDDEN = v; localStorage.wdHidden = v ? '1' : '0'; instances.forEach((b) => b.redraw()); };
// sidebar: only show the standard folders that exist in the home directory
function syncPlaces(dirs) { if (dirs) HOMEDIRS = dirs; document.querySelectorAll('.side div[data-rel]').forEach((d) => d.hidden = !HOMEDIRS || !HOMEDIRS.has(d.dataset.rel)); }
function Browser(root, { detailed }) {
  const S = { path: HOME, items: [], view: [], sel: new Set(), hist: [], fwd: [], grid: false, last: null };
  const places = [['Home', '', 'home'], ['Desktop', 'Desktop', 'monitor'], ['Documents', 'Documents', 'doc'], ['Downloads', 'Downloads', 'download'], ['Music', 'Music', 'music'], ['Pictures', 'Pictures', 'image'], ['Videos', 'Videos', 'video'], ['Public', 'Public', 'globe'], ['Templates', 'Templates', 'template']];
  root.textContent = ''; root.className = 'fb' + (detailed ? '' : ' compact');
  const side = el('div', 'side'), fm = el('div', 'fm'), tool = el('div', 'tool'), list = el('div', 'list');
  root.append(side, fm); fm.append(tool, list);
  const btn = (ic, title, fn, label) => { const b = el('button'); b.append(icon(ic)); if (label) b.append(el('span', 'wd-lbl', label)); b.title = title; b.setAttribute('aria-label', title); b.onclick = fn; tool.append(b); return b; };
  const sep = () => tool.append(el('span', 'wd-sep'));
  let back, fwdB, dlB, renB, delB, edB, viewB, hidB;
  back = btn('back', 'Zurück zum vorherigen Ordner', () => go(S.hist.pop(), 'back')); fwdB = btn('fwd', 'Wieder vor (nach „Zurück“)', () => go(S.fwd.pop(), 'fwd'));
  const crumbs = el('div', 'crumbs'); tool.append(crumbs);
  const okName = (n) => n && !/[\/\0]/.test(n) && n !== '.' && n !== '..', BADNAME = 'Der Name darf keinen Schrägstrich enthalten und nicht „.“ oder „..“ sein.';
  btn('folderPlus', 'Neuer Ordner', async () => { const n = ((await dialog({ title: 'Neuer Ordner', text: 'Wird in ' + S.path + ' angelegt.', value: '', ok: 'Ordner anlegen' })) || '').trim(); if (!n) return; if (!okName(n)) return toast(BADNAME, 4000, 'err'); await act(() => api('/api/mkdir', { path: join(S.path, n) })); });
  btn('filePlus', 'Neue Datei (Name mit Endung, z. B. notizen.txt) – wird im Editor geöffnet', async () => { const n = ((await dialog({ title: 'Neue Datei', text: 'Name mit Endung, z. B. notizen.txt. Die Datei wird danach im Editor geöffnet.', value: '', ok: 'Datei anlegen' })) || '').trim(); if (!n) return; if (!okName(n)) return toast(BADNAME, 4000, 'err'); await act(() => api('/api/newfile', { path: join(S.path, n) }), n); if (S.items.some((i) => i.name === n)) openEditor(join(S.path, n)); });
  btn('upload', 'Dateien auswählen und in diesen Ordner hochladen', () => { const i = el('input'); i.type = 'file'; i.multiple = true; i.onchange = async () => { await upload(S.path, [...i.files].map((f) => ({ f, rel: f.name }))); load(); }; i.click(); }, 'Hochladen');
  sep();
  dlB = btn('download', 'Auswahl herunterladen (Ordner als .tar.gz)', () => [...S.sel].forEach(dl), 'Herunterladen');
  renB = btn('pencil', 'Umbenennen', async () => { const o = [...S.sel][0], n = ((await dialog({ title: 'Umbenennen', value: o, ok: 'Umbenennen' })) || '').trim(); if (!n || n === o) return; if (!okName(n)) return toast(BADNAME, 4000, 'err'); await act(() => api('/api/rename', { from: join(S.path, o), to: join(S.path, n) }), n); });
  edB = btn('code', 'Ausgewählte Datei(en) im Texteditor öffnen', () => { const fs_ = S.items.filter((i) => !i.dir && S.sel.has(i.name)); fs_.forEach((i) => openEditor(join(S.path, i.name))); }, 'Bearbeiten');
  delB = btn('trash', 'Löschen', async () => { const names = [...S.sel]; if (await dialog({ title: names.length === 1 ? `„${names[0]}“ löschen?` : `${names.length} Elemente löschen?`, text: 'Das lässt sich nicht rückgängig machen.', ok: 'Löschen', danger: true })) await act(() => api('/api/delete', { paths: names.map((n) => join(S.path, n)) })); }); delB.classList.add('wd-del');
  sep();
  hidB = btn('eyeOff', 'Versteckte Dateien (Name beginnt mit einem Punkt) ein- oder ausblenden', () => setHidden(!SHOW_HIDDEN));
  if (detailed) viewB = btn('grid', 'Raster/Liste umschalten', () => { S.grid = !S.grid; render(); });
  else btn('expand', 'Detaillierte Ansicht öffnen', openModal);
  const dl = (n) => { const a = el('a'); a.href = '/api/download?path=' + encodeURIComponent(join(S.path, n)); a.download = ''; document.body.append(a); a.click(); a.remove(); };
  async function act(fn, select) { try { await fn(); S.sel = new Set(select ? [select] : []); if (select && select.startsWith('.') && !SHOW_HIDDEN) setHidden(true); await load(); } catch (e) { toast(e.message === 'EEXIST' ? 'Diesen Namen gibt es hier schon. Wähle einen anderen.' : 'Das hat nicht geklappt: ' + e.message, 4000, 'err'); } }

  places.forEach(([t, p, ic]) => {
    const d = el('div'); d.append(icon(ic), el('span', 'wd-lbl', t)); d.title = t; d.dataset.p = p ? join(HOME, p) : HOME; if (p) d.dataset.rel = p; d.onclick = () => go(d.dataset.p); side.append(d);
  });
  syncPlaces();
  async function go(p, mode) {
    if (!p) return;
    if (mode === 'back') S.fwd.push(S.path); else if (mode === 'fwd') S.hist.push(S.path); else if (p !== S.path) { S.hist.push(S.path); S.fwd = []; }
    S.path = p; S.sel.clear(); await load();
  }
  async function load() {
    try {
      const r = await api('/api/list?path=' + encodeURIComponent(S.path)); S.path = r.path;
      S.items = r.items; if (r.path === HOME) syncPlaces(new Set(r.items.filter((i) => i.dir).map((i) => i.name)));
    } catch (e) { toast('Ordner lässt sich nicht öffnen: ' + e.message, 3500, 'err'); if (S.hist.length) S.path = S.hist.pop(); }
    render();
  }
  const rows = new Map();
  function paint() {
    rows.forEach((r, n) => r.classList.toggle('sel', S.sel.has(n)));
    back.disabled = !S.hist.length; fwdB.disabled = !S.fwd.length;
    renB.disabled = S.sel.size !== 1; edB.disabled = !S.items.some((i) => !i.dir && S.sel.has(i.name)); delB.disabled = !S.sel.size; dlB.disabled = !S.sel.size;
  }
  function render() {
    side.childNodes.forEach((d) => d.classList.toggle('on', d.dataset.p === S.path));
    crumbs.textContent = '';
    const parts = S.path.split('/').filter(Boolean); let acc = '';
    const add = (t, p) => { const s = el('span', '', t); s.onclick = () => go(p); crumbs.append(s); };
    add('/', '/'); parts.forEach((x, i) => { acc += '/' + x; if (i) crumbs.append(el('i', '', '/')); add(x, acc); }); crumbs.scrollLeft = crumbs.scrollWidth;
    if (viewB) viewB.firstChild.replaceWith(icon(S.grid ? 'list' : 'grid'));
    hidB.firstChild.replaceWith(icon(SHOW_HIDDEN ? 'eye' : 'eyeOff')); hidB.classList.toggle('wd-on', SHOW_HIDDEN);
    // what is shown: hidden files filtered out, folders first, then the chosen column
    const k = SORT.key, sd = SORT.dir;
    S.view = S.items.filter((i) => SHOW_HIDDEN || !i.name.startsWith('.')).sort((a, b) => (b.dir - a.dir) || sd * (k === 'size' ? (a.dir ? 0 : a.size - b.size) : k === 'mtime' ? a.mtime - b.mtime : 0) || (k === 'name' ? sd : 1) * cmpName(a, b));
    const shown = new Set(S.view.map((i) => i.name)); S.sel = new Set([...S.sel].filter((n) => shown.has(n))); S.last = null; // never keep an invisible entry selected
    list.className = 'list' + (S.grid && detailed ? ' grid' : ''); list.textContent = ''; rows.clear();
    if (!S.view.length) {
      const e = el('div', 'wd-empty'), n = S.items.length;
      if (n) e.append(icon('eyeOff'), el('span', '', `Hier ${n === 1 ? 'liegt nur ein verstecktes Element' : 'liegen nur ' + n + ' versteckte Elemente'}. Mit dem Auge in der Leiste blendest du sie ein.`));
      else e.append(icon('upload'), el('span', '', 'Dieser Ordner ist leer. Zieh Dateien hierher, um sie hochzuladen.'));
      list.append(e);
    } else {
      const h = el('div', 'wd-lhead');
      const col = (cls, label, key) => {
        const c = el('span', cls + (k === key ? ' wd-on' : ''), label); if (k === key) c.append(icon(sd > 0 ? 'up' : 'down'));
        c.title = `Nach ${label} sortieren`; c.onclick = () => { SORT = k === key ? { key, dir: -sd } : { key, dir: key === 'name' ? 1 : -1 }; localStorage.wdSort = JSON.stringify(SORT); instances.forEach((b) => b.redraw()); }; return c;
      };
      h.append(col('n', 'Name', 'name'), col('m', 'Größe', 'size'), col('d', 'Geändert', 'mtime')); list.append(h);
    }
    S.view.forEach((it, idx) => {
      const r = el('div', 'row'); rows.set(it.name, r);
      const [kc, ki] = kindOf(it); r.append(icon(ki, 'ic ' + kc), el('span', 'n', it.name), el('span', 'm', it.dir ? '' : fmt(it.size)), el('span', 'd', new Date(it.mtime).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })));
      const b = el('button', 'dl'); b.append(icon('download')); b.title = 'Herunterladen'; b.onclick = (e) => { e.stopPropagation(); dl(it.name); }; r.append(b);
      r.onclick = (e) => {
        if (e.shiftKey && S.last != null) { const [a, z] = [S.last, idx].sort((x, y) => x - y); S.sel = new Set(S.view.slice(a, z + 1).map((i) => i.name)); }
        else if (e.ctrlKey || e.metaKey) { S.sel.has(it.name) ? S.sel.delete(it.name) : S.sel.add(it.name); S.last = idx; }
        else { S.sel = new Set([it.name]); S.last = idx; }
        paint();
      };
      r.ondblclick = () => it.dir ? go(join(S.path, it.name)) : openEditor(join(S.path, it.name));
      if (it.dir) { // drop files onto a folder
        r.ondragover = (e) => { e.preventDefault(); e.stopPropagation(); r.classList.add('drop'); }; r.ondragleave = () => r.classList.remove('drop');
        r.ondrop = async (e) => { e.preventDefault(); e.stopPropagation(); r.classList.remove('drop'); fm.classList.remove('over'); await upload(join(S.path, it.name), await entriesFromDrop(e.dataTransfer)); load(); };
      }
      list.append(r);
    });
    paint();
  }
  let depth = 0;
  fm.ondragenter = (e) => { e.preventDefault(); depth++; fm.classList.add('over'); };
  fm.ondragleave = () => { if (--depth <= 0) { depth = 0; fm.classList.remove('over'); } };
  fm.ondragover = (e) => e.preventDefault();
  fm.ondrop = async (e) => { e.preventDefault(); depth = 0; fm.classList.remove('over'); await upload(S.path, await entriesFromDrop(e.dataTransfer)); instances.forEach((b) => b.reload()); };
  list.onclick = (e) => { if (e.target === list) { S.sel.clear(); paint(); } };
  const api_ = { go, reload: load, redraw: render, get path() { return S.path; } }; instances.add(api_);
  go(S.path); return api_;
}
let main, big;
function openModal() { $('#modal').hidden = false; big = Browser($('#mfiles'), { detailed: true }); big.go(main.path); }
$('#mclose').onclick = () => { $('#modal').hidden = true; instances.delete(big); main.go(big.path); };
$('#modal').onclick = (e) => { if (e.target.id === 'modal') $('#mclose').click(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) $('#mclose').click(); });

// ---------- terminals: tiling layout (drag a header onto another terminal: top/bottom = stack, left/right = side by side) ----------
const terms = new Map();   // id -> { pane, title, fit, close }
let tree = null;           // {t:'leaf',id} | {t:'split',dir:'row'|'col',kids:[...],w:1}
let focusId = null, counter = 0;
const save = () => localStorage.wdTree = JSON.stringify(tree);
const leaves = (n, o = []) => (n ? (n.t === 'leaf' ? o.push(n.id) : n.kids.forEach((k) => leaves(k, o)), o) : o);
function removeLeaf(n, id) { // returns new subtree (or null)
  if (!n) return null; if (n.t === 'leaf') return n.id === id ? null : n;
  n.kids = n.kids.map((k) => removeLeaf(k, id)).filter(Boolean);
  if (n.kids.length === 1) return n.kids[0]; return n.kids.length ? n : null;
}
function normalize(n) { // flatten same-direction nesting
  if (!n || n.t === 'leaf') return n;
  n.kids = n.kids.map(normalize).flatMap((k) => (k.t === 'split' && k.dir === n.dir ? k.kids : [k])); return n;
}
function insertAt(n, target, id, zone) {
  const dir = zone === 'left' || zone === 'right' ? 'row' : 'col', before = zone === 'left' || zone === 'top';
  const rec = (x) => {
    if (x.t === 'leaf') return x.id === target ? { t: 'split', dir, w: x.w || 1, kids: before ? [{ t: 'leaf', id, w: 1 }, { ...x, w: 1 }] : [{ ...x, w: 1 }, { t: 'leaf', id, w: 1 }] } : x;
    x.kids = x.kids.map(rec); return x;
  };
  return rec(n);
}
function placeNew(id) {
  if (!tree) tree = { t: 'leaf', id, w: 1 };
  else { const t = terms.has(focusId) && leaves(tree).includes(focusId) ? focusId : leaves(tree).slice(-1)[0]; tree = normalize(insertAt(tree, t, id, 'right')); }
}
function moveTerm(id, target, zone) {
  if (id === target) return;
  tree = removeLeaf(tree, id); tree = normalize(insertAt(tree, target, id, zone)); renderLayout(); focusId = id; requestAnimationFrame(() => terms.get(id) && terms.get(id).focus());
}
function renderLayout() {
  const stack = $('#stack'); stack.textContent = '';
  const build = (n) => {
    if (n.t === 'leaf') { const t = terms.get(n.id); t.pane.style.flex = `${n.w || 1} 1 0`; return t.pane; }
    const hv = n.dir === 'row' ? 'th' : 'tv'; const box = el('div', 'tile ' + hv); box.style.flex = `${n.w || 1} 1 0`;
    n.kids.forEach((k, i) => {
      if (i) { const g = el('div', 'gut ' + hv); g.onmousedown = (e) => gutter(e, n, i, box); box.append(g); }
      box.append(build(k));
    }); return box;
  };
  if (tree) stack.append(build(tree)); save(); terms.forEach((t) => t.open());
  requestAnimationFrame(() => terms.forEach((t) => t.fit()));
}
function gutter(e, n, i, box) {
  e.preventDefault(); const a = n.kids[i - 1], b = n.kids[i], horiz = n.dir === 'row';
  const total = (a.w || 1) + (b.w || 1), pa = box.children[2 * (i - 1)].getBoundingClientRect(), pb = box.children[2 * i].getBoundingClientRect();
  const start = horiz ? pa.left : pa.top, size = horiz ? pb.right - pa.left : pb.bottom - pa.top;
  const mv = (ev) => { const f = Math.min(.85, Math.max(.15, ((horiz ? ev.clientX : ev.clientY) - start) / size)); a.w = total * f; b.w = total * (1 - f);
    box.children[2 * (i - 1)].style.flex = `${a.w} 1 0`; box.children[2 * i].style.flex = `${b.w} 1 0`; terms.forEach((t) => t.fit()); };
  const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); save(); }; addEventListener('mousemove', mv); addEventListener('mouseup', up);
}
function zoneOf(pane, e) {
  const r = pane.getBoundingClientRect(), dx = (e.clientX - r.left) / r.width - .5, dy = (e.clientY - r.top) / r.height - .5;
  return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom');
}
function createTerm(id) {
  const pane = el('div', 'tp'), bar = el('div', 'bar'), body = el('div', 'tb'), ov = el('div', 'dz'); ov.hidden = true;
  const num = ++counter, title = el('span'); title.append(icon('grip'), el('span', '', `Terminal ${num}`)); title.title = 'Ziehen, um das Terminal zu verschieben';
  const x = el('button'); x.append(icon('x')); x.title = 'Schließen (beendet die Shell)'; x.setAttribute('aria-label', x.title);
  bar.append(title, el('span', 'sp'), x); pane.append(bar, body, ov); bar.draggable = true;
  bar.ondragstart = (e) => { e.dataTransfer.setData('text/wd-term', id); e.dataTransfer.effectAllowed = 'move'; };
  bar.ondragend = () => { document.querySelectorAll('.dz').forEach((d) => d.hidden = true); };
  pane.ondragover = (e) => { if (!e.dataTransfer.types.includes('text/wd-term')) return; e.preventDefault(); const z = zoneOf(pane, e); ov.hidden = false; ov.className = 'dz ' + z; };
  pane.ondragleave = (e) => { if (!pane.contains(e.relatedTarget)) ov.hidden = true; };
  pane.ondrop = (e) => { const src = e.dataTransfer.getData('text/wd-term'); if (!src) return; e.preventDefault(); ov.hidden = true; moveTerm(src, id, zoneOf(pane, e)); };
  pane.onmousedown = () => focusId = id;
  const term = new Terminal({ fontSize: 14, fontFamily: MONO, lineHeight: 1.15, cursorBlink: true, theme: TERM_THEME, scrollback: 5000 }), fa = new FitAddon.FitAddon();
  term.loadAddon(fa); let opened = false;
  let ws; const send = (o) => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));
  const connect = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/term?id=${id}`);
    ws.onopen = () => { term.reset(); fit(); };
    ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.t === 'o') term.write(j.d); else if (j.t === 'x') { term.write('\r\n[Shell beendet]'); close(false); } };
    ws.onclose = () => { if (terms.has(id)) { checkSession(); setTimeout(() => terms.has(id) && connect(), 1500); } };
  };
  term.onData((d) => send({ t: 'i', d }));
  const fit = () => { if (!opened) return; try { fa.fit(); term.refresh(0, term.rows - 1); send({ t: 'r', c: term.cols, r: term.rows }); } catch {} };
  const ro = new ResizeObserver(fit); ro.observe(body);
  const close = async (kill = true) => {
    if (!terms.has(id)) return; terms.delete(id); tree = removeLeaf(tree, id); if (tree) tree = normalize(tree); renderLayout();
    if (kill) await api('/api/term/close', { id }).catch(() => {}); ws && ws.close(); ro.disconnect(); term.dispose();
  };
  x.onclick = () => close();
  terms.set(id, { pane, fit, focus: () => term.focus(), open: () => { if (!opened) { opened = true; term.open(body); } } }); connect();
}
function addTerm(id = 't' + Math.random().toString(36).slice(2, 8)) { createTerm(id); placeNew(id); renderLayout(); terms.get(id).focus(); focusId = id; }
$('#newterm').onclick = () => addTerm();
window.addEventListener('resize', () => terms.forEach((t) => t.fit()));
// splitter
$('#split').onmousedown = (e) => {
  e.preventDefault(); const mv = (ev) => { const h = $('main').getBoundingClientRect(); const f = Math.min(85, Math.max(10, 100 * (ev.clientY - h.top) / h.height)); $('#files').style.flex = `0 0 ${f}%`; $('#terms').style.flex = '1 1 0'; terms.forEach((t) => t.fit()); };
  const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up);
};

// ---------- text editor (Monaco = VS-Code-Editor): tabs, syntax highlighting, search, Ctrl+S ----------
const ED = { tabs: [], active: null, editor: null, ready: null, wrap: false };
const ED_THEME = { // Monaco colours matching style.css
  base: 'vs-dark', inherit: true,
  rules: [
    { token: 'comment', foreground: '64746c', fontStyle: 'italic' }, { token: 'keyword', foreground: 'e2ab4b' }, { token: 'string', foreground: '8ecf8a' }, { token: 'number', foreground: 'f79a8c' },
    { token: 'regexp', foreground: '6fc9b8' }, { token: 'type', foreground: '7fb4dc' }, { token: 'tag', foreground: 'e2ab4b' }, { token: 'attribute.name', foreground: '7fb4dc' }, { token: 'attribute.value', foreground: '8ecf8a' },
    { token: 'delimiter', foreground: '96a39b' }, { token: 'string.key.json', foreground: '7fb4dc' }, { token: 'string.value.json', foreground: '8ecf8a' }, { token: 'variable', foreground: 'c9a0dc' },
  ],
  colors: {
    'editor.background': '#0e1513', 'editor.foreground': '#e8e6da', 'editorGutter.background': '#0e1513', 'minimap.background': '#0e1513',
    'editorLineNumber.foreground': '#4d5c55', 'editorLineNumber.activeForeground': '#e2ab4b', 'editorCursor.foreground': '#e2ab4b',
    'editor.lineHighlightBackground': '#141d1a', 'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': '#e2ab4b40', 'editor.inactiveSelectionBackground': '#e2ab4b22', 'editor.selectionHighlightBackground': '#e2ab4b1c',
    'editor.findMatchBackground': '#e2ab4b66', 'editor.findMatchHighlightBackground': '#e2ab4b2e',
    'editorIndentGuide.background1': '#1e2b26', 'editorIndentGuide.activeBackground1': '#34483f', 'editorWhitespace.foreground': '#34483f',
    'editorBracketMatch.background': '#e2ab4b22', 'editorBracketMatch.border': '#e2ab4b80',
    'editorWidget.background': '#141d1a', 'editorWidget.border': '#34483f', 'editorSuggestWidget.background': '#141d1a', 'editorSuggestWidget.border': '#34483f', 'editorSuggestWidget.selectedBackground': '#24332d',
    'editorHoverWidget.background': '#141d1a', 'editorHoverWidget.border': '#34483f',
    'input.background': '#0a0f0d', 'input.border': '#34483f', 'focusBorder': '#e2ab4b', 'inputOption.activeBorder': '#e2ab4b', 'inputOption.activeBackground': '#e2ab4b33',
    'list.hoverBackground': '#1e2b26', 'list.activeSelectionBackground': '#24332d', 'list.focusBackground': '#24332d', 'menu.background': '#141d1a', 'menu.selectionBackground': '#24332d',
    'scrollbarSlider.background': '#96a39b33', 'scrollbarSlider.hoverBackground': '#96a39b55', 'scrollbarSlider.activeBackground': '#e2ab4b77', 'editorOverviewRuler.border': '#00000000',
  },
};
function loadMonaco() {
  return ED.ready || (ED.ready = new Promise((ok, no) => {
    const sc = document.createElement('script'); sc.src = '/monaco/vs/loader.js';
    sc.onload = () => {
      require.config({ paths: { vs: '/monaco/vs' } });
      self.MonacoEnvironment = { getWorker: () => new Worker('/monaco/vs/editor/editor.worker.js', { type: 'module' }) };
      require(['vs/editor/editor.main'], () => { monaco.editor.defineTheme('webdesk', ED_THEME); ok(window.monaco); }, no);
    };
    sc.onerror = () => no(new Error('Editor konnte nicht geladen werden')); document.head.append(sc);
  }));
}
function langFor(name) {
  const ext = '.' + name.split('.').pop().toLowerCase(), low = name.toLowerCase();
  const L = monaco.languages.getLanguages();
  const hit = L.find((l) => (l.filenames || []).some((f) => f.toLowerCase() === low)) || L.find((l) => (l.extensions || []).includes(ext)) || (/^\.(bashrc|profile|zshrc|bash_\w+)$/.test(low) ? { id: 'shell' } : null);
  return hit ? hit.id : 'plaintext';
}
const edDirty = () => ED.tabs.some((t) => t.dirty);
function edRender() {
  const box = $('#tabs'); box.textContent = '';
  ED.tabs.forEach((t) => {
    const d = el('div', 'tab' + (t === ED.active ? ' on' : '')); d.title = t.path;
    d.append(el('span', '', t.name), t.dirty ? el('span', 'dot', '●') : '', (() => { const x = el('span', 'x'); x.append(icon('x')); x.title = 'Tab schließen'; x.onclick = (e) => { e.stopPropagation(); edCloseTab(t); }; return x; })());
    d.onclick = () => edActivate(t); d.onauxclick = (e) => { if (e.button === 1) edCloseTab(t); }; box.append(d);
  });
  $('#edbtn').hidden = !ED.tabs.length; $('#edcount').textContent = ED.tabs.length;
  $('#edsave').disabled = !ED.active || !ED.active.dirty || ED.active.readonly;
}
function edActivate(t) {
  if (ED.active) ED.active.view = ED.editor.saveViewState();
  ED.active = t; ED.editor.setModel(t.model); t.view && ED.editor.restoreViewState(t.view);
  ED.editor.updateOptions({ readOnly: t.readonly }); ED.editor.focus();
  $('#edlang').textContent = t.model.getLanguageId() + (t.readonly ? ', schreibgeschützt' : ''); $('#edmsg').textContent = t.path; edRender();
}
async function openEditor(path) {
  try {
    const ex = ED.tabs.find((t) => t.path === path);
    const r = ex ? null : await api('/api/read?path=' + encodeURIComponent(path));
    await loadMonaco();
    $('#editor').hidden = false;
    if (!ED.editor) {
      ED.editor = monaco.editor.create($('#edhost'), { theme: 'webdesk', automaticLayout: true, fontSize: 14, fontFamily: MONO, lineHeight: 21, minimap: { enabled: true }, scrollBeyondLastLine: false, wordWrap: 'off', renderWhitespace: 'selection' });
      ED.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => edSave());
      ED.editor.onDidChangeCursorPosition((e) => $('#edpos').textContent = `Zeile ${e.position.lineNumber}, Spalte ${e.position.column}`);
    }
    if (ex) return edActivate(ex);
    const name = path.split('/').pop(), model = monaco.editor.createModel(r.content, langFor(name), monaco.Uri.file(path));
    const t = { path, name, model, mtime: r.mtime, readonly: !r.writable, dirty: false, saved: model.getAlternativeVersionId() };
    model.onDidChangeContent(() => { const d = model.getAlternativeVersionId() !== t.saved; if (d !== t.dirty) { t.dirty = d; edRender(); } });
    ED.tabs.push(t); edActivate(t);
  } catch (e) {
    if (!ED.tabs.length) $('#editor').hidden = true;
    if (/Bin|UTF-8|größer/.test(e.message)) { if (await dialog({ title: 'Diese Datei lässt sich nicht im Editor öffnen', text: e.message + '\nDu kannst sie stattdessen herunterladen.', ok: 'Herunterladen' })) { const a = el('a'); a.href = '/api/download?path=' + encodeURIComponent(path); a.download = ''; document.body.append(a); a.click(); a.remove(); } }
    else toast('Datei lässt sich nicht öffnen: ' + e.message, 4000, 'err');
  }
}
async function edSave() {
  const t = ED.active; if (!t || t.readonly || !t.dirty) return;
  const body = { path: t.path, content: t.model.getValue(), mtime: t.mtime }, ver = t.model.getAlternativeVersionId();
  try {
    let r;
    try { r = await api('/api/write', body); }
    catch (e) { if (e.message !== 'CHANGED') throw e; if (!(await dialog({ title: 'Die Datei wurde inzwischen auf dem Server geändert', text: 'Beim Überschreiben gehen die Änderungen auf dem Server verloren.', ok: 'Überschreiben', danger: true }))) return; r = await api('/api/write', { ...body, force: true }); }
    t.mtime = r.mtime; t.saved = ver; t.dirty = t.model.getAlternativeVersionId() !== ver; edRender(); toast('Gespeichert: ' + t.name, 1500, 'ok'); instances.forEach((b) => b.reload());
  } catch (e) { toast('Speichern fehlgeschlagen: ' + (e.message === 'EACCES' ? 'keine Schreibrechte für diese Datei' : e.message), 5000, 'err'); }
}
async function edCloseTab(t) {
  if (t.dirty && !(await dialog({ title: `„${t.name}“ hat ungespeicherte Änderungen`, text: 'Beim Schließen gehen sie verloren.', ok: 'Ohne Speichern schließen', danger: true }))) return;
  const i = ED.tabs.indexOf(t); if (i < 0) return; ED.tabs.splice(i, 1); t.model.dispose();
  if (ED.active === t) { ED.active = null; if (ED.tabs.length) edActivate(ED.tabs[Math.min(i, ED.tabs.length - 1)]); else { ED.editor.setModel(null); $('#editor').hidden = true; } }
  edRender();
}
$('#edsave').onclick = edSave; $('#edhide').onclick = () => $('#editor').hidden = true; $('#edbtn').onclick = () => { $('#editor').hidden = false; ED.editor && ED.editor.focus(); };
$('#edwrap').onclick = () => { ED.wrap = !ED.wrap; ED.editor.updateOptions({ wordWrap: ED.wrap ? 'on' : 'off' }); $('#edwrap').classList.toggle('on', ED.wrap); };
$('#edclose').onclick = async () => { if (edDirty() && !(await dialog({ title: 'Es gibt ungespeicherte Änderungen', text: 'Beim Schließen aller Tabs gehen sie verloren.', ok: 'Alle ohne Speichern schließen', danger: true }))) return; ED.tabs.splice(0).forEach((t) => t.model.dispose()); ED.active = null; ED.editor && ED.editor.setModel(null); $('#editor').hidden = true; edRender(); };
addEventListener('beforeunload', (e) => { if (edDirty()) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's' && !$('#editor').hidden) { e.preventDefault(); edSave(); } });

// ---------- boot / login ----------
const fontsReady = Promise.race([Promise.all(['14px', 'bold 14px', 'italic 14px'].map((f) => document.fonts.load(f + ' "Atkinson Hyperlegible Mono"'))), new Promise((ok) => setTimeout(ok, 2000))]).catch(() => {});
async function boot() {
  const me = await api('/api/me');
  if (!me.user) { $('#app').hidden = true; $('#login').hidden = false; return; }
  HOME = me.home.replace(/\/+$/, '') || '/'; ME = me.user; $('#login').hidden = true; $('#app').hidden = false;
  const who = $('#who'); who.textContent = ''; who.append(el('span', 'wd-ava', me.user[0].toUpperCase()), el('span', 'wd-lbl', me.user)); who.title = `Angemeldet als ${me.user}`; document.title = `WebDesk – ${me.user}`;
  main = Browser($('#files'), { detailed: false });
  const { ids } = await api('/api/term/list'); await fontsReady; // xterm measures its cells once, so the terminal font has to be there first
  if (!ids.length) return addTerm();
  let saved = null; try { saved = JSON.parse(localStorage.wdTree || 'null'); } catch {}
  ids.forEach(createTerm);
  tree = saved && leaves(saved).every((i) => ids.includes(i)) && ids.every((i) => leaves(saved).includes(i)) ? saved : null;
  if (!tree) { ids.forEach((i) => placeNew(i)); }
  renderLayout();
}
$('#lf').onsubmit = async (e) => {
  e.preventDefault(); const user = $('#lu').value.trim(), l = $('#login');
  try { await api('/api/login', { user, password: $('#lp').value }); } catch (er) { $('#le').textContent = er.message; return; }
  if (!l.classList.contains('wd-relogin') || user !== ME) return location.reload();
  l.hidden = true; l.classList.remove('wd-relogin'); $('#lp').value = ''; instances.forEach((b) => b.reload()); toast('Wieder angemeldet', 2500, 'ok');
};
$('#logout').onclick = async () => { await api('/api/logout', {}); location.reload(); };
boot();
