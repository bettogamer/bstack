#!/usr/bin/env node
'use strict';
// bstack · UserPromptSubmit hook, and PostToolUse hook of the Agent tool.
// Tells the agent when the session's context has grown past the size where a fresh session works
// better and costs less. It measures the context of the last model call, not the tokens the
// session has spent in total. It says so once per step (150k, 200k, 250k...) and never blocks a
// prompt: the full notice is added to the agent's context, and one short line is shown to the
// owner apart from the agent's answer. Fails silent.
// It also looks each time the main thread launches an agent: a session that builds a whole change
// hands out one agent after another with no prompt of the owner in between, and one reached 210k
// before anything was said. An agent that launches another is not measured: the transcript is the
// session's, and the notice is for the one who hands out the work.
// What to write for the next session is not said here: the `pause-safely` skill says it, from
// what `pause.js` prints. In a project that is not set up for bstack the notice stays short.
//
//   BSTACK_SESSION_BIG   threshold in tokens (default 150000); 0 turns the notice off.

const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../scripts/lib/config.js');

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

const ON_PROMPT = 'Answer this prompt, finish the step in progress and do not start another task in this session. ';
const ON_AGENT = 'You have just launched an agent. Wait for it, check and record what it did as the procedure you are ' +
  'following says, and launch no other in this session: what is left goes to a new one. ';

// Briefly, 2026-12-19 to 22: the notice listed what the handoff holds ("what is done, what is
// verified, what comes next"), and 45 % of the bytes of its 16 notes repeated what the records
// already say (docs/research 58). The skill starts from what the records say.
const PAUSE = 'Then tell the owner the session is large and open the `pause-safely` skill of bstack: it leaves ' +
  'the handoff the next session picks up from, with only what no record holds, and gives the last ' +
  'line of your answer, which names the step the new session opens and the model it runs on.';
const PLAIN = 'Then tell the owner the session is large, write down what the next session will not ' +
  'find in the repository, and propose to continue in a new session.';

// What to say, or null. `said` is the last step a notice was given for (-1: none yet); `doing`
// is what to finish before the handoff; `setUp` is whether the project uses bstack.
function notice(context, big, said, doing = ON_PROMPT, setUp = true) {
  const step = stepOf(context, big);
  if (step < 0 || step <= said) return null;
  const k = (n) => Math.round(n / 1000) + 'k';
  return 'bstack [session-size]: the context of this session is at ' + k(context) + ' tokens (threshold ' +
    k(big) + '). Past this size the model reasons worse and every step costs more. ' +
    doing + (setUp ? PAUSE : PLAIN);
}

// Does the session run in a project that is set up for bstack? The file is in the repository
// the session is in, or in the project that repository is the product of.
function usesBstack(cwd) {
  const here = typeof cwd === 'string' && cwd ? config.repoOf(cwd) : null;
  return Boolean(here && config.setUp(config.home(here, null, here)));
}

// The line the owner sees, apart from the agent's answer. Briefly, 2026-12-20: the agent put the
// notice in a long sentence in the middle of its answer, and the owner read past it. This one is
// short, always the same, and in the owner's language.
const forOwner = (context, big) => '⚠ bstack: sesión en ' + Math.round(context / 1000) + 'k (umbral ' +
  Math.round(big / 1000) + 'k) · termina este paso y sigue en una sesión nueva';

const stateFile = (sessionId) => path.join(os.tmpdir(), 'bstack-session-size-' + String(sessionId).replace(/[^\w-]/g, '_'));

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const big = threshold();
  if (!input || typeof input.transcript_path !== 'string' || big === 0) return;
  const afterAgent = input.hook_event_name === 'PostToolUse';
  if (afterAgent && input.agent_id) return;
  const context = lastContext(tailLines(input.transcript_path));
  const state = stateFile(input.session_id || path.basename(input.transcript_path));
  let said = -1;
  try { said = Number(fs.readFileSync(state, 'utf8')); if (!Number.isInteger(said)) said = -1; } catch (_) { /* none yet */ }
  const step = stepOf(context, big);
  // After a compaction the context is small again: the next time it grows, say so again.
  if (step < said) { try { fs.writeFileSync(state, String(step)); } catch (_) { /* best effort */ } return; }
  const text = notice(context, big, said, afterAgent ? ON_AGENT : ON_PROMPT, usesBstack(input.cwd));
  if (!text) return;
  try { fs.writeFileSync(state, String(step)); } catch (_) { /* best effort */ }
  // `additionalContext` reaches the agent; `systemMessage` is shown to the owner.
  process.stdout.write(JSON.stringify({
    systemMessage: forOwner(context, big),
    hookSpecificOutput: { hookEventName: afterAgent ? 'PostToolUse' : 'UserPromptSubmit', additionalContext: text },
  }) + '\n');
}

if (require.main === module) {
  try { main(); } catch (_) { /* never in the way of a prompt */ }
  process.exit(0);
}

module.exports = { BIG, STEP, threshold, lastContext, tailLines, stepOf, notice, forOwner, stateFile, usesBstack };
