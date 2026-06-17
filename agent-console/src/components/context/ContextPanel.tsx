'use client';

import { startTransition, useMemo, useState } from 'react';
import { useAgentStore } from '@/store/agentStore';
import { diff, type DiffNode } from '@/lib/jsonDiff';
import { HistoryScrubber } from '@/components/context/HistoryScrubber';
import { ContextTree } from '@/components/context/ContextTree';

const selectContextVersions = (s: ReturnType<typeof useAgentStore.getState>) => s.contextVersions;

// Module-level memo cache for diff results, keyed by `${context_id}:${index}`.
// A diff is only ever computed once per (context_id, index) pair — even
// across remounts/tab switches — since contextVersions entries are
// append-only and never mutated in place.
const diffCache = new Map<string, DiffNode>();

function getMemoizedDiff(
  contextId: string,
  index: number,
  prevData: unknown,
  nextData: unknown
): DiffNode | null {
  if (index <= 0) return null;
  const cacheKey = `${contextId}:${index}`;
  const cached = diffCache.get(cacheKey);
  if (cached) return cached;
  const result = diff(prevData, nextData);
  diffCache.set(cacheKey, result);
  return result;
}

export function ContextPanel(): React.ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const contextVersions = useAgentStore(selectContextVersions);

  const contextIds = useMemo(() => Object.keys(contextVersions), [contextVersions]);

  const [selectedContextId, setSelectedContextId] = useState<string | null>(null);
  const activeContextId = selectedContextId !== null && contextIds.includes(selectedContextId)
    ? selectedContextId
    : contextIds[0] ?? null;

  const [currentIndexByContext, setCurrentIndexByContext] = useState<Record<string, number>>({});

  const versions = useMemo(
    () => (activeContextId ? contextVersions[activeContextId] ?? [] : []),
    [activeContextId, contextVersions]
  );
  const currentIndex = activeContextId
    ? Math.min(currentIndexByContext[activeContextId] ?? versions.length - 1, Math.max(0, versions.length - 1))
    : 0;

  const handleIndexChange = (index: number): void => {
    if (!activeContextId) return;
    // Mark as a non-urgent transition: the synchronous diff() walk for a
    // 550KB payload can take tens of ms. startTransition lets React commit
    // the scrubber position update first, then compute the new diff in a
    // lower-priority render so the scrubber handle stays responsive.
    startTransition(() => {
      setCurrentIndexByContext((prev) => ({ ...prev, [activeContextId]: index }));
    });
  };

  const diffResult = useMemo(() => {
    if (!activeContextId || versions.length === 0) return null;
    const prevData = versions[currentIndex - 1]?.data;
    const nextData = versions[currentIndex]?.data;
    return getMemoizedDiff(activeContextId, currentIndex, prevData, nextData);
  }, [activeContextId, versions, currentIndex]);

  if (collapsed) {
    return (
      <div className="h-full flex flex-col items-center border-l border-[hsl(var(--border))]">
        <button
          type="button"
          aria-label="Expand context inspector"
          onClick={() => setCollapsed(false)}
          className="px-2 py-3 text-gray-400 hover:text-gray-200"
        >
          ◀
        </button>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col border-l border-[hsl(var(--border))]">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[hsl(var(--border))]">
        <span className="text-sm font-semibold text-gray-200">Context Inspector</span>
        <button
          type="button"
          aria-label="Collapse context inspector"
          onClick={() => setCollapsed(true)}
          className="text-gray-400 hover:text-gray-200"
        >
          ▶
        </button>
      </div>

      {contextIds.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-xs text-gray-500">
          No context snapshots yet
        </div>
      ) : (
        <>
          {contextIds.length > 1 && (
            <div className="flex flex-wrap gap-1 px-3 py-2 border-b border-[hsl(var(--border))]">
              {contextIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={id === activeContextId}
                  onClick={() => setSelectedContextId(id)}
                  className={[
                    'text-[10px] px-2 py-1 rounded font-mono border transition-colors',
                    id === activeContextId
                      ? 'bg-fuchsia-900/40 border-fuchsia-500/50 text-fuchsia-300'
                      : 'bg-transparent border-white/10 text-gray-500 hover:text-gray-300',
                  ].join(' ')}
                >
                  {id}
                </button>
              ))}
            </div>
          )}

          <HistoryScrubber
            versions={versions}
            currentIndex={currentIndex}
            onIndexChange={handleIndexChange}
            diffResult={diffResult}
          />

          <div className="flex-1 min-h-0 overflow-hidden p-2">
            <ContextTree
              key={activeContextId}
              data={versions[currentIndex]?.data}
              diffResult={diffResult}
            />
          </div>
        </>
      )}
    </div>
  );
}
