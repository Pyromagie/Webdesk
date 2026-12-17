// WebDesk gateway, runs as root. It checks Linux passwords, starts one worker per user (running
// as that user) and forwards API requests and terminal WebSockets to it. It never touches user
// files itself.
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import express from 'express';
import { checkPassword, findAccount } from './gateway/accounts.js';
import { HOST, PORT, TLS_CERT, TLS_KEY, checkEnvironment } from './gateway/config.js';
import { LoginLimiter } from './gateway/login-limiter.js';
import { forwardRequest, forwardUpgrade } from './gateway/proxy.js';
import { isSameOrigin, securityHeaders } from './gateway/security.js';
import { SESSION_SECONDS, Sessions, sessionCookie, tokenFrom } from './gateway/sessions.js';
import { getWorker, stopAllWorkers, stopWorker } from './gateway/workers.js';

// A failed login always takes this long, so the answer time does not reveal which users exist.
const FAILED_LOGIN_MS = 1500;

checkEnvironment();

const sessions = new Sessions({ onLastSessionEnded: stopWorker });
const loginLimiter = new LoginLimiter();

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

app.post('/api/login', express.json({ limit: '4kb' }), async (req, res) => {
  const ip = req.socket.remoteAddress;
  if (!loginLimiter.tryLogin(ip)) return res.status(429).json({ error: 'Zu viele Versuche, bitte kurz warten.' });

  const started = Date.now();
  const name = String(req.body?.user ?? '').trim();
  const account = findAccount(name);
  if (!account || !(await checkPassword(account.name, String(req.body?.password ?? '')))) {
    console.log('Anmeldung fehlgeschlagen von', ip);
    await new Promise((resolve) => setTimeout(resolve, FAILED_LOGIN_MS - (Date.now() - started)));
    return res.status(401).json({ error: 'Benutzername oder Passwort falsch.' });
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

app.use('/api', async (req, res) => {
  const account = accountOf(req);
  if (!account) return res.status(401).json({ error: 'Nicht angemeldet' });
  try {
    forwardRequest(req, res, await getWorker(account));
  } catch (error) {
    console.error('Worker:', error.message);
    res.status(502).json({ error: 'Worker nicht erreichbar' });
  }
});

const here = (...parts) => path.join(import.meta.dirname, ...parts);
app.use('/xterm', express.static(here('node_modules/@xterm/xterm')));
app.use('/xterm-fit', express.static(here('node_modules/@xterm/addon-fit')));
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
}, 60_000);

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    stopAllWorkers();
    process.exit(0);
  });
}

listen();
