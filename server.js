// Gateway: runs as root. Authenticates real Linux users, starts one worker per user
// (which drops to that user's uid/gid) and proxies API + terminal websockets to it.
const express = require('express'), http = require('http'), fs = require('fs'), path = require('path');
const crypto = require('crypto'), { spawn, spawnSync } = require('child_process');

const PORT = +process.env.PORT || 8700, HOST = process.env.HOST || '127.0.0.1';
const ALLOW_ROOT = process.env.ALLOW_ROOT === '1';
const MIN_UID = +process.env.MIN_UID || 1000;           // system accounts below this are refused
const RUN = '/run/webdesk'; fs.mkdirSync(RUN, { recursive: true, mode: 0o755 });
const SESSION_MS = 12 * 3600e3;
const sessions = new Map();   // token -> { user, exp }
const workers = new Map();    // user -> { proc, sock, ready }

function lookup(name) {
  if (!/^[a-z_][a-z0-9_.-]*\$?$/i.test(name)) return null;
  for (const l of fs.readFileSync('/etc/passwd', 'utf8').split('\n')) {
    const f = l.split(':'); if (f[0] === name) return { name, uid: +f[2], gid: +f[3], home: f[5], shell: f[6] };
  }
  return null;
}
function loginAllowed(u) {
  if (!u || !fs.existsSync(u.home)) return false;
  if (/(nologin|false)$/.test(u.shell)) return false;
  if (u.uid === 0) return ALLOW_ROOT;
  return u.uid >= MIN_UID;
}
// unix_chkpwd is the PAM helper; as root it can verify any local user's password
function checkPassword(name, pw) {
  if (!pw) return false;
  const r = spawnSync('/sbin/unix_chkpwd', [name, 'nullok'], { input: pw + '\0', timeout: 5000 });
  return r.status === 0;
}

function worker(u) {
  let w = workers.get(u.name); if (w) return w.ready;
  const dir = path.join(RUN, String(u.uid)); fs.mkdirSync(dir, { recursive: true }); fs.chmodSync(dir, 0o700); fs.chownSync(dir, u.uid, u.gid);
  const sock = path.join(dir, 'w.sock'); try { fs.unlinkSync(sock); } catch {}
  const proc = spawn('/usr/bin/setpriv', [`--reuid=${u.uid}`, `--regid=${u.gid}`, '--init-groups', '--no-new-privs', process.execPath, path.join(__dirname, 'worker.js'), u.uid, u.gid, u.name, sock, u.home], {
    stdio: ['ignore', 'inherit', 'inherit'], cwd: '/',
    env: { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: process.env.LANG || 'C.UTF-8', SHELL: u.shell },
  });
  w = { proc, sock, ready: null };
  w.ready = new Promise((ok, no) => {
    const t0 = Date.now(), poll = setInterval(() => {
      if (fs.existsSync(sock)) { clearInterval(poll); ok(w); } else if (Date.now() - t0 > 8000) { clearInterval(poll); no(new Error('worker timeout')); }
    }, 50);
    proc.on('exit', () => { clearInterval(poll); workers.delete(u.name); no(new Error('worker exit')); });
  });
  workers.set(u.name, w); return w.ready;
}
function dropSession(tok) {
  const s = sessions.get(tok); sessions.delete(tok); if (!s) return;
  if (![...sessions.values()].some((x) => x.user === s.user)) { const w = workers.get(s.user); if (w) w.proc.kill(); }
}

const app = express(); app.disable('x-powered-by');
app.use((req, res, next) => { res.set({ 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); next(); });
const tokenOf = (req) => (/(?:^|; )wd=([a-f0-9]+)/.exec(req.headers.cookie || '') || [])[1];
function sessOf(req) { const t = tokenOf(req), s = t && sessions.get(t); if (!s) return null; if (s.exp < Date.now()) { dropSession(t); return null; } return s; }
const sameOrigin = (req) => { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch { return false; } };

const fails = new Map();
app.post('/api/login', express.json({ limit: '1kb' }), (req, res) => {
  const ip = req.socket.remoteAddress, name = String((req.body || {}).user || '').trim();
  const f = fails.get(ip) || { n: 0, until: 0 };
  if (f.until > Date.now()) return res.status(429).json({ error: 'Zu viele Versuche, bitte kurz warten.' });
  const u = lookup(name);
  const ok = loginAllowed(u) && checkPassword(name, String(req.body.password || ''));
  if (!ok) {
    f.n++; if (f.n >= 5) f.until = Date.now() + 30e3 * Math.min(20, f.n - 4); fails.set(ip, f);
    return setTimeout(() => res.status(401).json({ error: 'Benutzername oder Passwort falsch.' }), 700);
  }
  fails.delete(ip);
  const t = crypto.randomBytes(32).toString('hex'); sessions.set(t, { user: name, exp: Date.now() + SESSION_MS });
  console.log('login', name, ip);
  res.set('Set-Cookie', `wd=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`).json({ ok: true });
});
app.post('/api/logout', (req, res) => { dropSession(tokenOf(req)); res.set('Set-Cookie', 'wd=; Max-Age=0; Path=/').json({ ok: true }); });
app.get('/api/me', (req, res) => { const s = sessOf(req); res.json({ user: s ? s.user : null, home: s ? lookup(s.user).home : null }); });

app.use('/xterm', express.static(path.join(__dirname, 'node_modules/@xterm/xterm')));
app.use('/xterm-fit', express.static(path.join(__dirname, 'node_modules/@xterm/addon-fit')));
app.use('/monaco', express.static(path.join(__dirname, 'node_modules/monaco-editor/min')));
app.use(express.static(path.join(__dirname, 'public')));

app.use('/api', async (req, res) => {
  const s = sessOf(req); if (!s) return res.status(401).json({ error: 'Nicht angemeldet' });
  if (req.method !== 'GET' && !sameOrigin(req)) return res.status(403).json({ error: 'Origin' });
  let w; try { w = await worker(lookup(s.user)); } catch { return res.status(502).json({ error: 'Worker nicht erreichbar' }); }
  const p = http.request({ socketPath: w.sock, path: req.originalUrl, method: req.method, headers: { ...req.headers, cookie: '' } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  p.on('error', () => res.headersSent || res.status(502).json({ error: 'Worker-Fehler' }));
  res.on('close', () => p.destroy()); req.pipe(p);
});

const server = http.createServer(app);
server.on('upgrade', async (req, sock, head) => {
  const s = sessOf(req);
  if (!s || !req.url.startsWith('/ws/term') || !req.headers.origin || !sameOrigin(req)) return sock.destroy();
  try {
    const w = await worker(lookup(s.user));
    const up = http.request({ socketPath: w.sock, path: req.url, method: 'GET', headers: { ...req.headers, cookie: '' } });
    up.on('upgrade', (r, usock, uhead) => {
      let raw = 'HTTP/1.1 101 Switching Protocols\r\n'; for (let i = 0; i < r.rawHeaders.length; i += 2) raw += `${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}\r\n`;
      sock.write(raw + '\r\n'); if (uhead.length) sock.write(uhead); usock.pipe(sock); sock.pipe(usock);
      usock.on('error', () => sock.destroy()); sock.on('error', () => usock.destroy()); sock.on('close', () => usock.destroy()); usock.on('close', () => sock.destroy());
    });
    up.on('error', (e) => { console.log('ws up err', e.message); sock.destroy(); }); up.on('response', (r) => { console.log('ws unexpected response', r.statusCode); sock.destroy(); }); up.end();
  } catch (e) { console.log('ws err', e.message); sock.destroy(); }
});
setInterval(() => { for (const [t, s] of sessions) if (s.exp < Date.now()) dropSession(t); }, 300e3);
process.on('SIGTERM', () => { workers.forEach((w) => w.proc.kill()); process.exit(0); });
server.listen(PORT, HOST, () => console.log(`WebDesk-Gateway auf http://${HOST}:${PORT} (min uid ${MIN_UID}, root ${ALLOW_ROOT ? 'erlaubt' : 'gesperrt'})`));
