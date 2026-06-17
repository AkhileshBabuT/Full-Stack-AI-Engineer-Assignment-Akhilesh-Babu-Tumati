// Hand-rolled recursive JSON diff engine.
//
// Produces a DiffNode tree mirroring the shape of the compared values so
// the tree UI can highlight additions/removals/changes at any depth
// without re-walking the raw data.

export type DiffStatus = 'added' | 'removed' | 'changed' | 'unchanged';

export interface DiffNode {
  status: DiffStatus;
  /** Present for 'changed' primitives and 'removed' subtrees: the previous value. */
  before?: unknown;
  /** Present for 'changed' primitives and 'added' subtrees: the next value. */
  after?: unknown;
  /** Present for objects/arrays: per-key/per-index child diffs. */
  children?: Record<string | number, DiffNode>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Tags a whole subtree as wholesale 'added' or 'removed' (one side is
 * undefined), recursing into objects/arrays so every descendant carries the
 * same status and its own captured value — the tree UI can render a removed
 * key (and its removed children, if expanded) without needing the raw
 * previous data, just the diff result.
 */
function tagSubtree(status: 'added' | 'removed', value: unknown): DiffNode {
  const valueField = status === 'added' ? { after: value } : { before: value };

  if (Array.isArray(value)) {
    const children: Record<number, DiffNode> = {};
    value.forEach((v, i) => {
      children[i] = tagSubtree(status, v);
    });
    return { status, ...valueField, children };
  }

  if (isPlainObject(value)) {
    const children: Record<string, DiffNode> = {};
    for (const key of Object.keys(value)) {
      children[key] = tagSubtree(status, value[key]);
    }
    return { status, ...valueField, children };
  }

  return { status, ...valueField };
}

/**
 * Diffs two JSON-like values and returns a tree describing what changed.
 *
 * - undefined -> defined is 'added'; defined -> undefined is 'removed'.
 * - Mismatched kinds (primitive vs object vs array, or differing typeof)
 *   are reported as 'changed' at that node (no recursion into children).
 * - Objects are diffed key-by-key over the union of keys from both sides.
 * - Arrays are diffed positionally (by index) over the longer length.
 * - A parent's status is 'changed' if any descendant changed/was
 *   added/removed; otherwise 'unchanged'.
 */
export function diff(prev: unknown, next: unknown): DiffNode {
  if (prev === undefined && next === undefined) {
    return { status: 'unchanged' };
  }
  if (prev === undefined) {
    return tagSubtree('added', next);
  }
  if (next === undefined) {
    return tagSubtree('removed', prev);
  }

  const prevIsArray = Array.isArray(prev);
  const nextIsArray = Array.isArray(next);
  const prevIsObject = isPlainObject(prev);
  const nextIsObject = isPlainObject(next);

  // Structural kind mismatch (array vs object, or object/array vs primitive,
  // or differing primitive typeof) -> changed, no recursion.
  if (prevIsArray !== nextIsArray || prevIsObject !== nextIsObject) {
    return { status: 'changed', before: prev, after: next };
  }

  if (prevIsArray && nextIsArray) {
    const prevArr = prev as unknown[];
    const nextArr = next as unknown[];
    const length = Math.max(prevArr.length, nextArr.length);
    const children: Record<number, DiffNode> = {};
    let anyChanged = false;

    for (let i = 0; i < length; i++) {
      const childPrev = i < prevArr.length ? prevArr[i] : undefined;
      const childNext = i < nextArr.length ? nextArr[i] : undefined;
      const childDiff = diff(childPrev, childNext);
      children[i] = childDiff;
      if (childDiff.status !== 'unchanged') anyChanged = true;
    }

    return {
      status: anyChanged ? 'changed' : 'unchanged',
      children,
    };
  }

  if (prevIsObject && nextIsObject) {
    const prevObj = prev as Record<string, unknown>;
    const nextObj = next as Record<string, unknown>;
    const keys = new Set<string>([...Object.keys(prevObj), ...Object.keys(nextObj)]);
    const children: Record<string, DiffNode> = {};
    let anyChanged = false;

    for (const key of keys) {
      const childDiff = diff(prevObj[key], nextObj[key]);
      children[key] = childDiff;
      if (childDiff.status !== 'unchanged') anyChanged = true;
    }

    return {
      status: anyChanged ? 'changed' : 'unchanged',
      children,
    };
  }

  // Both primitives (string/number/boolean/null) of the same typeof.
  if (prev !== next) {
    return { status: 'changed', before: prev, after: next };
  }
  return { status: 'unchanged' };
}

/** True if the node or any of its descendants is added/removed/changed. */
export function isDiffChanged(node: DiffNode): boolean {
  return node.status !== 'unchanged';
}

/**
 * Counts how many of `node`'s *immediate* children changed (added/removed/
 * changed) — i.e. how many top-level keys/indices changed, not every leaf
 * at every depth. A key with five nested field changes still counts once.
 */
export function countChangedKeys(node: DiffNode): number {
  if (!node.children) {
    return isDiffChanged(node) ? 1 : 0;
  }
  let count = 0;
  for (const child of Object.values(node.children)) {
    if (isDiffChanged(child)) count++;
  }
  return count;
}
