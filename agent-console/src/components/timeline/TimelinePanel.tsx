'use client';

import { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useAgentStore } from '@/store/agentStore';
import { projectEvents, filterRows, type TimelineRow as TimelineRowData } from '@/lib/timelineProjection';
import { TimelineRowView, type CallStatus } from '@/components/timeline/TimelineRow';
import { FilterBar, ALL_EVENT_TYPES } from '@/components/timeline/FilterBar';

const AUTO_SCROLL_THRESHOLD_PX = 80;
const ROW_ESTIMATE_PX = 32;

const selectEventLog = (s: { eventLog: ReturnType<typeof useAgentStore.getState>['eventLog'] }) => s.eventLog;
const selectFocusedId = (s: { focusedId: string | null }) => s.focusedId;
const selectSetFocusedId = (s: { setFocusedId: (id: string | null) => void }) => s.setFocusedId;

/**
 * For each call_id seen in the visible row set, track whether its TOOL_RESULT
 * has also arrived. This drives the "pending/done" connector colour.
 */
function buildCallStatusMap(rows: TimelineRowData[]): Map<string, CallStatus> {
  const map = new Map<string, CallStatus>();
  for (const row of rows) {
    if (row.kind === 'tool_call') {
      if (!map.has(row.call_id)) map.set(row.call_id, 'pending');
    } else if (row.kind === 'tool_result') {
      map.set(row.call_id, 'done');
    }
  }
  return map;
}

export function TimelinePanel(): React.ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const [selectedTypes, setSelectedTypes] = useState<Set<string>>(() => new Set(ALL_EVENT_TYPES));
  const [query, setQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  // ── RAF throttle ─────────────────────────────────────────────────────────
  // The store emits a new eventLog reference on every appendEvent call.
  // At 30+ tokens/second that would re-project and re-filter 30+ times/sec.
  // Snapshot the log at most once per animation frame: multiple token events
  // that arrive in the same frame are batched into one projection pass.
  const rawEventLog = useAgentStore(selectEventLog);
  const rawEventLogRef = useRef(rawEventLog);
  rawEventLogRef.current = rawEventLog;

  const [snappedLog, setSnappedLog] = useState(rawEventLog);
  const rafPendingRef = useRef(false);

  useEffect(() => {
    if (rafPendingRef.current) return; // already scheduled this frame
    rafPendingRef.current = true;
    const id = requestAnimationFrame(() => {
      rafPendingRef.current = false;
      setSnappedLog(rawEventLogRef.current);
    });
    return () => {
      cancelAnimationFrame(id);
      rafPendingRef.current = false;
    };
  }, [rawEventLog]);
  // ─────────────────────────────────────────────────────────────────────────

  const focusedId = useAgentStore(selectFocusedId);
  const setFocusedId = useAgentStore(selectSetFocusedId);

  const allRows = useMemo(() => projectEvents(snappedLog), [snappedLog]);
  const visibleRows = useMemo(
    () => filterRows(allRows, selectedTypes, query),
    [allRows, selectedTypes, query]
  );
  const callStatusMap = useMemo(() => buildCallStatusMap(visibleRows), [visibleRows]);

  const scrollParentRef = useRef<HTMLDivElement | null>(null);
  const isAtBottomRef = useRef(true);
  const prevRowCountRef = useRef(0);

  const virtualizer = useVirtualizer({
    count: visibleRows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    getItemKey: (index) => visibleRows[index].id,
    overscan: 12,
  });

  const handleScroll = useCallback(() => {
    const el = scrollParentRef.current;
    if (!el) return;
    isAtBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight <= AUTO_SCROLL_THRESHOLD_PX;
  }, []);

  useEffect(() => {
    if (visibleRows.length === prevRowCountRef.current) return;
    prevRowCountRef.current = visibleRows.length;
    if (isAtBottomRef.current && visibleRows.length > 0) {
      virtualizer.scrollToIndex(visibleRows.length - 1, { align: 'end' });
    }
  }, [visibleRows.length, virtualizer]);

  // Bidirectional: chat tool-card click → scroll timeline to that TOOL_CALL row.
  useEffect(() => {
    if (focusedId === null) return;
    const idx = visibleRows.findIndex((row) => {
      const key = row.kind === 'tool_call' || row.kind === 'tool_result' ? row.call_id : row.id;
      return key === focusedId;
    });
    if (idx !== -1) virtualizer.scrollToIndex(idx, { align: 'auto' });
  }, [focusedId, visibleRows, virtualizer]);

  // Stable callbacks — memo on TimelineRowView stays effective because these
  // references never change (functional update for focusedId toggle).
  const handleRowClick = useCallback(
    (key: string) => {
      setFocusedId(key);
    },
    [setFocusedId]
  );

  const toggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  if (collapsed) {
    return (
      <div className="h-full flex flex-col items-center border-l border-[hsl(var(--border))] bg-[hsl(var(--background))]">
        <button
          type="button"
          aria-label="Expand timeline"
          onClick={() => setCollapsed(false)}
          className="px-2 py-3 text-gray-500 hover:text-gray-200 transition-colors"
        >
          ◀
        </button>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col border-l border-[hsl(var(--border))]">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[hsl(var(--border))]">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-gray-200">Timeline</span>
          <span className="text-[10px] text-gray-600 tabular-nums">
            {visibleRows.length}/{allRows.length}
          </span>
        </div>
        <button
          type="button"
          aria-label="Collapse timeline"
          onClick={() => setCollapsed(true)}
          className="text-gray-500 hover:text-gray-200 transition-colors"
        >
          ▶
        </button>
      </div>

      <FilterBar
        selectedTypes={selectedTypes}
        onTypesChange={setSelectedTypes}
        query={query}
        onQueryChange={setQuery}
      />

      {/* Virtualised row list */}
      <div
        ref={scrollParentRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto relative"
      >
        {visibleRows.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-gray-600 select-none">
            {allRows.length === 0 ? 'No events yet' : 'No events match the current filter'}
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
            {virtualizer.getVirtualItems().map((vRow) => {
              const row = visibleRows[vRow.index];
              const focusKey =
                row.kind === 'tool_call' || row.kind === 'tool_result'
                  ? row.call_id
                  : row.id;
              const callStatus: CallStatus =
                row.kind === 'tool_call' || row.kind === 'tool_result'
                  ? (callStatusMap.get(row.call_id) ?? 'none')
                  : 'none';

              return (
                <div
                  key={vRow.key}
                  data-index={vRow.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${vRow.start}px)`,
                  }}
                >
                  <TimelineRowView
                    row={row}
                    focusKey={focusKey}
                    isHighlighted={focusedId !== null && focusedId === focusKey}
                    onRowClick={handleRowClick}
                    isExpanded={expandedIds.has(row.id)}
                    onToggleExpand={toggleExpand}
                    callStatus={callStatus}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
