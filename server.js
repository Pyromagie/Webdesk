// WebDesk gateway, runs as root. It checks Linux passwords, starts one worker per user (running
// as that user) and forwards API requests and terminal WebSockets to it. It never touches user
// files itself.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { checkPassword, findAccount } from './gateway/accounts.js';
import { HOST, PORT, TLS_CERT, TLS_KEY, checkEnvironment } from './gateway/config.js';
import { LoginLimiter } from './gateway/login-limiter.js';
import { forwardRequest, forwardUpgrade } from './gateway/proxy.js';
import { isSameOrigin, securityHeaders } from './gateway/security.js';
import { SESSION_SECONDS, Sessions, sessionCookie, tokenFrom } from './gateway/sessions.js';
import { base32 } from './gateway/totp.js';
import * as twoFactor from './gateway/two-factor.js';
import { getWorker, stopAllWorkers, stopWorker } from './gateway/workers.js';

// A failed login always takes this long, so the answer time does not reveal which users exist.
const FAILED_LOGIN_MS = 1500;

checkEnvironment();

const sessions = new Sessions({ onLastSessionEnded: stopWorker });
const loginLimiter = new LoginLimiter(); // by address
const codeLimiter = new LoginLimiter(); // by uid: six digits must not be guessed from many addresses

/** The logged-in account of a request, or null. Deleted or locked-out accounts lose access at once. */
function accountOf(req) {
  const session = sessions.find(tokenFrom(req));
  return session && findAccount(session.user);
}

// ---------- routes ----------
const app = express();
app.disable('x-powered-by');
app.use(securityHeaders);
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET' && !isSameOrigin(req)) return res.status(403).json({ error: 'Fremde Herkunft' });
  next();
});

const smallJson = express.json({ limit: '4kb' });
const tooManyAttempts = (res) => res.status(429).json({ error: 'Zu viele Versuche, bitte kurz warten.' });

app.post('/api/login', smallJson, async (req, res) => {
  const ip = req.socket.remoteAddress;
  if (!loginLimiter.tryLogin(ip)) return tooManyAttempts(res);

  const started = Date.now();
  const refuse = async (error) => {
    console.log('Anmeldung fehlgeschlagen von', ip);
    await new Promise((resolve) => setTimeout(resolve, FAILED_LOGIN_MS - (Date.now() - started)));
    res.status(401).json({ error });
  };
  const { user, password, code } = req.body ?? {};
  const account = findAccount(String(user ?? '').trim());
  if (!account || !(await checkPassword(account.name, String(password ?? '')))) {
    return refuse('Benutzername oder Passwort falsch.');
  }
  if (twoFactor.isEnabled(account.uid)) {
    if (!code) return res.json({ needCode: true });
    if (!codeLimiter.tryLogin(String(account.uid))) return tooManyAttempts(res);
    if (!twoFactor.check(account.uid, code)) return refuse('Der Code stimmt nicht oder wurde schon benutzt.');
    codeLimiter.succeeded(String(account.uid));
  }

  loginLimiter.succeeded(ip);
  console.log('Anmeldung', account.name, ip);
  res.set('Set-Cookie', sessionCookie(req, sessions.create(account.name), SESSION_SECONDS)).json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  sessions.remove(tokenFrom(req));
  res.set('Set-Cookie', sessionCookie(req, '', 0)).json({ ok: true });
});

app.get('/api/me', (req, res) => {
  const account = accountOf(req);
  res.json({ user: account?.name ?? null, home: account?.home ?? null });
});

// From here on only for logged-in users.
app.use('/api', (req, res, next) => {
  req.account = accountOf(req);
  if (!req.account) return res.status(401).json({ error: 'Nicht angemeldet' });
  next();
});

// ----- second factor: turning it on and off needs the password, not just an open browser -----
app.get('/api/2fa', (req, res) => {
  const recoveryCodes = twoFactor.recoveryCodesLeft(req.account.uid);
  res.json({ enabled: recoveryCodes !== null, recoveryCodes });
});

const requirePassword = async (req, res, next) => {
  const ip = req.socket.remoteAddress;
  if (!loginLimiter.tryLogin(ip)) return tooManyAttempts(res);
  if (!(await checkPassword(req.account.name, String(req.body?.password ?? '')))) {
    return res.status(403).json({ error: 'Das Passwort stimmt nicht.' });
  }
  loginLimiter.succeeded(ip);
  next();
};
const wrongCode = (res) => res.status(403).json({ error: 'Der Code stimmt nicht. Versuche es mit dem nächsten.' });

app.post('/api/2fa/setup', smallJson, requirePassword, (req, res) => {
  const { uid, name } = req.account;
  if (twoFactor.isEnabled(uid)) return res.status(409).json({ error: 'Ist schon eingeschaltet.' });
  const secret = randomBytes(20);
  sessions.find(tokenFrom(req)).newSecret = secret; // counts only once a code confirms it
  const label = encodeURIComponent(`WebDesk:${name}@${os.hostname()}`);
  res.json({ secret: base32(secret), uri: `otpauth://totp/${label}?secret=${base32(secret)}&issuer=WebDesk` });
});

app.post('/api/2fa/enable', smallJson, (req, res) => {
  const session = sessions.find(tokenFrom(req));
  if (!session.newSecret) return res.status(409).json({ error: 'Bitte von vorn beginnen.' });
  const recoveryCodes = twoFactor.enable(req.account.uid, session.newSecret, req.body?.code);
  if (!recoveryCodes) return wrongCode(res);
  delete session.newSecret;
  console.log('Zwei-Faktor-Anmeldung eingeschaltet:', req.account.name);
  res.json({ recoveryCodes });
});

app.post('/api/2fa/disable', smallJson, requirePassword, (req, res) => {
  const { uid, name } = req.account;
  if (twoFactor.isEnabled(uid)) {
    if (!codeLimiter.tryLogin(String(uid))) return tooManyAttempts(res);
    if (!twoFactor.check(uid, req.body.code)) return wrongCode(res);
    codeLimiter.succeeded(String(uid));
    twoFactor.disable(uid);
    console.log('Zwei-Faktor-Anmeldung ausgeschaltet:', name);
  }
  res.json({ ok: true });
});

app.use('/api', async (req, res) => {
  try {
    forwardRequest(req, res, await getWorker(req.account));
  } catch (error) {
    console.error('Worker:', error.message);
    res.status(502).json({ error: 'Worker nicht erreichbar' });
  }
});

const here = (...parts) => path.join(import.meta.dirname, ...parts);
app.use('/xterm', express.static(here('node_modules/@xterm/xterm')));
app.use('/xterm-fit', express.static(here('node_modules/@xterm/addon-fit')));
app.use('/qrcode', express.static(here('node_modules/qrcode-generator/dist')));
app.use('/monaco', express.static(here('node_modules/monaco-editor/min')));
app.use(express.static(here('public')));

app.use((error, req, res, _next) => {
  if (!error.status) console.error(error);
  res.status(error.status ?? 500).json({ error: 'Ungültige Anfrage' });
});

// ---------- server ----------
const server = TLS_CERT
  ? https.createServer({ cert: readFileSync(TLS_CERT), key: readFileSync(TLS_KEY) }, app)
  : http.createServer(app);
server.requestTimeout = 0; // the default of 5 minutes would cut off large uploads

server.on('upgrade', async (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  const account = accountOf(req);
  const allowed = account && req.url.startsWith('/ws/term') && req.headers.origin && isSameOrigin(req);
  if (!allowed) return socket.destroy();
  try {
    forwardUpgrade(req, socket, head, await getWorker(account));
  } catch (error) {
    console.error('Worker:', error.message);
    socket.destroy();
  }
});

const listen = () => server.listen(PORT, HOST);
server.on('listening', () => {
  console.log(`WebDesk läuft auf ${TLS_CERT ? 'https' : 'http'}://${HOST}:${PORT}`);
});
server.on('error', (error) => {
  if (error.code === 'EADDRNOTAVAIL') {
    // At boot the address may not exist yet (VPN, DHCP): keep waiting for it.
    console.log(`Adresse ${HOST} ist noch nicht verfügbar, neuer Versuch in 3 s`);
    setTimeout(listen, 3000);
    return;
  }
  console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} ist schon belegt.` : error.message);
  process.exit(1);
});

setInterval(() => {
  sessions.removeExpired();
  loginLimiter.removeExpired();
  codeLimiter.removeExpired();
}, 60_000);

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    stopAllWorkers();
    process.exit(0);
  });
}

listen();
