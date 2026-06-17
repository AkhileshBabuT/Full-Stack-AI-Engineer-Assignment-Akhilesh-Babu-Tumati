'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface AppLayoutProps {
  chat: React.ReactNode;
  timeline: React.ReactNode;
  context: React.ReactNode;
  connectionStatus: React.ReactNode;
}

const MIN_SIDE_PX = 200;
const MAX_SIDE_PX = 700;
const DEFAULT_SIDE_PX = 320;
const STORAGE_KEY = 'agent-console:side-width';

function clamp(n: number): number {
  return Math.max(MIN_SIDE_PX, Math.min(MAX_SIDE_PX, n));
}

function readStoredWidth(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return clamp(parseInt(raw, 10));
  } catch {
    // localStorage unavailable (SSR or private browsing)
  }
  return DEFAULT_SIDE_PX;
}

/**
 * Root layout. The vertical divider between the chat area and the right
 * side-panel is draggable; width is clamped to [200, 700] px and persisted
 * to localStorage.
 */
export function AppLayout({ chat, timeline, context, connectionStatus }: AppLayoutProps): React.ReactElement {
  const [sideWidth, setSideWidth] = useState(DEFAULT_SIDE_PX);

  // Hydrate from localStorage after mount (avoids SSR mismatch).
  useEffect(() => {
    setSideWidth(readStoredWidth());
  }, []);

  // Drag state lives entirely in refs so none of the event handlers need to
  // be recreated during a drag (no stale closures, no deps churn).
  const draggingRef = useRef(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(DEFAULT_SIDE_PX);
  const sideWidthRef = useRef(sideWidth);
  sideWidthRef.current = sideWidth;

  const handleDividerMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    startXRef.current = e.clientX;
    startWidthRef.current = sideWidthRef.current;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, []);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      // Moving the mouse left (negative delta) increases the side-panel width.
      const next = clamp(startWidthRef.current - (e.clientX - startXRef.current));
      sideWidthRef.current = next;
      setSideWidth(next);
    };

    const onUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      try {
        localStorage.setItem(STORAGE_KEY, String(sideWidthRef.current));
      } catch {
        // ignore
      }
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  }, []); // runs once — handlers read from refs, no deps needed

  return (
    <div className="flex h-screen w-full overflow-hidden">
      {connectionStatus}

      {/* Chat — grows to fill remaining space */}
      <div className="flex-1 min-w-0 h-full">{chat}</div>

      {/* Drag handle — 8 px grab zone, 1 px visual line */}
      <div
        onMouseDown={handleDividerMouseDown}
        role="separator"
        aria-label="Resize side panel"
        aria-orientation="vertical"
        className="w-2 shrink-0 h-full cursor-col-resize group flex items-stretch"
      >
        <div className="w-px h-full mx-auto bg-[hsl(var(--border))] group-hover:bg-sky-500/60 transition-colors" />
      </div>

      {/* Side panel — fixed pixel width, set by drag */}
      <div
        style={{ width: sideWidth }}
        className="shrink-0 h-full flex flex-col min-w-0"
      >
        <div className="flex-1 min-h-0 overflow-hidden">{timeline}</div>
        <div className="flex-1 min-h-0 overflow-hidden border-t border-[hsl(var(--border))]">{context}</div>
      </div>
    </div>
  );
}
