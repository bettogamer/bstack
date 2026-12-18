#!/usr/bin/env node
'use strict';
// bstack · UserPromptSubmit hook.
// Tells the agent when the session's context has grown past the size where a fresh session works
// better and costs less. It measures the context of the last model call, not the tokens the
// session has spent in total. It says so once per step (150k, 200k, 250k...) and never blocks a
// prompt: what it prints is added to the agent's context. Fails silent.
//
//   BSTACK_SESSION_BIG   threshold in tokens (default 150000); 0 turns the notice off.

const fs = require('fs');
const os = require('os');
const path = require('path');

const BIG = 150000;
const STEP = 50000;
const TAIL_BYTES = 1024 * 1024;

function threshold(env = process.env) {
  const raw = env.BSTACK_SESSION_BIG;
  if (raw === undefined || raw === '') return BIG;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : BIG;
}

// The context of the last model call of the main thread in these transcript lines, or 0.
function lastContext(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.includes('"usage"')) continue;
    let r;
    try { r = JSON.parse(line); } catch (_) { continue; }
    if (!r || r.type !== 'assistant' || r.isSidechain || !r.message || !r.message.usage) continue;
    const u = r.message.usage;
    const ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    if (ctx > 0) return ctx;
  }
  return 0;
}

// The end of a file as lines. The first line may be cut: it fails to parse and is skipped.
function tailLines(file, bytes = TAIL_BYTES) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, bytes);
    const buf = Buffer.allocUnsafe(length);
    fs.readSync(fd, buf, 0, length, size - length);
    return buf.toString('utf8').split('\n');
  } finally { fs.closeSync(fd); }
}

// Which step the context is on: -1 below the threshold, 0 from the threshold, 1 one STEP above...
const stepOf = (context, big) => (big > 0 && context >= big ? Math.floor((context - big) / STEP) : -1);

// What to say, or null. `said` is the last step a notice was given for (-1: none yet).
function notice(context, big, said) {
  const step = stepOf(context, big);
  if (step < 0 || step <= said) return null;
  const k = (n) => Math.round(n / 1000) + 'k';
  return 'bstack [session-size]: the context of this session is at ' + k(context) + ' tokens (threshold ' +
    k(big) + '). Past this size the model reasons worse and every step costs more. Answer this prompt, ' +
    'finish the step in progress and do not start another task in this session. Then tell the owner ' +
    'the session is large, write the handoff where the project keeps it (what is done, what is ' +
    'verified, what comes next, the files that matter; point to plans and commits instead of ' +
    'repeating them) and propose to continue in a new session.';
}

const stateFile = (sessionId) => path.join(os.tmpdir(), 'bstack-session-size-' + String(sessionId).replace(/[^\w-]/g, '_'));

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const big = threshold();
  if (!input || typeof input.transcript_path !== 'string' || big === 0) return;
  const context = lastContext(tailLines(input.transcript_path));
  const state = stateFile(input.session_id || path.basename(input.transcript_path));
  let said = -1;
  try { said = Number(fs.readFileSync(state, 'utf8')); if (!Number.isInteger(said)) said = -1; } catch (_) { /* none yet */ }
  const step = stepOf(context, big);
  // After a compaction the context is small again: the next time it grows, say so again.
  if (step < said) { try { fs.writeFileSync(state, String(step)); } catch (_) { /* best effort */ } return; }
  const text = notice(context, big, said);
  if (!text) return;
  try { fs.writeFileSync(state, String(step)); } catch (_) { /* best effort */ }
  process.stdout.write(text + '\n');
}

if (require.main === module) {
  try { main(); } catch (_) { /* never in the way of a prompt */ }
  process.exit(0);
}

module.exports = { BIG, STEP, threshold, lastContext, tailLines, stepOf, notice, stateFile };
