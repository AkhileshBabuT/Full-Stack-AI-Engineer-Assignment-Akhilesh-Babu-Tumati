import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { SocketEvent } from '@/lib/socket';
import type { ClientMessage } from '@/lib/protocol';

// Mock the singleton socket module so we can drive its events directly,
// without a real WebSocket. The hook only ever talks to socket.* by name.
let listener: ((event: SocketEvent) => void) | null = null;
const sent: ClientMessage[] = [];

vi.mock('@/lib/socket', () => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
  send: vi.fn((msg: ClientMessage) => {
    sent.push(msg);
  }),
  subscribe: vi.fn((fn: (event: SocketEvent) => void) => {
    listener = fn;
    return () => {
      listener = null;
    };
  }),
}));

import { useAgentSocket } from '@/hooks/useAgentSocket';
import { useAgentStore } from '@/store/agentStore';

function emit(event: SocketEvent): void {
  act(() => {
    listener?.(event);
  });
}

describe('useAgentSocket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    useAgentStore.getState().setConnectionState('disconnected');
    useAgentStore.getState().clearEventLog();
    useAgentStore.getState().resetRenderedSeq();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('drives connectionState through connected -> streaming -> tool_call_pending -> streaming -> connected (foundation-F3)', () => {
    renderHook(() => useAgentSocket());

    emit({ type: 'open' });
    expect(useAgentStore.getState().connectionState).toBe('connected');

    emit({
      type: 'message',
      data: { type: 'TOKEN', seq: 0, text: 'hi', stream_id: 's1' },
    });
    expect(useAgentStore.getState().connectionState).toBe('streaming');

    emit({
      type: 'message',
      data: {
        type: 'TOOL_CALL',
        seq: 1,
        call_id: 'c1',
        tool_name: 'lookup',
        args: {},
        stream_id: 's1',
      },
    });
    expect(useAgentStore.getState().connectionState).toBe('tool_call_pending');

    emit({
      type: 'message',
      data: {
        type: 'TOOL_RESULT',
        seq: 2,
        call_id: 'c1',
        result: {},
        stream_id: 's1',
      },
    });
    expect(useAgentStore.getState().connectionState).toBe('streaming');

    emit({
      type: 'message',
      data: { type: 'STREAM_END', seq: 3, stream_id: 's1' },
    });
    expect(useAgentStore.getState().connectionState).toBe('connected');
  });

  it('flushes a stranded held tail after idle timeout even without STREAM_END (foundation-F2 / US-12)', () => {
    renderHook(() => useAgentSocket());

    emit({ type: 'open' });

    // seq=0 releases immediately; seq=2 arrives with a gap at seq=1 and is
    // held. No STREAM_END ever arrives (e.g. lost to a chaos drop).
    emit({
      type: 'message',
      data: { type: 'TOKEN', seq: 0, text: 'a', stream_id: 's1' },
    });
    emit({
      type: 'message',
      data: { type: 'TOKEN', seq: 2, text: 'c', stream_id: 's1' },
    });

    const seqsBefore = useAgentStore
      .getState()
      .eventLog.map((e) => e.seq);
    expect(seqsBefore).toEqual([0]);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    const seqsAfter = useAgentStore.getState().eventLog.map((e) => e.seq);
    expect(seqsAfter).toEqual([0, 2]);
  });

  it('does not idle-flush once STREAM_END already drained the buffer', () => {
    renderHook(() => useAgentSocket());

    emit({ type: 'open' });
    emit({
      type: 'message',
      data: { type: 'TOKEN', seq: 0, text: 'a', stream_id: 's1' },
    });
    emit({
      type: 'message',
      data: { type: 'STREAM_END', seq: 1, stream_id: 's1' },
    });

    const seqsBefore = useAgentStore
      .getState()
      .eventLog.map((e) => e.seq);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(useAgentStore.getState().eventLog.map((e) => e.seq)).toEqual(
      seqsBefore
    );
  });
});
