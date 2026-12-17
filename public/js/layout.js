// Tiling layout of the terminals as a tree, without any drawing.
//   leaf:  { t: 'leaf', id, w }
//   split: { t: 'split', dir: 'row' | 'col', kids: [...], w }
// w is the share of the space a node gets next to its neighbours.

export const leaf = (id) => ({ t: 'leaf', id, w: 1 });

/** Ids of all terminals, from left to right and top to bottom. */
export function leafIds(node) {
  if (!node) return [];
  return node.t === 'leaf' ? [node.id] : node.kids.flatMap(leafIds);
}

/** Returns the tree without the terminal, or null if nothing is left. */
export function removeLeaf(node, id) {
  if (!node) return null;
  if (node.t === 'leaf') return node.id === id ? null : node;
  const kids = node.kids.map((kid) => removeLeaf(kid, id)).filter(Boolean);
  if (!kids.length) return null;
  if (kids.length === 1) return kids[0];
  return flatten({ ...node, kids });
}

/** Puts a terminal next to `target`. side: 'left' | 'right' | 'top' | 'bottom'. */
export function insertLeaf(node, target, id, side) {
  if (!node) return leaf(id);
  if (node.t === 'split') {
    return flatten({ ...node, kids: node.kids.map((kid) => insertLeaf(kid, target, id, side)) });
  }
  if (node.id !== target) return node;
  const dir = side === 'left' || side === 'right' ? 'row' : 'col';
  const pair = [{ ...node, w: 1 }, leaf(id)];
  if (side === 'left' || side === 'top') pair.reverse();
  return { t: 'split', dir, w: node.w, kids: pair };
}

/** A row inside a row is just a longer row, so that new terminals get equal shares. */
function flatten(split) {
  const kids = split.kids.flatMap((kid) => (kid.t === 'split' && kid.dir === split.dir ? kid.kids : [kid]));
  return { ...split, kids };
}

/** Is this a tree (for example from localStorage) with exactly these terminals? */
export function matches(node, ids) {
  const found = leafIds(node);
  return found.length === ids.length && ids.every((id) => found.includes(id));
}
