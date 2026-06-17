# Agent Console — Implementation

## Architecture Summary
The Agent Console is built as a streaming state machine on top of a singleton WebSocket transport.
Protocol handling (ordering, deduplication, heartbeat, reconnection) lives in a non-React module
layer that feeds a Zustand event log; React components are projections over that log via selectors.
The streaming chat uses a per-response useReducer state machine (not useEffect chains) to model
the text/tool-call segment interleave, guaranteeing no layout shift or text duplication under any
arrival order.

## Connection State Machine

```
disconnected ──CONNECT──▶ connecting ──SOCKET_OPEN──▶ connected
                                                           │
                                              USER_MESSAGE/first TOKEN
                                                           ▼
                                                       streaming ◀─────────────┐
                                                           │                   │
                                                      TOOL_CALL           TOOL_RESULT
                                                           ▼                   │
                                                    tool_call_pending ─────────┘
                                                           │
                                                      STREAM_END
                                                           ▼
                                                       connected

Any state ──SOCKET_CLOSE/ERROR──▶ reconnecting ──SOCKET_OPEN──▶ resuming ──REPLAY_DONE──▶ connected
```

## Running the App

```bash
# 1. Start the agent server (Docker)
cd agent-server
docker build -t agent-server .
docker run -p 4747:4747 agent-server           # normal mode
docker run -p 4747:4747 agent-server --mode chaos  # chaos mode

# 2. Or run agent-server directly (Node.js 20+)
cd agent-server && npm install && npm run dev

# 3. Start the console
cd agent-console
npm install
npm run dev    # http://localhost:3000

# 4. Run tests
cd agent-console && npm test
```

## Test Keywords (deterministic server scripts)
- `hello` — simple response, no tools
- `report` or `q3` — 1 tool call + 2 context snapshots (diff visible in inspector)
- `analyze` — 2 sequential tool calls (stacked cards)
- `lookup` or `find` — tool call before any tokens
- `schema` or `database` — ~550KB context snapshot (tests virtualization)
- `long` or `detailed` — many tokens (tests timeline grouping + reconnection survival)

## Screenshots

### Full console — streamed response, trace timeline, and context diff

> Send `report`: the chat panel shows partial streamed text frozen above a `lookup_metric` tool call card with the result filled in; the timeline panel on the right shows grouped token rows, a TOOL_CALL row, a TOOL_RESULT row, and a CONTEXT_SNAPSHOT row; the context panel (scrubbed to the second snapshot) highlights added/changed keys in the diff view.

![Agent Console — chat, timeline, and context inspector](chat-timeline-context.png)

## Chaos Mode Recording

> **Mandatory deliverable.** See Task 5 in the assignment spec.

<!-- TODO: paste recording link here -->
Recording: _[Loom link: https://www.loom.com/share/df22479e062d440299c00c8f5692fa9c]_

Five labeled scenarios:
1. Connection drop mid-stream → reconnect → stitched continuation (`long`)
2. Out-of-order tokens → correct chat text (narrated; ordering buffer erases raw order before the store sees it)
3. Rapid tool calls → both cards render and resolve without duplication (`analyze`)
4. Oversized context snapshot → inspector stays interactive (`schema`)
5. Corrupt heartbeat → no crash, no disconnect

## Compliance Check

After a chaos session, run:

```bash
node scripts/check-log.mjs
```

Fetches `GET http://localhost:4747/log` and prints pass/fail for:
- PONG timeliness (no `PONG_TIMEOUT`)
- TOOL_ACK timeliness (no `TOOL_ACK_TIMEOUT`)
- RESUME correctness after drops
- No `CONNECTION_TERMINATED`
- No duplicate TOOL_ACKs
