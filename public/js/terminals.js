// Terminal tiles: drag a header onto another terminal to put it beside, above or below.
import { FitAddon, Terminal } from './vendor.js';
import { api } from './api.js';
import { $, el, trackPointer } from './dom.js';
import { icon } from './icons.js';
import { insertLeaf, leafIds, matches, removeLeaf } from './layout.js';
import { MONO, TERMINAL_THEME } from './theme.js';
import { applyControl, initTouchKeys } from './touch-keys.js';

const DRAG_TYPE = 'text/wd-term';
const RECONNECT_MS = 1500;

const tiles = new Map(); // id -> TerminalTile
let tree = null; // see layout.js
let focusedId = null;
let counter = 0;

class TerminalTile {
  #id;
  number = ++counter;
  #body = el('div', 'tb');
  #dropZone = el('div', 'dz');
  #socket;
  #opened = false;
  #closed = false;
  #fitAddon = new FitAddon();
  #resizeObserver = new ResizeObserver(() => this.fit());
  #terminal = new Terminal({
    fontSize: 14,
    fontFamily: MONO,
    lineHeight: 1.15,
    cursorBlink: true,
    theme: TERMINAL_THEME,
    scrollback: 5000,
  });

  constructor(id) {
    this.#id = id;
    this.element = el('div', 'tp');
    this.#dropZone.hidden = true;
    this.element.append(this.#createHeader(), this.#body, this.#dropZone);
    this.element.onmousedown = () => setCurrent(id);
    this.#acceptDrops();
    this.#scrollByTouch();

    this.#terminal.loadAddon(this.#fitAddon);
    this.#terminal.onData((d) => this.#send({ t: 'i', d: applyControl(d) }));
    this.#resizeObserver.observe(this.#body);
    this.#connect();
  }

  #createHeader() {
    const header = el('div', 'bar');
    const title = el('span');
    title.append(icon('grip'), el('span', '', `Terminal ${this.number}`));
    title.title = 'Ziehen, um das Terminal zu verschieben';
    const close = el('button');
    close.append(icon('x'));
    close.title = 'Schließen (beendet die Shell)';
    close.setAttribute('aria-label', close.title);
    close.onclick = () => {
      api('/api/term/close', { id: this.#id }).catch(() => {});
      this.#close();
    };
    header.append(title, el('span', 'sp'), close);

    header.draggable = true;
    header.ondragstart = (event) => {
      event.dataTransfer.setData(DRAG_TYPE, this.#id);
      event.dataTransfer.effectAllowed = 'move';
    };
    header.ondragend = () => tiles.forEach((tile) => (tile.#dropZone.hidden = true));
    return header;
  }

  #acceptDrops() {
    const zone = this.#dropZone;
    this.element.ondragover = (event) => {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.preventDefault();
      zone.className = 'dz ' + this.#sideAt(event);
      zone.hidden = false;
    };
    this.element.ondragleave = (event) => {
      if (!this.element.contains(event.relatedTarget)) zone.hidden = true;
    };
    this.element.ondrop = (event) => {
      const source = event.dataTransfer.getData(DRAG_TYPE);
      if (!tiles.has(source)) return;
      event.preventDefault();
      zone.hidden = true;
      moveTerminal(source, this.#id, this.#sideAt(event));
    };
  }

  /** The side of this tile that is closest to the mouse. */
  #sideAt({ clientX, clientY }) {
    const box = this.element.getBoundingClientRect();
    const x = (clientX - box.left) / box.width - 0.5;
    const y = (clientY - box.top) / box.height - 0.5;
    if (Math.abs(x) > Math.abs(y)) return x < 0 ? 'left' : 'right';
    return y < 0 ? 'top' : 'bottom';
  }

  // ----- connection (messages: see worker/terminals.js) -----
  #connect() {
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    this.#socket = new WebSocket(`${protocol}://${location.host}/ws/term?id=${this.#id}`);
    this.#socket.onopen = () => {
      this.#terminal.reset(); // the server sends the earlier output again
      this.fit();
    };
    this.#socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.t === 'o') this.#terminal.write(message.d);
      if (message.t === 'x') this.#close();
    };
    this.#socket.onclose = () => {
      if (this.#closed) return;
      dispatchEvent(new Event('wd-connection-lost'));
      setTimeout(() => this.#closed || this.#connect(), RECONNECT_MS);
    };
  }

  #send(message) {
    if (this.#socket.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  // ----- touch -----
  /** xterm ignores fingers. In full-screen programs such as less, arrow keys do the scrolling. */
  #scrollByTouch() {
    let lastY = null;
    const end = () => (lastY = null);
    this.#body.onpointerdown = ({ pointerType, clientY }) => (lastY = pointerType === 'touch' ? clientY : null);
    this.#body.onpointerup = this.#body.onpointercancel = end;
    this.#body.onpointermove = ({ clientY }) => {
      if (lastY === null) return;
      const rowHeight = $('.xterm-screen', this.#body).clientHeight / this.#terminal.rows;
      const lines = Math.trunc((lastY - clientY) / rowHeight);
      lastY -= lines * rowHeight; // the rest counts for the next movement
      const isFullScreen = this.#terminal.buffer.active.type === 'alternate';
      if (!isFullScreen) return this.#terminal.scrollLines(lines);
      for (let i = 0; i < Math.abs(lines); i++) this.press({ arrow: lines < 0 ? 'A' : 'B' });
    };
  }

  /** A key from the bar for touch screens. */
  press(key) {
    const prefix = this.#terminal.modes.applicationCursorKeysMode ? '\x1bO' : '\x1b[';
    this.#send({ t: 'i', d: key.arrow ? prefix + key.arrow : key });
  }

  // ----- display -----
  /** xterm can only be opened once its element is on the page. */
  open() {
    if (this.#opened) return;
    this.#opened = true;
    this.#terminal.open(this.#body);
  }

  fit() {
    if (!this.#opened || this.#closed) return;
    this.#fitAddon.fit();
    const { cols, rows } = this.#terminal;
    this.#terminal.refresh(0, rows - 1);
    this.#send({ t: 'r', c: cols, r: rows });
  }

  focus() {
    this.#terminal.focus();
  }

  #close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#socket.close();
    this.#resizeObserver.disconnect();
    this.#terminal.dispose();
    tiles.delete(this.#id);
    tree = removeLeaf(tree, this.#id);
    renderLayout();
  }
}

// ---------- layout ----------
const saveLayout = () => (localStorage.wdTree = JSON.stringify(tree));
const fitAll = () => tiles.forEach((tile) => tile.fit());
const setShare = (element, share) => (element.style.flex = `${share} 1 0`);

function renderLayout() {
  const stack = $('#stack');
  stack.textContent = '';
  if (tree) stack.append(createNode(tree));
  saveLayout();
  tiles.forEach((tile) => tile.open());
  setCurrent(tiles.has(focusedId) ? focusedId : leafIds(tree)[0]);
  requestAnimationFrame(fitAll);
}

function createNode(node) {
  if (node.t === 'leaf') {
    const { element } = tiles.get(node.id);
    setShare(element, node.w);
    return element;
  }
  const direction = node.dir === 'row' ? 'th' : 'tv';
  const box = el('div', `tile ${direction}`);
  setShare(box, node.w);
  node.kids.forEach((kid, index) => {
    if (index) {
      const gutter = el('div', `gut ${direction}`);
      gutter.onpointerdown = (event) => resize(event, node, index);
      box.append(gutter);
    }
    box.append(createNode(kid));
  });
  return box;
}

/** Drags the line between two neighbours; together they keep their space. */
function resize(event, node, index) {
  event.preventDefault();
  const isRow = node.dir === 'row';
  const [a, b] = [node.kids[index - 1], node.kids[index]];
  const [elementA, elementB] = [event.currentTarget.previousSibling, event.currentTarget.nextSibling];
  const [boxA, boxB] = [elementA.getBoundingClientRect(), elementB.getBoundingClientRect()];
  const start = isRow ? boxA.left : boxA.top;
  const size = (isRow ? boxB.right : boxB.bottom) - start;
  const total = a.w + b.w;
  trackPointer((move) => {
    const position = ((isRow ? move.clientX : move.clientY) - start) / size;
    a.w = total * Math.min(0.85, Math.max(0.15, position));
    b.w = total - a.w;
    setShare(elementA, a.w);
    setShare(elementB, b.w);
    fitAll();
  }, saveLayout);
}

/** The terminal used last. On phones it is the only one visible, with tabs for the others. */
function setCurrent(id) {
  focusedId = id;
  const tabs = leafIds(tree).map((tabId) => {
    const tile = tiles.get(tabId);
    tile.element.classList.toggle('wd-current', tabId === id);
    const tab = el('button', tabId === id ? 'wd-on' : '', String(tile.number));
    tab.setAttribute('aria-label', `Terminal ${tile.number}`);
    tab.onclick = () => setCurrent(tabId);
    return tab;
  });
  $('#termtabs').replaceChildren(...tabs);
}

function focusTerminal(id) {
  setCurrent(id);
  requestAnimationFrame(() => tiles.get(id)?.focus());
}

/** Adds a tile for the terminal, to the right of the one used last. */
function placeTerminal(id) {
  const ids = leafIds(tree);
  const target = ids.includes(focusedId) ? focusedId : ids.at(-1);
  tree = insertLeaf(tree, target, id, 'right');
}

function moveTerminal(id, target, side) {
  if (id === target) return;
  tree = insertLeaf(removeLeaf(tree, id), target, id, side);
  renderLayout();
  focusTerminal(id);
}

function addTerminal() {
  const id = 't' + Math.random().toString(36).slice(2, 10);
  tiles.set(id, new TerminalTile(id));
  placeTerminal(id);
  renderLayout();
  focusTerminal(id);
}

function loadLayout() {
  try {
    return JSON.parse(localStorage.wdTree);
  } catch {
    return null;
  }
}

/** Picks up the shells that are still running on the server, or starts the first one. */
export async function initTerminals() {
  const { ids } = await api('/api/term/list');
  if (!ids.length) return addTerminal();
  for (const id of ids) tiles.set(id, new TerminalTile(id));
  const saved = loadLayout();
  if (matches(saved, ids)) tree = saved;
  else ids.forEach(placeTerminal);
  renderLayout();
}

$('#newterm').onclick = addTerminal;
initTouchKeys((key) => tiles.get(focusedId)?.press(key));
addEventListener('resize', fitAll);
$('#split').onpointerdown = (event) => {
  event.preventDefault();
  const area = $('main').getBoundingClientRect();
  trackPointer((move) => {
    const percent = (100 * (move.clientY - area.top)) / area.height;
    $('#files').style.flex = `0 0 ${Math.min(85, Math.max(10, percent))}%`;
    $('#terms').style.flex = '1 1 0';
    fitAll();
  });
};
