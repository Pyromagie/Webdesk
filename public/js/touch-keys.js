// Key bar below the terminals for touch screens, with the keys that on-screen keyboards lack.
import { $, el } from './dom.js';

const ARROWS = { '←': 'D', '↓': 'B', '↑': 'A', '→': 'C' };
const KEYS = { Esc: '\x1b', Tab: '\t', 'Strg+C': '\x03', '/': '/', '-': '-', '|': '|', '~': '~' };

const controlButton = createButton('Strg', () => setControl(!isControlOn()));
const isControlOn = () => controlButton.classList.contains('wd-on');
const setControl = (on) => controlButton.classList.toggle('wd-on', on);

function createButton(label, onClick) {
  const button = el('button', '', label);
  button.tabIndex = -1;
  // keeps the focus in the terminal, otherwise the on-screen keyboard would close
  button.onpointerdown = button.onmousedown = (event) => event.preventDefault();
  button.onclick = onClick;
  return button;
}

/** `press` receives what a key sends; arrows depend on the terminal's mode, so they arrive as { arrow }. */
export function initTouchKeys(press) {
  const { Esc, Tab, ...others } = KEYS;
  const add = (label, key) => $('#keys').append(createButton(label, () => press(key)));
  add('Esc', Esc);
  add('Tab', Tab);
  $('#keys').append(controlButton);
  for (const [label, arrow] of Object.entries(ARROWS)) add(label, { arrow });
  for (const [label, key] of Object.entries(others)) add(label, key);
}

/** Turns the next typed letter into Ctrl+letter if the Strg key is on. */
export function applyControl(data) {
  if (!isControlOn() || !/^[a-z@[\\\]^_ ]$/i.test(data)) return data;
  setControl(false);
  return String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
}
