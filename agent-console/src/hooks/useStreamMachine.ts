'use client';

import { useCallback, useReducer } from 'react';
import {
  initialStreamState,
  streamReducer,
  type StreamAction,
  type StreamState,
} from '@/lib/streamMachine';

export interface UseStreamMachineResult {
  state: StreamState;
  dispatch: React.Dispatch<StreamAction>;
  /** Drains state.pendingAcks, invoking sendToolAck for each call_id. */
  sendAcks: (sendToolAck: (call_id: string) => void) => void;
}

/**
 * Wraps useReducer(streamReducer, initialStreamState).
 *
 * sendAcks drains state.pendingAcks: it fires sendToolAck for every queued
 * call_id and then dispatches CLEAR_ACKS so each call_id is only ever
 * acked once. Call this from a useEffect keyed on state.pendingAcks.
 */
export function useStreamMachine(): UseStreamMachineResult {
  const [state, dispatch] = useReducer(streamReducer, initialStreamState);

  const sendAcks = useCallback(
    (sendToolAck: (call_id: string) => void) => {
      if (state.pendingAcks.length === 0) return;
      for (const call_id of state.pendingAcks) {
        sendToolAck(call_id);
      }
      dispatch({ type: 'CLEAR_ACKS' });
    },
    [state.pendingAcks]
  );

  return { state, dispatch, sendAcks };
}
