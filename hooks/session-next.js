#!/usr/bin/env node
'use strict';
// bstack · SessionStart hook.
// When the session opens in a project with a change under way, or with a plan that has a phase
// to open, it puts what the records say in
// front of the agent: the state of each step and the one that comes next. The owner used to
// carry that line from one session to the next by hand. A project that asks for a newer bstack
// than the one on the machine is told in every session, and so is a session opened in a product
// whose project is another repository: Claude Code does not load the `CLAUDE.md` of that one there. It says nothing else when no change is under
// way, in a project of no technology bstack knows, or in a project that is not set up for bstack (it has no
// `.claude/bstack.json`), so a session about something else pays nothing. What it prints
// is added to the agent's context. Fails silent: an error of our own never stops a session.

const { next } = require('../scripts/next.js');
const { toRead } = require('../scripts/lib/window.js');

const MAX = 12;
const HEAD = 'bstack: there is work under way. This is read from its records and from the plan, not remembered; when the owner says to go on, open the skill the `Next:` line names.';

// What to add to the context of a session opened in `cwd`, or null.
function notice(cwd) {
  return [records(cwd), toRead(cwd)].filter(Boolean).join('\n') || null;
}
function records(cwd) {
  const r = next({ repo: cwd });
  if (r.setUp === false) return null;
  if (r.code !== 0 || !r.flight) return r.behind ? r.lines[0] : null;
  return [HEAD].concat(r.lines.slice(0, MAX)).join('\n');
}

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { raw += c; });
  process.stdin.on('end', () => {
    try {
      let input = {};
      try { input = JSON.parse(raw || '{}'); } catch (_) { input = {}; }
      const text = notice(input.cwd || process.cwd());
      if (text) process.stdout.write(text + '\n');
    } catch (_) { /* fail silent */ }
    process.exit(0);
  });
}

module.exports = { notice, MAX };
