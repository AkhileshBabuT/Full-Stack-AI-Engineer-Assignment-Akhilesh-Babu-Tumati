// Pure reducer implementing the per-message stream state machine.
//
// An agent response is modeled as an ordered list of Segments (text or
// tool). TOKEN appends to the open text segment, TOOL_CALL freezes the open
// text segment and opens a pending tool segment, TOOL_RESULT resolves a
// tool segment by call_id and opens a fresh text segment, STREAM_END closes
// the stream out.
//
// Invariant: closed text segments are NEVER mutated again (no-reflow
// guarantee) — TOKEN always appends to a *new* object only via the last,
// still-open text segment; once a segment is closed/replaced it is never
// touched again. Tool segments are immutable once created except for the
// status/result transition from pending -> done, applied as a fresh object.

export type TextSegment = {
  kind: 'text';
  id: string;
  text: string;
  seq: number;
  closed: boolean;
};

export type ToolSegment = {
  kind: 'tool';
  id: string;
  call_id: string;
  tool_name: string;
  args: Record<string, unknown>;
  status: 'pending' | 'done' | 'interrupted';
  result?: Record<string, unknown>;
  callSeq: number;
  resultSeq?: number;
};

export type Segment = TextSegment | ToolSegment;

export type StreamState = {
  status: 'idle' | 'awaiting_first' | 'streaming_text' | 'tool_pending' | 'done' | 'interrupted';
  segments: Segment[];
  pendingResults: Map<string, Record<string, unknown>>; // call_id -> result (result-before-call)
  streamId: string | null;
  pendingAcks: string[]; // call_ids that need TOOL_ACK sent
};

export type StreamAction =
  | { type: 'RESET' }
  | { type: 'START'; streamId: string }
  | { type: 'CLEAR_ACKS' }
  | { type: 'TOKEN'; text: string; seq: number; streamId: string }
  | {
      type: 'TOOL_CALL';
      call_id: string;
      tool_name: string;
      args: Record<string, unknown>;
      seq: number;
      streamId: string;
    }
  | {
      type: 'TOOL_RESULT';
      call_id: string;
      result: Record<string, unknown>;
      seq: number;
      streamId: string;
    }
  | { type: 'STREAM_END'; seq: number }
  | { type: 'INTERRUPT' };

export const initialStreamState: StreamState = {
  status: 'idle',
  segments: [],
  pendingResults: new Map(),
  streamId: null,
  pendingAcks: [],
};

function lastSegment(segments: Segment[]): Segment | undefined {
  return segments[segments.length - 1];
}

/** Close the last segment if it is an open text segment (no-op otherwise). */
function closeOpenTextSegment(segments: Segment[]): Segment[] {
  const last = lastSegment(segments);
  if (last && last.kind === 'text' && !last.closed) {
    const closed: TextSegment = { ...last, closed: true };
    return [...segments.slice(0, -1), closed];
  }
  return segments;
}

export function streamReducer(state: StreamState, action: StreamAction): StreamState {
  switch (action.type) {
    case 'RESET': {
      return initialStreamState;
    }

    case 'CLEAR_ACKS': {
      if (state.pendingAcks.length === 0) return state;
      return { ...state, pendingAcks: [] };
    }

    case 'START': {
      return {
        ...initialStreamState,
        status: 'awaiting_first',
        streamId: action.streamId,
      };
    }

    case 'TOKEN': {
      const last = lastSegment(state.segments);

      if (last && last.kind === 'text' && !last.closed) {
        // Append to the existing open text segment — never mutate it in
        // place, but the *previous* closed segments are untouched.
        const appended: TextSegment = { ...last, text: last.text + action.text };
        return {
          ...state,
          status: 'streaming_text',
          streamId: state.streamId ?? action.streamId,
          segments: [...state.segments.slice(0, -1), appended],
        };
      }

      // No open text segment (idle/awaiting_first, or last segment is a
      // tool segment) — open a brand-new one.
      const newSeg: TextSegment = {
        kind: 'text',
        id: `text-${action.seq}`,
        text: action.text,
        seq: action.seq,
        closed: false,
      };
      return {
        ...state,
        status: 'streaming_text',
        streamId: state.streamId ?? action.streamId,
        segments: [...state.segments, newSeg],
      };
    }

    case 'TOOL_CALL': {
      const closedSegments = closeOpenTextSegment(state.segments);

      // result-before-call: if a result for this call_id already arrived,
      // apply it immediately and mark the segment done.
      const existingResult = state.pendingResults.get(action.call_id);
      const newToolSeg: ToolSegment = existingResult
        ? {
            kind: 'tool',
            id: action.call_id,
            call_id: action.call_id,
            tool_name: action.tool_name,
            args: action.args,
            status: 'done',
            result: existingResult,
            callSeq: action.seq,
            resultSeq: undefined,
          }
        : {
            kind: 'tool',
            id: action.call_id,
            call_id: action.call_id,
            tool_name: action.tool_name,
            args: action.args,
            status: 'pending',
            callSeq: action.seq,
          };

      let pendingResults = state.pendingResults;
      if (existingResult) {
        pendingResults = new Map(state.pendingResults);
        pendingResults.delete(action.call_id);
      }

      return {
        ...state,
        status: existingResult ? state.status : 'tool_pending',
        streamId: state.streamId ?? action.streamId,
        segments: [...closedSegments, newToolSeg],
        pendingResults,
        pendingAcks: [...state.pendingAcks, action.call_id],
      };
    }

    case 'TOOL_RESULT': {
      const idx = state.segments.findIndex(
        (s) => s.kind === 'tool' && s.call_id === action.call_id && s.status === 'pending'
      );

      if (idx === -1) {
        // Result arrived before its matching call — hold it.
        const pendingResults = new Map(state.pendingResults);
        pendingResults.set(action.call_id, action.result);
        return {
          ...state,
          streamId: state.streamId ?? action.streamId,
          pendingResults,
        };
      }

      const target = state.segments[idx];
      if (target.kind !== 'tool') return state; // type-narrowing safety net

      const resolved: ToolSegment = {
        ...target,
        status: 'done',
        result: action.result,
        resultSeq: action.seq,
      };

      const newSegments = [...state.segments];
      newSegments[idx] = resolved;

      return {
        ...state,
        status: 'streaming_text',
        streamId: state.streamId ?? action.streamId,
        segments: newSegments,
      };
    }

    case 'STREAM_END': {
      const closedSegments = closeOpenTextSegment(state.segments);
      return {
        ...state,
        status: 'done',
        segments: closedSegments,
      };
    }

    case 'INTERRUPT': {
      // No-op if already terminal — guards against a double-fire from the
      // post-reconnect timeout and the stall watchdog racing each other.
      if (state.status === 'idle' || state.status === 'done' || state.status === 'interrupted') {
        return state;
      }
      const closedSegments = closeOpenTextSegment(state.segments).map((seg) =>
        seg.kind === 'tool' && seg.status === 'pending'
          ? ({ ...seg, status: 'interrupted' } as ToolSegment)
          : seg
      );
      return {
        ...state,
        status: 'interrupted',
        segments: closedSegments,
      };
    }

    default:
      return state;
  }
}
