// Optional second factor, off until a user turns it on. The secrets are in a file only root can read.
import { createHash, randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from './config.js';
import { findStep } from './totp.js';

const FILE = path.join(STATE_DIR, 'two-factor.json'); // uid -> { secret, usedStep, recovery: [hashes] }
const RECOVERY_CODES = 8;

const hash = (code) => createHash('sha256').update(code).digest('hex');

/** Any error but a missing file is passed on, so a damaged file never turns the second factor off. */
function load() {
  try {
    return JSON.parse(readFileSync(FILE, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function save(entries) {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(FILE + '.new', JSON.stringify(entries), { mode: 0o600 });
  renameSync(FILE + '.new', FILE);
}

/** Number of unused recovery codes, or null if the second factor is off. */
export const recoveryCodesLeft = (uid) => load()[uid]?.recovery.length ?? null;
export const isEnabled = (uid) => recoveryCodesLeft(uid) !== null;

/** Turns it on if `code` proves that the app knows the secret. Returns the recovery codes or null. */
export function enable(uid, secret, code) {
  const usedStep = findStep(secret, digits(code));
  if (!usedStep) return null;
  const codes = Array.from({ length: RECOVERY_CODES }, () => String(randomInt(1e12)).padStart(12, '0'));
  save({ ...load(), [uid]: { secret: secret.toString('hex'), usedStep, recovery: codes.map(hash) } });
  return codes.map((recoveryCode) => recoveryCode.replace(/(?=(....)+$)\B/g, '-'));
}

/** Checks a code from the app or a recovery code. Each one works only once. */
export function check(uid, input) {
  const entries = load();
  const entry = entries[uid];
  const code = digits(input);
  const usedStep = findStep(Buffer.from(entry.secret, 'hex'), code, entry.usedStep);
  if (usedStep) entry.usedStep = usedStep;
  else if (entry.recovery.includes(hash(code))) entry.recovery = entry.recovery.filter((used) => used !== hash(code));
  else return false;
  save(entries);
  return true;
}

/** Returns false if it was not on. */
export function disable(uid) {
  const { [uid]: entry, ...others } = load();
  if (entry) save(others);
  return Boolean(entry);
}

const digits = (input) => String(input ?? '').replace(/\D/g, '');
