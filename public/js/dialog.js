// Modal dialogs, used instead of the browser's prompt() and confirm().
import { el } from './dom.js';

/** Asks for confirmation. Resolves to true or false, or to 'other' for the button labelled `other`. */
export const confirmDialog = (options) => openDialog(options);

/** Asks for a text, starting with `value`. Resolves to the trimmed text or '' if cancelled. */
export const promptDialog = async (options) => ((await openDialog({ value: '', ...options })) || '').trim();

/** Asks for the password as it is: spaces at its ends count. */
export const passwordDialog = async (options) =>
  (await openDialog({ value: '', label: 'Passwort', input: PASSWORD_INPUT, ...options })) || '';

const PASSWORD_INPUT = { type: 'password', autocomplete: 'current-password' };

/** Asks what to do about names that are already taken. Resolves to 'overwrite', 'rename' or null. */
export async function conflictDialog(names) {
  const title = names.length === 1 ? `„${names[0]}“ gibt es hier schon` : `${names.length} Namen gibt es hier schon`;
  const more = names.length > 5 ? `\n… und ${names.length - 5} weitere` : '';
  const list = names.length > 1 ? names.slice(0, 5).join('\n') + more + '\n\n' : '';
  const text = list + 'Überschreiben ersetzt gleichnamige Dateien, Ordner werden zusammengeführt.';
  const answer = await openDialog({ title, text, ok: 'Überschreiben', danger: true, other: 'Beide behalten' });
  if (answer === 'other') return 'rename';
  return answer ? 'overwrite' : null;
}

/**
 * Optional parts: `content` is an element shown above the input, `input` sets properties of the input,
 * `error` is shown in red, `other` labels a third button, `cancel: false` leaves out the cancel button.
 */
function openDialog({ title, text, content, value, label, input: inputOptions, error, ok = 'OK', ...options }) {
  const { other, danger = false, cancel: canCancel = true } = options;
  const previousFocus = document.activeElement;
  const overlay = el('div', 'wd-dlg');
  const box = el('form', 'wd-dlgbox');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  box.append(el('h2', '', title));
  if (text) box.append(el('p', '', text));
  if (content) box.append(content);

  const input = value == null ? null : textInput(label ?? title, value, inputOptions);
  if (input) box.append(input);
  if (error) box.append(errorLine(error));

  const cancel = el('button', '', 'Abbrechen');
  cancel.type = 'button';
  const confirm = el('button', 'wd-primary' + (danger ? ' wd-danger' : ''), ok);
  const buttons = el('div', 'wd-dlgbtns');
  const third = el('button', '', other);
  third.type = 'button';
  cancel.hidden = !canCancel;
  third.hidden = !other;
  buttons.append(cancel, third, confirm);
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
    third.onclick = () => close('other');
    overlay.onmousedown = (event) => event.target === overlay && close(false);
    box.onsubmit = (event) => {
      event.preventDefault();
      close(input ? input.value : true);
    };
  });
}

function textInput(label, value, options) {
  const input = el('input');
  input.value = value;
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('aria-label', label);
  return Object.assign(input, options);
}

function errorLine(message) {
  const line = el('p', 'wd-error', message);
  line.setAttribute('role', 'alert');
  return line;
}

/** Keeps the focus inside the dialog. */
function moveFocus(box, step) {
  const fields = [...box.querySelectorAll('input, button')].filter((field) => !field.hidden);
  const next = fields.indexOf(document.activeElement) + step;
  fields[(next + fields.length) % fields.length].focus();
}
