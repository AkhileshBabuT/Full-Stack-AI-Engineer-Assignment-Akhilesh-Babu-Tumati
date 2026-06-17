'use client';

import { useEffect, useState } from 'react';
import type { ConnectionState } from '@/lib/connectionMachine';

export interface ConnectionStatusProps {
  connectionState: ConnectionState;
  reconnectAttempts: number;
  /** Actual delay (ms) for the current pending reconnect timer. */
  nextDelayMs: number;
}

/**
 * Fixed, non-blocking connection status indicator.
 *
 * Rendered as a small fixed-position badge in the top-right corner — never
 * a modal or overlay. The chat panel underneath remains fully interactive
 * (scrollable, selectable, copyable) in every connection state, including
 * 'reconnecting'. A live countdown shows the time until the next attempt.
 */
export function ConnectionStatus({
  connectionState,
  reconnectAttempts,
  nextDelayMs,
}: ConnectionStatusProps): React.ReactElement {
  // Live countdown while reconnecting — counts down from nextDelayMs to 0.
  // Resets whenever connectionState or the pending delay changes.
  const [msRemaining, setMsRemaining] = useState<number | null>(null);

  useEffect(() => {
    if (connectionState !== 'reconnecting' || nextDelayMs <= 0) {
      setMsRemaining(null);
      return;
    }

    const deadline = Date.now() + nextDelayMs;
    setMsRemaining(nextDelayMs);

    const id = setInterval(() => {
      const remaining = Math.max(0, deadline - Date.now());
      setMsRemaining(remaining);
      if (remaining === 0) clearInterval(id);
    }, 100);

    return () => {
      clearInterval(id);
      setMsRemaining(null);
    };
  }, [connectionState, nextDelayMs]);

  const { indicator, label } = describe(connectionState, reconnectAttempts, msRemaining);

  // Hide entirely when connected/idle (no label, no dot needed)
  if (connectionState === 'connected' || connectionState === 'disconnected') {
    return <></>;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-connection-state={connectionState}
      className="pointer-events-none fixed top-3 right-3 z-50 flex items-center gap-2 rounded-full border border-white/10 bg-black/60 px-2.5 py-1 text-xs text-gray-300 shadow-md backdrop-blur-sm"
    >
      {indicator}
      {label !== null && <span className="font-mono">{label}</span>}
    </div>
  );
}

function dot(className: string, pulse = false): React.ReactElement {
  return (
    <span
      aria-hidden
      className={[
        'inline-block h-2 w-2 rounded-full',
        className,
        pulse ? 'animate-pulse' : '',
      ].join(' ')}
    />
  );
}

function spinner(): React.ReactElement {
  return (
    <span
      aria-hidden
      className="inline-block h-3 w-3 rounded-full border-2 border-transparent border-t-amber-400 border-r-amber-400 animate-spin"
    />
  );
}

function formatCountdown(ms: number | null): string {
  if (ms === null) return '';
  if (ms < 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.ceil(ms / 1000)}s`;
}

function describe(
  state: ConnectionState,
  reconnectAttempts: number,
  msRemaining: number | null,
): { indicator: React.ReactElement; label: string | null } {
  switch (state) {
    case 'connected':
    case 'disconnected':
      return { indicator: dot('bg-emerald-500'), label: null };

    case 'tool_call_pending':
      return { indicator: dot('bg-emerald-500'), label: 'Tool running…' };

    case 'streaming':
      return { indicator: dot('bg-emerald-400', true), label: null };

    case 'reconnecting': {
      const countdown = msRemaining !== null ? ` in ${formatCountdown(msRemaining)}` : '';
      return {
        indicator: spinner(),
        label: `Reconnecting${reconnectAttempts > 1 ? ` (attempt ${reconnectAttempts})` : ''}${countdown}`,
      };
    }

    case 'resuming':
      return {
        indicator: dot('bg-sky-400', true),
        label: 'Resuming session…',
      };

    case 'connecting':
      return { indicator: dot('bg-gray-400', true), label: 'Connecting…' };

    default:
      return { indicator: dot('bg-gray-500'), label: null };
  }
}
