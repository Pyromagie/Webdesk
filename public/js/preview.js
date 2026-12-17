// Shows pictures, videos, music and PDFs in a window. The types must match worker/preview.js.
import { download } from './api.js';
import { el } from './dom.js';
import { icon } from './icons.js';

const TYPES = {
  image: /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i,
  video: /\.(mp4|m4v|mov|webm|mkv|ogv)$/i,
  audio: /\.(mp3|m4a|ogg|opus|wav|flac)$/i,
  pdf: /\.pdf$/i,
};
const typeOf = (name) => Object.keys(TYPES).find((type) => TYPES[type].test(name));

export const canPreview = (name) => Boolean(typeOf(name));

/** Opens items[index]; the arrow keys and buttons go through the other items ({ name, path }). */
export function openPreview(items, index) {
  const previousFocus = document.activeElement;
  const overlay = el('div', 'wd-preview');
  const title = el('b');
  const position = el('span', 'wd-hint');
  const stage = el('div', 'wd-stage');
  const bar = el('div', 'bar');
  const addButton = (iconName, label, onClick) => {
    const button = el('button');
    button.append(icon(iconName));
    button.title = label;
    button.setAttribute('aria-label', label);
    button.onclick = onClick;
    bar.append(button);
    return button;
  };

  const show = (step) => {
    index = (index + step + items.length) % items.length;
    const item = items[index];
    title.textContent = item.name;
    title.title = item.path;
    position.textContent = items.length > 1 ? `${index + 1} von ${items.length}` : '';
    stage.replaceChildren(createView(item));
  };
  const close = () => {
    removeEventListener('keydown', onKey, true);
    overlay.remove();
    previousFocus?.focus?.();
  };
  const onKey = (event) => {
    if (document.querySelector('#login:not([hidden])')) return; // session expired: typing the password
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const seeks = event.target.matches('video, audio');
    if (event.key === 'Escape') close();
    else if (step && !seeks) show(step);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  bar.append(title, position, el('span', 'sp'));
  if (items.length > 1) {
    addButton('back', 'Vorherige Datei (Pfeil links)', () => show(-1));
    addButton('fwd', 'Nächste Datei (Pfeil rechts)', () => show(1));
  }
  addButton('download', 'Herunterladen', () => download(items[index].path));
  const closeButton = addButton('x', 'Schließen (Esc)', close);
  overlay.append(bar, stage);
  stage.onclick = (event) => event.target === stage && close();
  addEventListener('keydown', onKey, true);
  document.body.append(overlay);
  closeButton.focus();
  show(0);
}

function createView({ name, path }) {
  const url = '/api/preview?path=' + encodeURIComponent(path);
  const type = typeOf(name);
  if (type === 'pdf') return createPdfView(name, url);
  const view = el(type === 'image' ? 'img' : type);
  view.onerror = () => view.replaceWith(createHint('Der Browser kann diese Datei nicht anzeigen.'));
  if (type === 'image') view.alt = name;
  else view.controls = true;
  view.src = url;
  return view;
}

/** Browsers on phones cannot show a PDF inside a page, so offer a link there. */
function createPdfView(name, url) {
  if (navigator.pdfViewerEnabled) {
    const frame = el('iframe');
    frame.title = name;
    frame.src = url;
    return frame;
  }
  const hint = createHint('Dieser Browser zeigt PDFs nur in einem eigenen Tab.');
  const link = el('a', '', 'PDF öffnen');
  link.href = url;
  link.target = '_blank';
  hint.append(link);
  return hint;
}

function createHint(text) {
  const hint = el('div', 'wd-empty');
  hint.append(icon('eyeOff'), el('span', '', text));
  return hint;
}
