import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LoginLimiter, networkOf } from '../../gateway/login-limiter.js';

test('blocks after five attempts, longer each time', () => {
  const limiter = new LoginLimiter();
  for (let i = 0; i < 5; i++) assert.equal(limiter.tryLogin('1.2.3.4', 0), true);
  assert.equal(limiter.tryLogin('1.2.3.4', 29_000), false);
  assert.equal(limiter.tryLogin('5.6.7.8', 29_000), true);
  assert.equal(limiter.tryLogin('1.2.3.4', 30_000), true);
  assert.equal(limiter.tryLogin('1.2.3.4', 89_000), false);
  assert.equal(limiter.tryLogin('1.2.3.4', 90_000), true);
});

test('a successful login and time reset the counter', () => {
  const limiter = new LoginLimiter();
  for (let i = 0; i < 4; i++) limiter.tryLogin('1.2.3.4', 0);
  limiter.succeeded('1.2.3.4');
  for (let i = 0; i < 5; i++) assert.equal(limiter.tryLogin('1.2.3.4', 0), true);
  assert.equal(limiter.tryLogin('1.2.3.4', 1), false);
  limiter.removeExpired(2 * 3600_000);
  for (let i = 0; i < 5; i++) assert.equal(limiter.tryLogin('1.2.3.4', 1), true);
});

test('an IPv6 network counts as one address', () => {
  assert.equal(networkOf('2001:db8:1:2:aaaa::1'), '2001:db8:1:2');
  assert.equal(networkOf('2001:db8:1:2:bbbb:0:0:9'), '2001:db8:1:2');
  assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0');
  assert.equal(networkOf('::1'), '0:0:0:0');
  assert.equal(networkOf('::ffff:1.2.3.4'), '::ffff:1.2.3.4');
  assert.equal(networkOf('1.2.3.4'), '1.2.3.4');
});
