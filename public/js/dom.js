// Small helpers for building the page. Text is always set as text, never as HTML.
export const $ = (selector, root = document) => root.querySelector(selector);

export function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

let toastTimer;

/** Short message at the bottom. kind: 'info' | 'ok' | 'err'. With ms = 0 it stays until the next one. */
export function toast(message, ms = 2500, kind = 'info') {
  const box = $('#toast');
  box.textContent = message;
  box.dataset.k = kind;
  box.hidden = false;
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => (box.hidden = true), ms);
}

/** Follows the mouse or finger until it is released. */
export function trackPointer(onMove, onEnd = () => {}) {
  const end = () => {
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    onEnd();
  };
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
}
