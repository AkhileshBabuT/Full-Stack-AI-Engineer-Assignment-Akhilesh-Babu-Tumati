/**
 * Singleton WebSocket client for the agent-console.
 *
 * The singleton is module-level — it survives React StrictMode double-mounts
 * and React Suspense unmount/remount cycles. Callers subscribe to SocketEvents
 * and call connect()/disconnect()/send() imperatively.
 */
import type { ClientMessage, ServerMessage } from '@/lib/protocol';

export type SocketEvent =
  | { type: 'open' }
  | { type: 'close'; code: number; reason: string }
  | { type: 'error'; message: string }
  | { type: 'message'; data: ServerMessage };

type SocketListener = (event: SocketEvent) => void;

// ---------------------------------------------------------------------------
// Module-level singleton state
// ---------------------------------------------------------------------------
let ws: WebSocket | null = null;
const listeners: Set<SocketListener> = new Set();

function emit(event: SocketEvent): void {
  listeners.forEach((fn) => {
    try {
      fn(event);
    } catch {
      // Prevent one bad listener from breaking all others.
    }
  });
}

function attachHandlers(socket: WebSocket): void {
  socket.onopen = () => {
    emit({ type: 'open' });
  };

  socket.onclose = (ev: CloseEvent) => {
    emit({ type: 'close', code: ev.code, reason: ev.reason });
  };

  socket.onerror = () => {
    emit({ type: 'error', message: 'WebSocket error' });
  };

  socket.onmessage = (ev: MessageEvent) => {
    const raw: unknown = ev.data;
    if (typeof raw !== 'string') {
      emit({ type: 'error', message: 'Received non-string WebSocket frame' });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      emit({ type: 'error', message: `JSON parse error: ${raw}` });
      return;
    }

    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      !('type' in parsed) ||
      typeof (parsed as Record<string, unknown>).type !== 'string'
    ) {
      emit({
        type: 'error',
        message: 'Message missing required "type" field',
      });
      return;
    }

    emit({ type: 'message', data: parsed as ServerMessage });
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Open a new WebSocket connection to the given URL. Idempotent if already open. */
export function connect(
  url: string = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:4747/ws'
): void {
  if (ws !== null && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  ws = new WebSocket(url);
  attachHandlers(ws);
}

/** Close the current WebSocket connection (if any). */
export function disconnect(): void {
  if (ws !== null) {
    ws.onopen = null;
    ws.onclose = null;
    ws.onerror = null;
    ws.onmessage = null;
    ws.close();
    ws = null;
  }
}

/** Send a client message. No-op if socket is not open. */
export function send(msg: ClientMessage): void {
  if (ws !== null && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

/**
 * Subscribe to socket events.
 * @returns An unsubscribe function that removes this listener.
 */
export function subscribe(listener: SocketListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
