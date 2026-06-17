'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { DiffNode } from '@/lib/jsonDiff';
import { flattenForVirtualization } from '@/lib/flattenTree';
import { JsonTreeNode } from '@/components/context/JsonTreeNode';

export interface ContextTreeProps {
  data: unknown;
  diffResult: DiffNode | null;
  /** Explicit pixel height. Omit to fill the available flex space (height: 100%). */
  height?: number;
}

const ROW_ESTIMATE_PX = 32;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Builds the initial expand set: root + one level deep. */
function initialExpandedPaths(data: unknown): Set<string> {
  const expanded = new Set<string>(['root']);
  if (Array.isArray(data)) {
    for (let i = 0; i < data.length; i++) {
      const child = data[i];
      if (Array.isArray(child) || isPlainObject(child)) expanded.add(`root.${i}`);
    }
  } else if (isPlainObject(data)) {
    for (const k of Object.keys(data)) {
      // Only mark as a candidate; flattenForVirtualization checks
      // expandability of the actual value before honoring it.
      expanded.add(`root.${k}`);
    }
  }
  return expanded;
}

/**
 * Virtualized JSON tree. Only the rows produced for *expanded* paths are
 * ever materialized (flattenForVirtualization skips collapsed subtrees
 * entirely), and of those, only the rows currently scrolled into view are
 * mounted to the DOM — this is what keeps a ~550KB snapshot interactive:
 * collapsing a branch is O(visible rows), not O(payload size).
 *
 * Expand/collapse state must persist while scrubbing through a context_id's
 * version history — every scrubber step passes a *different* snapshot
 * object for `data`, but it's the same logical tree the user is drilling
 * into. The caller is expected to remount this component (e.g. via a React
 * `key` keyed on context_id) only when switching to a genuinely different
 * context_id, so expand state resets there and nowhere else.
 */
export function ContextTree({ data, diffResult, height }: ContextTreeProps): React.ReactElement {
  const resolvedHeight: number | string = height ?? '100%';
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => initialExpandedPaths(data));

  const nodes = useMemo(
    () => flattenForVirtualization(data, expandedPaths, diffResult),
    [data, expandedPaths, diffResult]
  );

  const scrollParentRef = useRef<HTMLDivElement | null>(null);

  const virtualizer = useVirtualizer({
    count: nodes.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    getItemKey: (index) => nodes[index].id,
    overscan: 10,
  });

  const handleToggle = useCallback((id: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleCopy = useCallback((_id: string, value: unknown) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
    }
  }, []);

  return (
    <div
      ref={scrollParentRef}
      style={{ height: resolvedHeight }}
      className="overflow-y-auto overflow-x-hidden relative bg-black/20 rounded"
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const node = nodes[virtualRow.index];
          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              <JsonTreeNode node={node} onToggle={handleToggle} onCopy={handleCopy} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
