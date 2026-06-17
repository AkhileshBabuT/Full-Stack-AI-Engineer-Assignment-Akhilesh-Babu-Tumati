import { create } from 'zustand';
import type {
  ConnectionState,
  ContextSnapshotMessage,
  ServerMessage,
} from '@/lib/protocol';
import { connectionReducer, type ConnectionAction } from '@/lib/connectionMachine';

export type ProcessedEvent = ServerMessage & { receivedAt: number };

export interface AgentStore {
  // Connection
  connectionState: ConnectionState;
  setConnectionState: (state: ConnectionState) => void;
  /** Drive connectionState through the named state machine (connectionMachine.ts). */
  dispatchConnection: (action: ConnectionAction) => void;

  // Current turn
  currentTurnId: string | null;
  startNewTurn: (turnId: string) => void;

  // Event log (append-only, all processed events in order for the timeline)
  eventLog: ProcessedEvent[];
  appendEvent: (event: ProcessedEvent) => void;
  clearEventLog: () => void;

  // Context snapshots per context_id
  contextVersions: Record<string, ContextSnapshotMessage[]>;
  addContextSnapshot: (snapshot: ContextSnapshotMessage) => void;

  // Highlight/focus for bidirectional timeline<->chat linking
  focusedId: string | null; // call_id or seq string
  setFocusedId: (id: string | null) => void;

  // renderedSeq watermark for RESUME (highest seq the DOM has fully rendered)
  renderedSeq: number;
  advanceRenderedSeq: (seq: number) => void;
  resetRenderedSeq: () => void;
}

export const useAgentStore = create<AgentStore>((set) => ({
  // Connection
  connectionState: 'disconnected',
  setConnectionState: (state) => set({ connectionState: state }),
  dispatchConnection: (action) =>
    set((s) => ({ connectionState: connectionReducer(s.connectionState, action) })),

  // Current turn
  currentTurnId: null,
  startNewTurn: (turnId) => set({ currentTurnId: turnId }),

  // Event log
  eventLog: [],
  appendEvent: (event) =>
    set((s) => ({ eventLog: [...s.eventLog, event] })),
  clearEventLog: () => set({ eventLog: [] }),

  // Context snapshots
  contextVersions: {},
  addContextSnapshot: (snapshot) =>
    set((s) => {
      const existing = s.contextVersions[snapshot.context_id] ?? [];
      return {
        contextVersions: {
          ...s.contextVersions,
          [snapshot.context_id]: [...existing, snapshot],
        },
      };
    }),

  // Focus
  focusedId: null,
  setFocusedId: (id) => set({ focusedId: id }),

  // Rendered seq watermark
  renderedSeq: -1,
  advanceRenderedSeq: (seq) =>
    set((s) => ({ renderedSeq: Math.max(s.renderedSeq, seq) })),
  resetRenderedSeq: () => set({ renderedSeq: -1 }),
}));
