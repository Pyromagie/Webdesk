// Worker: started by gateway.js via setpriv as the target user (never root).
const [,, UID, GID, USERNAME, SOCK, WHOME] = process.argv;
const express = require('express'), http = require('http'), fs = require('fs'), fsp = fs.promises;
const path = require('path'), os = require('os'), crypto = require('crypto');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const pty = require('node-pty');
const Busboy = require('busboy');


if (process.getuid() !== +UID || process.getuid() === 0) { console.error('worker must run as target user'); process.exit(1); }
process.env.HOME = WHOME; process.env.USER = process.env.LOGNAME = USERNAME; process.chdir(WHOME);
process.umask(0o022);
const HOME = WHOME;

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => { res.set({ 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); next(); });

const P = (p) => path.resolve(HOME, String(p || '.').replace(/^~(?=$|\/)/, HOME));
const fail = (res, e) => res.status(e.code === 'ENOENT' ? 404 : e.code === 'EACCES' ? 403 : 500).json({ error: e.code || e.message });

app.get('/api/list', async (req, res) => {
  try {
    const dir = P(req.query.path);
    const names = await fsp.readdir(dir);
    const items = (await Promise.all(names.map(async (name) => {
      try {
        const st = await fsp.stat(path.join(dir, name));
        return { name, dir: st.isDirectory(), size: st.size, mtime: st.mtimeMs };
      } catch { return null; }
    }))).filter(Boolean);
    res.json({ path: dir, home: HOME, items });
  } catch (e) { fail(res, e); }
});

app.get('/api/download', async (req, res) => {
  try {
    const p = P(req.query.path), st = await fsp.stat(p);
    const base = path.basename(p) || 'root';
    if (st.isDirectory()) {
      res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(base)}.tar.gz`);
      const t = spawn('tar', ['-czf', '-', '-C', path.dirname(p), base]);
      t.stdout.pipe(res); t.on('error', () => res.end()); res.on('close', () => t.kill());
    } else res.download(p, base);
  } catch (e) { fail(res, e); }
});

app.post('/api/upload', (req, res) => {
  const dest = P(req.query.path); let n = 0, err = null; const writes = [];
  const bb = Busboy({ headers: req.headers, preservePath: true, limits: { fileSize: 50 * 1024 ** 3 } });
  bb.on('file', (_f, stream, info) => {
    // relative path (folder uploads) is kept, but never allowed to escape dest
    const rel = path.normalize(info.filename).replace(/^(\.\.(\/|\\|$))+/, '').replace(/^[\/\\]+/, '');
    const target = path.join(dest, rel);
    if (!target.startsWith(dest + path.sep) && target !== dest) { stream.resume(); return; }
    writes.push((async () => {
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await new Promise((ok, no) => {
        const w = fs.createWriteStream(target);
        stream.pipe(w); w.on('finish', ok); w.on('error', no); stream.on('error', no);
      });
      n++;
    })().catch((e) => { err = e; stream.resume(); }));
  });
  bb.on('close', async () => { await Promise.all(writes); err ? fail(res, err) : res.json({ ok: true, files: n }); });
  bb.on('error', (e) => fail(res, e));
  req.pipe(bb);
});

const J = express.json({ limit: '100kb' });
app.post('/api/mkdir', J, async (req, res) => { try { await fsp.mkdir(P(req.body.path)); res.json({ ok: true }); } catch (e) { fail(res, e); } });
app.get('/api/read', async (req, res) => {
  try {
    const f = P(req.query.path), st = await fsp.stat(f);
    if (!st.isFile()) return res.status(400).json({ error: 'Keine Datei' });
    if (st.size > 5 * 1024 * 1024) return res.status(413).json({ error: 'Datei ist größer als 5 MB' });
    const buf = await fsp.readFile(f);
    if (buf.subarray(0, 8192).includes(0)) return res.status(415).json({ error: 'Binärdatei' });
    let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return res.status(415).json({ error: 'Keine UTF-8-Textdatei' }); }
    let writable = true; try { await fsp.access(f, fs.constants.W_OK); } catch { writable = false; }
    res.json({ content: text, mtime: st.mtimeMs, writable });
  } catch (e) { fail(res, e); }
});
app.post('/api/write', express.json({ limit: '8mb' }), async (req, res) => {
  try {
    const f = P(req.body.path);
    if (!req.body.force) { try { const st = await fsp.stat(f); if (Math.abs(st.mtimeMs - req.body.mtime) > 1) return res.status(409).json({ error: 'CHANGED' }); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
    await fsp.writeFile(f, String(req.body.content));
    res.json({ ok: true, mtime: (await fsp.stat(f)).mtimeMs });
  } catch (e) { fail(res, e); }
});
app.post('/api/newfile', J, async (req, res) => {
  try { const fh = await fsp.open(P(req.body.path), 'wx'); await fh.close(); res.json({ ok: true }); }
  catch (e) { e.code === 'EEXIST' ? res.status(409).json({ error: 'EEXIST' }) : fail(res, e); }
});
app.post('/api/rename', J, async (req, res) => {
  try {
    const to = P(req.body.to); if (fs.existsSync(to)) return res.status(409).json({ error: 'EEXIST' });
    await fsp.rename(P(req.body.from), to); res.json({ ok: true });
  } catch (e) { fail(res, e); }
});
app.post('/api/delete', J, async (req, res) => {
  try {
    for (const p of req.body.paths) { const r = P(p); if (r === HOME || r === '/') continue; await fsp.rm(r, { recursive: true }); }
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

// ---- terminals: persistent ptys, client reattaches by id ----
const terms = new Map();
function getTerm(id) {
  let t = terms.get(id);
  if (!t) {
    const p = pty.spawn(process.env.SHELL && process.env.SHELL !== '/bin/sh' ? process.env.SHELL : (fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh'), ['-l'],
      { name: 'xterm-256color', cols: 80, rows: 24, cwd: HOME, env: { ...process.env, TERM: 'xterm-256color', HOME } });
    t = { p, buf: '', socks: new Set() };
    p.onData((d) => { t.buf = (t.buf + d).slice(-200000); t.socks.forEach((s) => s.send(JSON.stringify({ t: 'o', d }))); });
    p.onExit(() => { t.socks.forEach((s) => s.send(JSON.stringify({ t: 'x' }))); terms.delete(id); });
    terms.set(id, t);
  }
  return t;
}
app.post('/api/term/close', J, (req, res) => { const t = terms.get(req.body.id); if (t) t.p.kill(); res.json({ ok: true }); });
app.get('/api/term/list', (req, res) => res.json({ ids: [...terms.keys()] }));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, sock, head) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname !== '/ws/term') { sock.destroy(); return; }
  wss.handleUpgrade(req, sock, head, (ws) => {
    const id = (u.searchParams.get('id') || '').replace(/[^\w-]/g, '').slice(0, 40); if (!id) return ws.close();
    const t = getTerm(id); t.socks.add(ws);
    if (t.buf) ws.send(JSON.stringify({ t: 'o', d: t.buf }));
    ws.on('message', (m) => {
      try {
        const j = JSON.parse(m);
        if (j.t === 'i') t.p.write(String(j.d)); else if (j.t === 'r') t.p.resize(Math.max(2, j.c | 0), Math.max(2, j.r | 0));
      } catch {}
    });
    ws.on('close', () => t.socks.delete(ws));
  });
});
try { fs.unlinkSync(SOCK); } catch {}
server.listen(SOCK, () => { fs.chmodSync(SOCK, 0o600); console.log('worker', USERNAME, 'ready'); });
