// Time-based one-time codes (TOTP, RFC 6238), the kind every authenticator app shows.
import { createHmac } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_MS = 30_000;

/** Authenticator apps expect the secret in this form. */
export function base32(bytes) {
  const bits = [...bytes].map((byte) => byte.toString(2).padStart(8, '0')).join('');
  return bits.replace(/.{1,5}/g, (group) => BASE32[parseInt(group.padEnd(5, '0'), 2)]);
}

export function codeFor(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac('sha1', secret).update(counter).digest();
  const number = hash.readUInt32BE(hash.at(-1) & 15) & 0x7fffffff;
  return String(number % 1_000_000).padStart(6, '0');
}

/**
 * Returns the 30-second step that `code` belongs to, or null if it is wrong. The neighbouring steps
 * count too, because clocks differ a little. Steps up to `usedStep` are refused: a code works once.
 */
export function findStep(secret, code, usedStep = 0, now = Date.now()) {
  const current = Math.floor(now / STEP_MS);
  const steps = [current - 1, current, current + 1];
  return steps.find((step) => step > usedStep && codeFor(secret, step) === code) ?? null;
}
