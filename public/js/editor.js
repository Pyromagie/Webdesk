// Text editor (Monaco, the editor of VS Code) with tabs.
import { api, download } from './api.js';
import { confirmDialog } from './dialog.js';
import { $, el, toast } from './dom.js';
import { icon } from './icons.js';
import { EDITOR_THEME, MONO } from './theme.js';

const tabs = []; // { path, name, model, mtime, readonly, dirty, savedVersion, saving, viewState }
let active = null;
let editor = null;
let monacoReady = null;
let wrap = false;

// ---------- Monaco ----------
/** Loads Monaco on first use. It brings its own module loader (a global `require`). */
function loadMonaco() {
  monacoReady ??= new Promise((resolve, reject) => {
    const script = el('script');
    script.src = '/monaco/vs/loader.js';
    script.onerror = () => reject(new Error('Editor konnte nicht geladen werden'));
    script.onload = () => {
      window.require.config({ paths: { vs: '/monaco/vs' } });
      window.require(
        ['vs/editor/editor.main'],
        () => {
          window.monaco.editor.defineTheme('webdesk', EDITOR_THEME);
          resolve(window.monaco);
        },
        reject,
      );
    };
    document.head.append(script);
  });
  monacoReady.catch(() => (monacoReady = null)); // try again next time
  return monacoReady;
}

function createEditor(monaco) {
  editor = monaco.editor.create($('#edhost'), {
    theme: 'webdesk',
    automaticLayout: true,
    fontSize: 14,
    fontFamily: MONO,
    lineHeight: 21,
    minimap: { enabled: true },
    scrollBeyondLastLine: false,
    wordWrap: 'off',
    renderWhitespace: 'selection',
  });
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, save);
  editor.onDidChangeCursorPosition(({ position }) => {
    $('#edpos').textContent = `Zeile ${position.lineNumber}, Spalte ${position.column}`;
  });
}

function languageFor(monaco, fileName) {
  const name = fileName.toLowerCase();
  const extension = '.' + name.split('.').pop();
  const languages = monaco.languages.getLanguages();
  const match =
    languages.find((language) => language.filenames?.some((known) => known.toLowerCase() === name)) ??
    languages.find((language) => language.extensions?.includes(extension));
  if (match) return match.id;
  return /^\.(bashrc|profile|zshrc|bash_\w+)$/.test(name) ? 'shell' : 'plaintext';
}

// ---------- tabs ----------
export async function openEditor(path) {
  try {
    const file = tabs.some((tab) => tab.path === path) ? null : await api('/api/read?path=' + encodeURIComponent(path));
    const monaco = await loadMonaco();
    $('#editor').hidden = false;
    if (!editor) createEditor(monaco);
    // look again: the file may have been opened twice in the meantime
    activate(tabs.find((tab) => tab.path === path) ?? createTab(monaco, path, file));
  } catch (error) {
    if (!tabs.length) $('#editor').hidden = true;
    await showOpenError(path, error);
  }
}

function createTab(monaco, path, file) {
  const name = path.split('/').pop();
  const model = monaco.editor.createModel(file.content, languageFor(monaco, name), monaco.Uri.file(path));
  const tab = { path, name, model, mtime: file.mtime, readonly: !file.writable, dirty: false };
  tab.savedVersion = model.getAlternativeVersionId();
  model.onDidChangeContent(() => {
    const dirty = model.getAlternativeVersionId() !== tab.savedVersion;
    if (dirty === tab.dirty) return;
    tab.dirty = dirty;
    renderTabs();
  });
  tabs.push(tab);
  return tab;
}

async function showOpenError(path, { message }) {
  const notText = /Binär|UTF-8|größer/.test(message);
  if (!notText) return toast('Datei lässt sich nicht öffnen: ' + message, 4000, 'err');
  const title = 'Diese Datei lässt sich nicht im Editor öffnen';
  const text = message + '\nDu kannst sie stattdessen herunterladen.';
  if (await confirmDialog({ title, text, ok: 'Herunterladen' })) download(path);
}

function activate(tab) {
  if (active) active.viewState = editor.saveViewState();
  active = tab;
  editor.setModel(tab.model);
  if (tab.viewState) editor.restoreViewState(tab.viewState);
  editor.updateOptions({ readOnly: tab.readonly });
  editor.focus();
  $('#edlang').textContent = tab.model.getLanguageId() + (tab.readonly ? ', schreibgeschützt' : '');
  $('#edmsg').textContent = tab.path;
  renderTabs();
}

function renderTabs() {
  $('#tabs').replaceChildren(...tabs.map(createTabElement));
  $('#edbtn').hidden = !tabs.length;
  $('#edcount').textContent = tabs.length;
  $('#edsave').disabled = !active?.dirty || active.readonly;
}

function createTabElement(tab) {
  const element = el('div', 'tab' + (tab === active ? ' on' : ''));
  element.title = tab.path;
  element.append(el('span', '', tab.name));
  if (tab.dirty) element.append(el('span', 'dot', '●'));
  const close = el('span', 'x');
  close.append(icon('x'));
  close.title = 'Tab schließen';
  close.onclick = (event) => {
    event.stopPropagation();
    closeTab(tab);
  };
  element.append(close);
  element.onclick = () => activate(tab);
  element.onauxclick = (event) => event.button === 1 && closeTab(tab);
  return element;
}

async function closeTab(tab) {
  if (tab.dirty) {
    const title = `„${tab.name}“ hat ungespeicherte Änderungen`;
    const text = 'Beim Schließen gehen sie verloren.';
    if (!(await confirmDialog({ title, text, ok: 'Ohne Speichern schließen', danger: true }))) return;
  }
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  tabs.splice(index, 1);
  if (tab === active) {
    active = null;
    if (tabs.length) activate(tabs[Math.min(index, tabs.length - 1)]);
    else hideEmptyEditor();
  }
  tab.model.dispose();
  renderTabs();
}

async function closeAll() {
  if (tabs.some((tab) => tab.dirty)) {
    const title = 'Es gibt ungespeicherte Änderungen';
    const text = 'Beim Schließen aller Tabs gehen sie verloren.';
    if (!(await confirmDialog({ title, text, ok: 'Alle ohne Speichern schließen', danger: true }))) return;
  }
  active = null;
  hideEmptyEditor();
  for (const tab of tabs.splice(0)) tab.model.dispose();
  renderTabs();
}

function hideEmptyEditor() {
  editor?.setModel(null);
  $('#editor').hidden = true;
}

// ---------- saving ----------
async function save() {
  const tab = active;
  if (!tab || tab.readonly || !tab.dirty || tab.saving) return;
  tab.saving = true;
  const version = tab.model.getAlternativeVersionId(); // typing may go on while the file is saved
  try {
    const answer = await write(tab);
    if (!answer) return;
    tab.mtime = answer.mtime;
    tab.savedVersion = version;
    tab.dirty = !tab.model.isDisposed() && tab.model.getAlternativeVersionId() !== version;
    renderTabs();
    toast('Gespeichert: ' + tab.name, 1500, 'ok');
    dispatchEvent(new Event('wd-files-changed'));
  } catch (error) {
    const reason = error.message === 'EACCES' ? 'keine Schreibrechte für diese Datei' : error.message;
    toast('Speichern fehlgeschlagen: ' + reason, 5000, 'err');
  } finally {
    tab.saving = false;
  }
}

/** Writes the file. Asks first if it was changed on the server; resolves to null if the user says no. */
async function write(tab) {
  const body = { path: tab.path, content: tab.model.getValue(), mtime: tab.mtime };
  try {
    return await api('/api/write', body);
  } catch (error) {
    if (error.message !== 'CHANGED') throw error;
  }
  const title = 'Die Datei wurde inzwischen auf dem Server geändert';
  const text = 'Beim Überschreiben gehen die Änderungen auf dem Server verloren.';
  const overwrite = await confirmDialog({ title, text, ok: 'Überschreiben', danger: true });
  return overwrite ? api('/api/write', { ...body, force: true }) : null;
}

// ---------- buttons and keys ----------
$('#edsave').onclick = save;
$('#edclose').onclick = closeAll;
$('#edhide').onclick = () => ($('#editor').hidden = true);
$('#edbtn').onclick = () => {
  $('#editor').hidden = false;
  editor?.focus();
};
$('#edwrap').onclick = () => {
  wrap = !wrap;
  editor.updateOptions({ wordWrap: wrap ? 'on' : 'off' });
  $('#edwrap').classList.toggle('on', wrap);
};
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 's' && !$('#editor').hidden) {
    event.preventDefault();
    save();
  }
});
addEventListener('beforeunload', (event) => {
  if (tabs.some((tab) => tab.dirty)) event.preventDefault();
});
