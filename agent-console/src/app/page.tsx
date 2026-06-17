'use client';

import { useAgentSocket } from '@/hooks/useAgentSocket';
import { ChatPanel } from '@/components/chat/ChatPanel';
import { TimelinePanel } from '@/components/timeline/TimelinePanel';
import { ContextPanel } from '@/components/context/ContextPanel';
import { ConnectionStatus } from '@/components/layout/ConnectionStatus';
import { ErrorBoundary } from '@/components/layout/ErrorBoundary';
import { AppLayout } from '@/components/layout/AppLayout';
import { ChaosOverlay } from '@/components/layout/ChaosOverlay';

/**
 * Top-level page. Owns the single useAgentSocket() instance for the whole
 * app — that hook holds a singleton ordering buffer + reconnection
 * controller, so it must be called exactly once or every server message
 * would be double-processed. The resulting transport state/handlers are
 * threaded down into ChatPanel as props; ConnectionStatus reads the same
 * state directly.
 *
 * Each panel is wrapped in its own ErrorBoundary so a crash in one region
 * (e.g. a malformed context snapshot blowing up the tree view) can't take
 * down the rest of the console.
 */
export default function Home(): React.ReactElement {
  const { connectionState, sendMessage, sendToolAck, reconnectAttempts, nextDelayMs } = useAgentSocket();

  return (
    <>
    <ChaosOverlay />
    <AppLayout
      connectionStatus={
        <ErrorBoundary label="ConnectionStatus">
          <ConnectionStatus
            connectionState={connectionState}
            reconnectAttempts={reconnectAttempts}
            nextDelayMs={nextDelayMs}
          />
        </ErrorBoundary>
      }
      chat={
        <ErrorBoundary label="ChatPanel">
          <ChatPanel
            connectionState={connectionState}
            sendMessage={sendMessage}
            sendToolAck={sendToolAck}
          />
        </ErrorBoundary>
      }
      timeline={
        <ErrorBoundary label="TimelinePanel">
          <TimelinePanel />
        </ErrorBoundary>
      }
      context={
        <ErrorBoundary label="ContextPanel">
          <ContextPanel />
        </ErrorBoundary>
      }
    />
    </>
  );
}
