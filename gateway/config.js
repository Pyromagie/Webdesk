// Settings from the environment (see /etc/webdesk.conf) and the system tools WebDesk relies on.
import { existsSync } from 'node:fs';
import path from 'node:path';

export const HOST = process.env.HOST || '127.0.0.1';
export const PORT = Number(process.env.PORT) || 8700;
export const MIN_UID = Number(process.env.MIN_UID) || 1000; // system accounts below this are refused
export const TLS_CERT = process.env.TLS_CERT || '';
export const TLS_KEY = process.env.TLS_KEY || '';
export const STATE_DIR = '/var/lib/webdesk';

// Distributions install these in different directories.
const findTool = (name) =>
  ['/usr/bin', '/usr/sbin', '/bin', '/sbin'].map((dir) => path.join(dir, name)).find((file) => existsSync(file));
export const UNIX_CHKPWD = findTool('unix_chkpwd');
export const SETPRIV = findTool('setpriv');

export function checkEnvironment() {
  const problems = [];
  if (process.getuid() !== 0) problems.push('WebDesk muss als root laufen.');
  if (!UNIX_CHKPWD) problems.push('unix_chkpwd fehlt (Paket pam).');
  if (!SETPRIV) problems.push('setpriv fehlt (Paket util-linux).');
  if (!TLS_CERT !== !TLS_KEY) problems.push('TLS_CERT und TLS_KEY müssen zusammen gesetzt sein.');
  if (!problems.length) return;
  problems.forEach((problem) => console.error(problem));
  process.exit(1);
}
