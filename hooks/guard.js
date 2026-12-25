#!/usr/bin/env node
'use strict';
// bstack · PreToolUse hook.
// Runs the tool call through every rule in rules/ that applies to that tool; the first one that
// fires blocks the call and tells the agent why. Fails open: an error of our own never stops the work.

const fs = require('fs');
const path = require('path');

const RULES = [
  require('./rules/no-push.js'),
  require('./rules/no-unasked-sign.js'),
  require('./rules/no-ai-attribution.js'),
  require('./rules/no-unbounded-read.js'),
  require('./rules/no-hook-bypass.js'),
  require('./rules/no-unasked-approval.js'),
  require('./rules/no-unasked-merge.js'),
  require('./rules/no-unasked-waiver.js'),
  require('./rules/check-before-pr.js'),
  require('./rules/review-before-pr.js'),
  require('./rules/proof-before-pr.js'),
];

// Returns null to allow, or { rule, reason }. A rule is told the tool: PowerShell and bash do not
// read a command line the same way.
function evaluate(toolName, toolInput, ctx, rules = RULES) {
  for (const rule of rules) {
    if (!rule.tools.includes(toolName)) continue;
    let reason = null;
    try { reason = rule.check(toolInput, ctx, toolName); } catch (_) { /* broken rule: does not block */ }
    if (reason) return { rule: rule.name, reason };
  }
  return null;
}

// Counts lines, stopping as soon as `cap` is reached.
function countLines(file, cap) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(64 * 1024);
    let lines = 0, n, last = 10;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      for (let i = 0; i < n; i++) if (buf[i] === 10 && ++lines >= cap) return lines;
      last = buf[n - 1];
    }
    return last === 10 ? lines : lines + 1;
  } finally { fs.closeSync(fd); }
}

// The text of the most recent prompt the owner typed in this session, or null.
function lastOwnerPrompt(transcript) {
  if (typeof transcript !== 'string' || transcript === '') return null;
  const lines = fs.readFileSync(transcript, 'utf8').split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"human"')) continue;
    let r;
    try { r = JSON.parse(lines[i]); } catch (_) { continue; }
    if (!r || r.type !== 'user' || r.isMeta || r.isSidechain || !r.origin || r.origin.kind !== 'human' || !r.message) continue;
    const c = r.message.content;
    if (typeof c === 'string') return c;
    if (!Array.isArray(c)) continue;
    return c.map((b) => (b && b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('\n');
  }
  return null;
}

function main() {
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (_) { return; }
  if (!input) return;
  const cwd = input.cwd || process.cwd();
  const abs = (f) => path.resolve(cwd, f);
  const hit = evaluate(input.tool_name, input.tool_input, {
    cwd,
    projectDir: process.env.CLAUDE_PROJECT_DIR || null,
    readFile: (f) => fs.readFileSync(abs(f), 'utf8'),
    countLines: (f, cap) => countLines(abs(f), cap),
    lastOwnerPrompt: () => lastOwnerPrompt(input.transcript_path),
  });
  if (!hit) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'bstack [' + hit.rule + ']: blocked. ' + hit.reason,
    },
  }));
}

if (require.main === module) {
  try { main(); } catch (_) { /* fail open */ }
  process.exit(0);
}

module.exports = { RULES, evaluate, countLines, lastOwnerPrompt };
