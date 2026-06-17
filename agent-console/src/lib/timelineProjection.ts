// Pure projection of the raw event log into timeline rows.
//
// TOKEN events for the same stream_id are collapsed into a single
// `token_group` row while they are consecutive (no intervening non-TOKEN
// event for that stream). All other event types map 1:1 to a row.

import type { ProcessedEvent } from '@/store/agentStore';

export interface TokenGroupRow {
  kind: 'token_group';
  id: string; // stream_id + start_seq
  stream_id: string;
  count: number;
  durationMs: number; // last.receivedAt - first.receivedAt
  text: string; // concatenated tokens
  firstSeq: number;
  lastSeq: number;
  isOpen: boolean; // true while more tokens may arrive
}

export interface ToolCallRow {
  kind: 'tool_call';
  id: string;
  call_id: string;
  tool_name: string;
  args: object;
  seq: number;
  receivedAt: number;
}

export interface ToolResultRow {
  kind: 'tool_result';
  id: string;
  call_id: string;
  result: object;
  seq: number;
  receivedAt: number;
}

export interface ContextSnapshotRow {
  kind: 'context_snapshot';
  id: string;
  context_id: string;
  seq: number;
  receivedAt: number;
}

export interface PingRow {
  kind: 'ping';
  id: string;
  challenge: string;
  seq: number;
  receivedAt: number;
}

export interface StreamEndRow {
  kind: 'stream_end';
  id: string;
  stream_id: string;
  seq: number;
  receivedAt: number;
}

export interface ErrorRow {
  kind: 'error';
  id: string;
  code: string;
  message: string;
  seq: number;
  receivedAt: number;
}

export type TimelineRow =
  | TokenGroupRow
  | ToolCallRow
  | ToolResultRow
  | ContextSnapshotRow
  | PingRow
  | StreamEndRow
  | ErrorRow;

/**
 * Maps a TimelineRow kind to the protocol event type used for filtering
 * (token_group -> TOKEN, etc).
 */
export const ROW_KIND_TO_EVENT_TYPE: Record<TimelineRow['kind'], string> = {
  token_group: 'TOKEN',
  tool_call: 'TOOL_CALL',
  tool_result: 'TOOL_RESULT',
  context_snapshot: 'CONTEXT_SNAPSHOT',
  ping: 'PING',
  stream_end: 'STREAM_END',
  error: 'ERROR',
};

function makeGroupId(streamId: string, startSeq: number): string {
  return `${streamId}:${startSeq}`;
}

/**
 * Converts the raw, append-only event log into a list of timeline rows,
 * grouping consecutive TOKEN events that share a stream_id into a single
 * `token_group` row. A non-TOKEN event (of any kind) breaks the current
 * open group for that stream_id. The most recently created group for a
 * stream_id remains `isOpen: true` until a STREAM_END for that stream_id
 * is observed.
 */
export function projectEvents(events: ProcessedEvent[]): TimelineRow[] {
  const rows: TimelineRow[] = [];

  // Track the currently-open token group per stream_id: its index in
  // `rows` (so we can mutate it in place as more tokens arrive) and the
  // receivedAt of the first token in the group (to compute durationMs).
  const openGroupIndexByStream = new Map<string, number>();
  const groupFirstReceivedAt = new Map<number, number>();

  for (const event of events) {
    if (event.type === 'TOKEN') {
      const openIdx = openGroupIndexByStream.get(event.stream_id);
      if (openIdx !== undefined) {
        const group = rows[openIdx] as TokenGroupRow;
        group.count += 1;
        group.text += event.text;
        group.lastSeq = event.seq;
        const firstReceivedAt = groupFirstReceivedAt.get(openIdx) ?? event.receivedAt;
        group.durationMs = event.receivedAt - firstReceivedAt;
        continue;
      }

      const group: TokenGroupRow = {
        kind: 'token_group',
        id: makeGroupId(event.stream_id, event.seq),
        stream_id: event.stream_id,
        count: 1,
        durationMs: 0,
        text: event.text,
        firstSeq: event.seq,
        lastSeq: event.seq,
        isOpen: true,
      };
      rows.push(group);
      const newIdx = rows.length - 1;
      openGroupIndexByStream.set(event.stream_id, newIdx);
      groupFirstReceivedAt.set(newIdx, event.receivedAt);
      continue;
    }

    // Any non-TOKEN event breaks an in-progress group for its stream_id
    // (if the event carries one) — and for STREAM_END specifically, marks
    // that stream's group closed.
    if (event.type === 'STREAM_END') {
      const openIdx = openGroupIndexByStream.get(event.stream_id);
      if (openIdx !== undefined) {
        (rows[openIdx] as TokenGroupRow).isOpen = false;
        openGroupIndexByStream.delete(event.stream_id);
      }
      rows.push({
        kind: 'stream_end',
        id: `stream_end:${event.seq}`,
        stream_id: event.stream_id,
        seq: event.seq,
        receivedAt: event.receivedAt,
      });
      continue;
    }

    if ('stream_id' in event) {
      // TOOL_CALL / TOOL_RESULT carry a stream_id; close that stream's
      // open group (it no longer accepts more tokens contiguously).
      const openIdx = openGroupIndexByStream.get(event.stream_id);
      if (openIdx !== undefined) {
        (rows[openIdx] as TokenGroupRow).isOpen = false;
        openGroupIndexByStream.delete(event.stream_id);
      }
    } else {
      // CONTEXT_SNAPSHOT / PING / ERROR carry no stream_id but still
      // interrupt token streaming (PRD-2: "A TOOL_CALL, CONTEXT_SNAPSHOT,
      // etc. closes the current group") — close every open group so
      // tokens after this event don't silently merge into a prior group.
      for (const [, idx] of openGroupIndexByStream) {
        (rows[idx] as TokenGroupRow).isOpen = false;
      }
      openGroupIndexByStream.clear();
    }

    switch (event.type) {
      case 'TOOL_CALL':
        rows.push({
          kind: 'tool_call',
          id: `tool_call:${event.call_id}:${event.seq}`,
          call_id: event.call_id,
          tool_name: event.tool_name,
          args: event.args,
          seq: event.seq,
          receivedAt: event.receivedAt,
        });
        break;
      case 'TOOL_RESULT':
        rows.push({
          kind: 'tool_result',
          id: `tool_result:${event.call_id}:${event.seq}`,
          call_id: event.call_id,
          result: event.result,
          seq: event.seq,
          receivedAt: event.receivedAt,
        });
        break;
      case 'CONTEXT_SNAPSHOT':
        rows.push({
          kind: 'context_snapshot',
          id: `context_snapshot:${event.seq}`,
          context_id: event.context_id,
          seq: event.seq,
          receivedAt: event.receivedAt,
        });
        break;
      case 'PING':
        rows.push({
          kind: 'ping',
          id: `ping:${event.seq}`,
          challenge: event.challenge,
          seq: event.seq,
          receivedAt: event.receivedAt,
        });
        break;
      case 'ERROR':
        rows.push({
          kind: 'error',
          id: `error:${event.seq}`,
          code: event.code,
          message: event.message,
          seq: event.seq,
          receivedAt: event.receivedAt,
        });
        break;
      default:
        break;
    }
  }

  return rows;
}

/**
 * Filters timeline rows by a set of selected event "types" (using the
 * protocol-level type strings, e.g. "TOKEN", "TOOL_CALL") and an optional
 * free-text search query matched against the row's relevant text fields.
 */
export function filterRows(rows: TimelineRow[], types: Set<string>, query: string): TimelineRow[] {
  const trimmedQuery = query.trim().toLowerCase();

  return rows.filter((row) => {
    const eventType = ROW_KIND_TO_EVENT_TYPE[row.kind];
    if (!types.has(eventType)) return false;
    if (!trimmedQuery) return true;
    return rowMatchesQuery(row, trimmedQuery);
  });
}

function rowMatchesQuery(row: TimelineRow, query: string): boolean {
  switch (row.kind) {
    case 'token_group':
      return row.stream_id.toLowerCase().includes(query) || row.text.toLowerCase().includes(query);
    case 'tool_call':
      return (
        row.call_id.toLowerCase().includes(query) ||
        row.tool_name.toLowerCase().includes(query) ||
        JSON.stringify(row.args).toLowerCase().includes(query)
      );
    case 'tool_result':
      return (
        row.call_id.toLowerCase().includes(query) ||
        JSON.stringify(row.result).toLowerCase().includes(query)
      );
    case 'context_snapshot':
      return row.context_id.toLowerCase().includes(query);
    case 'ping':
      return row.challenge.toLowerCase().includes(query);
    case 'stream_end':
      return row.stream_id.toLowerCase().includes(query);
    case 'error':
      return row.code.toLowerCase().includes(query) || row.message.toLowerCase().includes(query);
    default:
      return false;
  }
}
