'use client';

import { useEffect, useRef, useState } from 'react';
import * as socket from '@/lib/socket';
import { createOrderingBuffer, type OrderingBuffer } from '@/lib/orderingBuffer';
import { handlePing } from '@/lib/heartbeat';
import { ReconnectionController } from '@/lib/reconnection';
import { useAgentStore } from '@/store/agentStore';
import type { ClientMessage, ServerMessage } from '@/lib/protocol';
import type { ConnectionAction, ConnectionState } from '@/lib/connectionMachine';

/** How long a connection must stay open before backoff resets to the start. */
const STABLE_CONNECTION_MS = 5000;

/**
 * If the ordering buffer is still holding a non-contiguous tail this long
 * after the last push, flush it anyway (US-12). Tokens arrive every
 * 30-80ms in normal operation, so 1s of silence means the rest of the run
 * (e.g. a STREAM_END lost to a chaos drop) is never coming.
 */
const ORDERING_BUFFER_IDLE_FLUSH_MS = 1000;

/**
 * React hook that wires the singleton socket + ordering buffer + heartbeat +
 * reconnection controller + connection state into the Zustand store.
 */
export function useAgentSocket(): {
  connectionState: ConnectionState;
  sendMessage: (content: string) => void;
  sendToolAck: (call_id: string) => void;
  reconnectAttempts: number;
  isReconnecting: boolean;
  nextDelayMs: number;
} {
  const connectedOnceRef = useRef(false);
  const bufferRef = useRef<OrderingBuffer | null>(null);
  const controllerRef = useRef<ReconnectionController | null>(null);
  // Tracks whether the socket has completed at least one successful open
  // before — distinguishes "first connect" opens from "reconnect" opens.
  const hasConnectedBeforeRef = useRef(false);
  const stableTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // call_ids already TOOL_ACK'd this turn — guards against double-acking
  // across the off-the-wire fast-path and the reducer-driven drain path,
  // and against chaos-duplicated TOOL_CALL frames.
  const ackedCallIdsRef = useRef<Set<string>>(new Set());

  const [reconnectAttempts, setReconnectAttempts] = useState(0);
  const [nextDelayMs, setNextDelayMs] = useState(0);

  if (bufferRef.current === null) {
    bufferRef.current = createOrderingBuffer();
  }

  const connectionState = useAgentStore((s) => s.connectionState);

  // Feeds a single server message through the ordering buffer and into the
  // store, flushing held messages on STREAM_END. Shared by the live message
  // path and the replay path during 'resuming'. Kept in a ref (rather than a
  // useCallback) so the ReconnectionController — created once and held in a
  // ref — can always call the latest version without becoming a changing
  // effect dependency.
  const processIncomingMessageRef = useRef<(data: ServerMessage) => void>(
    () => {}
  );

  function clearIdleFlushTimer(): void {
    if (idleFlushTimerRef.current !== null) {
      clearTimeout(idleFlushTimerRef.current);
      idleFlushTimerRef.current = null;
    }
  }

  // Arms (or re-arms) the idle-timeout flush: if the buffer is still holding
  // a non-contiguous tail this long after the last push, release it anyway
  // rather than stranding it (e.g. a STREAM_END lost to a chaos drop).
  function armIdleFlushTimer(): void {
    clearIdleFlushTimer();
    idleFlushTimerRef.current = setTimeout(() => {
      idleFlushTimerRef.current = null;
      const buffer = bufferRef.current;
      if (!buffer) return;
      for (const msg of buffer.flush()) {
        handleReleased(msg);
      }
    }, ORDERING_BUFFER_IDLE_FLUSH_MS);
  }

  function dispatchConnection(action: ConnectionAction): void {
    useAgentStore.getState().dispatchConnection(action);
  }

  function handleReleased(msg: ServerMessage): void {
    // NOTE: PING is deliberately *not* answered here. A PONG must be sent the
    // instant a PING arrives off the wire (see the 'message' fast-path below) —
    // never gated on the per-turn ordering buffer, or a seq gap from a chaos
    // drop/reorder would strand the PING in `held` and starve the heartbeat
    // into CONNECTION_TERMINATED. The PING still flows through the buffer here
    // so its seq is recorded/deduped/ordered for the timeline + RESUME history.
    useAgentStore.getState().appendEvent({
      ...msg,
      receivedAt: Date.now(),
    });

    if (msg.type === 'CONTEXT_SNAPSHOT') {
      useAgentStore.getState().addContextSnapshot(msg);
    }

    // Drive the named connection state machine off released, in-order
    // events so 'streaming'/'tool_call_pending' actually fire (rather than
    // being dead states only reachable in unit tests).
    switch (msg.type) {
      case 'TOKEN':
        dispatchConnection({ type: 'FIRST_TOKEN' });
        break;
      case 'TOOL_CALL':
        dispatchConnection({ type: 'TOOL_CALL_RECEIVED' });
        break;
      case 'TOOL_RESULT':
        dispatchConnection({ type: 'TOOL_RESULT_RECEIVED' });
        break;
      case 'STREAM_END':
        dispatchConnection({ type: 'STREAM_END_RECEIVED' });
        break;
      default:
        break;
    }

  }

  processIncomingMessageRef.current = function processIncomingMessage(
    data: ServerMessage
  ): void {
    const buffer = bufferRef.current;
    if (!buffer) return;

    const released = buffer.push(data);
    let streamEnded = false;
    for (const msg of released) {
      handleReleased(msg);

      if (msg.type === 'STREAM_END') {
        streamEnded = true;
        const flushed = buffer.flush();
        for (const flushedMsg of flushed) {
          handleReleased(flushedMsg);
        }
      }
    }

    // STREAM_END just drained the buffer — nothing left to idle-flush.
    // Otherwise, re-arm: if this push left a non-contiguous tail held, an
    // idle period means the rest of the stream (e.g. a dropped STREAM_END)
    // isn't coming, so flush what's held rather than stranding it (US-12).
    if (streamEnded) {
      clearIdleFlushTimer();
    } else {
      armIdleFlushTimer();
    }
  };

  if (controllerRef.current === null) {
    controllerRef.current = new ReconnectionController({
      wsUrl: process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4747/ws',
      getRenderedSeq: () => useAgentStore.getState().renderedSeq,
      onStateChange: (state) => {
        useAgentStore.getState().setConnectionState(state);
      },
      onReplayEvent: (event) => {
        processIncomingMessageRef.current(event);
      },
      onReconnectAttempt: () => {
        socket.connect();
      },
    });
  }

  function armStableTimer(): void {
    if (stableTimerRef.current !== null) {
      clearTimeout(stableTimerRef.current);
    }
    stableTimerRef.current = setTimeout(() => {
      stableTimerRef.current = null;
      controllerRef.current?.resetBackoff();
      setReconnectAttempts(0);
    }, STABLE_CONNECTION_MS);
  }

  function clearStableTimer(): void {
    if (stableTimerRef.current !== null) {
      clearTimeout(stableTimerRef.current);
      stableTimerRef.current = null;
    }
  }

  // Sends a TOOL_ACK exactly once per call_id, immediately and off the wire
  // (not gated on the ordering buffer), so the 2s ack window is met even when
  // the TOOL_CALL frame is held behind a seq gap or duplicated under chaos.
  function ackToolCall(call_id: string): void {
    if (ackedCallIdsRef.current.has(call_id)) return;
    ackedCallIdsRef.current.add(call_id);
    socket.send({ type: 'TOOL_ACK', call_id });
  }

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;

    // Guard against double-invoke under React StrictMode: connect() is
    // idempotent in the singleton socket module, but we still only want to
    // issue the call once per hook lifetime.
    if (!connectedOnceRef.current) {
      connectedOnceRef.current = true;
      dispatchConnection({ type: 'CONNECT' });
      socket.connect();
    }

    const unsubscribe = socket.subscribe((event) => {
      switch (event.type) {
        case 'open': {
          const wasReconnecting =
            useAgentStore.getState().connectionState === 'reconnecting';

          if (wasReconnecting && hasConnectedBeforeRef.current) {
            controller.onReconnected({ send: socket.send });
          } else {
            hasConnectedBeforeRef.current = true;
            dispatchConnection({ type: 'SOCKET_OPEN' });
          }

          armStableTimer();
          break;
        }

        case 'message': {
          const data = event.data;
          // Fast-path order-independent protocol control, decoupled from the
          // per-turn ordering buffer. A held PING starves the heartbeat
          // (-> CONNECTION_TERMINATED) and a held TOOL_CALL blows the 2s ack
          // window, so answer both the instant they arrive off the wire —
          // regardless of seq gaps or connection state (incl. during resume).
          if (data.type === 'PING') {
            handlePing(data, (clientMsg: ClientMessage) => socket.send(clientMsg));
          } else if (data.type === 'TOOL_CALL') {
            ackToolCall(data.call_id);
          }

          const state = useAgentStore.getState().connectionState;
          if (state === 'resuming') {
            controller.onReplayMessage(data);
          } else {
            processIncomingMessageRef.current(data);
          }
          break;
        }

        case 'close':
        case 'error': {
          clearStableTimer();
          controller.onDrop();
          setReconnectAttempts(controller.attemptCount);
          setNextDelayMs(controller.currentRetryDelayMs);
          break;
        }

        default:
          break;
      }
    });

    return () => {
      // Singleton socket survives unmount; only remove this listener.
      unsubscribe();
      clearStableTimer();
      clearIdleFlushTimer();
    };
  }, []);

  // Keep the UI-facing attempt/delay counters in sync whenever we enter
  // 'reconnecting'. The controller itself owns the actual reconnect timer
  // (via onReconnectAttempt -> socket.connect()) and the RESUME handshake.
  useEffect(() => {
    if (connectionState !== 'reconnecting') {
      return;
    }
    const controller = controllerRef.current;
    if (!controller) return;

    setReconnectAttempts(controller.attemptCount);
    setNextDelayMs(controller.currentRetryDelayMs);
  }, [connectionState]);

  const sendMessage = (content: string): void => {
    bufferRef.current?.reset();
    clearIdleFlushTimer();
    ackedCallIdsRef.current.clear();
    useAgentStore.getState().clearEventLog();
    useAgentStore.getState().resetRenderedSeq();
    controllerRef.current?.resetBackoff();
    setReconnectAttempts(0);
    socket.send({ type: 'USER_MESSAGE', content });
  };

  const sendToolAck = (call_id: string): void => {
    ackToolCall(call_id);
  };

  return {
    connectionState,
    sendMessage,
    sendToolAck,
    reconnectAttempts,
    isReconnecting: connectionState === 'reconnecting',
    nextDelayMs,
  };
}
