import { describe, it, expect } from 'vitest';
import {
  connectionReducer,
  initialConnectionState,
  type ConnectionState,
} from '@/lib/connectionMachine';

describe('connectionMachine', () => {
  it('1. Initial state is "disconnected"', () => {
    expect(initialConnectionState).toBe('disconnected');
  });

  it('2. CONNECT from disconnected -> connecting', () => {
    const result = connectionReducer('disconnected', { type: 'CONNECT' });
    expect(result).toBe('connecting');
  });

  it('3. SOCKET_OPEN from connecting -> connected', () => {
    const result = connectionReducer('connecting', { type: 'SOCKET_OPEN' });
    expect(result).toBe('connected');
  });

  it('4. FIRST_TOKEN from connected -> streaming', () => {
    const result = connectionReducer('connected', { type: 'FIRST_TOKEN' });
    expect(result).toBe('streaming');
  });

  it('5. TOOL_CALL_RECEIVED from streaming -> tool_call_pending', () => {
    const result = connectionReducer('streaming', {
      type: 'TOOL_CALL_RECEIVED',
    });
    expect(result).toBe('tool_call_pending');
  });

  it('6. TOOL_RESULT_RECEIVED from tool_call_pending -> streaming', () => {
    const result = connectionReducer('tool_call_pending', {
      type: 'TOOL_RESULT_RECEIVED',
    });
    expect(result).toBe('streaming');
  });

  it('7. STREAM_END_RECEIVED from streaming -> connected', () => {
    const result = connectionReducer('streaming', {
      type: 'STREAM_END_RECEIVED',
    });
    expect(result).toBe('connected');
  });

  it('8. SOCKET_CLOSE from streaming -> reconnecting', () => {
    const result = connectionReducer('streaming', { type: 'SOCKET_CLOSE' });
    expect(result).toBe('reconnecting');
  });

  it('9. SOCKET_OPEN from reconnecting -> resuming', () => {
    const result = connectionReducer('reconnecting', { type: 'SOCKET_OPEN' });
    expect(result).toBe('resuming');
  });

  it('10. Illegal event ignored: FIRST_TOKEN from disconnected -> still disconnected', () => {
    const result = connectionReducer('disconnected', { type: 'FIRST_TOKEN' });
    expect(result).toBe('disconnected');
  });

  it('11. Multiple TOOL_CALL_RECEIVED in tool_call_pending -> stays tool_call_pending', () => {
    let state: ConnectionState = 'tool_call_pending';
    state = connectionReducer(state, { type: 'TOOL_CALL_RECEIVED' });
    state = connectionReducer(state, { type: 'TOOL_CALL_RECEIVED' });
    expect(state).toBe('tool_call_pending');
  });

  it('extra: SOCKET_ERROR from any state -> reconnecting', () => {
    expect(
      connectionReducer('connected', { type: 'SOCKET_ERROR' })
    ).toBe('reconnecting');
    expect(
      connectionReducer('tool_call_pending', { type: 'SOCKET_ERROR' })
    ).toBe('reconnecting');
  });

  it('extra: resuming + RESUME_SENT -> resuming; resuming + REPLAY_DONE -> connected', () => {
    expect(
      connectionReducer('resuming', { type: 'RESUME_SENT' })
    ).toBe('resuming');
    expect(
      connectionReducer('resuming', { type: 'REPLAY_DONE' })
    ).toBe('connected');
  });
});
