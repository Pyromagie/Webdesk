// For root, if a user has lost both the app and the recovery codes: turns the second factor off.
import { readFileSync } from 'node:fs';
import { disable } from './two-factor.js';

const name = process.argv[2];
if (process.getuid() !== 0 || !name) {
  console.error('Aufruf als root: reset-2fa.js BENUTZER');
  process.exit(1);
}
const account = readFileSync('/etc/passwd', 'utf8')
  .split('\n')
  .map((line) => line.split(':'))
  .find((fields) => fields[0] === name);
if (!account) {
  console.error(`Den Benutzer ${name} gibt es nicht.`);
  process.exit(1);
}
const wasOn = disable(account[2]);
console.log(`Zwei-Faktor-Anmeldung für ${name} ${wasOn ? 'ausgeschaltet.' : 'war nicht eingeschaltet.'}`);
