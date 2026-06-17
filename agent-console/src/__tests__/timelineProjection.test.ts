import { describe, it, expect } from 'vitest';
import { projectEvents, filterRows, type TimelineRow } from '@/lib/timelineProjection';
import type { ProcessedEvent } from '@/store/agentStore';

function token(text: string, seq: number, streamId: string, receivedAt: number): ProcessedEvent {
  return { type: 'TOKEN', text, seq, stream_id: streamId, receivedAt };
}

function toolCall(
  callId: string,
  toolName: string,
  args: Record<string, unknown>,
  seq: number,
  streamId: string,
  receivedAt: number
): ProcessedEvent {
  return { type: 'TOOL_CALL', call_id: callId, tool_name: toolName, args, seq, stream_id: streamId, receivedAt };
}

function toolResult(
  callId: string,
  result: Record<string, unknown>,
  seq: number,
  streamId: string,
  receivedAt: number
): ProcessedEvent {
  return { type: 'TOOL_RESULT', call_id: callId, result, seq, stream_id: streamId, receivedAt };
}

function ping(challenge: string, seq: number, receivedAt: number): ProcessedEvent {
  return { type: 'PING', challenge, seq, receivedAt };
}

function streamEnd(streamId: string, seq: number, receivedAt: number): ProcessedEvent {
  return { type: 'STREAM_END', stream_id: streamId, seq, receivedAt };
}

function errorEvent(code: string, message: string, seq: number, receivedAt: number): ProcessedEvent {
  return { type: 'ERROR', code, message, seq, receivedAt };
}

function contextSnapshot(contextId: string, seq: number, receivedAt: number): ProcessedEvent {
  return { type: 'CONTEXT_SNAPSHOT', context_id: contextId, data: {}, seq, receivedAt };
}

const ALL_TYPES = new Set([
  'TOKEN',
  'TOOL_CALL',
  'TOOL_RESULT',
  'CONTEXT_SNAPSHOT',
  'PING',
  'STREAM_END',
  'ERROR',
]);

describe('projectEvents', () => {
  it('1. empty events -> empty rows', () => {
    expect(projectEvents([])).toEqual([]);
  });

  it('2. single token -> one token_group row, count=1', () => {
    const rows = projectEvents([token('Hi', 0, 's1', 1000)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe('token_group');
    const group = rows[0] as Extract<TimelineRow, { kind: 'token_group' }>;
    expect(group.count).toBe(1);
    expect(group.text).toBe('Hi');
    expect(group.stream_id).toBe('s1');
    expect(group.isOpen).toBe(true);
  });

  it('3. run of 5 tokens same stream_id -> one token_group, count=5, text concatenated', () => {
    const events = [
      token('a', 0, 's1', 1000),
      token('b', 1, 's1', 1050),
      token('c', 2, 's1', 1100),
      token('d', 3, 's1', 1150),
      token('e', 4, 's1', 1200),
    ];
    const rows = projectEvents(events);
    expect(rows).toHaveLength(1);
    const group = rows[0] as Extract<TimelineRow, { kind: 'token_group' }>;
    expect(group.count).toBe(5);
    expect(group.text).toBe('abcde');
    expect(group.firstSeq).toBe(0);
    expect(group.lastSeq).toBe(4);
    expect(group.durationMs).toBe(200);
  });

  it('4. tokens split by tool_call -> two token_groups', () => {
    const events = [
      token('a', 0, 's1', 1000),
      token('b', 1, 's1', 1010),
      toolCall('c1', 'lookup_metric', { metric: 'revenue' }, 2, 's1', 1020),
      token('c', 3, 's1', 1030),
      token('d', 4, 's1', 1040),
    ];
    const rows = projectEvents(events);
    const groups = rows.filter((r) => r.kind === 'token_group');
    expect(groups).toHaveLength(2);
    const [first, second] = groups as Extract<TimelineRow, { kind: 'token_group' }>[];
    expect(first.text).toBe('ab');
    expect(first.isOpen).toBe(false);
    expect(second.text).toBe('cd');
    expect(second.isOpen).toBe(true);

    expect(rows).toHaveLength(3);
    expect(rows[1].kind).toBe('tool_call');
  });

  it('5. tool_call + tool_result -> two rows, both have same call_id', () => {
    const events = [
      toolCall('c1', 'lookup_metric', { metric: 'revenue' }, 0, 's1', 1000),
      toolResult('c1', { value: 42 }, 1, 's1', 1100),
    ];
    const rows = projectEvents(events);
    expect(rows).toHaveLength(2);
    expect(rows[0].kind).toBe('tool_call');
    expect(rows[1].kind).toBe('tool_result');
    const call = rows[0] as Extract<TimelineRow, { kind: 'tool_call' }>;
    const result = rows[1] as Extract<TimelineRow, { kind: 'tool_result' }>;
    expect(call.call_id).toBe('c1');
    expect(result.call_id).toBe('c1');
    expect(call.call_id).toBe(result.call_id);
  });

  it('6. ping -> ping row (muted)', () => {
    const rows = projectEvents([ping('xyz', 0, 1000)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe('ping');
    const row = rows[0] as Extract<TimelineRow, { kind: 'ping' }>;
    expect(row.challenge).toBe('xyz');
  });

  it('7. stream_end -> stream_end row; the token_group before it has isOpen=false', () => {
    const events = [
      token('a', 0, 's1', 1000),
      token('b', 1, 's1', 1010),
      streamEnd('s1', 2, 1020),
    ];
    const rows = projectEvents(events);
    expect(rows).toHaveLength(2);
    expect(rows[0].kind).toBe('token_group');
    const group = rows[0] as Extract<TimelineRow, { kind: 'token_group' }>;
    expect(group.isOpen).toBe(false);
    expect(rows[1].kind).toBe('stream_end');
    const end = rows[1] as Extract<TimelineRow, { kind: 'stream_end' }>;
    expect(end.stream_id).toBe('s1');
  });

  it('last group remains open when no STREAM_END has been seen', () => {
    const events = [token('a', 0, 's1', 1000), token('b', 1, 's1', 1010)];
    const rows = projectEvents(events);
    const group = rows[0] as Extract<TimelineRow, { kind: 'token_group' }>;
    expect(group.isOpen).toBe(true);
  });

  it('10. CONTEXT_SNAPSHOT closes the open group; tokens after it start a new group (timeline-F4)', () => {
    const events = [
      token('a', 0, 's1', 1000),
      token('b', 1, 's1', 1010),
      contextSnapshot('ctx_01', 2, 1020),
      token('c', 3, 's1', 1030),
      token('d', 4, 's1', 1040),
    ];
    const rows = projectEvents(events);
    const groups = rows.filter((r) => r.kind === 'token_group') as Extract<TimelineRow, { kind: 'token_group' }>[];
    expect(groups).toHaveLength(2);
    expect(groups[0].text).toBe('ab');
    expect(groups[0].isOpen).toBe(false);
    expect(groups[0].count).toBe(2);
    expect(groups[1].text).toBe('cd');
    expect(groups[1].isOpen).toBe(true);
  });

  it('11. PING closes the open group (timeline-F4)', () => {
    const events = [token('a', 0, 's1', 1000), ping('chal', 1, 1010), token('b', 2, 's1', 1020)];
    const rows = projectEvents(events);
    const groups = rows.filter((r) => r.kind === 'token_group') as Extract<TimelineRow, { kind: 'token_group' }>[];
    expect(groups).toHaveLength(2);
    expect(groups[0].text).toBe('a');
    expect(groups[0].isOpen).toBe(false);
    expect(groups[1].text).toBe('b');
  });

  it('12. ERROR closes the open group (timeline-F4)', () => {
    const events = [
      token('a', 0, 's1', 1000),
      errorEvent('E_TIMEOUT', 'timed out', 1, 1010),
      token('b', 2, 's1', 1020),
    ];
    const rows = projectEvents(events);
    const groups = rows.filter((r) => r.kind === 'token_group') as Extract<TimelineRow, { kind: 'token_group' }>[];
    expect(groups).toHaveLength(2);
    expect(groups[0].isOpen).toBe(false);
    expect(groups[1].text).toBe('b');
  });
});

describe('filterRows', () => {
  const events: ProcessedEvent[] = [
    token('hello ', 0, 's1', 1000),
    token('world', 1, 's1', 1010),
    toolCall('c1', 'lookup_metric', { metric: 'revenue_yoy' }, 2, 's1', 1020),
    toolResult('c1', { value: 42 }, 3, 's1', 1030),
    ping('chal', 4, 1040),
    streamEnd('s1', 5, 1050),
    errorEvent('E_TIMEOUT', 'request timed out', 6, 1060),
  ];
  const rows = projectEvents(events);

  it('8. filter by type: only TOOL_CALL filter set -> only tool_call rows', () => {
    const filtered = filterRows(rows, new Set(['TOOL_CALL']), '');
    expect(filtered).toHaveLength(1);
    expect(filtered[0].kind).toBe('tool_call');
  });

  it('9. text search: query "lookup_metric" -> only rows containing that string', () => {
    const filtered = filterRows(rows, ALL_TYPES, 'lookup_metric');
    expect(filtered).toHaveLength(1);
    expect(filtered[0].kind).toBe('tool_call');
    const call = filtered[0] as Extract<TimelineRow, { kind: 'tool_call' }>;
    expect(call.tool_name).toBe('lookup_metric');
  });

  it('returns all rows when query is empty and all types selected', () => {
    const filtered = filterRows(rows, ALL_TYPES, '');
    expect(filtered).toHaveLength(rows.length);
  });

  it('matches text search against token group concatenated text', () => {
    const filtered = filterRows(rows, ALL_TYPES, 'hello world');
    expect(filtered).toHaveLength(1);
    expect(filtered[0].kind).toBe('token_group');
  });

  it('matches error rows by message', () => {
    const filtered = filterRows(rows, ALL_TYPES, 'timed out');
    expect(filtered).toHaveLength(1);
    expect(filtered[0].kind).toBe('error');
  });
});
