// Start of the page: login, then files and terminals.
import { showAccount } from './account.js';
import { api } from './api.js';
import { $, el, toast } from './dom.js';
import { initFiles } from './files.js';
import { icon } from './icons.js';
import { initTerminals } from './terminals.js';
import { MONO_FAMILY } from './theme.js';

const SESSION_CHECK_MS = 5000;

let currentUser = null;
let lastSessionCheck = 0;

for (const button of document.querySelectorAll('[data-ico]')) button.prepend(icon(button.dataset.ico));

async function start() {
  const { user, home } = await api('/api/me');
  if (!user) {
    $('#login').hidden = false;
    return;
  }
  currentUser = user;
  $('#app').hidden = false;
  $('#who').append(el('span', 'wd-ava', user[0].toUpperCase()), el('span', 'wd-lbl', user));
  $('#who').title = `Angemeldet als ${user}. Klicken für die Zwei-Faktor-Anmeldung.`;
  document.title = `WebDesk – ${user}`;
  initFiles(home.replace(/\/+$/, '') || '/');
  await terminalFont(); // xterm measures its character size only once
  await initTerminals();
}

/** Waits for the terminal font, but not longer than 2 seconds. */
function terminalFont() {
  const styles = ['14px', 'bold 14px', 'italic 14px'];
  const loaded = Promise.all(styles.map((style) => document.fonts.load(`${style} ${MONO_FAMILY}`)));
  const timeout = new Promise((resolve) => setTimeout(resolve, 2000));
  return Promise.race([loaded, timeout]).catch(() => {});
}

// ---------- phones: files or terminals, the stylesheet shows one of them ----------
function showView(view) {
  $('#app').dataset.view = view;
  for (const button of $('#views').children) button.classList.toggle('wd-on', button.dataset.view === view);
}
for (const button of $('#views').children) button.onclick = () => showView(button.dataset.view);
showView('files');

// ---------- login ----------
/** The code field appears once the server asks for it, that is after the right password. */
function showCodeField(visible) {
  $('#lcf').hidden = !visible;
  $('#lc').value = '';
  if (visible) $('#lc').focus();
}

$('#lu').oninput = $('#lp').oninput = () => showCodeField(false);

$('#lf').onsubmit = async (event) => {
  event.preventDefault();
  const user = $('#lu').value.trim();
  $('#le').textContent = '';
  try {
    const { needCode } = await api('/api/login', { user, password: $('#lp').value, code: $('#lc').value });
    if (needCode) return showCodeField(true);
  } catch (error) {
    $('#le').textContent = error.message;
    $('#lc').value = '';
    return;
  }
  if (user !== currentUser) return location.reload();
  $('#login').hidden = true;
  $('#login').classList.remove('wd-relogin');
  $('#lp').value = '';
  showCodeField(false);
  dispatchEvent(new Event('wd-files-changed'));
  toast('Wieder angemeldet', 2500, 'ok');
};

$('#who').onclick = showAccount;

$('#logout').onclick = async () => {
  await api('/api/logout', {});
  location.reload();
};

/** An expired session asks for the password on top of the page, so that open editor tabs survive. */
addEventListener('wd-session-lost', () => {
  if (!currentUser || !$('#login').hidden) return;
  $('#login').classList.add('wd-relogin');
  $('.wd-lead').textContent =
    'Deine Sitzung ist abgelaufen. Melde dich wieder an. Offene Editor-Tabs bleiben erhalten.';
  $('#lu').value = currentUser;
  $('#lp').value = '';
  $('#le').textContent = '';
  showCodeField(false);
  $('#login').hidden = false;
  $('#lp').focus();
});

// A terminal cannot see why its connection was lost, so ask.
addEventListener('wd-connection-lost', async () => {
  if (Date.now() - lastSessionCheck < SESSION_CHECK_MS) return;
  lastSessionCheck = Date.now();
  const me = await api('/api/me').catch(() => null);
  if (me && !me.user) dispatchEvent(new Event('wd-session-lost'));
});

start().catch((error) => toast('WebDesk konnte nicht starten: ' + error.message, 0, 'err'));
