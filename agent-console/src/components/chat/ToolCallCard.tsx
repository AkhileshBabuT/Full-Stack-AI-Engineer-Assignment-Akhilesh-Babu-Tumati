'use client';

import { memo, useCallback } from 'react';
import type { ToolSegment } from '@/lib/streamMachine';

export interface ToolCallCardProps {
  segment: ToolSegment;
  isHighlighted: boolean;
  /** Stable parent callback — receives call_id. Bound internally so memo stays effective. */
  onHighlight: (callId: string) => void;
}

function formatJson(value: Record<string, unknown>): string {
  return JSON.stringify(value, null, 2);
}

/**
 * Displays a single tool call: name, args, and (once resolved) its result.
 *
 * The outer box keeps the same structure whether pending or done — only
 * the inner "result" slot's content changes — so the card never visibly
 * resizes/reflows the layout above it when a result arrives.
 *
 * Wrapped in React.memo: resolved (done/interrupted) cards are fully stable
 * once the stream moves past them. Binding call_id to onHighlight happens
 * internally so the parent can pass a single stable callback reference.
 */
function ToolCallCardComponent({ segment, isHighlighted, onHighlight }: ToolCallCardProps): React.ReactElement {
  const handleClick = useCallback(() => onHighlight(segment.call_id), [onHighlight, segment.call_id]);
  const isPending = segment.status === 'pending';
  const isInterrupted = segment.status === 'interrupted';

  const borderClass = isPending
    ? 'border-amber-500/50 bg-amber-950/20'
    : isInterrupted
      ? 'border-gray-600/50 bg-gray-900/20'
      : 'border-emerald-500/50 bg-emerald-950/15';

  const badgeClass = isPending
    ? 'text-amber-300 bg-amber-900/40'
    : isInterrupted
      ? 'text-gray-400 bg-gray-800/40'
      : 'text-emerald-300 bg-emerald-900/40';

  return (
    <button
      type="button"
      onClick={handleClick}
      data-call-id={segment.call_id}
      data-status={segment.status}
      className={[
        'w-full text-left rounded-md border px-3 py-2 my-1 transition-colors',
        'font-mono text-sm',
        borderClass,
        isHighlighted ? 'ring-2 ring-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.5)]' : '',
      ].join(' ')}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sky-400 font-semibold">{segment.tool_name}</span>
        <span className={['text-xs px-1.5 py-0.5 rounded', badgeClass].join(' ')}>
          {isPending ? (
            <span className="inline-flex items-center gap-1">
              <span
                aria-hidden
                className="inline-block h-2 w-2 rounded-full bg-amber-300 animate-pulse"
              />
              pending
            </span>
          ) : isInterrupted ? (
            'interrupted'
          ) : (
            'done'
          )}
        </span>
      </div>

      <div className="mt-1">
        <div className="text-xs text-gray-400 mb-0.5">args</div>
        <pre className="whitespace-pre-wrap break-words text-xs bg-black/30 rounded p-2 overflow-x-auto">
          <code>{formatJson(segment.args)}</code>
        </pre>
      </div>

      {/* Reserved result slot: always rendered so the card's structure (and
          approximate height) does not jump when status flips. */}
      <div className="mt-1 min-h-[2.5rem]">
        <div className="text-xs text-gray-400 mb-0.5">result</div>
        {isPending ? (
          <div className="text-xs italic text-gray-500 bg-black/20 rounded p-2">
            waiting for result&hellip;
          </div>
        ) : isInterrupted ? (
          <div className="text-xs italic text-gray-500 bg-black/20 rounded p-2">
            no result — connection interrupted
          </div>
        ) : (
          <pre className="whitespace-pre-wrap break-words text-xs bg-black/30 rounded p-2 overflow-x-auto">
            <code>{segment.result ? formatJson(segment.result) : '{}'}</code>
          </pre>
        )}
      </div>
    </button>
  );
}

export const ToolCallCard = memo(ToolCallCardComponent);
