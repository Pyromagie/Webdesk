// File browser. There are two: the compact one on the desk and the detailed one in a window.
import { api, download } from './api.js';
import { confirmDialog, promptDialog } from './dialog.js';
import { $, el, toast } from './dom.js';
import { openEditor } from './editor.js';
import { icon, kindOf } from './icons.js';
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
const BAD_NAME = 'Der Name darf keinen Schrägstrich enthalten und nicht „.“ oder „..“ sein.';

const browsers = new Set();
let home = '/';
let homeFolders = null; // names of the folders in the home directory, once known

const joinPath = (folder, name) => (folder === '/' ? '' : folder) + '/' + name;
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
  #items = []; // everything in the folder
  #visible = []; // what is shown, in this order
  #rows = new Map(); // name -> element
  #selected = new Set(); // names
  #anchor = null; // index where a Shift selection starts
  #back = [];
  #forward = [];
  #grid = false;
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
    this.#selected.clear();
    return this.load();
  }

  async load() {
    const requested = this.path;
    try {
      const answer = await api('/api/list?path=' + encodeURIComponent(requested));
      if (this.path !== requested) return; // already in another folder
      this.path = answer.path;
      this.#items = answer.items;
      if (this.path === home) {
        homeFolders = new Set(this.#items.filter((item) => item.dir).map((item) => item.name));
        browsers.forEach((browser) => browser.#showPlaces());
      }
    } catch (error) {
      if (this.path !== requested) return;
      toast('Ordner lässt sich nicht öffnen: ' + error.message, 3500, 'err');
      if (this.#back.length) this.path = this.#back.pop();
    }
    this.render();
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
    bar.append(this.#crumbs);
    add('folderPlus', 'Neuer Ordner', () => this.#createFolder());
    add('filePlus', 'Neue Datei (Name mit Endung, z. B. notizen.txt) – wird im Editor geöffnet', () =>
      this.#createFile(),
    );
    add('upload', 'Dateien auswählen und in diesen Ordner hochladen', () => this.#pickUpload(), 'Hochladen');
    separator();
    buttons.download = add(
      'download',
      'Auswahl herunterladen (Ordner als .tar.gz)',
      () => this.#selected.forEach((name) => download(this.#pathOf(name))),
      'Herunterladen',
    );
    buttons.rename = add('pencil', 'Umbenennen', () => this.#rename());
    buttons.edit = add(
      'code',
      'Ausgewählte Datei(en) im Texteditor öffnen',
      () => this.#selectedFiles().forEach((item) => openEditor(this.#pathOf(item.name))),
      'Bearbeiten',
    );
    buttons.delete = add('trash', 'Löschen', () => this.#delete());
    buttons.delete.classList.add('wd-del');
    separator();
    buttons.hidden = add('eyeOff', 'Versteckte Dateien (Name beginnt mit einem Punkt) ein- oder ausblenden', () =>
      setShowHidden(!view.showHidden),
    );
    if (this.#detailed) {
      buttons.grid = add('grid', 'Raster/Liste umschalten', () => {
        this.#grid = !this.#grid;
        this.render();
      });
    } else {
      add('expand', 'Detaillierte Ansicht öffnen', openDetailed);
    }
    return bar;
  }

  // ----- actions -----
  #pathOf = (name) => joinPath(this.path, name);
  #selectedFiles = () => this.#items.filter((item) => !item.dir && this.#selected.has(item.name));

  /** Runs a change on the server, then reloads and selects `select`. Returns whether it worked. */
  async #change(url, body, select) {
    try {
      await api(url, body);
    } catch (error) {
      const exists = error.message === 'EEXIST';
      toast(
        exists ? 'Diesen Namen gibt es hier schon. Wähle einen anderen.' : 'Das hat nicht geklappt: ' + error.message,
        4000,
        'err',
      );
      if (url === '/api/delete') await this.load(); // some of the files may be gone already
      return false;
    }
    if (select?.startsWith('.') && !view.showHidden) setShowHidden(true);
    this.#selected = new Set(select ? [select] : []);
    await this.load();
    return true;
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
    const [oldName] = this.#selected;
    const name = await this.#askName({ title: 'Umbenennen', value: oldName, ok: 'Umbenennen' });
    if (!name || name === oldName) return;
    await this.#change('/api/rename', { from: this.#pathOf(oldName), to: this.#pathOf(name) }, name);
  }

  async #delete() {
    const names = [...this.#selected];
    const title = names.length === 1 ? `„${names[0]}“ löschen?` : `${names.length} Elemente löschen?`;
    const text = 'Das lässt sich nicht rückgängig machen.';
    const paths = names.map(this.#pathOf);
    if (await confirmDialog({ title, text, ok: 'Löschen', danger: true })) await this.#change('/api/delete', { paths });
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
      // a folder row marks itself while something is dragged over it
      const row = event.target.closest('.row.drop');
      row?.classList.remove('drop');
      const folder = row ? this.#pathOf(row.dataset.name) : this.path;
      await this.#upload(folder, await filesFromDrop(event.dataTransfer));
    };
  }

  // ----- sidebar -----
  #createPlaces() {
    for (const [label, folder, iconName] of PLACES) {
      const path = folder ? joinPath(home, folder) : home;
      const place = el('div');
      place.append(icon(iconName), el('span', 'wd-lbl', label));
      place.title = label;
      place.dataset.p = path;
      if (folder) place.dataset.rel = folder;
      place.onclick = () => this.go(path);
      this.#side.append(place);
    }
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

    this.#visible = this.#items.filter((item) => view.showHidden || !item.name.startsWith('.')).sort(compareItems);
    this.#list.className = 'list' + (this.#grid ? ' grid' : '');
    this.#list.textContent = '';
    this.#rows.clear();
    if (this.#visible.length) this.#list.append(this.#createHeader());
    else this.#list.append(this.#createEmptyHint());
    this.#visible.forEach((item, index) => {
      const row = this.#createRow(item, index);
      this.#rows.set(item.name, row);
      this.#list.append(row);
    });

    this.#anchor = null;
    this.#select([...this.#selected].filter((name) => this.#rows.has(name))); // nothing invisible stays selected
  }

  /** Only toggles classes: rebuilding the rows here would break double-clicks. */
  #select(names) {
    this.#selected = new Set(names);
    this.#rows.forEach((row, name) => row.classList.toggle('sel', this.#selected.has(name)));
    const { back, forward, download, rename, edit, delete: remove } = this.#buttons;
    back.disabled = !this.#back.length;
    forward.disabled = !this.#forward.length;
    download.disabled = remove.disabled = !this.#selected.size;
    rename.disabled = this.#selected.size !== 1;
    edit.disabled = !this.#selectedFiles().length;
  }

  #renderCrumbs() {
    this.#crumbs.textContent = '';
    const add = (label, path) => {
      const crumb = el('span', '', label);
      crumb.onclick = () => this.go(path);
      this.#crumbs.append(crumb);
    };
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
      ['d', 'Geändert', 'mtime'],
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
    const count = this.#items.length;
    if (count) {
      const what = count === 1 ? 'liegt nur ein verstecktes Element' : `liegen nur ${count} versteckte Elemente`;
      hint.append(icon('eyeOff'), el('span', '', `Hier ${what}. Mit dem Auge in der Leiste blendest du sie ein.`));
    } else {
      hint.append(icon('upload'), el('span', '', 'Dieser Ordner ist leer. Zieh Dateien hierher, um sie hochzuladen.'));
    }
    return hint;
  }

  #createRow(item, index) {
    const row = el('div', 'row');
    row.dataset.name = item.name;
    const kind = kindOf(item);
    const button = el('button', 'dl');
    button.append(icon('download'));
    button.title = 'Herunterladen';
    button.onclick = (event) => {
      event.stopPropagation();
      download(this.#pathOf(item.name));
    };
    row.append(
      icon(kind.icon, `ic ${kind.className}`),
      el('span', 'n', item.name),
      el('span', 'm', item.dir ? '' : formatSize(item.size)),
      el('span', 'd', formatDate(item.mtime)),
      button,
    );
    row.onclick = (event) => this.#clickRow(event, item.name, index);
    row.ondblclick = () => {
      const path = this.#pathOf(item.name);
      if (item.dir) this.go(path);
      else openEditor(path);
    };
    if (item.dir) {
      row.ondragover = () => row.classList.add('drop');
      row.ondragleave = () => row.classList.remove('drop');
    }
    return row;
  }

  #clickRow(event, name, index) {
    if (event.shiftKey && this.#anchor != null) {
      const [first, last] = [this.#anchor, index].sort((a, b) => a - b);
      return this.#select(this.#visible.slice(first, last + 1).map((item) => item.name));
    }
    this.#anchor = index;
    if (!event.ctrlKey && !event.metaKey) return this.#select([name]);
    const names = new Set(this.#selected);
    if (!names.delete(name)) names.add(name);
    this.#select(names);
  }
}

// ---------- the two browsers ----------
let compact;
let detailed;

const reloadBrowsers = () => browsers.forEach((browser) => browser.load());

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
