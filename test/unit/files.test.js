import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.HOME = '/home/anna';
const { resolvePath, uploadTarget } = await import('../../worker/files.js');

test('paths start at the home directory unless absolute', () => {
  assert.equal(resolvePath('a/b'), '/home/anna/a/b');
  assert.equal(resolvePath('~/a'), '/home/anna/a');
  assert.equal(resolvePath('~a'), '/home/anna/~a');
  assert.equal(resolvePath('/etc'), '/etc');
  assert.throws(() => resolvePath(''));
  assert.throws(() => resolvePath(['/etc']));
});

test('uploads never leave the chosen folder', () => {
  assert.equal(uploadTarget('/srv/x', 'a/b.txt'), '/srv/x/a/b.txt');
  assert.equal(uploadTarget('/srv/x', '../../etc/passwd'), '/srv/x/etc/passwd');
  assert.equal(uploadTarget('/srv/x', 'a/../../../b'), '/srv/x/b');
  assert.equal(uploadTarget('/srv/x', '/etc/passwd'), '/srv/x/etc/passwd');
  assert.equal(uploadTarget('/', 'a'), '/a');
});
