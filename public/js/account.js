// Turns the second factor (codes from an authenticator app) on and off.
import { api } from './api.js';
import { confirmDialog, passwordDialog, promptDialog } from './dialog.js';
import { el, toast } from './dom.js';

const CODE_INPUT = { autocomplete: 'one-time-code', inputMode: 'numeric', placeholder: '123456' };

export async function showAccount() {
  try {
    const { enabled, recoveryCodes } = await api('/api/2fa');
    await (enabled ? turnOff(recoveryCodes) : turnOn());
  } catch (error) {
    toast('Das hat nicht geklappt: ' + error.message, 5000, 'err');
  }
}

async function turnOn() {
  const title = 'Zwei-Faktor-Anmeldung ist aus';
  const text =
    'Wenn du sie einschaltest, fragt WebDesk beim Anmelden zusätzlich nach einem Code aus einer Authenticator-App, ' +
    'z. B. Aegis oder Google Authenticator. Dein Passwort allein reicht dann nicht mehr.';
  if (!(await confirmDialog({ title, text, ok: 'Einschalten' }))) return;

  const setup = await ask(passwordDialog, { title: 'Passwort bestätigen', ok: 'Weiter' }, (password) =>
    api('/api/2fa/setup', { password }),
  );
  if (!setup) return;
  const scan = {
    title: 'Mit der App scannen',
    text: 'Scanne den QR-Code oder tippe den Schlüssel ab. Gib dann den Code ein, den die App anzeigt.',
    content: await createQrCode(setup),
    label: 'Code aus der App',
    input: CODE_INPUT,
    ok: 'Einschalten',
  };
  const result = await ask(promptDialog, scan, (code) => api('/api/2fa/enable', { code }));
  if (!result) return toast('Zwei-Faktor-Anmeldung bleibt aus');

  await confirmDialog({
    title: 'Ersatzcodes aufbewahren',
    text:
      'Die Zwei-Faktor-Anmeldung ist an. Falls du dein Handy verlierst, kommst du mit diesen Codes hinein. ' +
      'Jeder gilt einmal. Sie werden nur jetzt angezeigt.',
    content: el('pre', 'wd-codes', result.recoveryCodes.join('\n')),
    ok: 'Ich habe sie notiert',
    cancel: false,
  });
}

async function turnOff(recoveryCodes) {
  const title = 'Zwei-Faktor-Anmeldung ist an';
  const text = `Unbenutzte Ersatzcodes: ${recoveryCodes}. Für neue Codes schaltest du sie aus und wieder ein.`;
  if (!(await confirmDialog({ title, text, ok: 'Ausschalten', danger: true }))) return;

  const password = await passwordDialog({ title: 'Passwort bestätigen', ok: 'Weiter' });
  if (!password) return;
  const options = { title: 'Code aus der App oder Ersatzcode', input: CODE_INPUT, ok: 'Ausschalten', danger: true };
  const done = await ask(promptDialog, options, (code) => api('/api/2fa/disable', { password, code }));
  if (done) toast('Zwei-Faktor-Anmeldung ist aus', 3000, 'ok');
}

/** Shows the dialog again with the error until `submit` works. Resolves to its result, or null if cancelled. */
async function ask(dialog, options, submit) {
  let error;
  for (;;) {
    const answer = await dialog({ ...options, error });
    if (!answer) return null;
    try {
      return await submit(answer);
    } catch (problem) {
      error = problem.message;
    }
  }
}

async function createQrCode({ uri, secret }) {
  const { default: qrcode } = await import('/qrcode/qrcode.mjs');
  const code = qrcode(0, 'M'); // 0: as large as needed
  code.addData(uri);
  code.make();
  const box = el('div', 'wd-qr');
  box.innerHTML = code.createSvgTag({ cellSize: 2, margin: 8, scalable: true });
  box.append(el('code', '', secret.replace(/(....)(?=.)/g, '$1 ')));
  return box;
}
