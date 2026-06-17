# DECISIONS.md

Design rationale for the Agent Console, covering the five required design
prompts plus protocol failure modes discovered while implementing against
the real (chaos-mode) agent server.

## 1. Seq-Based Ordering & Deduplication

- **Data structure**: a sliding-window ordering buffer — `Map<number, ServerMessage>`
  for held (not-yet-releasable) messages, `Set<number>` of seen seqs for
  dedup, and a single `number` watermark for the next expected seq.
- **Why**: seq resets per turn, reorder is bounded (a small window, not
  unbounded), and duplicates always carry the seq they were first sent
  with. A watermark-based sliding window is O(1) per incoming message
  (no re-scan of history), drains in a single pass whenever the watermark
  advances, and naturally absorbs per-turn resets because `buffer.reset()`
  is called on every new `USER_MESSAGE` — there is no global seq space to
  reconcile across turns.
- **Rejected alternative**: buffering everything and sorting before render.
  Sorting is O(n log n) per flush and reintroduces the layout-shift problem
  this design exists to avoid (see §2) — already-rendered content would
  need to be re-ordered after the fact.

## 2. Layout Shift Prevention

- **Segment model**: a streaming response is a list of segments. Once a
  text segment is "closed" (a `TOOL_CALL` arrives, ending the run of
  tokens), it becomes immutable. Only the single *live* cursor text segment
  ever mutates. Closed segments and tool cards get stable React keys
  (`seq` of the first event in the segment) and are wrapped in
  `React.memo`, so once frozen they never re-render, and therefore never
  shift.
- **Tool cards reserve layout from first paint**: a card is rendered with
  a fixed `min-height` the instant the `TOOL_CALL` arrives (pending state),
  and the pending → done transition replaces *inner* content only — the
  card's box and its position in flow never change. Nothing above or
  beside it is forced to reflow.
- **Net effect**: the only DOM node that mutates on every token is the
  trailing cursor span; everything else in the document is append-only.

## 3. Reconnection State Recovery

- **Key insight**: the `RESUME { last_seq }` value must reflect what the
  DOM has actually rendered (consumed), not merely what the socket
  received. A message can be received and pass through the ordering
  buffer's dedup/reorder logic without yet being committed to the screen.
  The store tracks this explicitly as `renderedSeq`, a watermark advanced
  exclusively by the `ChatPanel` renderer inside its `useEffect` drain loop
  — after the React commit, never by the socket or ordering-buffer layer.
- **On reconnect**: the very first message on the new socket is
  `RESUME { last_seq: renderedSeq }`. Replayed events flow through the
  *same* ordering buffer used for live traffic, so duplicates already seen
  before the drop are silently dropped by the seq `Set`, and the stream
  machine stitches new segments onto the existing ones by `streamId`/`seq`
  rather than re-rendering from scratch.
- **Per-turn scoping**: `renderedSeq` resets to `-1` on every new
  `USER_MESSAGE` (mirroring the server's per-turn seq reset), so a
  cross-turn reconnect never sends a stale seq number left over from a
  previous conversation turn into the new turn's seq space.

## 4. 50 Concurrent Agent Streams (Ops Dashboard)

- **Per-stream state isolation**: each stream gets its own `streamMachine`
  reducer instance, its own ordering buffer, and its own slice of the
  event log. The Zustand store would be re-keyed from a flat `eventLog`
  array to `Record<streamId, ProcessedEvent[]>` so 50 streams don't
  contend on one array identity and trigger 50x re-renders per append.
- **One socket, not fifty**: a single multiplexed WebSocket with a
  `stream_id`-tagged routing layer is dramatically cheaper than 50
  WebSocket connections (connection limits, TCP overhead, browser socket
  caps) — the ordering buffer per stream is small and stateless enough that
  fan-out happens entirely in the routing layer, not at the transport.
- **Virtualized grid**: `@tanstack/react-virtual` (already in use for the
  timeline) applied across the grid of 50 panels — only panels currently
  scrolled into view mount their live DOM subtree; off-screen panels keep
  state in the store but render a lightweight placeholder.
- **Backpressure**: 50 streams at ~30 tokens/sec is 1,500 events/sec
  system-wide. The timeline view is the bottleneck, not the chat — the
  existing token-grouping projection (collapsing runs of `TOKEN` events
  into one updating row) is non-negotiable at this scale; without it the
  virtualizer would be re-measuring rows 1,500 times/sec.

## 5. 100x Longer Responses (Document Generation)

- **Text accumulation**: today, text segments accumulate as plain JS
  strings (fine at chat-message scale). At 100x length (100KB+ per
  response) string concatenation becomes O(n) per append and a single
  giant string forces one massive re-render. The fix is a chunked
  rope/string-builder: an append-only linked list of fixed-size buffers,
  giving O(1) append and only paying the O(n) materialization cost when
  something actually needs to read the full text (e.g. copy-to-clipboard).
- **Chat virtualization**: the message list needs row virtualization too —
  a single 100KB text block must not mount as one giant `<pre>`; it needs
  to be windowed by line/paragraph the same way the timeline windows by
  row.
- **Timeline storage**: never store full token text verbatim in the event
  log at this scale — only `seq`, `stream_id`, and a byte offset into the
  rope. "Expand token group" in the timeline becomes a lazy read from the
  rope rather than holding a second copy of the text in memory.
- **Memory ceiling**: cap per-turn event log size (e.g. 10,000 events);
  entries beyond the cap drop their text payload but retain metadata
  (seq, type, timestamps) so the timeline stays navigable while the chat
  transcript remains fully readable via the rope, and the timeline itself
  is paginated rather than holding everything live.

## Discovered Protocol Failure Modes

### The TOOL_ACK Timeout Race

The server waits exactly 5 seconds for a `TOOL_ACK` before sending
`TOOL_RESULT` anyway and logging a "protocol violation," while the
assignment spec calls for a 2-second client ACK. Under chaos-mode reorder,
it's possible for a `TOOL_CALL` to *arrive* at the client after its
`TOOL_RESULT` — correctly re-sorted by the ordering buffer once both are
in hand, but only if the reorder delay is within the buffer's flush
window. Our defenses: (1) the ACK is sent the instant the `TOOL_CALL` frame arrives
off the wire, decoupled from the per-turn ordering buffer — so a chaos-reordered
or held frame does not eat into the 2-second window waiting for seq gaps to fill;
a per-turn `ackedCallIdsRef` Set prevents double-acking if the frame is
duplicated under chaos; (2) the stream machine tolerates a
`TOOL_RESULT` arriving before its `TOOL_CALL` by stashing the result and
applying it once the call's card is created. The remaining gap: if chaos
reorder delays a `TOOL_CALL` more than 5 seconds past when the server
already sent the `TOOL_RESULT`, the server has already logged a violation
before the client could possibly have ACKed. This is a protocol design
gap — the ACK timeout should be measured from the client's observed
receipt time, not the server's send time, or the server should suppress
the violation log when the matching `RESUME`/replay shows the client never
actually received the call before the deadline.

### RESUME Does Not Resume the Generator

After a connection drop, the server replays only already-recorded history
on `RESUME` — it does **not** restart the aborted async generator that was
producing the response. Practically: if the drop happened mid-stream
before `STREAM_END` was ever generated, no further tokens or
`STREAM_END` will arrive, ever, on that turn. The client has to detect and
handle this gracefully rather than spin forever: a bounded timeout (e.g.
5 seconds after replay completes with no new events arriving) marks the
stream "interrupted" and re-enables the composer instead of leaving the UI
stuck in a perpetual "streaming" state. Tool cards that were pending at
the moment of the drop will remain pending permanently if their
`TOOL_RESULT` had not yet been emitted server-side before the drop — the
client surfaces these as "interrupted," not as an infinite spinner.

## Recording & Compliance Tooling

### Chaos Scenario On-Screen Overlay (US-6)

- **Mechanism**: a fixed-position badge subscribed to the existing Zustand
  store, deriving the active scenario label from already-tracked state rather
  than from a manual annotation tool — so labels appear "as it happens" with
  no operator action mid-take.
- **Auto-detected (store-derivable)**: four of five scenarios recover from
  state the store already holds — *connection drop* (`connectionState` enters
  `reconnecting`/`resuming`); *rapid tool calls* (two `TOOL_CALL` events sharing
  a `stream_id` with no interleaving `TOOL_RESULT` in the event log); *oversized
  context* (a `CONTEXT_SNAPSHOT` whose `data` byte-size crosses 500KB — the size
  the panel already measures for virtualization); *corrupt heartbeat* (a `PING`
  event carrying an empty `challenge`).
- **Not store-derivable (out-of-order tokens)**: by design the ordering buffer
  reorders before anything reaches the store, so reorder is erased by the time
  the overlay could read it — the same property that makes the timeline a pure
  projection (timeline-F3). Rather than instrument the buffer purely to paint a
  badge (which would widen this slice from a pure store-reader into a buffer
  change), reorder stays verbally narrated during the recording.
- **Manual override, not manual primary**: a keyboard toggle (keys 1–5) forces
  or corrects a label on camera; key 0 / Escape clears it. It is never the
  primary path — four of the five scenarios don't need it.
- **Rejected alternative**: pure keyboard-triggered labels. Requires firing the
  right label at the right token boundary while simultaneously triggering chaos
  and narrating; error-prone live, and abandons the "no manual annotation" goal
  for the four scenarios that don't need it.

### `/log` Compliance Checker Script (US-10)

- **Form**: a standalone `scripts/check-log.mjs` that `GET`s
  `http://localhost:4747/log`, parses the recorded-event array, and prints a
  per-criterion pass/fail — deliberately not an in-app feature. It runs in the
  terminal against the server's own record of what the client did, the exact
  surface the graders use (Protocol compliance, 25%).
- **Why separate from the overlay**: different runtime (Node/terminal vs
  browser/React), different location (`scripts/` vs `agent-console/src/`),
  different verification story, independently shippable.
- **Checks**: PONG timeliness (no `PONG_TIMEOUT` violations — live evidence
  drove foundation-F1), `TOOL_ACK` presence/timing (no `TOOL_ACK_TIMEOUT`),
  `RESUME.last_seq` validity after a drop, and `CONNECTION_TERMINATED` count.
- **Honest limit**: "no dup double-rendered" is a DOM property the `/log`
  cannot attest — the endpoint sees protocol frames, not React commits. The
  script verifies the protocol-side proxy and explicitly flags that
  double-render must still be confirmed visually.

### Screenshots + Chaos Recording (HITL deliverable)

- **Not skippable**: the recording is mandatory and the three screenshots are a
  required README deliverable — the single largest rejection risk on the rubric.
- **Stub, don't defer silently**: README ships with three labeled screenshot
  slots pre-captioned with the exact keyword and panel to capture (`report` →
  chat + tool card; the trace timeline; `report`/`schema` → context diff), plus
  a placeholder recording link. The human step degrades to "record, drop files
  in, paste link."
