#!/usr/bin/env node
'use strict';
// bstack-web · pull request gate (PreToolUse hook).
// Rule: a pull request is opened only on code that passed the project's full check. When a
// command opens one (`gh pr create`) in a web project, the commit it would publish must carry a
// green stamp written by scripts/check.js; otherwise the command is blocked and the agent is
// told to run the check. Only acts in a repository whose package.json declares a check.
// Fails open: an error of our own never stops the work.

const fs = require('fs');
const path = require('path');
const checks = require('../scripts/check.js');

const GH_PR_CREATE = /\bgh(?:\.exe)?\s+pr\s+create\b/i;
const CHECK_SCRIPT = path.join(__dirname, '..', 'scripts', 'check.js');

// Everything that is text rather than command: heredoc bodies and quoted strings.
function neutralize(command) {
  return command
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n[ \t]*\2\b/g, ' H ')
    .replace(/@(['"])[\s\S]*?\n\1@/g, ' Q ');
}
const stripQuotes = (s) => s.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, 'Q');

// The directory the pull request is opened from: the last `cd <dir>` before `gh pr create`
// in the same command, or the session's directory.
function targetDir(command, cwd) {
  const at = command.search(GH_PR_CREATE);
  const before = at < 0 ? '' : command.slice(0, at);
  let dir = cwd;
  const re = /(?:^|[;&|\n]\s*)(?:cd|Set-Location|pushd)\s+("([^"]+)"|'([^']+)'|(\S+))/gi;
  let m;
  while ((m = re.exec(before)) !== null) {
    let to = m[2] || m[3] || m[4];
    if (to.startsWith('~')) to = path.join(process.env.HOME || process.env.USERPROFILE || '', to.slice(1));
    dir = path.resolve(dir, to);
  }
  return dir;
}

// Returns null to allow, or the reason for blocking.
function evaluate(command, cwd) {
  if (typeof command !== 'string' || !GH_PR_CREATE.test(stripQuotes(neutralize(command)))) return null;
  const dir = targetDir(neutralize(command), cwd);
  if (!fs.existsSync(dir)) return null;
  const root = checks.repoRoot(dir);
  if (!root || !checks.isWebProject(root)) return null;
  const head = checks.headTree(root);
  if (head === null) return null;
  const cover = checks.stampCovers(root, head);
  if (cover.ok) return null;
  return 'This command opens a pull request, and the commit it would publish has not passed the full check: ' +
    cover.why + '. Run `node "' + CHECK_SCRIPT + '" --repo "' + root + '"`, commit whatever it makes you fix, and open the ' +
    'pull request when it prints "Verdict: PASS". The stamp covers the committed code, so uncommitted edits do not count. ' +
    'Do not open the pull request another way.';
}

function main() {
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (_) { return; }
  if (!input || input.hook_event_name !== 'PreToolUse') return;
  const reason = evaluate(input.tool_input && input.tool_input.command, input.cwd || process.cwd());
  if (!reason) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'bstack-web [check-before-pr]: blocked. ' + reason,
    },
  }));
}

if (require.main === module) {
  try { main(); } catch (_) { /* fail open */ }
  process.exit(0);
}

module.exports = { evaluate, targetDir };
