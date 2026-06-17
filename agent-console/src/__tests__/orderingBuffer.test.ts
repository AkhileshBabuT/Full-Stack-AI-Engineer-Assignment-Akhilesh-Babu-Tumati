import { describe, it, expect } from 'vitest';
import { createOrderingBuffer } from '@/lib/orderingBuffer';
import type { ServerMessage, TokenMessage, PingMessage } from '@/lib/protocol';

function token(seq: number, text = `t${seq}`): TokenMessage {
  return { type: 'TOKEN', seq, text, stream_id: 'stream-1' };
}

function ping(seq: number, challenge = 'chal'): PingMessage {
  return { type: 'PING', seq, challenge };
}

function seqsOf(msgs: ServerMessage[]): number[] {
  return msgs.map((m) => m.seq);
}

describe('orderingBuffer', () => {
  it('1. empty: push nothing, flush returns []', () => {
    const buf = createOrderingBuffer();
    expect(buf.flush()).toEqual([]);
  });

  it('2. single in-order: push seq=1, returns [msg1]', () => {
    const buf = createOrderingBuffer();
    // seq numbers start at 0 per spec but test simply checks single push
    // releases immediately when it matches the expected watermark.
    const m0 = token(0);
    expect(buf.push(m0)).toEqual([m0]);
  });

  it('3. in-order run: push seq=1,2,3 -> releases all three in order', () => {
    const buf = createOrderingBuffer();
    const m0 = token(0);
    const m1 = token(1);
    const m2 = token(2);
    expect(buf.push(m0)).toEqual([m0]);
    expect(buf.push(m1)).toEqual([m1]);
    expect(buf.push(m2)).toEqual([m2]);
  });

  it('4. out-of-order: push seq=2 then seq=1 (after seq=0) -> releases held when gap fills', () => {
    const buf = createOrderingBuffer();
    const m0 = token(0);
    const m2 = token(2);
    const m1 = token(1);

    expect(buf.push(m0)).toEqual([m0]);
    expect(buf.push(m2)).toEqual([]); // held, gap at 1
    expect(buf.push(m1)).toEqual([m1, m2]); // fills gap, releases both in order
  });

  it('5. gap hold: push seq=0, seq=2, seq=1 -> releases all three in order when seq=1 fills gap', () => {
    const buf = createOrderingBuffer();
    const m0 = token(0);
    const m2 = token(2);
    const m1 = token(1);

    const r0 = buf.push(m0);
    const r2 = buf.push(m2);
    const r1 = buf.push(m1);

    expect(seqsOf(r0)).toEqual([0]);
    expect(seqsOf(r2)).toEqual([]);
    expect(seqsOf(r1)).toEqual([1, 2]);
  });

  it('6. dedup: push seq=0 twice -> only released once', () => {
    const buf = createOrderingBuffer();
    const m0a = token(0, 'first');
    const m0b = token(0, 'second');

    expect(buf.push(m0a)).toEqual([m0a]);
    expect(buf.push(m0b)).toEqual([]); // duplicate seq, dropped
  });

  it('7. fully reversed: push seq=3,2,1,0 -> releases all four in correct order after seq=0 arrives', () => {
    const buf = createOrderingBuffer();
    const m3 = token(3);
    const m2 = token(2);
    const m1 = token(1);
    const m0 = token(0);

    expect(buf.push(m3)).toEqual([]);
    expect(buf.push(m2)).toEqual([]);
    expect(buf.push(m1)).toEqual([]);
    expect(seqsOf(buf.push(m0))).toEqual([0, 1, 2, 3]);
  });

  it('8. flush releases held: push seq=0, seq=2 (gap at 1), flush() -> returns [seq2]', () => {
    const buf = createOrderingBuffer();
    const m0 = token(0);
    const m2 = token(2);

    buf.push(m0);
    buf.push(m2);

    expect(seqsOf(buf.flush())).toEqual([2]);
  });

  it('9. lastProcessedSeq: after seq=0,1 released, lastProcessedSeq === 1', () => {
    const buf = createOrderingBuffer();
    buf.push(token(0));
    buf.push(token(1));
    expect(buf.lastProcessedSeq).toBe(1);
  });

  it('10. reset: push seq=0,1, reset(), push seq=0 again -> should release seq=0 again (new turn)', () => {
    const buf = createOrderingBuffer();
    buf.push(token(0));
    buf.push(token(1));
    buf.reset();

    const m0New = token(0, 'new-turn');
    expect(buf.push(m0New)).toEqual([m0New]);
  });

  it('11. PING in seq stream: push TOKEN(seq=0), PING(seq=1), TOKEN(seq=2) -> all three released in order', () => {
    const buf = createOrderingBuffer();
    const t0 = token(0);
    const p1 = ping(1);
    const t2 = token(2);

    expect(buf.push(t0)).toEqual([t0]);
    expect(buf.push(p1)).toEqual([p1]);
    expect(buf.push(t2)).toEqual([t2]);
  });

  it('12. new-turn boundary: reset() clears dedup so same seqs from old turn do not block new turn', () => {
    const buf = createOrderingBuffer();
    buf.push(token(0));
    buf.push(token(1));
    buf.push(token(2));
    expect(buf.lastProcessedSeq).toBe(2);

    buf.reset();
    expect(buf.lastProcessedSeq).toBe(-1);

    const released = [
      buf.push(token(0)),
      buf.push(token(1)),
      buf.push(token(2)),
    ];
    expect(released.map(seqsOf)).toEqual([[0], [1], [2]]);
    expect(buf.lastProcessedSeq).toBe(2);
  });
});
