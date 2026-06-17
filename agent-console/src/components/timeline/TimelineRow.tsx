'use client';

import { memo, useCallback } from 'react';
import type { TimelineRow as TimelineRowData } from '@/lib/timelineProjection';

export type CallStatus = 'pending' | 'done' | 'none';

export interface TimelineRowProps {
  row: TimelineRowData;
  /** Stable ID used for focus/highlight keying. */
  focusKey: string;
  isHighlighted: boolean;
  /** Stable parent callback — receives the focusKey when the row is clicked. */
  onRowClick: (key: string) => void;
  isExpanded: boolean;
  /** Stable parent callback — receives row.id when the expand toggle is clicked. */
  onToggleExpand: (id: string) => void;
  /** For TOOL_CALL/TOOL_RESULT: whether the call has a result yet. */
  callStatus?: CallStatus;
}

// ── helpers ─────────────────────────────────────────────────────────────────

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function truncate(s: string, max = 100): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function fmtJson(v: object): string {
  return truncate(JSON.stringify(v));
}

// Minimal formatted JSON for expanded view (capped at 40 lines so tall
// results don't blow the row height when shown in the virtualised list).
function prettyJson(v: object): string {
  const full = JSON.stringify(v, null, 2);
  const lines = full.split('\n');
  if (lines.length <= 40) return full;
  return lines.slice(0, 40).join('\n') + '\n… (truncated)';
}

// ── badge ────────────────────────────────────────────────────────────────────

const BADGE_STYLES: Record<string, string> = {
  token_group:      'bg-violet-900/50 text-violet-300',
  tool_call:        'bg-amber-900/50  text-amber-300',
  tool_result:      'bg-emerald-900/50 text-emerald-300',
  context_snapshot: 'bg-fuchsia-900/50 text-fuchsia-300',
  ping:             'bg-gray-800/60   text-gray-500',
  stream_end:       'bg-gray-800/40   text-gray-400',
  error:            'bg-red-900/50    text-red-300',
};

const BADGE_LABEL: Record<string, string> = {
  token_group:      'TOKEN',
  tool_call:        'CALL',
  tool_result:      'RESULT',
  context_snapshot: 'CONTEXT',
  ping:             'PING',
  stream_end:       'END',
  error:            'ERROR',
};

function Badge({ kind }: { kind: string }): React.ReactElement {
  const style = BADGE_STYLES[kind] ?? 'bg-gray-800 text-gray-400';
  const label = BADGE_LABEL[kind] ?? kind.toUpperCase();
  return (
    <span className={`shrink-0 inline-block text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded ${style}`}>
      {label}
    </span>
  );
}

// ── connector chrome for tool pairs ─────────────────────────────────────────

function callBorderClass(callStatus: CallStatus | undefined): string {
  if (callStatus === 'done') return 'border-l-2 border-l-sky-500/70';
  if (callStatus === 'pending') return 'border-l-2 border-l-amber-500/60';
  return '';
}

// ── main component ───────────────────────────────────────────────────────────

function TimelineRowComponent({
  row,
  focusKey,
  isHighlighted,
  onRowClick,
  isExpanded,
  onToggleExpand,
  callStatus,
}: TimelineRowProps): React.ReactElement {
  // Stable handlers: created once per row instance (key/id are stable).
  const handleClick = useCallback(() => onRowClick(focusKey), [onRowClick, focusKey]);
  const handleToggle = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onToggleExpand(row.id);
    },
    [onToggleExpand, row.id]
  );

  const highlightBg = isHighlighted ? 'bg-sky-950/40 ring-inset ring-1 ring-sky-500/40' : 'hover:bg-white/[0.04]';
  const base = `w-full text-left font-mono text-xs border-b border-white/5 cursor-pointer transition-colors ${highlightBg}`;

  // ── token_group ────────────────────────────────────────────────────────
  if (row.kind === 'token_group') {
    return (
      <div
        data-row-id={row.id}
        className={`${base} px-2 py-1.5`}
        onClick={handleClick}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={isExpanded ? 'Collapse tokens' : 'Expand tokens'}
            onClick={handleToggle}
            className="text-gray-500 hover:text-gray-200 shrink-0 w-3.5 text-center"
          >
            {isExpanded ? '▼' : '▶'}
          </button>
          <Badge kind="token_group" />
          <span className="text-violet-300/80 truncate max-w-[5rem]">{row.stream_id}</span>
          <span className="text-gray-400">
            {row.count} token{row.count === 1 ? '' : 's'}
          </span>
          <span className="text-gray-600">·</span>
          <span className="text-gray-500">{fmtDuration(row.durationMs)}</span>
          {row.isOpen && (
            <span className="ml-1 text-[9px] text-emerald-400 uppercase tracking-wide animate-pulse">
              live
            </span>
          )}
        </div>
        {isExpanded && (
          <pre className="mt-1.5 ml-5 whitespace-pre-wrap break-words text-[11px] text-gray-300 bg-black/30 rounded p-2 max-h-40 overflow-y-auto">
            {row.text}
          </pre>
        )}
      </div>
    );
  }

  // ── tool_call ──────────────────────────────────────────────────────────
  if (row.kind === 'tool_call') {
    const connector = callBorderClass(callStatus);
    return (
      <div
        data-row-id={row.id}
        data-call-id={row.call_id}
        className={`${base} ${connector} px-2 py-1.5`}
        onClick={handleClick}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={isExpanded ? 'Collapse args' : 'Expand args'}
            onClick={handleToggle}
            className="text-gray-500 hover:text-gray-200 shrink-0 w-3.5 text-center"
          >
            {isExpanded ? '▼' : '▶'}
          </button>
          <Badge kind="tool_call" />
          <span className="text-sky-300 font-semibold truncate">{row.tool_name}</span>
          <span className="text-gray-600 shrink-0 text-[10px]">#{row.seq}</span>
          {!isExpanded && (
            <span className="text-gray-500 truncate flex-1">{fmtJson(row.args)}</span>
          )}
          {callStatus === 'pending' && (
            <span className="ml-auto shrink-0 text-[9px] text-amber-400 animate-pulse uppercase tracking-wide">
              pending
            </span>
          )}
        </div>
        {isExpanded && (
          <pre className="mt-1.5 ml-5 whitespace-pre-wrap break-words text-[11px] text-gray-300 bg-black/30 rounded p-2 overflow-x-auto">
            {prettyJson(row.args)}
          </pre>
        )}
      </div>
    );
  }

  // ── tool_result ────────────────────────────────────────────────────────
  if (row.kind === 'tool_result') {
    const connector = callBorderClass(callStatus ?? 'done');
    return (
      <div
        data-row-id={row.id}
        data-call-id={row.call_id}
        className={`${base} ${connector} pl-5 pr-2 py-1.5`}
        onClick={handleClick}
      >
        <div className="flex items-center gap-1.5">
          <span className="text-sky-600 shrink-0">└</span>
          <button
            type="button"
            aria-label={isExpanded ? 'Collapse result' : 'Expand result'}
            onClick={handleToggle}
            className="text-gray-500 hover:text-gray-200 shrink-0 w-3.5 text-center"
          >
            {isExpanded ? '▼' : '▶'}
          </button>
          <Badge kind="tool_result" />
          <span className="text-gray-500 truncate max-w-[5rem] text-[10px]">{row.call_id}</span>
          <span className="text-gray-600 shrink-0 text-[10px]">#{row.seq}</span>
          {!isExpanded && (
            <span className="text-gray-500 truncate flex-1">{fmtJson(row.result)}</span>
          )}
        </div>
        {isExpanded && (
          <pre className="mt-1.5 ml-5 whitespace-pre-wrap break-words text-[11px] text-gray-300 bg-black/30 rounded p-2 overflow-x-auto">
            {prettyJson(row.result)}
          </pre>
        )}
      </div>
    );
  }

  // ── context_snapshot ───────────────────────────────────────────────────
  if (row.kind === 'context_snapshot') {
    return (
      <div
        data-row-id={row.id}
        className={`${base} px-2 py-1.5`}
        onClick={handleClick}
      >
        <div className="flex items-center gap-1.5">
          <Badge kind="context_snapshot" />
          <span className="text-fuchsia-300 truncate">{row.context_id}</span>
          <span className="text-gray-600 text-[10px]">#{row.seq}</span>
        </div>
      </div>
    );
  }

  // ── ping ───────────────────────────────────────────────────────────────
  if (row.kind === 'ping') {
    return (
      <div
        data-row-id={row.id}
        className={`${base} px-2 py-1 opacity-50`}
        onClick={handleClick}
      >
        <div className="flex items-center gap-1.5">
          <Badge kind="ping" />
          <span className="text-gray-500 text-[10px]">#{row.seq}</span>
          <span className="text-gray-600">challenge:</span>
          <span className="text-gray-500">{row.challenge || '""'}</span>
        </div>
      </div>
    );
  }

  // ── stream_end ─────────────────────────────────────────────────────────
  if (row.kind === 'stream_end') {
    return (
      <div
        data-row-id={row.id}
        className={`${base} px-2 py-1`}
        onClick={handleClick}
      >
        <div className="flex items-center gap-1.5">
          <Badge kind="stream_end" />
          <span className="text-gray-500 truncate">{row.stream_id}</span>
          <span className="text-gray-600 text-[10px]">#{row.seq}</span>
        </div>
      </div>
    );
  }

  // ── error ──────────────────────────────────────────────────────────────
  return (
    <div
      data-row-id={row.id}
      className={`${base} border-l-2 border-l-red-500 px-2 py-1.5`}
      onClick={handleClick}
    >
      <div className="flex items-center gap-1.5">
        <Badge kind="error" />
        <span className="text-red-400 font-semibold shrink-0">{row.code}</span>
        <span className="text-red-300 truncate">{row.message}</span>
      </div>
    </div>
  );
}

export const TimelineRowView = memo(TimelineRowComponent);
