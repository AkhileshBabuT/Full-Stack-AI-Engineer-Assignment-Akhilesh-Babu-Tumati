'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useStreamMachine } from '@/hooks/useStreamMachine';
import { useAgentStore } from '@/store/agentStore';
import type { ProcessedEvent } from '@/store/agentStore';
import type { StreamState } from '@/lib/streamMachine';
import type { ContextSnapshotMessage } from '@/lib/protocol';
import { StreamingMessage } from '@/components/chat/StreamingMessage';
import { ContextSnapshotCard } from '@/components/chat/ContextSnapshotCard';
import { MessageComposer } from '@/components/chat/MessageComposer';
import type { ConnectionState } from '@/lib/protocol';

export interface ChatPanelProps {
  connectionState: ConnectionState;
  sendMessage: (content: string) => void;
  sendToolAck: (call_id: string) => void;
}

const CONNECTION_LABEL: Record<ConnectionState, string> = {
  disconnected: 'Disconnected',
  connecting: 'Connecting…',
  connected: 'Connected',
  streaming: 'Streaming',
  tool_call_pending: 'Running tool…',
  reconnecting: 'Reconnecting…',
  resuming: 'Resuming…',
};

const CONNECTION_DOT_COLOR: Record<ConnectionState, string> = {
  disconnected: 'bg-gray-500',
  connecting: 'bg-amber-400',
  connected: 'bg-emerald-400',
  streaming: 'bg-sky-400',
  tool_call_pending: 'bg-amber-400',
  reconnecting: 'bg-red-400',
  resuming: 'bg-amber-400',
};

/** One completed exchange: the user's message, any injected context, and the full agent response. */
type CompletedTurn = {
  id: string;
  userMessage: string;
  contextSnapshots: ContextSnapshotMessage[];
  agentResponse: StreamState;
};

const AUTO_SCROLL_THRESHOLD_PX = 48;

function extractContextSnapshots(log: ProcessedEvent[]): ContextSnapshotMessage[] {
  return log.filter(
    (e): e is ProcessedEvent & ContextSnapshotMessage => e.type === 'CONTEXT_SNAPSHOT'
  );
}

/**
 * Main chat panel. Renders the full conversation as a feed:
 *
 *   USER bubble  →  CONTEXT card(s) (if server injected any)  →  agent text + tool cards
 *
 * All turns share a single scroll container. New content auto-scrolls only
 * when the user is already near the bottom.
 */
export function ChatPanel({ connectionState, sendMessage, sendToolAck }: ChatPanelProps): React.ReactElement {
  const { state: streamState, dispatch, sendAcks } = useStreamMachine();

  const [completedTurns, setCompletedTurns] = useState<CompletedTurn[]>([]);
  const [pendingUserMessage, setPendingUserMessage] = useState<string | null>(null);

  const eventLog = useAgentStore((s) => s.eventLog);
  const advanceRenderedSeq = useAgentStore((s) => s.advanceRenderedSeq);
  const highlightedCallId = useAgentStore((s) => s.focusedId);

  // Keep a ref to the latest event log so the stream-complete effect can
  // snapshot the context events for the turn without adding eventLog to its
  // dependency array (which would fire on every message).
  const eventLogRef = useRef(eventLog);
  eventLogRef.current = eventLog;

  const consumedCountRef = useRef(0);
  const streamStateRef = useRef(streamState);
  streamStateRef.current = streamState;
  // Timestamp of the last stream-relevant event (TOKEN/TOOL_CALL/TOOL_RESULT/STREAM_END).
  // Used by the stall watchdog to detect dropped STREAM_END under chaos.
  const lastStreamEventAtRef = useRef<number>(Date.now());

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const wasAtBottomRef = useRef(true);

  const handleScroll = (): void => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    wasAtBottomRef.current = dist <= AUTO_SCROLL_THRESHOLD_PX;
  };

  useEffect(() => {
    if (!wasAtBottomRef.current) return;
    const el = scrollContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [streamState.segments, completedTurns]);

  // Feed new events into the stream machine in arrival order.
  useEffect(() => {
    if (eventLog.length < consumedCountRef.current) {
      consumedCountRef.current = 0;
    }

    // Track whether START has been dispatched within this loop run. Using a
    // local variable rather than streamStateRef.current prevents a stale-ref
    // bug: React 18 auto-batches multiple appendEvent Zustand calls (e.g. when
    // the ordering buffer releases several held events at once under chaos) into
    // a single re-render, so streamStateRef.current reflects the state at the
    // *start* of the render and never updates between loop iterations. Without
    // this guard a second TOKEN or TOOL_CALL in the same batch would see
    // status==='idle' and fire START again, resetting the machine and silently
    // dropping all content accumulated so far.
    let streamStarted = streamStateRef.current.status !== 'idle';

    for (let i = consumedCountRef.current; i < eventLog.length; i++) {
      applyEvent(eventLog[i]);
      advanceRenderedSeq(eventLog[i].seq);
    }
    consumedCountRef.current = eventLog.length;

    function applyEvent(event: ProcessedEvent): void {
      switch (event.type) {
        case 'TOKEN': {
          lastStreamEventAtRef.current = Date.now();
          if (!streamStarted) {
            dispatch({ type: 'START', streamId: event.stream_id });
            streamStarted = true;
          }
          dispatch({ type: 'TOKEN', text: event.text, seq: event.seq, streamId: event.stream_id });
          break;
        }
        case 'TOOL_CALL': {
          lastStreamEventAtRef.current = Date.now();
          if (!streamStarted) {
            dispatch({ type: 'START', streamId: event.stream_id });
            streamStarted = true;
          }
          dispatch({
            type: 'TOOL_CALL',
            call_id: event.call_id,
            tool_name: event.tool_name,
            args: event.args,
            seq: event.seq,
            streamId: event.stream_id,
          });
          break;
        }
        case 'TOOL_RESULT': {
          lastStreamEventAtRef.current = Date.now();
          dispatch({
            type: 'TOOL_RESULT',
            call_id: event.call_id,
            result: event.result,
            seq: event.seq,
            streamId: event.stream_id,
          });
          break;
        }
        case 'STREAM_END': {
          lastStreamEventAtRef.current = Date.now();
          dispatch({ type: 'STREAM_END', seq: event.seq });
          break;
        }
        default:
          break;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventLog, dispatch, advanceRenderedSeq]);

  // When the stream finishes, snapshot the full turn (user message + context
  // snapshots that arrived during the turn + agent response) and reset.
  useEffect(() => {
    if (streamState.status === 'done' || streamState.status === 'interrupted') {
      const snapshot = streamState;
      const ctxSnapshots = extractContextSnapshots(eventLogRef.current);

      setCompletedTurns((prev) => {
        if (snapshot.streamId && prev.some((t) => t.id === snapshot.streamId)) {
          return prev; // deduplicate on reconnect replay
        }
        return [
          ...prev,
          {
            id: snapshot.streamId ?? `turn-${prev.length}`,
            userMessage: pendingUserMessage ?? '',
            contextSnapshots: ctxSnapshots,
            agentResponse: snapshot,
          },
        ];
      });
      setPendingUserMessage(null);

      // If the stream was interrupted (chaos-dropped STREAM_END / TOOL_RESULT),
      // the connection machine may still be at 'streaming'/'tool_call_pending'.
      // Push it back to 'connected' so the badge is correct and new messages work.
      if (streamState.status === 'interrupted') {
        useAgentStore.getState().dispatchConnection({ type: 'STREAM_INTERRUPTED' });
      }

      dispatch({ type: 'RESET' });
      consumedCountRef.current = 0;
    }
  }, [streamState, dispatch, pendingUserMessage]);

  // Post-reconnect: interrupt any stream still open after 5 s of silence.
  useEffect(() => {
    if (connectionState !== 'connected') return;
    const inProgress =
      streamState.status === 'awaiting_first' ||
      streamState.status === 'streaming_text' ||
      streamState.status === 'tool_pending';
    if (!inProgress) return;

    const t = setTimeout(() => dispatch({ type: 'INTERRUPT' }), 5000);
    return () => clearTimeout(t);
  }, [connectionState, streamState.status, dispatch]);

  // Stall watchdog: chaos can drop STREAM_END or TOOL_RESULT without dropping the
  // socket, leaving the connection machine at 'streaming'/'tool_call_pending'
  // forever (the post-reconnect effect above only fires on 'connected'). Poll
  // every second; if no stream-relevant event has arrived for 5 s while streaming,
  // fire INTERRUPT so the user can send a new message.
  useEffect(() => {
    const inProgress =
      streamState.status === 'streaming_text' ||
      streamState.status === 'tool_pending' ||
      streamState.status === 'awaiting_first';
    if (!inProgress) return;

    const interval = setInterval(() => {
      if (Date.now() - lastStreamEventAtRef.current >= 5000) {
        dispatch({ type: 'INTERRUPT' });
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [streamState.status, dispatch]);

  // Drain tool-call ACK queue after every render that adds a new pending tool.
  useEffect(() => {
    sendAcks(sendToolAck);
  }, [sendAcks, sendToolAck]);

  const handleSend = (content: string): void => {
    dispatch({ type: 'RESET' });
    consumedCountRef.current = 0;
    setPendingUserMessage(content);
    sendMessage(content);
  };

  // Stable reference: reads from store via getState() so no deps are needed.
  // Passes directly to ToolCallCard (via StreamingMessage) — if unstable,
  // memo on ToolCallCard would be defeated for every token arrival.
  const handleToolHighlight = useCallback((callId: string): void => {
    const { focusedId, setFocusedId } = useAgentStore.getState();
    setFocusedId(focusedId === callId ? null : callId);
  }, []);

  // Context snapshots that have arrived so far in the current turn — derived
  // reactively from eventLog so new cards appear as soon as the server sends them.
  const currentContextSnapshots = extractContextSnapshots(eventLog);

  const composerDisabled =
    streamState.status === 'streaming_text' || streamState.status === 'awaiting_first';

  const isLiveStreaming =
    streamState.status === 'streaming_text' || streamState.status === 'tool_pending';

  const isEmpty = completedTurns.length === 0 && pendingUserMessage === null;

  return (
    <div className="flex flex-col h-full">
      {/* Connection banner */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-[hsl(var(--border))] text-sm">
        <span
          aria-hidden
          className={`inline-block h-2.5 w-2.5 rounded-full ${CONNECTION_DOT_COLOR[connectionState]}`}
        />
        <span className="text-gray-300">{CONNECTION_LABEL[connectionState]}</span>
      </div>

      {/* Unified scroll container */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4"
      >
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center h-full text-gray-500 text-sm gap-2 select-none">
            <div className="text-gray-600 text-xs uppercase tracking-wider font-mono">
              Agent Console
            </div>
            <p className="text-center text-gray-500">
              Send a message to start. Try{' '}
              <code className="text-sky-400/80 font-mono">report</code>,{' '}
              <code className="text-sky-400/80 font-mono">analyze</code>, or{' '}
              <code className="text-sky-400/80 font-mono">schema</code>.
            </p>
          </div>
        ) : (
          <>
            {completedTurns.map((turn) => (
              <div key={turn.id} className="py-2 border-b border-[hsl(var(--border))]/30 last:border-0">
                {/* User message bubble */}
                {turn.userMessage && (
                  <div className="flex justify-end mb-2">
                    <div className="max-w-[80%] rounded-xl rounded-tr-sm px-3 py-2 bg-sky-900/50 text-sky-100 text-sm font-mono whitespace-pre-wrap break-words border border-sky-800/40">
                      {turn.userMessage}
                    </div>
                  </div>
                )}

                {/* Context snapshots injected during this turn */}
                {turn.contextSnapshots.map((ctx, i) => (
                  <ContextSnapshotCard key={`${ctx.context_id}-${i}`} snapshot={ctx} />
                ))}

                {/* Frozen agent response */}
                <StreamingMessage
                  segments={turn.agentResponse.segments}
                  isStreaming={false}
                  streamId={turn.agentResponse.streamId}
                  onToolHighlight={handleToolHighlight}
                  highlightedCallId={highlightedCallId}
                />
              </div>
            ))}

            {/* In-progress turn */}
            {pendingUserMessage !== null && (
              <div className="py-2">
                {/* User message bubble */}
                <div className="flex justify-end mb-2">
                  <div className="max-w-[80%] rounded-xl rounded-tr-sm px-3 py-2 bg-sky-900/50 text-sky-100 text-sm font-mono whitespace-pre-wrap break-words border border-sky-800/40">
                    {pendingUserMessage}
                  </div>
                </div>

                {/* Context snapshots that have arrived so far */}
                {currentContextSnapshots.map((ctx, i) => (
                  <ContextSnapshotCard key={`${ctx.context_id}-${i}`} snapshot={ctx} />
                ))}

                {/* Thinking indicator before first token */}
                {streamState.segments.length === 0 && (
                  <div className="py-2 font-mono text-sm text-gray-500 animate-pulse">
                    ...
                  </div>
                )}

                {/* Live streaming response */}
                <StreamingMessage
                  segments={streamState.segments}
                  isStreaming={isLiveStreaming}
                  streamId={streamState.streamId}
                  onToolHighlight={handleToolHighlight}
                  highlightedCallId={highlightedCallId}
                />
              </div>
            )}
          </>
        )}
      </div>

      <MessageComposer onSend={handleSend} disabled={composerDisabled} />
    </div>
  );
}
