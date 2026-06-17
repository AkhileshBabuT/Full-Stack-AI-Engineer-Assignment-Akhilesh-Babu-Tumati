#!/usr/bin/env node
/**
 * check-log.mjs — PRD-5 compliance checker
 *
 * Fetches GET http://localhost:4747/log and validates protocol compliance
 * against the grading criteria (Protocol compliance, 25%).
 *
 * Usage:
 *   node scripts/check-log.mjs
 *   node scripts/check-log.mjs --url http://localhost:4747
 */

const BASE_URL = (() => {
  const idx = process.argv.indexOf('--url');
  return idx !== -1 ? process.argv[idx + 1] : 'http://localhost:4747';
})();

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

function pass(label) { console.log(`  ${GREEN}✓${RESET} ${label}`); }
function fail(label) { console.log(`  ${RED}✗${RESET} ${label}`); }
function warn(label) { console.log(`  ${YELLOW}⚠${RESET} ${label}`); }

async function main() {
  console.log(`\n${BOLD}Agent Console — Protocol Compliance Check${RESET}`);
  console.log(`Fetching ${BASE_URL}/log …\n`);

  let entries;
  try {
    const res = await fetch(`${BASE_URL}/log`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    entries = await res.json();
  } catch (err) {
    console.error(`${RED}Failed to fetch /log: ${err.message}${RESET}`);
    console.error('Is the agent-server running? (npm run dev in agent-server/)');
    process.exit(1);
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    warn('Log is empty — run the app and send a few messages first.');
    process.exit(0);
  }

  console.log(`Log entries: ${entries.length}\n`);

  let exitCode = 0;

  // ── Criterion 1: PONG timeliness ──────────────────────────────────────────
  console.log(`${BOLD}1. PONG timeliness${RESET}`);
  const pongTimeouts = entries.filter((e) => e.type === 'PONG_TIMEOUT');
  const pongs = entries.filter((e) => e.type === 'PONG' && e.verdict === 'ok');
  if (pongTimeouts.length === 0) {
    pass(`No PONG_TIMEOUT violations (${pongs.length} timely PONGs)`);
  } else {
    fail(`${pongTimeouts.length} PONG_TIMEOUT violation(s) found`);
    for (const t of pongTimeouts) {
      console.log(`     challenge=${t.data?.challenge ?? '?'} missed_count=${t.data?.missed_count ?? '?'}`);
    }
    exitCode = 1;
  }

  // ── Criterion 2: TOOL_ACK timeliness ──────────────────────────────────────
  console.log(`\n${BOLD}2. TOOL_ACK timeliness${RESET}`);
  const ackTimeouts = entries.filter((e) => e.type === 'TOOL_ACK_TIMEOUT');
  const acks = entries.filter((e) => e.type === 'TOOL_ACK' && e.verdict === 'ok');
  if (ackTimeouts.length === 0) {
    pass(`No TOOL_ACK_TIMEOUT violations (${acks.length} timely ACKs)`);
  } else {
    fail(`${ackTimeouts.length} TOOL_ACK_TIMEOUT violation(s) found`);
    for (const t of ackTimeouts) {
      console.log(`     call_id=${t.data?.call_id ?? '?'}`);
    }
    exitCode = 1;
  }

  // ── Criterion 3: RESUME correctness after drops ────────────────────────────
  console.log(`\n${BOLD}3. RESUME after connection drop${RESET}`);
  const terminations = entries.filter((e) => e.type === 'CONNECTION_TERMINATED');
  const resumes = entries.filter((e) => e.type === 'RESUME');

  if (terminations.length === 0 && resumes.length === 0) {
    warn('No CONNECTION_TERMINATED or RESUME entries — run chaos mode to exercise this path');
  } else if (terminations.length > 0 && resumes.length === 0) {
    fail(`${terminations.length} CONNECTION_TERMINATED but no RESUME sent — reconnection did not fire`);
    exitCode = 1;
  } else {
    // Pair each RESUME with the termination that preceded it
    let badResumes = 0;
    for (const resume of resumes) {
      const lastSeq = resume.data?.last_seq ?? -1;
      // A RESUME with last_seq === -1 is only acceptable if there was no prior traffic
      const precedingTraffic = entries.some(
        (e) => e.timestamp < resume.timestamp && e.type === 'USER_MESSAGE',
      );
      if (lastSeq === -1 && precedingTraffic) {
        fail(`RESUME sent last_seq=-1 after prior USER_MESSAGE — watermark not tracked`);
        badResumes++;
        exitCode = 1;
      }
    }
    if (badResumes === 0) {
      pass(
        `${resumes.length} RESUME(s) sent after ${terminations.length} drop(s); ` +
        `last_seq values: [${resumes.map((r) => r.data?.last_seq ?? '?').join(', ')}]`,
      );
    }
  }

  // ── Criterion 4: No CONNECTION_TERMINATED ─────────────────────────────────
  console.log(`\n${BOLD}4. Connection stability${RESET}`);
  if (terminations.length === 0) {
    pass('No CONNECTION_TERMINATED entries');
  } else {
    const reasons = terminations.map((e) => e.data?.reason ?? 'unknown');
    fail(`${terminations.length} CONNECTION_TERMINATED: [${reasons.join(', ')}]`);
    exitCode = 1;
  }

  // ── Criterion 5: Duplicate seq handling (protocol-side proxy) ─────────────
  console.log(`\n${BOLD}5. Duplicate-seq absorption (protocol-side)${RESET}`);
  // The /log records TOOL_ACK per call_id; double-ACKing a call_id is evidence
  // the client double-rendered (sent ACK twice for same tool call).
  const ackCallIds = acks.map((e) => e.data?.call_id).filter(Boolean);
  const ackDups = ackCallIds.filter((id, i) => ackCallIds.indexOf(id) !== i);
  if (ackDups.length === 0) {
    pass('No duplicate TOOL_ACKs (no double-render evidence on protocol side)');
    warn('Double-render of token text is a DOM property — confirm visually in the browser');
  } else {
    fail(`Duplicate TOOL_ACKs for call_id(s): [${[...new Set(ackDups)].join(', ')}]`);
    exitCode = 1;
  }

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log(`\n${BOLD}─────────────────────────────────────────${RESET}`);
  if (exitCode === 0) {
    console.log(`${GREEN}${BOLD}All checks passed.${RESET}\n`);
  } else {
    console.log(`${RED}${BOLD}One or more checks failed — see above.${RESET}\n`);
  }

  process.exit(exitCode);
}

main();
