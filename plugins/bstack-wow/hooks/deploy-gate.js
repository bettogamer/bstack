#!/usr/bin/env node
'use strict';
// bstack-wow · deploy gate (PostToolUse + Stop hook).
// Rule: the agent deploys the addon to the game folder before asking the owner to test in-game.
//  - PostToolUse (Bash, PowerShell): a deploy script ran, so the time is recorded for this repo.
//  - Stop: the closing message asks for an in-game test, and addon source is newer than the last
//    recorded deploy (or there is none), so the turn does not end: the agent is told to deploy first.
// Only acts in a repo that contains a .toc file. Fails open: an error of our own never stops the work.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

// The owner works in Spanish and the plugin ships in English, so both are matched.
const ASKS_IN_GAME = /\/reload\b|\bin[- ]?game\b|\b(?:en el|dentro del) juego\b/i;

// A deploy script by name: deploy.ps1, deploy-local.ps1, deploy_local.bat, deploy-local.sh ...
const DEPLOY_SCRIPT = /\bdeploy(?:[-_][\w-]+)?\.(?:ps1|bat|cmd|sh)\b/i;
// Commands that only look at a file: naming the script in one of these is not running it.
const READ_ONLY = /^\s*(?:cat|type|more|less|head|tail|grep|rg|findstr|select-string|get-content|gc|ls|dir|get-childitem|gci|git|code|wc|test-path|echo|write-output|write-host)\b/i;

const SOURCE_EXT = new Set(['.lua', '.toc', '.xml']);
// Folders that a deploy does not copy into the game.
const SKIP_DIRS = new Set([
  '.git', '.github', '.claude', '.vscode', 'node_modules', 'tests', 'test', 'spec', 'docs',
  'scripts', 'tools', 'dist', 'build', 'related-addons', 'related-addon',
]);
const MAX_FILES = 20000;

function asksForInGameTest(message) {
  return typeof message === 'string' && ASKS_IN_GAME.test(message);
}

function isDeployCommand(command) {
  if (typeof command !== 'string') return false;
  return command.split(/&&|\|\||[;|\n]/).some((part) => DEPLOY_SCRIPT.test(part) && !READ_ONLY.test(part));
}

// The nearest folder at or above `cwd` that holds a .git entry; `cwd` itself when there is none.
function repoRoot(cwd) {
  let dir = path.resolve(cwd);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return path.resolve(cwd);
    dir = up;
  }
}

// Walks the deployable source of the repo. Returns { hasToc, newest: [{ file, mtime }] } with the
// most recently modified files first (at most `keep`).
function scanSource(root, keep = 3) {
  const found = [];
  let hasToc = false, seen = 0;
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (seen >= MAX_FILES) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name.toLowerCase())) walk(full);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!SOURCE_EXT.has(ext)) continue;
        seen++;
        if (ext === '.toc') hasToc = true;
        try { found.push({ file: path.relative(root, full), mtime: fs.statSync(full).mtimeMs }); } catch (_) { /* gone */ }
      }
    }
  };
  walk(root);
  found.sort((a, b) => b.mtime - a.mtime);
  return { hasToc, newest: found.slice(0, keep) };
}

function stateFile(root, stateDir) {
  const key = crypto.createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 16);
  return path.join(stateDir, key + '.json');
}

function readLastDeploy(root, stateDir) {
  try { return JSON.parse(fs.readFileSync(stateFile(root, stateDir), 'utf8')).deployedAt || 0; } catch (_) { return 0; }
}

function recordDeploy(root, stateDir, now) {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(stateFile(root, stateDir), JSON.stringify({ root, deployedAt: now }));
}

// Returns null to let the turn end, or the reason to keep going.
function checkStop(input, stateDir) {
  if (input.stop_hook_active) return null; // already told once this turn: never loop
  if (!asksForInGameTest(input.last_assistant_message)) return null;
  const root = repoRoot(input.cwd || process.cwd());
  const { hasToc, newest } = scanSource(root);
  if (!hasToc || newest.length === 0) return null;
  const last = readLastDeploy(root, stateDir);
  const stale = newest.filter((f) => f.mtime > last);
  if (stale.length === 0) return null;
  const what = last
    ? 'Addon source changed after the last deploy (' + stale.map((f) => f.file).join(', ') + (stale.length === newest.length ? ', ...' : '') + ').'
    : 'There is no record of a deploy from this repository.';
  return 'bstack-wow [deploy-before-test]: you asked for an in-game test, but the game is not running this code. ' + what +
    ' Owner rule: the agent deploys before asking for an in-game test, without asking for permission.' +
    ' Run the deploy script of this repository now (usually `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/deploy-local.ps1`,' +
    ' with its flavor argument if it takes one), check that it succeeded, and then ask for the test again.' +
    ' If this repository has no deploy script, say so to the owner instead of asking for the test.';
}

function main() {
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (_) { return; }
  if (!input) return;
  const stateDir = path.join(process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'bstack-wow'), 'deploys');

  if (input.hook_event_name === 'PostToolUse') {
    if (isDeployCommand(input.tool_input && input.tool_input.command)) {
      recordDeploy(repoRoot(input.cwd || process.cwd()), stateDir, Date.now());
    }
    return;
  }
  if (input.hook_event_name === 'Stop') {
    const reason = checkStop(input, stateDir);
    if (reason) process.stdout.write(JSON.stringify({ decision: 'block', reason }));
  }
}

if (require.main === module) {
  try { main(); } catch (_) { /* fail open */ }
  process.exit(0);
}

module.exports = { asksForInGameTest, isDeployCommand, repoRoot, scanSource, readLastDeploy, recordDeploy, checkStop };
