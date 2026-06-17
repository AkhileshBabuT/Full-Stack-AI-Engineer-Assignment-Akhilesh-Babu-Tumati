// Pure reducer-based connection state machine for the agent console.

import type { ConnectionState } from '@/lib/protocol';

export type { ConnectionState };

export type ConnectionAction =
  | { type: 'CONNECT' }
  | { type: 'SOCKET_OPEN' }
  | { type: 'SOCKET_CLOSE' }
  | { type: 'SOCKET_ERROR' }
  | { type: 'USER_MESSAGE_SENT' }
  | { type: 'FIRST_TOKEN' }
  | { type: 'TOOL_CALL_RECEIVED' }
  | { type: 'TOOL_RESULT_RECEIVED' }
  | { type: 'STREAM_END_RECEIVED' }
  | { type: 'STREAM_INTERRUPTED' }
  | { type: 'RESUME_SENT' }
  | { type: 'REPLAY_DONE' };

export const initialConnectionState: ConnectionState = 'disconnected';

export function connectionReducer(
  state: ConnectionState,
  action: ConnectionAction
): ConnectionState {
  // SOCKET_CLOSE / SOCKET_ERROR can happen from any state and always moves
  // to 'reconnecting'.
  if (action.type === 'SOCKET_CLOSE' || action.type === 'SOCKET_ERROR') {
    return 'reconnecting';
  }

  switch (state) {
    case 'disconnected':
      if (action.type === 'CONNECT') return 'connecting';
      return state;

    case 'connecting':
      if (action.type === 'SOCKET_OPEN') return 'connected';
      return state;

    case 'connected':
      if (action.type === 'USER_MESSAGE_SENT') return 'connected';
      if (action.type === 'FIRST_TOKEN') return 'streaming';
      return state;

    case 'streaming':
      if (action.type === 'TOOL_CALL_RECEIVED') return 'tool_call_pending';
      if (action.type === 'STREAM_END_RECEIVED') return 'connected';
      if (action.type === 'STREAM_INTERRUPTED') return 'connected';
      return state;

    case 'tool_call_pending':
      if (action.type === 'TOOL_RESULT_RECEIVED') return 'streaming';
      if (action.type === 'STREAM_INTERRUPTED') return 'connected';
      // Multiple TOOL_CALL_RECEIVED (or other) events while pending: stay put.
      return state;

    case 'reconnecting':
      if (action.type === 'SOCKET_OPEN') return 'resuming';
      return state;

    case 'resuming':
      if (action.type === 'RESUME_SENT') return 'resuming';
      if (action.type === 'REPLAY_DONE') return 'connected';
      return state;

    default:
      return state;
  }
}
