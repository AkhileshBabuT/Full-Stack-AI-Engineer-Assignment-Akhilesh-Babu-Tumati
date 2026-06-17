import { describe, it, expect, beforeEach } from 'vitest';
import {
  streamReducer,
  initialStreamState,
  type StreamState,
  type Segment,
  type TextSegment,
  type ToolSegment,
} from '@/lib/streamMachine';

const STREAM_ID = 'stream-1';

function textOf(segments: Segment[]): string {
  return segments
    .filter((s): s is TextSegment => s.kind === 'text')
    .map((s) => s.text)
    .join('');
}

describe('streamReducer', () => {
  let state: StreamState;

  beforeEach(() => {
    state = initialStreamState;
  });

  it('1. plain stream: TOKEN(t1) -> TOKEN(t2) -> text is "t1t2"', () => {
    state = streamReducer(state, { type: 'START', streamId: STREAM_ID });
    state = streamReducer(state, { type: 'TOKEN', text: 't1', seq: 0, streamId: STREAM_ID });
    state = streamReducer(state, { type: 'TOKEN', text: 't2', seq: 1, streamId: STREAM_ID });

    expect(state.segments).toHaveLength(1);
    const seg = state.segments[0];
    expect(seg.kind).toBe('text');
    expect((seg as TextSegment).text).toBe('t1t2');
    expect((seg as TextSegment).closed).toBe(false);
    expect(state.status).toBe('streaming_text');
  });

  it('2. single tool call: TOKEN -> TOOL_CALL -> first text closed -> TOOL_RESULT -> TOKEN', () => {
    state = streamReducer(state, { type: 'START', streamId: STREAM_ID });
    state = streamReducer(state, {
      type: 'TOKEN',
      text: 'Based on ',
      seq: 0,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc1',
      tool_name: 'lookup_metric',
      args: { metric: 'revenue_yoy' },
      seq: 1,
      streamId: STREAM_ID,
    });

    expect(state.segments).toHaveLength(2);
    const firstText = state.segments[0] as TextSegment;
    expect(firstText.kind).toBe('text');
    expect(firstText.text).toBe('Based on ');
    expect(firstText.closed).toBe(true);

    const toolSeg = state.segments[1] as ToolSegment;
    expect(toolSeg.kind).toBe('tool');
    expect(toolSeg.status).toBe('pending');
    expect(state.status).toBe('tool_pending');

    state = streamReducer(state, {
      type: 'TOOL_RESULT',
      call_id: 'tc1',
      result: { value: '23.4%' },
      seq: 2,
      streamId: STREAM_ID,
    });

    expect((state.segments[1] as ToolSegment).status).toBe('done');
    expect((state.segments[1] as ToolSegment).result).toEqual({ value: '23.4%' });
    expect(state.status).toBe('streaming_text');

    state = streamReducer(state, {
      type: 'TOKEN',
      text: 'the result',
      seq: 3,
      streamId: STREAM_ID,
    });

    expect(state.segments).toHaveLength(3);
    expect(state.segments.map((s) => s.kind)).toEqual(['text', 'tool', 'text']);

    const firstTextAfter = state.segments[0] as TextSegment;
    expect(firstTextAfter.text).toBe('Based on ');
    expect(firstTextAfter.closed).toBe(true);

    const toolAfter = state.segments[1] as ToolSegment;
    expect(toolAfter.status).toBe('done');

    const lastText = state.segments[2] as TextSegment;
    expect(lastText.kind).toBe('text');
    expect(lastText.text).toBe('the result');
    expect(lastText.closed).toBe(false);
  });

  it('3. two sequential tool calls: TOOL_CALL(tc1) -> TOOL_CALL(tc2) -> TOOL_RESULT(tc1) -> TOOL_RESULT(tc2)', () => {
    state = streamReducer(state, { type: 'START', streamId: STREAM_ID });
    state = streamReducer(state, {
      type: 'TOKEN',
      text: 'Let me analyze ',
      seq: 0,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc1',
      tool_name: 'fetch_dataset',
      args: { dataset: 'user_growth' },
      seq: 1,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc2',
      tool_name: 'compute_correlation',
      args: { metrics: ['user_growth', 'revenue'] },
      seq: 2,
      streamId: STREAM_ID,
    });

    // Two tool segments, both still pending, no empty text segment shoved
    // between them.
    expect(state.segments.map((s) => s.kind)).toEqual(['text', 'tool', 'tool']);
    expect((state.segments[1] as ToolSegment).status).toBe('pending');
    expect((state.segments[2] as ToolSegment).status).toBe('pending');

    state = streamReducer(state, {
      type: 'TOOL_RESULT',
      call_id: 'tc1',
      result: { growth_rate: 0.12 },
      seq: 3,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, {
      type: 'TOOL_RESULT',
      call_id: 'tc2',
      result: { correlation: 0.87 },
      seq: 4,
      streamId: STREAM_ID,
    });

    expect((state.segments[1] as ToolSegment).status).toBe('done');
    expect((state.segments[1] as ToolSegment).result).toEqual({ growth_rate: 0.12 });
    expect((state.segments[2] as ToolSegment).status).toBe('done');
    expect((state.segments[2] as ToolSegment).result).toEqual({ correlation: 0.87 });

    state = streamReducer(state, {
      type: 'TOKEN',
      text: 'The Pearson correlation...',
      seq: 5,
      streamId: STREAM_ID,
    });

    expect(state.segments.map((s) => s.kind)).toEqual(['text', 'tool', 'tool', 'text']);
  });

  it('4. immediate tool call: TOOL_CALL before any TOKEN -> first segment is tool, not empty text', () => {
    state = streamReducer(state, { type: 'START', streamId: STREAM_ID });
    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc1',
      tool_name: 'search_knowledge_base',
      args: { query: 'deployment SLA requirements' },
      seq: 0,
      streamId: STREAM_ID,
    });

    expect(state.segments).toHaveLength(1);
    expect(state.segments[0].kind).toBe('tool');
    expect((state.segments[0] as ToolSegment).status).toBe('pending');
  });

  it('5. TOOL_RESULT before TOOL_CALL: result held, applied immediately when call arrives', () => {
    state = streamReducer(state, { type: 'START', streamId: STREAM_ID });

    state = streamReducer(state, {
      type: 'TOOL_RESULT',
      call_id: 'tc1',
      result: { value: 42 },
      seq: 0,
      streamId: STREAM_ID,
    });

    // Held — no segments created yet.
    expect(state.segments).toHaveLength(0);
    expect(state.pendingResults.get('tc1')).toEqual({ value: 42 });

    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc1',
      tool_name: 'lookup_metric',
      args: { metric: 'x' },
      seq: 1,
      streamId: STREAM_ID,
    });

    expect(state.segments).toHaveLength(1);
    const toolSeg = state.segments[0] as ToolSegment;
    expect(toolSeg.status).toBe('done');
    expect(toolSeg.result).toEqual({ value: 42 });
    // Consumed from pendingResults.
    expect(state.pendingResults.has('tc1')).toBe(false);
  });

  it('6. STREAM_END transitions to done state', () => {
    state = streamReducer(state, { type: 'START', streamId: STREAM_ID });
    state = streamReducer(state, { type: 'TOKEN', text: 'hi', seq: 0, streamId: STREAM_ID });
    state = streamReducer(state, { type: 'STREAM_END', seq: 1 });

    expect(state.status).toBe('done');
    expect((state.segments[0] as TextSegment).closed).toBe(true);
  });

  it('7. pendingAcks populated on TOOL_CALL: contains call_id', () => {
    state = streamReducer(state, { type: 'START', streamId: STREAM_ID });
    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc1',
      tool_name: 'lookup_metric',
      args: {},
      seq: 0,
      streamId: STREAM_ID,
    });

    expect(state.pendingAcks).toContain('tc1');

    state = streamReducer(state, { type: 'CLEAR_ACKS' });
    expect(state.pendingAcks).toEqual([]);
  });

  it('8. reconstructed text matches "Based on 23.4% year-over-year" for the report script', () => {
    // Mirrors agent-server/src/scripts.ts "report_summary" script's leading
    // text segment, tool call (lookup_metric -> 23.4%), and following text.
    state = streamReducer(state, { type: 'START', streamId: STREAM_ID });
    state = streamReducer(state, { type: 'TOKEN', text: 'Based on ', seq: 0, streamId: STREAM_ID });
    state = streamReducer(state, {
      type: 'TOKEN',
      text: 'the Q3 financial ',
      seq: 1,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, {
      type: 'TOKEN',
      text: 'report, the overall ',
      seq: 2,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, {
      type: 'TOKEN',
      text: 'performance shows ',
      seq: 3,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, {
      type: 'TOKEN',
      text: 'strong growth ',
      seq: 4,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, {
      type: 'TOKEN',
      text: 'across key metrics. ',
      seq: 5,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, { type: 'TOKEN', text: 'Revenue grew ', seq: 6, streamId: STREAM_ID });

    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc-revenue',
      tool_name: 'lookup_metric',
      args: { metric: 'revenue_yoy', quarter: 'Q3-2025' },
      seq: 7,
      streamId: STREAM_ID,
    });
    state = streamReducer(state, {
      type: 'TOOL_RESULT',
      call_id: 'tc-revenue',
      result: { value: '23.4%', period: 'YoY', raw_amount: 4250000, currency: 'USD' },
      seq: 8,
      streamId: STREAM_ID,
    });

    state = streamReducer(state, {
      type: 'TOKEN',
      text: '23.4% year-over-year, ',
      seq: 9,
      streamId: STREAM_ID,
    });

    const reconstructed = textOf(state.segments);
    expect(reconstructed).toContain('Based on ');
    expect(reconstructed).toContain('23.4% year-over-year');
    expect(reconstructed.startsWith('Based on ')).toBe(true);
    expect(reconstructed).toMatch(/Based on .*23\.4% year-over-year/);
  });
});

describe('streamReducer INTERRUPT', () => {
  it('9. INTERRUPT mid-text: status → interrupted, open text segment closed', () => {
    let state = streamReducer(initialStreamState, { type: 'START', streamId: 'sid' });
    state = streamReducer(state, { type: 'TOKEN', text: 'hello', seq: 0, streamId: 'sid' });

    state = streamReducer(state, { type: 'INTERRUPT' });

    expect(state.status).toBe('interrupted');
    const seg = state.segments[0] as TextSegment;
    expect(seg.kind).toBe('text');
    expect(seg.closed).toBe(true);
  });

  it('10. INTERRUPT with pending tool: tool segment status → interrupted', () => {
    let state = streamReducer(initialStreamState, { type: 'START', streamId: 'sid' });
    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc1',
      tool_name: 'lookup',
      args: {},
      seq: 0,
      streamId: 'sid',
    });

    expect((state.segments[0] as ToolSegment).status).toBe('pending');

    state = streamReducer(state, { type: 'INTERRUPT' });

    expect(state.status).toBe('interrupted');
    expect((state.segments[0] as ToolSegment).status).toBe('interrupted');
  });

  it('11. INTERRUPT with mixed segments: done tool unchanged, pending tool → interrupted, text closed', () => {
    let state = streamReducer(initialStreamState, { type: 'START', streamId: 'sid' });
    state = streamReducer(state, { type: 'TOKEN', text: 'start', seq: 0, streamId: 'sid' });
    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc1',
      tool_name: 'first',
      args: {},
      seq: 1,
      streamId: 'sid',
    });
    state = streamReducer(state, {
      type: 'TOOL_RESULT',
      call_id: 'tc1',
      result: { ok: true },
      seq: 2,
      streamId: 'sid',
    });
    state = streamReducer(state, {
      type: 'TOOL_CALL',
      call_id: 'tc2',
      tool_name: 'second',
      args: {},
      seq: 3,
      streamId: 'sid',
    });
    state = streamReducer(state, { type: 'TOKEN', text: ' more', seq: 4, streamId: 'sid' });

    state = streamReducer(state, { type: 'INTERRUPT' });

    expect(state.status).toBe('interrupted');

    const [textSeg, tool1, tool2, liveText] = state.segments;
    expect((textSeg as TextSegment).closed).toBe(true);
    expect((tool1 as ToolSegment).status).toBe('done');
    expect((tool2 as ToolSegment).status).toBe('interrupted');
    expect((liveText as TextSegment).closed).toBe(true);
  });

  it('12. INTERRUPT on idle state: no-op (guards against double-fire)', () => {
    const state = streamReducer(initialStreamState, { type: 'INTERRUPT' });
    expect(state.status).toBe('idle');
    expect(state.segments).toHaveLength(0);
  });

  it('13. INTERRUPT on already-interrupted state: no-op (guards against double-fire)', () => {
    // Simulate: stall watchdog and post-reconnect timer both fire
    const afterInterrupt = streamReducer(
      { ...initialStreamState, status: 'interrupted' },
      { type: 'INTERRUPT' }
    );
    expect(afterInterrupt.status).toBe('interrupted');
  });
});
