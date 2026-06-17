'use client';

import type { Segment } from '@/lib/streamMachine';
import { ToolCallCard } from '@/components/chat/ToolCallCard';

export interface StreamingMessageProps {
  segments: Segment[];
  isStreaming: boolean;
  streamId: string | null;
  onToolHighlight: (callId: string) => void;
  /** call_id of the currently-highlighted tool card, if any. */
  highlightedCallId?: string | null;
}

/**
 * Renders an agent response as an ordered sequence of segments: monospaced
 * text blocks for TextSegments and ToolCallCards for ToolSegments.
 *
 * Scroll management is the parent's responsibility — this component does not
 * create its own scroll container. It is a pure content renderer.
 */
export function StreamingMessage({
  segments,
  isStreaming,
  streamId,
  onToolHighlight,
  highlightedCallId = null,
}: StreamingMessageProps): React.ReactElement {
  return (
    <div
      data-streaming={isStreaming}
      data-stream-id={streamId ?? undefined}
      className="py-2"
    >
      {segments.map((segment) =>
        segment.kind === 'text' ? (
          <pre
            key={segment.id}
            data-closed={segment.closed}
            className="whitespace-pre-wrap break-words font-mono text-sm text-gray-100 my-1"
          >
            {segment.text}
            {/* Blinking cursor on the single open (not-yet-closed) text segment. */}
            {isStreaming && !segment.closed && (
              <span aria-hidden className="animate-pulse text-sky-400">
                ▌
              </span>
            )}
          </pre>
        ) : (
          <ToolCallCard
            key={segment.id}
            segment={segment}
            isHighlighted={highlightedCallId === segment.call_id}
            onHighlight={onToolHighlight}
          />
        )
      )}
    </div>
  );
}
