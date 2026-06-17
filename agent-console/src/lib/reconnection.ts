import type { ClientMessage, ServerMessage } from '@/lib/protocol';
import type { ConnectionState } from '@/lib/connectionMachine';

/** Exponential backoff schedule, capped at the last entry. */
const BACKOFF_SCHEDULE_MS = [500, 1000, 2000, 4000, 10000] as const;

/** No new replayed events for this long => treat replay as complete. */
const REPLAY_QUIESCENCE_MS = 200;

export interface ReconnectionConfig {
  wsUrl: string;
  /** Highest seq actually committed to the DOM (the RESUME watermark). */
  getRenderedSeq: () => number;
  onStateChange: (state: ConnectionState) => void;
  /** Feed a replayed server event back into the normal processing pipeline. */
  onReplayEvent: (event: ServerMessage) => void;
  /**
   * Invoked when a scheduled reconnect attempt is due (after the backoff
   * delay elapses). Optional — if omitted, the controller still tracks
   * attempt count / delay / state, but callers must drive the actual
   * `socket.connect()` call themselves (e.g. by observing state changes).
   */
  onReconnectAttempt?: () => void;
}

export interface MinimalSocket {
  send: (msg: ClientMessage) => void;
}

/**
 * Owns reconnect backoff scheduling and the RESUME handshake.
 *
 * Lifecycle:
 *  - onDrop(): socket died (close/error). Move to 'reconnecting', schedule a
 *    reconnect attempt after the current backoff delay.
 *  - onReconnected(socket): the new socket is open. Move to 'resuming', send
 *    RESUME{last_seq} as the FIRST message, then wait for the replay to go
 *    quiet (or STREAM_END) before moving to 'connected'.
 *  - resetBackoff(): called after a connection has been stable for a while;
 *    restarts the backoff schedule from the beginning.
 *  - dispose(): clears all pending timers (reconnect schedule + replay
 *    quiescence watchdog).
 */
export class ReconnectionController {
  private readonly config: ReconnectionConfig;
  private _attemptCount = 0;
  private _currentDelay = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private replayQuietTimer: ReturnType<typeof setTimeout> | null = null;
  private replayInFlight = false;

  constructor(config: ReconnectionConfig) {
    this.config = config;
  }

  /** Number of consecutive drop->reconnect attempts since the last reset. */
  get attemptCount(): number {
    return this._attemptCount;
  }

  /** Delay (ms) that will be used for the NEXT scheduled reconnect attempt. */
  get nextDelayMs(): number {
    return delayForAttempt(this._attemptCount);
  }

  /** Actual delay (ms) used for the CURRENT pending reconnect timer. */
  get currentRetryDelayMs(): number {
    return this._currentDelay;
  }

  /**
   * Socket dropped (close/error). Transition to 'reconnecting' and schedule
   * the next reconnect attempt. Does NOT itself reconnect — callers own the
   * actual socket lifecycle; this only tracks backoff timing and state.
   */
  onDrop(): void {
    this.clearReplayWatchdog();
    this.replayInFlight = false;

    this._attemptCount += 1;
    this.config.onStateChange('reconnecting');

    const delay = delayForAttempt(this._attemptCount - 1);
    this._currentDelay = delay;

    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.config.onReconnectAttempt?.();
    }, delay);
  }

  /**
   * The socket has reconnected (an 'open' event fired on what was a
   * reconnect, not a first connect). Sends RESUME as the first message on
   * the new socket and waits for replay to finish.
   */
  onReconnected(socket: MinimalSocket): void {
    this.clearReconnectTimer();

    this.config.onStateChange('resuming');

    const last_seq = this.config.getRenderedSeq();
    socket.send({ type: 'RESUME', last_seq });

    this.replayInFlight = true;
    this.armReplayWatchdog();
  }

  /**
   * Called by the hook for every replayed event received while resuming.
   * Feeds the event to the pipeline and resets the quiescence watchdog.
   * If the event is STREAM_END, replay is considered immediately complete.
   */
  onReplayMessage(event: ServerMessage): void {
    this.config.onReplayEvent(event);

    if (!this.replayInFlight) {
      return;
    }

    if (event.type === 'STREAM_END') {
      this.completeReplay();
      return;
    }

    this.armReplayWatchdog();
  }

  /** Reset backoff to the start of the schedule (after a stable connection). */
  resetBackoff(): void {
    this._attemptCount = 0;
  }

  /** Clear all pending timers. Call on unmount. */
  dispose(): void {
    this.clearReconnectTimer();
    this.clearReplayWatchdog();
    this.replayInFlight = false;
  }

  // -------------------------------------------------------------------------
  private completeReplay(): void {
    this.clearReplayWatchdog();
    this.replayInFlight = false;
    this.config.onStateChange('connected');
  }

  private armReplayWatchdog(): void {
    this.clearReplayWatchdog();
    this.replayQuietTimer = setTimeout(() => {
      this.replayQuietTimer = null;
      this.completeReplay();
    }, REPLAY_QUIESCENCE_MS);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearReplayWatchdog(): void {
    if (this.replayQuietTimer !== null) {
      clearTimeout(this.replayQuietTimer);
      this.replayQuietTimer = null;
    }
  }
}

/** Backoff delay (ms) for the Nth attempt (0-indexed), capped at the last entry. */
function delayForAttempt(attemptIndex: number): number {
  const idx = Math.min(attemptIndex, BACKOFF_SCHEDULE_MS.length - 1);
  return BACKOFF_SCHEDULE_MS[idx];
}

export function createReconnectionController(
  config: ReconnectionConfig
): ReconnectionController {
  return new ReconnectionController(config);
}
