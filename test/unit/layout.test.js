import assert from 'node:assert/strict';
import { test } from 'node:test';
import { insertLeaf, leaf, leafIds, matches, removeLeaf } from '../../public/js/layout.js';

const shape = (node) => {
  if (node.t === 'leaf') return node.id;
  const kids = node.kids.map(shape).join(' ');
  return node.dir === 'row' ? `[${kids}]` : `(${kids})`;
};

test('inserts on all four sides', () => {
  assert.equal(shape(insertLeaf(leaf('a'), 'a', 'b', 'left')), '[b a]');
  assert.equal(shape(insertLeaf(leaf('a'), 'a', 'b', 'right')), '[a b]');
  assert.equal(shape(insertLeaf(leaf('a'), 'a', 'b', 'top')), '(b a)');
  assert.equal(shape(insertLeaf(leaf('a'), 'a', 'b', 'bottom')), '(a b)');
});

test('the first terminal becomes the whole layout', () => {
  assert.equal(shape(insertLeaf(null, undefined, 'a', 'right')), 'a');
});

for (const [side, across, same, nested] of [
  ['right', 'bottom', '[a b c]', '[a (b c)]'],
  ['bottom', 'right', '(a b c)', '(a [b c])'],
]) {
  test(`joins splits of the same direction (${side})`, () => {
    const pair = insertLeaf(leaf('a'), 'a', 'b', side);
    assert.equal(shape(insertLeaf(pair, 'b', 'c', side)), same);
    assert.equal(shape(insertLeaf(pair, 'b', 'c', across)), nested);
  });
}

test('new terminals in a row share the space equally', () => {
  let tree = insertLeaf(leaf('a'), 'a', 'b', 'right');
  tree = insertLeaf(tree, 'b', 'c', 'right');
  assert.deepEqual(
    tree.kids.map((kid) => kid.w),
    [1, 1, 1],
  );
});

test('removing collapses splits', () => {
  let tree = insertLeaf(leaf('a'), 'a', 'b', 'right');
  tree = insertLeaf(tree, 'b', 'c', 'bottom');
  const rest = removeLeaf(tree, 'b');
  assert.equal(shape(rest), '[a c]');
  assert.equal(shape(removeLeaf(rest, 'a')), 'c');
  assert.equal(removeLeaf(leaf('a'), 'a'), null);
});

test('matches only with exactly the same terminals', () => {
  const tree = insertLeaf(leaf('a'), 'a', 'b', 'right');
  assert.deepEqual(leafIds(tree), ['a', 'b']);
  assert.equal(matches(tree, ['b', 'a']), true);
  assert.equal(matches(tree, ['a']), false);
  assert.equal(matches(tree, ['a', 'c']), false);
  assert.equal(matches(null, ['a']), false);
});
