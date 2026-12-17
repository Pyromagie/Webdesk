// Starts and stops the worker process of each logged-in user.
import { spawn } from 'node:child_process';
import { chmodSync, chownSync, closeSync, constants, fstatSync, mkdirSync, openSync, rmSync } from 'node:fs';
import path from 'node:path';
import { SETPRIV } from './config.js';

const RUN_DIR = '/run/webdesk';
const WORKER = path.join(import.meta.dirname, '../worker/main.js');
const START_TIMEOUT_MS = 10_000;
const O_PATH = 0o10000000; // Linux: refer to a file without opening it; missing in fs.constants

const workers = new Map(); // user name -> { child, ready }

/** Resolves to the path of the worker's socket. Starts the worker if it is not running. */
export function getWorker(account) {
  const running = workers.get(account.name);
  if (running) return running.ready;

  const dir = path.join(RUN_DIR, String(account.uid));
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  chmodSync(dir, 0o700);
  chownSync(dir, account.uid, account.gid);
  const socket = path.join(dir, 'worker.sock');
  rmSync(socket, { force: true });

  const child = startProcess(account, socket);
  const worker = { child, ready: waitUntilReady(child, socket, account.uid) };
  workers.set(account.name, worker);
  const forget = () => {
    if (workers.get(account.name) === worker) workers.delete(account.name);
  };
  child.once('exit', forget);
  worker.ready.catch(forget);
  return worker.ready;
}

export function stopWorker(user) {
  workers.get(user)?.child.kill();
  workers.delete(user);
}

export function stopAllWorkers() {
  for (const user of [...workers.keys()]) stopWorker(user);
}

/** setpriv gives up root for good; --no-new-privs also blocks sudo and su inside the terminals. */
function startProcess({ name, uid, gid, home, shell }, socket) {
  const drop = [`--reuid=${uid}`, `--regid=${gid}`, '--init-groups', '--no-new-privs'];
  return spawn(SETPRIV, [...drop, process.execPath, WORKER, socket], {
    cwd: '/',
    stdio: ['ignore', 'inherit', 'inherit', 'pipe'], // the worker reports on fd 3 when it is ready
    env: {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      LANG: process.env.LANG || 'C.UTF-8',
      HOME: home,
      USER: name,
      LOGNAME: name,
      SHELL: shell,
    },
  });
}

function waitUntilReady(child, socket, uid) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Zeitüberschreitung beim Start'));
    }, START_TIMEOUT_MS);
    child.once('error', reject);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('Prozess beendet'));
    });
    child.stdio[3].on('error', () => {});
    child.stdio[3].once('data', () => {
      clearTimeout(timer);
      try {
        const fd = pinSocket(socket, uid);
        child.once('exit', () => closeSync(fd));
        resolve(`/proc/self/fd/${fd}`);
      } catch (error) {
        child.kill();
        reject(error);
      }
    });
  });
}

/**
 * The user owns the directory and could swap the socket for a link to a root-only one (for example
 * Docker's), which the gateway would then talk to as root. So check it once and keep hold of exactly
 * this file; connecting through /proc/self/fd cannot be redirected any more.
 */
function pinSocket(socket, uid) {
  const fd = openSync(socket, O_PATH | constants.O_NOFOLLOW);
  const info = fstatSync(fd);
  if (info.isSocket() && info.uid === uid) return fd;
  closeSync(fd);
  throw new Error('Unerwartete Datei statt Worker-Socket');
}
