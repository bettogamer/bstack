'use strict';
// What the three rules about opening a pull request share: whether a command opens one, and from
// which repository.

const fs = require('fs');
const path = require('path');
const checks = require('../../scripts/check.js');
const { neutralize, heredocs } = require('./shell.js');

const GH_PR_CREATE = /\bgh(?:\.exe)?\s+pr\s+create\b/i;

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

// The repository a command would open a pull request from and the tree it would publish. null
// when the command opens none, or the place is not a web project (a repository whose
// package.json declares a check).
function target(toolInput, ctx) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || !GH_PR_CREATE.test(neutralize(command))) return null;
  const dir = targetDir(heredocs(command), (ctx && ctx.cwd) || process.cwd());
  if (!fs.existsSync(dir)) return null;
  const root = checks.repoRoot(dir);
  if (!root || !checks.isWebProject(root)) return null;
  const head = checks.headTree(root);
  return head === null ? null : { root, head };
}

const script = (name) => path.join(__dirname, '..', '..', 'scripts', name);

// What the prompt being answered says, or null when no person typed one.
function said(ctx) {
  try { return ctx && ctx.lastOwnerPrompt ? ctx.lastOwnerPrompt() : null; } catch (_) { return null; }
}

module.exports = { GH_PR_CREATE, targetDir, target, script, said };
