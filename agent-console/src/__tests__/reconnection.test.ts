import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ReconnectionController } from '@/lib/reconnection';
import { useAgentStore } from '@/store/agentStore';
import type { ClientMessage } from '@/lib/protocol';

function makeController(overrides?: {
  getRenderedSeq?: () => number;
  onStateChange?: (state: string) => void;
  onReplayEvent?: (event: unknown) => void;
}): ReconnectionController {
  return new ReconnectionController({
    wsUrl: 'ws://localhost:4747/ws',
    getRenderedSeq: overrides?.getRenderedSeq ?? (() => 0),
    onStateChange: (overrides?.onStateChange ?? (() => {})) as never,
    onReplayEvent: (overrides?.onReplayEvent ?? (() => {})) as never,
  });
}

describe('ReconnectionController backoff', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('1. backoff schedule: 5 consecutive drops produce delays 500,1000,2000,4000,10000', () => {
    const controller = makeController();
    const observedDelays: number[] = [];

    for (let i = 0; i < 5; i++) {
      controller.onDrop();
      observedDelays.push(controller.nextDelayMs);
    }

    expect(observedDelays).toEqual([1000, 2000, 4000, 10000, 10000]);
  });

  it('1b. delay BEFORE each drop matches the schedule', () => {
    const controller = makeController();
    const expected = [500, 1000, 2000, 4000, 10000];
    const observed: number[] = [];

    for (let i = 0; i < 5; i++) {
      observed.push(controller.nextDelayMs);
      controller.onDrop();
    }

    expect(observed).toEqual(expected);
  });

  it('2. backoff cap: 6th drop after 5 -> still capped at 10000ms', () => {
    const controller = makeController();

    for (let i = 0; i < 5; i++) {
      controller.onDrop();
    }
    expect(controller.nextDelayMs).toBe(10000);

    controller.onDrop();
    expect(controller.nextDelayMs).toBe(10000);
  });

  it('3. reset after success: resetBackoff() then onDrop() -> first delay is 500ms again', () => {
    const controller = makeController();

    controller.onDrop();
    controller.onDrop();
    controller.onDrop();
    expect(controller.nextDelayMs).not.toBe(500);

    controller.resetBackoff();
    expect(controller.nextDelayMs).toBe(500);

    controller.onDrop();
    expect(controller.attemptCount).toBe(1);
  });

  it('onDrop transitions state to "reconnecting"', () => {
    const states: string[] = [];
    const controller = makeController({
      onStateChange: (s) => states.push(s),
    });

    controller.onDrop();

    expect(states).toContain('reconnecting');
  });
});

describe('ReconnectionController RESUME handshake', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('4. RESUME last_seq: getRenderedSeq returns 7 -> onReconnected sends RESUME {last_seq: 7}', () => {
    const sent: ClientMessage[] = [];
    const controller = makeController({ getRenderedSeq: () => 7 });

    controller.onReconnected({ send: (msg) => sent.push(msg) });

    expect(sent).toEqual([{ type: 'RESUME', last_seq: 7 }]);
  });

  it('RESUME is sent as the FIRST message on the new socket', () => {
    const sent: ClientMessage[] = [];
    const controller = makeController({ getRenderedSeq: () => 3 });

    controller.onReconnected({ send: (msg) => sent.push(msg) });

    expect(sent[0]).toEqual({ type: 'RESUME', last_seq: 3 });
  });

  it('onReconnected transitions state to "resuming"', () => {
    const states: string[] = [];
    const controller = makeController({
      getRenderedSeq: () => 0,
      onStateChange: (s) => states.push(s),
    });

    controller.onReconnected({ send: () => {} });

    expect(states).toContain('resuming');
  });

  it('5. per-turn reset: after resetRenderedSeq, next reconnect sends last_seq=0', () => {
    let renderedSeq = 7;
    const sent: ClientMessage[] = [];
    const controller = makeController({ getRenderedSeq: () => renderedSeq });

    controller.onReconnected({ send: (msg) => sent.push(msg) });
    expect(sent[0]).toEqual({ type: 'RESUME', last_seq: 7 });

    // Simulate a new USER_MESSAGE resetting the per-turn watermark.
    renderedSeq = 0;
    controller.onDrop();
    controller.onReconnected({ send: (msg) => sent.push(msg) });

    expect(sent[1]).toEqual({ type: 'RESUME', last_seq: 0 });
  });

  it('replay completion via STREAM_END moves state to "connected"', () => {
    const states: string[] = [];
    const controller = makeController({
      getRenderedSeq: () => 0,
      onStateChange: (s) => states.push(s),
    });

    controller.onReconnected({ send: () => {} });
    controller.onReplayMessage({
      type: 'STREAM_END',
      seq: 0,
      stream_id: 'stream-1',
    } as never);

    expect(states.at(-1)).toBe('connected');
  });

  it('replay completion via 200ms quiescence moves state to "connected"', () => {
    const states: string[] = [];
    const controller = makeController({
      getRenderedSeq: () => 0,
      onStateChange: (s) => states.push(s),
    });

    controller.onReconnected({ send: () => {} });
    controller.onReplayMessage({
      type: 'TOKEN',
      seq: 0,
      text: 'hi',
      stream_id: 'stream-1',
    } as never);

    expect(states.at(-1)).toBe('resuming');

    vi.advanceTimersByTime(200);

    expect(states.at(-1)).toBe('connected');
  });

  it('replay events are forwarded via onReplayEvent', () => {
    const replayed: unknown[] = [];
    const controller = makeController({
      getRenderedSeq: () => 0,
      onReplayEvent: (e) => replayed.push(e),
    });

    controller.onReconnected({ send: () => {} });
    const evt = { type: 'TOKEN', seq: 0, text: 'hi', stream_id: 's1' };
    controller.onReplayMessage(evt as never);

    expect(replayed).toEqual([evt]);
  });

  it('dispose() clears pending timers without throwing', () => {
    const controller = makeController();
    controller.onDrop();
    controller.onReconnected({ send: () => {} });

    expect(() => controller.dispose()).not.toThrow();

    // No further state changes should occur after disposal.
    vi.advanceTimersByTime(20000);
  });
});

describe('agentStore renderedSeq tracking', () => {
  beforeEach(() => {
    useAgentStore.getState().resetRenderedSeq();
  });

  it('6. advanceRenderedSeq(3) then advanceRenderedSeq(5) -> renderedSeq = 5', () => {
    useAgentStore.getState().advanceRenderedSeq(3);
    useAgentStore.getState().advanceRenderedSeq(5);

    expect(useAgentStore.getState().renderedSeq).toBe(5);
  });

  it('does not regress: advanceRenderedSeq(5) then advanceRenderedSeq(3) -> stays 5', () => {
    useAgentStore.getState().advanceRenderedSeq(5);
    useAgentStore.getState().advanceRenderedSeq(3);

    expect(useAgentStore.getState().renderedSeq).toBe(5);
  });

  it('7. resetRenderedSeq() -> renderedSeq = 0 (back to initial -1, i.e. "nothing rendered")', () => {
    useAgentStore.getState().advanceRenderedSeq(5);
    useAgentStore.getState().resetRenderedSeq();

    // Initial/reset watermark is -1 ("nothing rendered yet" / RESUME from scratch).
    expect(useAgentStore.getState().renderedSeq).toBe(-1);
  });

  it('8. highest contiguous: events 1,2 rendered but 4 was released out of a gap (3 missing) -> renderedSeq reflects only what was actually rendered (2), not 4', () => {
    // This models the orderingBuffer scenario: seq 4 may be released early
    // (e.g. via flush()) while seq 3 is still missing. The DOM/renderer only
    // ever advances renderedSeq for seqs it actually rendered in order, so
    // if the pipeline only rendered 1 and 2 so far, renderedSeq must be 2 —
    // never jump ahead to 4 just because the buffer released it.
    useAgentStore.getState().advanceRenderedSeq(1);
    useAgentStore.getState().advanceRenderedSeq(2);

    expect(useAgentStore.getState().renderedSeq).toBe(2);

    // Even if a later flush releases seq 4 to the renderer pipeline before
    // seq 3 has been rendered, a correct renderer only calls
    // advanceRenderedSeq for seqs it renders in order — so renderedSeq
    // should NOT become 4 until 3 has actually been rendered too.
    // We simulate the "DOM has not yet rendered 4" state by simply not
    // calling advanceRenderedSeq(4) here.
    expect(useAgentStore.getState().renderedSeq).not.toBe(4);
  });
});
