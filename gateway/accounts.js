// Linux accounts: who may log in, and is the password right?
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { MIN_UID, UNIX_CHKPWD } from './config.js';

/** Returns the account if it exists and may use WebDesk, otherwise null. root never may. */
export function findAccount(name) {
  const line = readFileSync('/etc/passwd', 'utf8')
    .split('\n')
    .find((entry) => entry.split(':')[0] === name);
  if (!name || !line) return null;
  const [, , uid, gid, , home, shell] = line.split(':');
  const account = { name, uid: Number(uid), gid: Number(gid), home, shell };
  const allowed = account.uid >= MIN_UID && existsSync(home) && !/(nologin|false)$/.test(shell);
  return allowed ? account : null;
}

// unix_chkpwd is the helper PAM itself uses; as root it can check any local account.
function runChkpwd(name, mode, input = '') {
  return new Promise((resolve) => {
    const helper = spawn(UNIX_CHKPWD, [name, mode], { stdio: ['pipe', 'ignore', 'ignore'], timeout: 5000 });
    helper.on('error', () => resolve(false));
    helper.on('close', (code) => resolve(code === 0));
    helper.stdin.on('error', () => {}); // it may exit without reading the input
    helper.stdin.end(input);
  });
}

export async function checkPassword(name, password) {
  if (!password) return false;
  // "nonull" matters: with "nullok", an account without a password accepts any input.
  return (await runChkpwd(name, 'nonull', password + '\0')) && (await runChkpwd(name, 'chkexpiry'));
}
