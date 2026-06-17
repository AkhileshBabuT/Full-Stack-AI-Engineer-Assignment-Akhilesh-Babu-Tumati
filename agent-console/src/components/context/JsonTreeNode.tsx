'use client';

import { memo } from 'react';
import type { TreeNode } from '@/lib/flattenTree';

export interface JsonTreeNodeProps {
  node: TreeNode;
  onToggle: (id: string) => void;
  onCopy: (id: string, value: unknown) => void;
}

const INDENT_PX = 16;

function typeHint(value: unknown, childCount: number): string {
  if (Array.isArray(value)) return `[${childCount} item${childCount === 1 ? '' : 's'}]`;
  return `{${childCount} key${childCount === 1 ? '' : 's'}}`;
}

/**
 * Like formatPrimitive, but also renders a type summary for objects/arrays —
 * needed for a type-change diff (e.g. a number becoming an object), where
 * the "before" or "after" side of the arrow may itself be expandable.
 */
function formatAny(value: unknown): { text: string; className: string } {
  if (Array.isArray(value)) {
    return { text: `[${value.length} item${value.length === 1 ? '' : 's'}]`, className: 'text-gray-500' };
  }
  if (value !== null && typeof value === 'object') {
    const count = Object.keys(value as Record<string, unknown>).length;
    return { text: `{${count} key${count === 1 ? '' : 's'}}`, className: 'text-gray-500' };
  }
  return formatPrimitive(value);
}

function formatPrimitive(value: unknown): { text: string; className: string } {
  if (value === null) {
    return { text: 'null', className: 'text-orange-400' };
  }
  switch (typeof value) {
    case 'string':
      return { text: `"${value}"`, className: 'text-emerald-400' };
    case 'number':
      return { text: String(value), className: 'text-sky-400' };
    case 'boolean':
      return { text: String(value), className: 'text-purple-400' };
    case 'undefined':
      return { text: 'undefined', className: 'text-gray-500' };
    default:
      return { text: String(value), className: 'text-gray-300' };
  }
}

const DIFF_ROW_CLASSES: Record<TreeNode['diffStatus'], string> = {
  added: 'border-l-2 border-l-emerald-500 bg-emerald-900/20',
  removed: 'border-l-2 border-l-red-500 bg-red-900/20',
  changed: 'border-l-2 border-l-yellow-500 bg-yellow-900/10',
  unchanged: 'border-l-2 border-l-transparent',
};

function JsonTreeNodeComponent({ node, onToggle, onCopy }: JsonTreeNodeProps): React.ReactElement {
  const { id, depth, key, value, isExpandable, isExpanded, childCount, diffStatus, diffBefore, diffAfter } = node;

  // A captured diffBefore/diffAfter means this is a leaf-level (or
  // type-change) 'changed' node — show before→after even if the new value
  // happens to be expandable (e.g. a primitive became an object). Only
  // genuinely structural changes (nested object/array diffs, which carry no
  // captured before/after) fall through to the plain type hint.
  const hasCapturedDiff = diffStatus === 'changed' && diffBefore !== undefined;

  const valueNode = hasCapturedDiff ? (
    <span className="flex items-center gap-1">
      <span className={formatAny(diffBefore).className + ' line-through opacity-60'}>
        {formatAny(diffBefore).text}
      </span>
      <span className="text-gray-500">→</span>
      <span className={formatAny(diffAfter).className}>{formatAny(diffAfter).text}</span>
    </span>
  ) : isExpandable ? (
    <span className="text-gray-500">{typeHint(value, childCount)}</span>
  ) : (
    <span className={formatPrimitive(value).className}>{formatPrimitive(value).text}</span>
  );

  return (
    <div
      data-node-id={id}
      data-diff-status={diffStatus}
      className={[
        'group flex items-center gap-1 px-2 py-1 font-mono text-xs hover:bg-white/5',
        DIFF_ROW_CLASSES[diffStatus],
      ].join(' ')}
      style={{ paddingLeft: depth * INDENT_PX + 8 }}
    >
      {isExpandable ? (
        <button
          type="button"
          aria-label={isExpanded ? 'Collapse' : 'Expand'}
          onClick={() => onToggle(id)}
          className="w-4 shrink-0 text-gray-500 hover:text-gray-200"
        >
          {isExpanded ? '▼' : '▶'}
        </button>
      ) : (
        <span className="w-4 shrink-0" />
      )}

      {key !== null && (
        <>
          <span className="text-gray-400">{key}</span>
          <span className="text-gray-600">:</span>
        </>
      )}

      {valueNode}

      <button
        type="button"
        aria-label="Copy value"
        onClick={() => onCopy(id, value)}
        className="ml-auto opacity-0 group-hover:opacity-100 text-gray-500 hover:text-gray-200 transition-opacity px-1"
        title="Copy"
      >
        ⧉
      </button>
    </div>
  );
}

export const JsonTreeNode = memo(JsonTreeNodeComponent);
