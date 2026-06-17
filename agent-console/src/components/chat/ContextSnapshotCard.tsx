'use client';

import { useState } from 'react';
import type { ContextSnapshotMessage } from '@/lib/protocol';

interface ContextSnapshotCardProps {
  snapshot: ContextSnapshotMessage;
}

function previewValue(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.length}]`;
  if (v !== null && typeof v === 'object') return '{…}';
  return String(v);
}

/**
 * Inline card for a CONTEXT_SNAPSHOT event. Shows the context_id, a one-line
 * preview of top-level keys, and an expand toggle to inspect the full payload.
 *
 * Rendered in the chat feed when the server injects a context object before or
 * during a stream — so users can see exactly what data the agent was given.
 */
export function ContextSnapshotCard({ snapshot }: ContextSnapshotCardProps): React.ReactElement {
  const [open, setOpen] = useState(false);
  const keys = Object.keys(snapshot.data);

  const preview = keys
    .slice(0, 3)
    .map((k) => `${k}: ${previewValue(snapshot.data[k])}`)
    .join('  ·  ');

  return (
    <div className="my-1.5 rounded border border-violet-500/30 bg-violet-950/20 font-mono text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-violet-950/30 transition-colors"
        aria-expanded={open}
      >
        {/* Badge */}
        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-violet-300 bg-violet-900/50 px-1.5 py-0.5 rounded">
          CONTEXT
        </span>

        {/* context_id */}
        <span className="shrink-0 text-violet-300">{snapshot.context_id}</span>

        {/* Key preview */}
        <span className="text-gray-500 truncate flex-1">{preview}</span>

        {/* Overflow count */}
        {keys.length > 3 && (
          <span className="text-gray-600 shrink-0">+{keys.length - 3}</span>
        )}

        {/* Expand toggle */}
        <span className="text-gray-600 shrink-0 ml-1 w-3">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="border-t border-violet-500/20 px-3 py-2">
          <pre className="whitespace-pre-wrap break-words text-[11px] text-gray-300 bg-black/20 rounded p-2 overflow-x-auto">
            {JSON.stringify(snapshot.data, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
