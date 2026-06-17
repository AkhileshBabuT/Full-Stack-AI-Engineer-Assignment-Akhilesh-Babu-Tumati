import type { ClientMessage, PingMessage } from '@/lib/protocol';

/**
 * Handle an incoming PING by replying with a PONG that echoes the challenge
 * verbatim — including an empty string "" (corrupt/chaos-mode PINGs).
 *
 * Never throws: any error while sending is caught and ignored so a single
 * bad PING can never crash the connection pipeline.
 */
export function handlePing(
  ping: PingMessage,
  send: (msg: ClientMessage) => void
): void {
  try {
    send({ type: 'PONG', echo: ping.challenge });
  } catch {
    // Swallow — heartbeat handling must never throw.
  }
}
