// File browser. There are two: the compact one on the desk and the detailed one in a window.
import { api, download, reasonFor } from './api.js';
import { confirmDialog, conflictDialog, promptDialog } from './dialog.js';
import { $, el, toast } from './dom.js';
import { openEditor } from './editor.js';
import { icon, kindOf } from './icons.js';
import { canPreview, openPreview } from './preview.js';
import { filesFromDrop, upload } from './upload.js';

const PLACES = [
  ['Home', '', 'home'],
  ['Desktop', 'Desktop', 'monitor'],
  ['Documents', 'Documents', 'doc'],
  ['Downloads', 'Downloads', 'download'],
  ['Music', 'Music', 'music'],
  ['Pictures', 'Pictures', 'image'],
  ['Videos', 'Videos', 'video'],
  ['Public', 'Public', 'globe'],
  ['Templates', 'Templates', 'template'],
];
const TRASH = 'trash:'; // used as a path; real ones start with a slash
const SEARCH_DELAY_MS = 300;
const LONG_PRESS_MS = 450;
const BAD_NAME = 'Der Name darf keinen Schrägstrich enthalten und nicht „.“ oder „..“ sein.';

const browsers = new Set();
let home = '/';
let homeFolders = null; // names of the folders in the home directory, once known
let clipboard = null; // { action: 'copy' | 'move', paths }

const count = (items, one, many) => (items.length === 1 ? one : `${items.length} ${many}`);
const joinPath = (folder, name) => (folder === '/' ? '' : folder) + '/' + name;
const folderOf = (path) => path.slice(0, path.lastIndexOf('/')) || '/';
const isValidName = (name) => !/[/\0]/.test(name) && name !== '.' && name !== '..';

// ---------- view settings, shared by both browsers and remembered in this web browser ----------
const view = { showHidden: localStorage.wdHidden === '1', sort: loadSort() };

function loadSort() {
  try {
    const { key, dir } = JSON.parse(localStorage.wdSort);
    if (['name', 'size', 'mtime'].includes(key) && [1, -1].includes(dir)) return { key, dir };
  } catch {
    // nothing saved yet
  }
  return { key: 'name', dir: 1 };
}

function setShowHidden(value) {
  view.showHidden = value;
  localStorage.wdHidden = value ? '1' : '0';
  browsers.forEach((browser) => browser.render());
}

function sortBy(key) {
  const { sort } = view;
  // a second click reverses the order; sizes and dates start with the largest and newest
  view.sort = sort.key === key ? { key, dir: -sort.dir } : { key, dir: key === 'name' ? 1 : -1 };
  localStorage.wdSort = JSON.stringify(view.sort);
  browsers.forEach((browser) => browser.render());
}

const compareNames = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/** Folders come first, then the chosen column decides, then the name. */
function compareItems(a, b) {
  const { key, dir } = view.sort;
  if (a.dir !== b.dir) return b.dir - a.dir;
  if (key === 'name') return dir * compareNames(a, b);
  const difference = key === 'size' && a.dir ? 0 : a[key] - b[key];
  return dir * difference || compareNames(a, b);
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

const formatDate = (ms) => new Date(ms).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });

// ---------- browser ----------
class FileBrowser {
  #root;
  #detailed;
  #items = []; // { key, path, name, dir, size, mtime }, plus `where` in search results and the trash
  #visible = []; // what is shown, in this order
  #rows = new Map(); // key -> element
  #selected = new Set(); // keys
  #anchor = null; // index where a Shift selection starts
  #back = [];
  #forward = [];
  #grid = false;
  #request = 0; // number of the latest load(), older answers are ignored
  #searching = false;
  #searchBox = this.#createSearchBox();
  #buttons = {};
  #side = el('div', 'side');
  #crumbs = el('div', 'crumbs');
  #list = el('div', 'list');

  constructor(root, { detailed, path }) {
    this.#root = root;
    this.#detailed = detailed;
    this.path = path;
    root.textContent = '';
    root.className = 'fb' + (detailed ? '' : ' compact');
    const pane = el('div', 'fm');
    pane.append(this.#createToolbar(), this.#list);
    root.append(this.#side, pane);
    this.#createPlaces();
    this.#acceptDrops(pane);
    this.#list.onclick = (event) => event.target === this.#list && this.#select([]);
    this.#list.tabIndex = 0; // a click puts the focus here, so that the keys work
    pane.onkeydown = (event) => this.#pressKey(event);
    browsers.add(this);
    this.load();
  }

  close() {
    browsers.delete(this);
    this.#root.textContent = '';
  }

  // ----- navigation -----
  go(path) {
    if (path !== this.path) {
      this.#back.push(this.path);
      this.#forward = [];
    }
    return this.#enter(path);
  }

  #step(from, to) {
    if (!from.length) return;
    to.push(this.path);
    this.#enter(from.pop());
  }

  #enter(path) {
    this.path = path;
    this.#searching = false;
    this.#searchBox.value = '';
    this.#selected.clear();
    return this.load();
  }

  get #query() {
    return this.#searching ? this.#searchBox.value.trim() : '';
  }

  /** Whether the list shows a real folder, so that things can be created in it. */
  get #isFolder() {
    return this.path !== TRASH && !this.#searching;
  }

  async load() {
    const request = ++this.#request;
    try {
      const items = await this.#fetchItems();
      if (request !== this.#request) return; // already somewhere else
      this.#items = items;
    } catch (error) {
      if (request !== this.#request) return;
      toast('Ordner lässt sich nicht öffnen: ' + reasonFor(error), 3500, 'err');
      if (this.#back.length) this.path = this.#back.pop();
    }
    this.render();
  }

  async #fetchItems() {
    if (this.path === TRASH) {
      const { items } = await api('/api/trash');
      return items.map((item) => ({ ...item, key: item.id, mtime: item.deleted, where: folderOf(item.origin) }));
    }
    if (this.#query) {
      const options = new URLSearchParams({ path: this.path, q: this.#query, hidden: view.showHidden ? '1' : '' });
      const { items, complete } = await api('/api/search?' + options);
      if (!complete) toast('Es gibt noch mehr Treffer. Suche genauer oder in einem Unterordner.', 4000);
      const root = joinPath(this.path, '');
      return items.map((item) => ({ ...item, key: item.path, where: folderOf(item.path).slice(root.length) }));
    }
    const { path, items } = await api('/api/list?path=' + encodeURIComponent(this.path));
    this.path = path;
    if (path === home) {
      homeFolders = new Set(items.filter((item) => item.dir).map((item) => item.name));
      browsers.forEach((browser) => browser.#showPlaces());
    }
    return items.map((item) => ({ ...item, key: item.name, path: joinPath(path, item.name) }));
  }

  // ----- search -----
  #createSearchBox() {
    const box = el('input', 'wd-search');
    box.type = 'search';
    box.spellcheck = false;
    box.autocomplete = 'off';
    let timer;
    box.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.load(), SEARCH_DELAY_MS);
    };
    box.onkeydown = (event) => {
      event.stopPropagation(); // Esc must not close the window as well
      if (event.key === 'Escape') this.#toggleSearch();
    };
    return box;
  }

  #toggleSearch() {
    this.#searching = !this.#searching;
    this.#searchBox.value = '';
    this.#selected.clear();
    const label = `In „${this.path.split('/').pop() || '/'}“ und allen Unterordnern suchen`;
    this.#searchBox.placeholder = label;
    this.#searchBox.setAttribute('aria-label', label);
    this.load();
    this.#renderCrumbs();
    (this.#searching ? this.#searchBox : this.#list).focus();
  }

  // ----- toolbar -----
  #createToolbar() {
    const bar = el('div', 'tool');
    const add = (iconName, title, onClick, label) => {
      const button = el('button');
      button.append(icon(iconName));
      if (label) button.append(el('span', 'wd-lbl', label));
      button.title = title;
      button.setAttribute('aria-label', title);
      button.onclick = onClick;
      bar.append(button);
      return button;
    };
    const separator = () => bar.append(el('span', 'wd-sep'));
    const buttons = this.#buttons;

    buttons.back = add('back', 'Zurück zum vorherigen Ordner', () => this.#step(this.#back, this.#forward));
    buttons.forward = add('fwd', 'Wieder vor (nach „Zurück“)', () => this.#step(this.#forward, this.#back));
    bar.append(this.#crumbs, this.#searchBox);
    buttons.search = add('search', 'Suchen (Strg+F)', () => this.#toggleSearch());
    buttons.newFolder = add('folderPlus', 'Neuer Ordner', () => this.#createFolder());
    const newFileTitle = 'Neue Datei (Name mit Endung, z. B. notizen.txt) – wird im Editor geöffnet';
    buttons.newFile = add('filePlus', newFileTitle, () => this.#createFile());
    const uploadTitle = 'Dateien auswählen und in diesen Ordner hochladen';
    buttons.upload = add('upload', uploadTitle, () => this.#pickUpload(), 'Hochladen');
    separator();
    buttons.download = add(
      'download',
      'Auswahl herunterladen (Ordner als .tar.gz)',
      () => this.#selectedItems().forEach((item) => download(item.path)),
      'Herunterladen',
    );
    buttons.copy = add('copy', 'Kopieren (Strg+C)', () => this.#setClipboard('copy'));
    buttons.cut = add('cut', 'Ausschneiden (Strg+X)', () => this.#setClipboard('move'));
    buttons.paste = add('paste', 'Hier einfügen (Strg+V)', () => this.#paste());
    buttons.rename = add('pencil', 'Umbenennen (F2)', () => this.#rename());
    buttons.edit = add(
      'code',
      'Ausgewählte Datei(en) im Texteditor öffnen',
      () => this.#selectedFiles().forEach((item) => openEditor(item.path)),
      'Bearbeiten',
    );
    buttons.delete = add('trash', 'Löschen (Entf): verschiebt in den Papierkorb', () => this.#delete());
    buttons.restore = add(
      'restore',
      'Auswahl dorthin zurücklegen, wo sie war',
      () => this.#restore(),
      'Wiederherstellen',
    );
    buttons.purge = add('trash', 'Auswahl endgültig löschen', () => this.#purge(this.#selectedItems()));
    buttons.empty = add('x', 'Alles im Papierkorb endgültig löschen', () => this.#purge(this.#items), 'Leeren');
    for (const button of [buttons.delete, buttons.purge, buttons.empty]) button.classList.add('wd-del');
    separator();
    buttons.hidden = add('eyeOff', 'Versteckte Dateien (Name beginnt mit einem Punkt) ein- oder ausblenden', () =>
      setShowHidden(!view.showHidden),
    );
    buttons.clear = add('x', 'Auswahl aufheben', () => this.#select([]));
    buttons.clear.classList.add('wd-touch');
    // on phones these make room while something is selected
    for (const name of ['newFolder', 'newFile', 'upload', 'search', 'hidden']) buttons[name].classList.add('wd-idle');
    if (this.#detailed) {
      buttons.grid = add('grid', 'Raster/Liste umschalten', () => {
        this.#grid = !this.#grid;
        this.render();
      });
    } else {
      add('expand', 'Detaillierte Ansicht öffnen', openDetailed).classList.add('wd-wide');
    }
    return bar;
  }

  // ----- actions -----
  #pathOf = (name) => joinPath(this.path, name);
  #selectedItems = () => this.#items.filter((item) => this.#selected.has(item.key));
  #selectedFiles = () => this.#selectedItems().filter((item) => !item.dir);

  /** Runs a change on the server, then reloads and selects `select`. Returns the answer, or null if it failed. */
  async #change(url, body, select) {
    let answer = null;
    try {
      answer = await api(url, body);
      if (select?.startsWith('.') && !view.showHidden) setShowHidden(true);
      this.#selected = new Set(select ? [select] : []);
    } catch (error) {
      toast('Das hat nicht geklappt: ' + reasonFor(error), 4000, 'err');
    }
    await reloadBrowsers(); // even after an error, because a part may be done
    return answer;
  }

  async #askName(options) {
    const name = await promptDialog(options);
    if (!name || isValidName(name)) return name;
    toast(BAD_NAME, 4000, 'err');
    return '';
  }

  async #createFolder() {
    const text = `Wird in ${this.path} angelegt.`;
    const name = await this.#askName({ title: 'Neuer Ordner', text, ok: 'Ordner anlegen' });
    if (name) await this.#change('/api/mkdir', { path: this.#pathOf(name) });
  }

  async #createFile() {
    const text = 'Name mit Endung, z. B. notizen.txt. Die Datei wird danach im Editor geöffnet.';
    const name = await this.#askName({ title: 'Neue Datei', text, ok: 'Datei anlegen' });
    if (!name) return;
    const path = this.#pathOf(name);
    if (await this.#change('/api/newfile', { path }, name)) openEditor(path);
  }

  async #rename() {
    const [{ key, name: oldName, path }] = this.#selectedItems();
    const name = await this.#askName({ title: 'Umbenennen', value: oldName, ok: 'Umbenennen' });
    if (!name || name === oldName) return;
    const to = joinPath(folderOf(path), name);
    await this.#change('/api/rename', { from: path, to }, key === path ? to : name);
  }

  async #delete() {
    const items = this.#selectedItems();
    const answer = await this.#change('/api/trash', { paths: items.map((item) => item.path) });
    if (!answer) return;
    const stuck = items.filter((item) => answer.otherDrive.includes(item.path));
    if (stuck.length < items.length) toast('In den Papierkorb verschoben', 2500, 'ok');
    if (stuck.length) await this.#deleteForever(stuck, 'Auf diesem Laufwerk gibt es keinen Papierkorb. ');
  }

  async #deleteForever(items = this.#selectedItems(), reason = '') {
    if (!(await confirmForever(items, reason))) return;
    await this.#change('/api/delete', { paths: items.map((item) => item.path) });
  }

  // ----- trash -----
  async #restore() {
    const ids = this.#selectedItems().map((item) => item.id);
    if (await this.#change('/api/trash/restore', { ids })) toast('Wiederhergestellt', 2500, 'ok');
  }

  async #purge(items) {
    if (await confirmForever(items)) await this.#change('/api/trash/delete', { ids: items.map((item) => item.id) });
  }

  // ----- copy and move -----
  #setClipboard(action) {
    const items = this.#selectedItems();
    clipboard = { action, paths: items.map((item) => item.path) };
    browsers.forEach((browser) => browser.#select(browser.#selected)); // shows what is cut
    const what = count(items, `„${items[0].name}“`, 'Elemente');
    toast(`${what} ${action === 'copy' ? 'kopiert' : 'ausgeschnitten'}. Im Zielordner einfügen.`);
  }

  async #paste() {
    const { action, paths } = clipboard;
    const to = this.path;
    /** Resolves to the names that are already taken, or undefined if everything was pasted. */
    const send = async (conflict) => {
      toast(action === 'copy' ? 'Wird kopiert…' : 'Wird verschoben…', 0);
      try {
        await api('/api/' + action, { paths, to, conflict });
      } catch (error) {
        if (!error.answer?.taken) throw error;
        return error.answer.taken;
      }
    };
    try {
      const taken = await send();
      if (taken) {
        $('#toast').hidden = true;
        const conflict = await conflictDialog(taken);
        if (!conflict) return toast('Nichts eingefügt');
        await send(conflict);
      }
      if (action === 'move') clipboard = null;
      toast(action === 'copy' ? 'Kopiert' : 'Verschoben', 2000, 'ok');
    } catch (error) {
      toast('Einfügen fehlgeschlagen: ' + reasonFor(error), 5000, 'err');
    }
    await reloadBrowsers();
  }

  // ----- keyboard -----
  #pressKey(event) {
    const { key, shiftKey, target } = event;
    const buttons = this.#buttons;
    const click = (button) => button.hidden || button.disabled || button.click();
    const control = event.ctrlKey || event.metaKey;
    const actions = control
      ? {
          a: () => this.#select(this.#visible.map((item) => item.key)),
          c: () => click(buttons.copy),
          f: () => click(buttons.search),
          v: () => click(buttons.paste),
          x: () => click(buttons.cut),
        }
      : {
          Delete: () => {
            if (this.path === TRASH) click(buttons.purge);
            else if (shiftKey && this.#selected.size) this.#deleteForever();
            else click(buttons.delete);
          },
          F2: () => click(buttons.rename),
          Enter: target === this.#list && (() => this.#open(this.#selectedItems()[0])),
        };
    const action = actions[control ? key.toLowerCase() : key];
    if (!action) return;
    event.preventDefault();
    action();
  }

  #open(item) {
    if (!item) return;
    if (this.path === TRASH) return toast('Zum Öffnen erst wiederherstellen');
    if (item.dir) return this.go(item.path);
    if (!canPreview(item.name)) return openEditor(item.path);
    const items = this.#visible.filter((other) => !other.dir && canPreview(other.name));
    openPreview(items, items.indexOf(item));
  }

  #pickUpload() {
    const input = el('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () =>
      this.#upload(
        this.path,
        [...input.files].map((file) => ({ file, name: file.name })),
      );
    input.click();
  }

  async #upload(folder, list) {
    await upload(folder, list);
    reloadBrowsers();
  }

  #acceptDrops(pane) {
    let depth = 0; // dragenter and dragleave also fire for every child element
    const leave = () => {
      depth = 0;
      pane.classList.remove('over');
    };
    pane.ondragenter = (event) => {
      event.preventDefault();
      depth++;
      pane.classList.add('over');
    };
    pane.ondragleave = () => --depth <= 0 && leave();
    pane.ondragover = (event) => event.preventDefault();
    pane.ondrop = async (event) => {
      event.preventDefault();
      leave();
      if (!this.#isFolder) return toast('Hochladen geht nur in einen geöffneten Ordner');
      // a folder row marks itself while something is dragged over it
      const row = event.target.closest('.row.drop');
      row?.classList.remove('drop');
      const folder = row ? row.dataset.path : this.path;
      await this.#upload(folder, await filesFromDrop(event.dataTransfer));
    };
  }

  // ----- sidebar -----
  #createPlaces() {
    const add = (label, path, iconName) => {
      const place = el('div');
      place.append(icon(iconName), el('span', 'wd-lbl', label));
      place.title = label;
      place.dataset.p = path;
      place.onclick = () => this.go(path);
      this.#side.append(place);
      return place;
    };
    for (const [label, folder, iconName] of PLACES) {
      const place = add(label, folder ? joinPath(home, folder) : home, iconName);
      if (folder) place.dataset.rel = folder;
    }
    add('Papierkorb', TRASH, 'trash').classList.add('wd-trash');
    this.#showPlaces();
  }

  /** Only offers the standard folders that really exist. */
  #showPlaces() {
    for (const place of this.#side.children) {
      place.hidden = Boolean(place.dataset.rel) && !homeFolders?.has(place.dataset.rel);
    }
  }

  // ----- list -----
  render() {
    for (const place of this.#side.children) place.classList.toggle('on', place.dataset.p === this.path);
    this.#renderCrumbs();
    this.#buttons.grid?.firstChild.replaceWith(icon(this.#grid ? 'list' : 'grid'));
    this.#buttons.hidden.firstChild.replaceWith(icon(view.showHidden ? 'eye' : 'eyeOff'));
    this.#buttons.hidden.classList.toggle('wd-on', view.showHidden);

    const { path } = this;
    this.#buttons.search.classList.toggle('wd-on', this.#searching);
    for (const name of ['newFolder', 'newFile', 'upload', 'paste']) this.#buttons[name].hidden = !this.#isFolder;
    for (const name of ['search', 'download', 'copy', 'cut', 'rename', 'edit', 'delete', 'hidden']) {
      this.#buttons[name].hidden = path === TRASH;
    }
    for (const name of ['restore', 'purge', 'empty']) this.#buttons[name].hidden = path !== TRASH;

    const isShown = (item) => view.showHidden || path === TRASH || !item.name.startsWith('.');
    this.#visible = this.#items.filter(isShown).sort(compareItems);
    this.#list.className = 'list' + (this.#grid ? ' grid' : '');
    this.#list.textContent = '';
    this.#rows.clear();
    if (this.#visible.length) this.#list.append(this.#createHeader());
    else this.#list.append(this.#createEmptyHint());
    this.#visible.forEach((item, index) => {
      const row = this.#createRow(item, index);
      this.#rows.set(item.key, row);
      this.#list.append(row);
    });

    this.#anchor = null;
    this.#select([...this.#selected].filter((key) => this.#rows.has(key))); // nothing invisible stays selected
  }

  /** Only toggles classes: rebuilding the rows here would break double-clicks. */
  #select(keys) {
    this.#selected = new Set(keys);
    const cut = new Set(clipboard?.action === 'move' ? clipboard.paths : []);
    this.#rows.forEach((row, key) => {
      row.classList.toggle('sel', this.#selected.has(key));
      row.classList.toggle('wd-cut', cut.has(row.dataset.path));
    });
    const buttons = this.#buttons;
    this.#root.classList.toggle('wd-has-sel', this.#selected.size > 0);
    buttons.clear.disabled = !this.#selected.size;
    buttons.back.disabled = !this.#back.length;
    buttons.forward.disabled = !this.#forward.length;
    for (const name of ['download', 'copy', 'cut', 'delete', 'restore', 'purge']) {
      buttons[name].disabled = !this.#selected.size;
    }
    buttons.rename.disabled = this.#selected.size !== 1;
    buttons.edit.disabled = !this.#selectedFiles().length;
    buttons.paste.disabled = !clipboard;
    buttons.empty.disabled = !this.#items.length;
  }

  #renderCrumbs() {
    this.#crumbs.hidden = this.#searching;
    this.#searchBox.hidden = !this.#searching;
    this.#crumbs.textContent = '';
    const add = (label, path) => {
      const crumb = el('span', '', label);
      crumb.onclick = () => this.go(path);
      this.#crumbs.append(crumb);
    };
    if (this.path === TRASH) return add('Papierkorb', TRASH);
    add('/', '/');
    let path = '';
    this.path
      .split('/')
      .filter(Boolean)
      .forEach((name, index) => {
        path += '/' + name;
        if (index) this.#crumbs.append(el('i', '', '/'));
        add(name, path);
      });
    this.#crumbs.scrollLeft = this.#crumbs.scrollWidth;
  }

  #createHeader() {
    const header = el('div', 'wd-lhead');
    const columns = [
      ['n', 'Name', 'name'],
      ['m', 'Größe', 'size'],
      ['d', this.path === TRASH ? 'Gelöscht' : 'Geändert', 'mtime'],
    ];
    for (const [className, label, key] of columns) {
      const column = el('span', className, label);
      if (view.sort.key === key) {
        column.classList.add('wd-on');
        column.append(icon(view.sort.dir > 0 ? 'up' : 'down'));
      }
      column.title = `Nach ${label} sortieren`;
      column.onclick = () => sortBy(key);
      header.append(column);
    }
    return header;
  }

  #createEmptyHint() {
    const hint = el('div', 'wd-empty');
    if (this.path === TRASH) hint.append(icon('trash'), el('span', '', 'Der Papierkorb ist leer.'));
    else if (this.#query) hint.append(icon('search'), el('span', '', 'Nichts gefunden.'));
    else if (this.#items.length) {
      const what = count(this.#items, 'ein verstecktes Element', 'versteckte Elemente');
      hint.append(
        icon('eyeOff'),
        el('span', '', `Hier gibt es nur ${what}. Mit dem Auge in der Leiste blendest du sie ein.`),
      );
    } else {
      hint.append(icon('upload'), el('span', '', 'Dieser Ordner ist leer. Zieh Dateien hierher, um sie hochzuladen.'));
    }
    return hint;
  }

  #createRow(item, index) {
    const row = el('div', 'row');
    row.dataset.path = item.path;
    const kind = kindOf(item);
    const button = el('button', 'dl');
    button.append(icon('download'));
    button.title = 'Herunterladen';
    button.onclick = (event) => {
      event.stopPropagation();
      download(item.path);
    };
    button.hidden = this.path === TRASH;
    const where = el('span', 'wd-where', item.where);
    where.title = item.where ?? '';
    where.hidden = !item.where;
    row.append(
      icon(kind.icon, `ic ${kind.className}`),
      el('span', 'n', item.name),
      where,
      el('span', 'm', item.dir ? '' : formatSize(item.size)),
      el('span', 'd', formatDate(item.mtime)),
      button,
    );
    this.#acceptClicks(row, item, index);
    if (item.dir && this.#isFolder) {
      row.ondragover = () => row.classList.add('drop');
      row.ondragleave = () => row.classList.remove('drop');
    }
    return row;
  }

  /**
   * Mouse: a click selects, a double-click opens. Touch: a tap opens, a long press selects, and while
   * something is selected taps add to it.
   */
  #acceptClicks(row, item, index) {
    let isTouch = false;
    let wasHeld = false;
    let timer;
    const toggle = () => this.#clickRow({ ctrlKey: true }, item.key, index);
    row.onpointerdown = (event) => {
      isTouch = event.pointerType === 'touch';
      wasHeld = false;
      clearTimeout(timer);
      if (!isTouch) return;
      timer = setTimeout(() => {
        wasHeld = true;
        toggle();
      }, LONG_PRESS_MS);
    };
    row.onpointerup = row.onpointercancel = row.onpointerleave = () => clearTimeout(timer); // cancel: scrolling
    row.oncontextmenu = (event) => isTouch && event.preventDefault();
    row.onclick = (event) => {
      if (!isTouch) return this.#clickRow(event, item.key, index);
      if (wasHeld) return;
      if (this.#selected.size || this.path === TRASH) toggle();
      else this.#open(item);
    };
    row.ondblclick = () => isTouch || this.#open(item);
  }

  #clickRow(event, key, index) {
    if (event.shiftKey && this.#anchor != null) {
      const [first, last] = [this.#anchor, index].sort((a, b) => a - b);
      return this.#select(this.#visible.slice(first, last + 1).map((item) => item.key));
    }
    this.#anchor = index;
    if (!event.ctrlKey && !event.metaKey) return this.#select([key]);
    const keys = new Set(this.#selected);
    if (!keys.delete(key)) keys.add(key);
    this.#select(keys);
  }
}

function confirmForever(items, reason = '') {
  const title = count(items, `„${items[0]?.name}“ endgültig löschen?`, 'Elemente endgültig löschen?');
  return confirmDialog({
    title,
    text: reason + 'Das lässt sich nicht rückgängig machen.',
    ok: 'Endgültig löschen',
    danger: true,
  });
}

// ---------- the two browsers ----------
let compact;
let detailed;

const reloadBrowsers = () => Promise.all([...browsers].map((browser) => browser.load()));

export function initFiles(homePath) {
  home = homePath;
  compact = new FileBrowser($('#files'), { detailed: false, path: home });
}

function openDetailed() {
  $('#modal').hidden = false;
  detailed = new FileBrowser($('#mfiles'), { detailed: true, path: compact.path });
}

function closeDetailed() {
  $('#modal').hidden = true;
  detailed.close();
  compact.go(detailed.path);
}

$('#mclose').onclick = closeDetailed;
$('#modal').onclick = (event) => event.target.id === 'modal' && closeDetailed();
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#modal').hidden) closeDetailed();
});
addEventListener('wd-files-changed', reloadBrowsers);
