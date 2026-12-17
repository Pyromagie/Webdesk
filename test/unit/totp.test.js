import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base32, codeFor, findStep } from '../../gateway/totp.js';

const secret = Buffer.from('12345678901234567890'); // test vectors from RFC 6238, last six digits

test('codes match the standard', () => {
  for (const [seconds, code] of [
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [20000000000, '353130'],
  ]) {
    assert.equal(codeFor(secret, Math.floor(seconds / 30)), code);
  }
  assert.equal(base32(secret), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(base32(Buffer.from('foob')), 'MZXW6YQ');
});

test('a code is accepted for a short time and only once', () => {
  const now = 100 * 30_000;
  for (const step of [99, 100, 101]) assert.equal(findStep(secret, codeFor(secret, step), 0, now), step);
  for (const step of [98, 102]) assert.equal(findStep(secret, codeFor(secret, step), 0, now), null);
  assert.equal(findStep(secret, codeFor(secret, 100), 100, now), null);
  assert.equal(findStep(secret, '', 0, now), null);
});
