// Modal dialogs, used instead of the browser's prompt() and confirm().
import { el } from './dom.js';

/** Asks for confirmation. Resolves to true or false. */
export const confirmDialog = (options) => openDialog(options);

/** Asks for a text, starting with `value`. Resolves to the trimmed text or '' if cancelled. */
export const promptDialog = async (options) => ((await openDialog({ value: '', ...options })) || '').trim();

function openDialog({ title, text, value, ok = 'OK', danger = false }) {
  const previousFocus = document.activeElement;
  const overlay = el('div', 'wd-dlg');
  const box = el('form', 'wd-dlgbox');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  box.append(el('h2', '', title));
  if (text) box.append(el('p', '', text));

  const input = value == null ? null : textInput(title, value);
  if (input) box.append(input);

  const cancel = el('button', '', 'Abbrechen');
  cancel.type = 'button';
  const confirm = el('button', 'wd-primary' + (danger ? ' wd-danger' : ''), ok);
  const buttons = el('div', 'wd-dlgbtns');
  buttons.append(cancel, confirm);
  box.append(buttons);
  overlay.append(box);
  document.body.append(overlay);

  if (input) {
    input.focus();
    const dot = value.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : value.length); // select the name without its extension
  } else {
    (danger ? cancel : confirm).focus();
  }

  return new Promise((resolve) => {
    const close = (result) => {
      removeEventListener('keydown', onKey, true);
      overlay.remove();
      previousFocus?.focus?.();
      resolve(result);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(false);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        moveFocus(box, event.shiftKey ? -1 : 1);
      }
    };
    addEventListener('keydown', onKey, true);
    cancel.onclick = () => close(false);
    overlay.onmousedown = (event) => event.target === overlay && close(false);
    box.onsubmit = (event) => {
      event.preventDefault();
      close(input ? input.value : true);
    };
  });
}

function textInput(label, value) {
  const input = el('input');
  input.value = value;
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('aria-label', label);
  return input;
}

/** Keeps the focus inside the dialog. */
function moveFocus(box, step) {
  const fields = [...box.querySelectorAll('input, button')];
  const next = fields.indexOf(document.activeElement) + step;
  fields[(next + fields.length) % fields.length].focus();
}
