'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useAgentStore } from '@/store/agentStore';

type Scenario =
  | 'Connection drop mid-stream'
  | 'Out-of-order messages'
  | 'Rapid tool calls'
  | 'Oversized context snapshot'
  | 'Corrupt heartbeat';

const KEY_MAP: Record<string, Scenario> = {
  '1': 'Connection drop mid-stream',
  '2': 'Out-of-order messages',
  '3': 'Rapid tool calls',
  '4': 'Oversized context snapshot',
  '5': 'Corrupt heartbeat',
};

const LATCH_MS = 8_000;
const SNAPSHOT_SIZE_THRESHOLD = 500_000;

/**
 * Auto-detects 4 of 5 chaos scenarios from the Zustand store and displays
 * a fixed bottom-center badge labelled "SCENARIO: <name>" for recording.
 *
 * Keys 1–5 force a label (latches for LATCH_MS); 0 / Escape clears.
 * Scenario 2 (out-of-order tokens) is not store-derivable — the ordering
 * buffer reorders before anything reaches the store — so it is keyboard-only.
 */
export function ChaosOverlay(): React.ReactElement | null {
  const connectionState = useAgentStore((s) => s.connectionState);
  const eventLog = useAgentStore((s) => s.eventLog);
  const contextVersions = useAgentStore((s) => s.contextVersions);

  // --- Auto-detection ---

  // Scenario 1: connection drop
  const isDropping =
    connectionState === 'reconnecting' || connectionState === 'resuming';

  // Scenario 3: two unresolved TOOL_CALLs sharing a stream_id
  const hasRapidToolCalls = useMemo(() => {
    const pending = new Map<string, number>();
    for (const e of eventLog) {
      if (e.type === 'TOOL_RESULT') {
        pending.set(e.stream_id, Math.max(0, (pending.get(e.stream_id) ?? 0) - 1));
      } else if (e.type === 'TOOL_CALL') {
        const n = (pending.get(e.stream_id) ?? 0) + 1;
        pending.set(e.stream_id, n);
        if (n >= 2) return true;
      }
    }
    return false;
  }, [eventLog]);

  // Scenario 4: any context snapshot with data > 500KB
  const hasOversizedSnapshot = useMemo(() => {
    for (const versions of Object.values(contextVersions)) {
      const latest = versions[versions.length - 1];
      if (!latest) continue;
      try {
        if (JSON.stringify(latest.data).length > SNAPSHOT_SIZE_THRESHOLD) return true;
      } catch {
        // ignore non-serializable edge case
      }
    }
    return false;
  }, [contextVersions]);

  // Scenario 5: PING with empty challenge in event log
  const hasCorruptHeartbeat = useMemo(
    () => eventLog.some((e) => e.type === 'PING' && e.challenge === ''),
    [eventLog],
  );

  // --- Latch event-based detections (show badge for LATCH_MS after first fire) ---
  const [latchedScenario, setLatchedScenario] = useState<Scenario | null>(null);
  const latchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function armLatch(scenario: Scenario) {
    setLatchedScenario(scenario);
    if (latchTimerRef.current) clearTimeout(latchTimerRef.current);
    latchTimerRef.current = setTimeout(() => setLatchedScenario(null), LATCH_MS);
  }

  useEffect(() => {
    if (hasRapidToolCalls) armLatch('Rapid tool calls');
  }, [hasRapidToolCalls]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (hasOversizedSnapshot) armLatch('Oversized context snapshot');
  }, [hasOversizedSnapshot]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (hasCorruptHeartbeat) armLatch('Corrupt heartbeat');
  }, [hasCorruptHeartbeat]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { if (latchTimerRef.current) clearTimeout(latchTimerRef.current); }, []);

  // --- Manual keyboard override ---
  const [manualScenario, setManualScenario] = useState<Scenario | null>(null);
  const manualTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '0' || e.key === 'Escape') {
        setManualScenario(null);
        if (manualTimerRef.current) clearTimeout(manualTimerRef.current);
        return;
      }
      const scenario = KEY_MAP[e.key];
      if (!scenario) return;
      setManualScenario(scenario);
      if (manualTimerRef.current) clearTimeout(manualTimerRef.current);
      manualTimerRef.current = setTimeout(() => setManualScenario(null), LATCH_MS);
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (manualTimerRef.current) clearTimeout(manualTimerRef.current);
    };
  }, []);

  // --- Priority: manual > live connection state > latched event ---
  const active: Scenario | null =
    manualScenario ??
    (isDropping ? 'Connection drop mid-stream' : null) ??
    latchedScenario;

  if (!active) return null;

  return (
    <div
      role="status"
      aria-live="assertive"
      className="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 flex items-center gap-2 rounded-md border border-amber-400/40 bg-amber-950/85 px-4 py-2 text-sm font-semibold text-amber-300 shadow-xl backdrop-blur-sm"
    >
      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-amber-400 animate-pulse" />
      SCENARIO: {active}
    </div>
  );
}
