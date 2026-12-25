'use strict';
// What the three rules about opening a pull request share: whether a command opens one, and from
// which repository.

const fs = require('fs');
const path = require('path');
const checks = require('../../scripts/check.js');
const config = require('../../scripts/lib/config.js');
const tech = require('../../scripts/lib/tech.js');
const { commands, ghCalls, heredocs } = require('./shell.js');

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

// True when the command runs `gh pr create`, in the line itself or handed to another shell
// (`bash -c "gh pr create"`); the same words as text open nothing.
const opensPr = (command, tool) => commands(command, tool === 'PowerShell')
  .some((c) => ghCalls(c.argv).some((g) => g.group === 'pr' && g.action === 'create'));

// The repository a command would open a pull request from and the tree it would publish. null
// when the command opens none, when the place is of no technology bstack knows (lib/tech.js:
// neither a web project nor an addon), or when the project is not set up for bstack: its file is
// neither in that repository nor in the one the session is in, naming it as the product. The
// owner, 2026-12-22: a project left alone for months had these rules without having asked.
function target(toolInput, ctx, tool) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || !opensPr(command, tool)) return null;
  const dir = targetDir(heredocs(command), (ctx && ctx.cwd) || process.cwd());
  if (!fs.existsSync(dir)) return null;
  const root = checks.repoRoot(dir);
  if (!root || !tech.of(root)) return null;
  const sessions = [ctx && ctx.cwd, ctx && ctx.projectDir].filter(Boolean).map((d) => config.repoOf(d));
  if (!config.covers(root, sessions)) return null;
  const head = checks.headTree(root);
  return head === null ? null : { root, head };
}

const script = (name) => path.join(__dirname, '..', '..', 'scripts', name);

// What the prompt being answered says, or null when no person typed one.
function said(ctx) {
  try { return ctx && ctx.lastOwnerPrompt ? ctx.lastOwnerPrompt() : null; } catch (_) { return null; }
}

module.exports = { GH_PR_CREATE, targetDir, target, script, said };
