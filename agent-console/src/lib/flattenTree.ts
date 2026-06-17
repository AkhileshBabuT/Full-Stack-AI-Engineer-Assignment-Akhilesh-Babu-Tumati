// Flattens a JSON value (plus an optional diff result) into a flat list of
// rows suitable for a virtualized list. Only expanded nodes contribute
// their children — this keeps the flat list small even for large payloads
// (e.g. the ~550KB CONTEXT_SNAPSHOT in chaos mode) since collapsed
// subtrees never get walked into rows.

import { diff, type DiffNode, type DiffStatus } from '@/lib/jsonDiff';

export interface TreeNode {
  /** Path like "root.key.0.nested" — stable id used for expand state and virtualization keys. */
  id: string;
  depth: number;
  /** null for the root node. */
  key: string | number | null;
  value: unknown;
  isExpandable: boolean;
  isExpanded: boolean;
  hasChildren: boolean;
  childCount: number;
  diffStatus: DiffStatus;
  diffBefore?: unknown;
  diffAfter?: unknown;
}

const MAX_DEPTH = 50;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function emptyDiffNode(): DiffNode {
  return { status: 'unchanged' };
}

/**
 * The keys/indices a node should show when expanded: the current value's
 * own keys, unioned with any diff-children keys that exist only because
 * they were removed (and so are absent from the current value, possibly
 * leaving it empty even though it has a removed child to show).
 */
function childKeysOf(value: unknown, diffChildren: Record<string | number, DiffNode>): Array<string | number> {
  if (Array.isArray(value)) {
    const removedIndices = Object.keys(diffChildren).map(Number);
    const length = Math.max(value.length, ...removedIndices, -1) + 1;
    return Array.from({ length }, (_, i) => i);
  }
  if (isPlainObject(value)) {
    return [...new Set<string>([...Object.keys(value), ...Object.keys(diffChildren)])];
  }
  return [];
}

/**
 * Flattens `root` into an array of TreeNode rows, walking only into
 * branches present in `expandedPaths`. `diffResult` (if provided) is
 * walked in lockstep with `root` to annotate each row with its diff
 * status; pass null when there is nothing to diff against (e.g. the
 * very first snapshot).
 */
export function flattenForVirtualization(
  root: unknown,
  expandedPaths: Set<string>,
  diffResult: DiffNode | null
): TreeNode[] {
  const rows: TreeNode[] = [];

  function visit(
    value: unknown,
    id: string,
    depth: number,
    key: string | number | null,
    nodeDiff: DiffNode
  ): void {
    if (depth > MAX_DEPTH) return;

    const diffChildren = nodeDiff.children ?? {};
    const childKeys = childKeysOf(value, diffChildren);
    const expandable = childKeys.length > 0;
    const expanded = expandable && expandedPaths.has(id);
    const count = childKeys.length;

    const row: TreeNode = {
      id,
      depth,
      key,
      value,
      isExpandable: expandable,
      isExpanded: expanded,
      hasChildren: count > 0,
      childCount: count,
      diffStatus: nodeDiff.status,
    };
    if (nodeDiff.status === 'changed' && nodeDiff.children === undefined) {
      row.diffBefore = nodeDiff.before;
      row.diffAfter = nodeDiff.after;
    }
    rows.push(row);

    if (!expanded) return;

    const isArrayValue = Array.isArray(value);
    const isObjectValue = isPlainObject(value);

    for (const k of childKeys) {
      const childDiff = diffChildren[k] ?? emptyDiffNode();
      const presentInValue = isArrayValue
        ? (k as number) < value.length
        : isObjectValue && (k as string) in value;
      // Removed keys/indices are absent from the current value entirely —
      // fall back to the diff's captured "before" value to render them.
      const childValue = presentInValue ? (value as Record<string | number, unknown>)[k] : childDiff.before;
      visit(childValue, `${id}.${k}`, depth + 1, k, childDiff);
    }
  }

  const rootDiff = diffResult ?? emptyDiffNode();
  visit(root, 'root', 0, null, rootDiff);

  return rows;
}

// Re-exported for convenience so callers needn't import jsonDiff separately
// when they already depend on flattenTree.
export { diff };
