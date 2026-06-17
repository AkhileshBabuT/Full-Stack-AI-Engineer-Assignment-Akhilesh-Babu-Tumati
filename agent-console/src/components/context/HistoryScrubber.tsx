'use client';

import type { ContextSnapshotMessage } from '@/lib/protocol';
import { countChangedKeys, type DiffNode } from '@/lib/jsonDiff';

export interface HistoryScrubberProps {
  versions: ContextSnapshotMessage[];
  currentIndex: number;
  onIndexChange: (index: number) => void;
  /** The diff between versions[currentIndex - 1] and versions[currentIndex], already
   *  computed and memoized by the caller — null when there's no previous version. */
  diffResult: DiffNode | null;
}

export function HistoryScrubber({
  versions,
  currentIndex,
  onIndexChange,
  diffResult,
}: HistoryScrubberProps): React.ReactElement {
  const maxIndex = Math.max(0, versions.length - 1);
  const diffPreview = diffResult ? countChangedKeys(diffResult) : null;

  const goPrev = (): void => onIndexChange(Math.max(0, currentIndex - 1));
  const goNext = (): void => onIndexChange(Math.min(maxIndex, currentIndex + 1));

  return (
    <div className="flex flex-col gap-2 px-3 py-2 border-b border-[hsl(var(--border))]">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Previous version"
          onClick={goPrev}
          disabled={currentIndex <= 0}
          className="text-gray-400 hover:text-gray-200 disabled:opacity-30 disabled:cursor-not-allowed"
        >
          ◀
        </button>
        <span className="text-xs font-mono text-gray-300">
          Version {versions.length === 0 ? 0 : currentIndex + 1}/{versions.length}
        </span>
        <button
          type="button"
          aria-label="Next version"
          onClick={goNext}
          disabled={currentIndex >= maxIndex}
          className="text-gray-400 hover:text-gray-200 disabled:opacity-30 disabled:cursor-not-allowed"
        >
          ▶
        </button>

        {diffPreview !== null && (
          <span className="text-[10px] text-gray-500 font-mono ml-2">
            {diffPreview} key{diffPreview === 1 ? '' : 's'} changed
          </span>
        )}
      </div>

      <input
        type="range"
        min={0}
        max={maxIndex}
        value={currentIndex}
        onChange={(e) => onIndexChange(Number(e.target.value))}
        aria-label="Version scrubber"
        disabled={versions.length <= 1}
        className="w-full accent-sky-500"
      />
    </div>
  );
}
