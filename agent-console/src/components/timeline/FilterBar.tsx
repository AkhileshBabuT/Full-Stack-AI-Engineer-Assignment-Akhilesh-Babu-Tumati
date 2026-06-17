'use client';

import { useEffect, useState } from 'react';

export interface FilterBarProps {
  selectedTypes: Set<string>;
  onTypesChange: (types: Set<string>) => void;
  query: string;
  onQueryChange: (q: string) => void;
}

const EVENT_TYPES = [
  'TOKEN',
  'TOOL_CALL',
  'TOOL_RESULT',
  'CONTEXT_SNAPSHOT',
  'PING',
  'STREAM_END',
  'ERROR',
] as const;

const TYPE_COLORS: Record<string, string> = {
  TOKEN:            'bg-violet-900/50 border-violet-500/50 text-violet-300',
  TOOL_CALL:        'bg-amber-900/50  border-amber-500/50  text-amber-300',
  TOOL_RESULT:      'bg-emerald-900/50 border-emerald-500/50 text-emerald-300',
  CONTEXT_SNAPSHOT: 'bg-fuchsia-900/50 border-fuchsia-500/50 text-fuchsia-300',
  PING:             'bg-gray-800/60   border-gray-600/40   text-gray-500',
  STREAM_END:       'bg-gray-800/40   border-gray-600/30   text-gray-400',
  ERROR:            'bg-red-900/50    border-red-500/50    text-red-300',
};

const TYPE_INACTIVE = 'bg-transparent border-white/10 text-gray-600 hover:text-gray-400';

const DEBOUNCE_MS = 120;

export function FilterBar({
  selectedTypes,
  onTypesChange,
  query,
  onQueryChange,
}: FilterBarProps): React.ReactElement {
  const [localQuery, setLocalQuery] = useState(query);

  useEffect(() => { setLocalQuery(query); }, [query]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (localQuery !== query) onQueryChange(localQuery);
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localQuery]);

  const toggleType = (type: string): void => {
    const next = new Set(selectedTypes);
    next.has(type) ? next.delete(type) : next.add(type);
    onTypesChange(next);
  };

  const allSelected = selectedTypes.size === EVENT_TYPES.length;
  const noneSelected = selectedTypes.size === 0;

  return (
    <div className="flex flex-col gap-1.5 px-2 py-2 border-b border-[hsl(var(--border))]">
      {/* Type chips + All / None */}
      <div className="flex items-center gap-1 flex-wrap">
        {/* All / None toggles */}
        <button
          type="button"
          onClick={() => onTypesChange(new Set(EVENT_TYPES))}
          disabled={allSelected}
          className="text-[9px] px-1.5 py-0.5 rounded border border-white/10 text-gray-500 hover:text-gray-300 disabled:opacity-30 uppercase tracking-wide transition-colors"
        >
          All
        </button>
        <button
          type="button"
          onClick={() => onTypesChange(new Set())}
          disabled={noneSelected}
          className="text-[9px] px-1.5 py-0.5 rounded border border-white/10 text-gray-500 hover:text-gray-300 disabled:opacity-30 uppercase tracking-wide transition-colors"
        >
          None
        </button>

        <span className="text-white/10 text-xs">|</span>

        {EVENT_TYPES.map((type) => {
          const active = selectedTypes.has(type);
          return (
            <button
              key={type}
              type="button"
              aria-pressed={active}
              onClick={() => toggleType(type)}
              className={[
                'text-[9px] px-1.5 py-0.5 rounded font-mono uppercase tracking-wide border transition-colors',
                active ? TYPE_COLORS[type] : TYPE_INACTIVE,
              ].join(' ')}
            >
              {type === 'CONTEXT_SNAPSHOT' ? 'CTX' : type === 'STREAM_END' ? 'END' : type}
            </button>
          );
        })}
      </div>

      {/* Search input */}
      <input
        type="text"
        value={localQuery}
        onChange={(e) => setLocalQuery(e.target.value)}
        placeholder="Search events…"
        aria-label="Search timeline events"
        className="w-full text-[11px] bg-black/30 border border-white/10 rounded px-2 py-1 text-gray-300 placeholder:text-gray-600 focus:outline-none focus:ring-1 focus:ring-sky-500/60"
      />
    </div>
  );
}

export const ALL_EVENT_TYPES = new Set<string>(EVENT_TYPES);
