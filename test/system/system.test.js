// Runs the real server against real Linux accounts: logins, separation of users, file API, terminals.
// It creates accounts, so it only runs in a throwaway container; scripts/test-release.sh does that.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import { after, before, test } from 'node:test';

if (process.env.WEBDESK_SYSTEM_TEST !== '1') throw new Error('Nur im Wegwerf-Container ausführen (siehe oben)');

const { WebSocket } = createRequire('/opt/webdesk/server.js')('ws');
const { codeFor } = await import('/opt/webdesk/gateway/totp.js');

const PORT = 8701;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'Geheim-123';
const sh = (command, input) => execFileSync('sh', ['-c', command], { input, encoding: 'utf8' });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let server;

async function startServer() {
  const entry = '/opt/webdesk/server.js';
  server = spawn(process.execPath, [entry], { env: { ...process.env, PORT }, stdio: 'inherit' });
  for (let i = 0; i < 50; i++) {
    if (await fetch(BASE).catch(() => null)) return;
    await wait(100);
  }
  throw new Error('Server startet nicht');
}

async function stopServer() {
  server.kill();
  await new Promise((resolve) => server.once('exit', resolve));
}

async function login(user, password) {
  const body = JSON.stringify({ user, password });
  const answer = await fetch(BASE + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  return { status: answer.status, cookie: answer.headers.get('set-cookie')?.split(';')[0] };
}

const get = (cookie, url, headers = {}) => fetch(BASE + url, { headers: { cookie, ...headers } });
const post = (cookie, url, body, headers = {}) =>
  fetch(BASE + url, {
    method: 'POST',
    headers: { cookie, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
const upload = (cookie, dir, uploads) => {
  const form = new FormData();
  for (const [name, content] of uploads) form.append('f', new Blob([content]), name);
  const options = { method: 'POST', headers: { cookie }, body: form, signal: AbortSignal.timeout(5000) };
  return fetch(`${BASE}/api/upload?path=${encodeURIComponent(dir)}`, options);
};

before(async () => {
  sh(`
    for user in anna bert leer alt; do useradd -m -s /bin/sh $user; chmod 700 /home/$user; done
    printf '%s\n' anna:${PASSWORD} bert:${PASSWORD} alt:${PASSWORD} root:${PASSWORD} | chpasswd
    passwd -d leer; usermod -e 1 alt`);
  await startServer();
});
after(stopServer);

test('only valid accounts can log in', async () => {
  assert.equal((await login('anna', PASSWORD)).status, 200);
  assert.equal((await login('leer', 'irgendwas')).status, 401, 'account without password');
  assert.equal((await login('alt', PASSWORD)).status, 401, 'expired account');
  assert.equal((await login('root', PASSWORD)).status, 401, 'root');
  await stopServer(); // forget the attempts
  await startServer();
  assert.equal((await login('gibtsnicht', PASSWORD)).status, 401);
  assert.equal((await login('--help', PASSWORD)).status, 401);
});

test('password guessing is slowed down', async () => {
  await login('anna', PASSWORD);
  const answers = await Promise.all(Array.from({ length: 8 }, () => login('anna', 'falsch')));
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [401, 401, 401, 401, 401, 429, 429, 429]);
  await stopServer();
  await startServer();
});

test('nothing works without a login, and the source code is not served', async () => {
  assert.equal((await fetch(BASE + '/api/list')).status, 401);
  assert.equal((await post('wd=' + '0'.repeat(64), '/api/delete', { paths: ['/home/anna/x'] })).status, 401);
  for (const url of [
    '/server.js',
    '/gateway/config.js',
    '/package.json',
    '/..%2fserver.js',
    '/js/..%2f..%2fserver.js',
  ]) {
    assert.notEqual((await fetch(BASE + url)).status, 200, url);
  }
});

test('users are separated by the kernel', async () => {
  const { cookie } = await login('anna', PASSWORD);
  fs.writeFileSync('/home/bert/geheim.txt', 'x');
  assert.equal((await get(cookie, '/api/list?path=/home/bert')).status, 403);
  assert.equal((await get(cookie, '/api/read?path=/home/bert/geheim.txt')).status, 403);
  assert.equal((await get(cookie, '/api/read?path=/etc/shadow')).status, 403);
  assert.equal((await post(cookie, '/api/write', { path: '/etc/passwd', content: '', force: true })).status, 403);
});

test('other websites cannot use the login', async () => {
  const { cookie } = await login('anna', PASSWORD);
  const foreign = { Origin: 'http://example.org' };
  assert.equal((await post(cookie, '/api/mkdir', { path: 'fremd' }, foreign)).status, 403);
  assert.equal((await post(cookie, '/api/mkdir', { path: 'eigen' }, { Origin: BASE })).status, 200);
  for (const headers of [{ cookie, ...foreign }, { cookie }, { Origin: BASE }]) {
    const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws/term?id=x`, { headers });
    const opened = await new Promise((resolve) => {
      socket.on('open', () => resolve(true));
      socket.on('error', () => resolve(false));
    });
    assert.equal(opened, false);
  }
});

test('file operations', async () => {
  const { cookie } = await login('anna', PASSWORD);
  const home = '/home/anna';
  assert.equal((await post(cookie, '/api/newfile', { path: 'a.txt' })).status, 200);
  assert.equal((await post(cookie, '/api/newfile', { path: 'a.txt' })).status, 409);
  const { mtime } = await (await get(cookie, '/api/read?path=a.txt')).json();
  assert.equal((await post(cookie, '/api/write', { path: 'a.txt', content: 'eins', mtime })).status, 200);
  assert.equal((await post(cookie, '/api/write', { path: 'a.txt', content: 'zwei', mtime: 1 })).status, 409);
  assert.equal(fs.readFileSync(home + '/a.txt', 'utf8'), 'eins');
  assert.equal((await post(cookie, '/api/rename', { from: 'a.txt', to: '.versteckt' })).status, 200);
  assert.equal(fs.statSync(home + '/.versteckt').uid, fs.statSync(home).uid);
  assert.equal(await (await get(cookie, '/api/download?path=.versteckt')).text(), 'eins');
  fs.symlinkSync('/gibt/es/nicht', home + '/kaputt');
  const { items } = await (await get(cookie, '/api/list')).json();
  assert.ok(items.some((item) => item.name === 'kaputt'));
  assert.equal((await post(cookie, '/api/delete', { paths: [home] })).status, 403);
  assert.equal((await post(cookie, '/api/delete', { paths: ['.versteckt', 'kaputt'] })).status, 200);
  assert.equal(fs.existsSync(home + '/.versteckt'), false);

  fs.mkdirSync(home + '/ordner/-x', { recursive: true });
  const archive = Buffer.from(await (await get(cookie, '/api/download?path=ordner')).arrayBuffer());
  assert.match(sh('tar -tz', archive), /ordner\/-x/);
});

test('uploads', async () => {
  const { cookie } = await login('anna', PASSWORD);
  sh('su anna -c "mkdir -p /home/anna/up"; mkdir /home/anna/up/zu');
  const names = [
    ['Übung €.txt', 'a'],
    ['tief/er/b.txt', 'b'],
    ['../../raus.txt', 'c'],
  ];
  assert.equal((await upload(cookie, '/home/anna/up', names)).status, 200);
  const found = sh('cd /home/anna/up && find . -type f | sort').trim().split('\n');
  assert.deepEqual(found.sort(), ['./raus.txt', './tief/er/b.txt', './Übung €.txt'].sort());

  const big = 'x'.repeat(3_000_000);
  const mixed = await upload(cookie, '/home/anna/up', [
    ['zu/verboten.bin', big],
    ['danach.txt', 'd'],
  ]);
  assert.equal(mixed.status, 403, 'reports the error instead of hanging');
  assert.equal(fs.readFileSync('/home/anna/up/danach.txt', 'utf8'), 'd');

  // the connection breaks in the middle of a file
  const request = http.request(`${BASE}/api/upload?path=/home/anna/up`, {
    method: 'POST',
    headers: { cookie, 'Content-Type': 'multipart/form-data; boundary=b', 'Content-Length': 9_000_000 },
  });
  request.on('error', () => {});
  request.write('--b\r\nContent-Disposition: form-data; name="f"; filename="halb.bin"\r\n\r\n' + big);
  await wait(500);
  assert.equal(fs.existsSync('/home/anna/up/halb.bin'), true);
  request.destroy();
  await wait(500);
  assert.equal(fs.existsSync('/home/anna/up/halb.bin'), false, 'half a file is removed');
});

test('terminals run as the user, cannot become root and survive bad data', async () => {
  const { cookie } = await login('anna', PASSWORD);
  const open = (id) => {
    const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws/term?id=${id}`, { headers: { cookie, Origin: BASE } });
    socket.output = '';
    socket.on('message', (data) => (socket.output += JSON.parse(data).d ?? ''));
    socket.on('error', () => {});
    return new Promise((resolve, reject) => {
      socket.on('open', () => resolve(socket)).on('close', reject);
    });
  };
  const socket = await open('t1');
  const command = 'id -un; pwd; sed -n /NoNewPrivs/p /proc/self/status; ls /proc/self/fd | wc -l; echo fer""tig\n';
  socket.send(JSON.stringify({ t: 'i', d: command }));
  for (let i = 0; i < 50 && !socket.output.includes('fertig'); i++) await wait(100);
  assert.match(socket.output, /anna\r\n\/home\/anna\r\nNoNewPrivs:\s+1\r\n4\r\n/);

  socket.send('kein json');
  (await open('t2'))._socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff])); // not a valid frame
  await wait(500);
  const again = await open('t1');
  await wait(300);
  assert.match(again.output, /fertig/, 'same shell with its earlier output');
  const { ids } = await (await get(cookie, '/api/term/list')).json();
  assert.deepEqual(ids, ['t1', 't2']);
});

test('logout ends the session and all shells', async () => {
  const { cookie } = await login('anna', PASSWORD);
  const other = await login('anna', PASSWORD);
  await get(cookie, '/api/list');
  await post(cookie, '/api/logout', {});
  assert.equal((await get(cookie, '/api/list')).status, 401);
  assert.equal((await get(other.cookie, '/api/list')).status, 200);
});

test('a swapped worker socket cannot redirect the gateway', async () => {
  const seen = [];
  const secret = net.createServer((client) => client.once('data', (data) => (seen.push(data), client.end())));
  await new Promise((resolve) => secret.listen('/run/nur-root.sock', resolve));
  fs.chmodSync('/run/nur-root.sock', 0o600);
  const { cookie } = await login('bert', PASSWORD);
  assert.equal((await get(cookie, '/api/list')).status, 200);
  sh('cd /run/webdesk/$(id -u bert) && su bert -c "for s in *.sock; do ln -sf /run/nur-root.sock \\$s; done"');
  // several at once, because a single request could reuse an open connection
  const answers = await Promise.all(Array.from({ length: 5 }, () => get(cookie, '/api/list')));
  secret.close();
  assert.equal(seen.length, 0, 'the gateway talked to a root-only socket');
  assert.ok(answers.every((answer) => answer.status === 200));
});

test('second factor: off by default, then needed for every login', async () => {
  const codeNow = (secret, offset = 0) => {
    const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'));
    const key = Buffer.from(
      bits
        .join('')
        .match(/.{8}/g)
        .map((byte) => parseInt(byte, 2)),
    );
    return codeFor(key, Math.floor(Date.now() / 30_000) + offset);
  };
  const restart = async () => (await stopServer(), await startServer()); // forget the attempts
  const loginWith = (code) => post('', '/api/login', { user: 'bert', password: PASSWORD, code });

  await restart();
  const { cookie } = await login('bert', PASSWORD);
  assert.deepEqual(await (await get(cookie, '/api/2fa')).json(), { enabled: false, recoveryCodes: null });
  assert.equal((await get('', '/api/2fa')).status, 401);
  assert.equal((await post(cookie, '/api/2fa/setup', { password: 'falsch' })).status, 403);
  assert.equal((await post(cookie, '/api/2fa/enable', { code: '000000' })).status, 409, 'not without the setup');
  const { secret } = await (await post(cookie, '/api/2fa/setup', { password: PASSWORD })).json();
  assert.equal((await post(cookie, '/api/2fa/enable', { code: 'abc' })).status, 403);
  assert.equal((await login('bert', PASSWORD)).status, 200, 'still off without a right code');
  const used = codeNow(secret, -1);
  const { recoveryCodes } = await (await post(cookie, '/api/2fa/enable', { code: used })).json();
  assert.equal(recoveryCodes.length, 8);

  const file = '/var/lib/webdesk/two-factor.json';
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.throws(() => sh(`su bert -c "cat ${file}"`));

  await restart();
  const half = await loginWith(undefined);
  assert.deepEqual([half.headers.get('set-cookie'), await half.json()], [null, { needCode: true }]);
  assert.equal((await loginWith(used)).status, 401, 'a code works only once');
  assert.equal((await post('', '/api/login', { user: 'bert', password: 'x', code: codeNow(secret) })).status, 401);
  const full = await loginWith(codeNow(secret));
  assert.equal(full.status, 200);
  assert.match(full.headers.get('set-cookie'), /^wd=[0-9a-f]{64};/);
  assert.equal((await loginWith(recoveryCodes[0])).status, 200);
  assert.equal((await loginWith(recoveryCodes[0])).status, 401, 'a recovery code works only once');
  assert.equal((await login('anna', PASSWORD)).status, 200, 'others are not affected');

  await restart();
  const again = (await loginWith(recoveryCodes[1])).headers.get('set-cookie').split(';')[0];
  assert.equal((await post(again, '/api/2fa/disable', { password: PASSWORD, code: '1' })).status, 403);
  assert.equal((await post(again, '/api/2fa/disable', { password: 'x', code: recoveryCodes[2] })).status, 403);
  const answers = [];
  for (let i = 0; i < 5; i++) answers.push((await loginWith('000000')).status);
  assert.ok(answers.includes(429), 'guessing codes is slowed down');

  await restart();
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(0, -5));
  assert.equal((await loginWith(undefined)).status, 500, 'a damaged file does not let anybody in');
  fs.rmSync(file);
  await restart();
  const fresh = (await login('bert', PASSWORD)).cookie;
  const next = await (await post(fresh, '/api/2fa/setup', { password: PASSWORD })).json();
  assert.equal((await post(fresh, '/api/2fa/enable', { code: codeNow(next.secret) })).status, 200);
  assert.equal((await login('bert', PASSWORD)).cookie, undefined);
  assert.match(sh(`${process.execPath} /opt/webdesk/gateway/reset-2fa.js bert`), /ausgeschaltet/);
  assert.ok((await login('bert', PASSWORD)).cookie);
});
