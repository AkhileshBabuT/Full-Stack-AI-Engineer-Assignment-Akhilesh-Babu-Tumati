import type { ServerMessage } from '@/lib/protocol';

/**
 * OrderingBuffer turns a chaotic wire stream (out-of-order, duplicated,
 * bounded-reorder-window messages) into an ordered, gapless, deduplicated
 * sequence of ServerMessage events for the current turn.
 *
 * seq numbers are PER-TURN: they reset to 0 on every new USER_MESSAGE.
 * Callers must call reset() when a new turn starts.
 */
export interface OrderingBuffer {
  /** Push a raw message; returns messages now releasable in order. */
  push(msg: ServerMessage): ServerMessage[];
  /** Release all currently held (out-of-order) messages, sorted by seq. */
  flush(): ServerMessage[];
  /** Highest contiguous seq released so far in this turn (RESUME watermark). */
  readonly lastProcessedSeq: number;
  /** Start a new turn: clears dedup set, held map, and watermark. */
  reset(): void;
}

class OrderingBufferImpl implements OrderingBuffer {
  private held: Map<number, ServerMessage> = new Map();
  private seen: Set<number> = new Set();
  private watermark = -1; // lastProcessedSeq; next expected seq = watermark + 1

  get lastProcessedSeq(): number {
    return this.watermark;
  }

  push(msg: ServerMessage): ServerMessage[] {
    const { seq } = msg;

    // Dedup: if we've already seen this seq in the current turn, skip it.
    if (this.seen.has(seq)) {
      return [];
    }
    this.seen.add(seq);

    const nextExpected = this.watermark + 1;

    if (seq === nextExpected) {
      // Release this message and any consecutive ones already held.
      const released: ServerMessage[] = [msg];
      this.watermark = seq;

      let candidate = this.watermark + 1;
      while (this.held.has(candidate)) {
        const heldMsg = this.held.get(candidate);
        if (!heldMsg) break;
        released.push(heldMsg);
        this.held.delete(candidate);
        this.watermark = candidate;
        candidate += 1;
      }

      return released;
    }

    // Out of order (either ahead of watermark with a gap, or behind but not
    // a dup since we already checked `seen`). Hold it.
    this.held.set(seq, msg);
    return [];
  }

  flush(): ServerMessage[] {
    const releasedSeqs = Array.from(this.held.keys()).sort((a, b) => a - b);
    const released: ServerMessage[] = [];

    for (const seq of releasedSeqs) {
      const msg = this.held.get(seq);
      if (!msg) continue;
      released.push(msg);
      if (seq > this.watermark) {
        this.watermark = seq;
      }
    }

    this.held.clear();
    return released;
  }

  reset(): void {
    this.held.clear();
    this.seen.clear();
    this.watermark = -1;
  }
}

export function createOrderingBuffer(): OrderingBuffer {
  return new OrderingBufferImpl();
}
