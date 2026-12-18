'use strict';
// Rule: the agent does not go around the repository's git hooks. A commit hook is a gate someone
// put there; skipping it is the owner's call. Blocked unless the prompt being answered asks for it:
//   git commit | push | merge ... --no-verify      git commit -n
//   core.hooksPath pointed outside the repository (git -c core.hooksPath=/dev/null, git config ...)
//   HUSKY=0 ...
// Reading the setting is allowed, and so is pointing it at a folder of the repository.

const { ARG, gitSub, neutralize } = require('../lib/shell.js');

const GIT = String.raw`\bgit(?:\.exe)?(?:\s+(?:-[Cc]\s+${ARG}|--?[\w-]+(?:=${ARG})?))*`;
const REST = String.raw`[^\n;|&]*`;
const NO_VERIFY = new RegExp(String.raw`${GIT}\s+(?:commit|push|merge)\b${REST}\s--no-verify\b`, 'i');
// `-n` alone or in a bundle of short options (`-nm`, `-an`). On push and merge -n means something else.
const COMMIT_N = new RegExp(String.raw`${GIT}\s+commit\b${REST}\s-[a-mo-zA-Z]*n[a-zA-Z]*(?=\s|$)`);
// core.hooksPath: pointing it at a folder of the repository installs its hooks (`.githooks`); pointing
// it anywhere else, or at nothing, turns them off.
const HOOKS_PATH_VALUE = /\bcore\.hookspath(?:\s*=\s*|\s+)(\S+)/i;
const HOOKS_PATH_QUOTED = /\bcore\.hookspath(?:\s*=\s*|\s+)(["'])(.*?)\1/i;
const HOOKS_PATH_INLINE = /\bgit(?:\.exe)?\b[^\n;|&]*\s-c\s+core\.hookspath\s*=/i;
const HOOKS_PATH_SET = new RegExp(String.raw`${gitSub('config').source}${REST}\bcore\.hookspath\b(?!\s*(?:$|[;|&)\n]))`, 'i');
const HOOKS_PATH_READ = /\s--(?:get|get-all|list|show-origin|show-scope)\b|\s-l\b/i;
const HOOKS_PATH_UNSET = /\s--unset(?:-all)?\b[^\n;|&]*\bcore\.hookspath\b/i;
const OUTSIDE = /^(?:$|[/\\~$]|\.\.(?:[/\\]|$)|[a-z]:|nul$)/i;

// True when the value given to core.hooksPath in this piece of the command leaves the repository.
function leavesRepo(part, raw) {
  const m = HOOKS_PATH_VALUE.exec(part);
  if (!m) return true;
  let value = m[1];
  if (value === 'Q') { const q = HOOKS_PATH_QUOTED.exec(raw); value = q ? q[2] : ''; }
  return OUTSIDE.test(value);
}

// An assignment in command position: at the start, or after `;`, `&&`, `|`, `(`, a line break or `export`.
const HUSKY_OFF = /(?:^|[;|&(\n])\s*(?:export\s+)?HUSKY=0\b/;

// "con --no-verify", "sáltate los hooks", "sin hooks", "skip the hooks", "bypass the hook".
const ASKS = /no-verify|\b(?:salt\w*|sin|skip\w*|bypass\w*|omit\w*|without|desactiv\w*|disable\w*)\b[^.;\n]{0,25}\bhooks?\b/i;
const FORBIDS = /\b(?:no|nunca|never|not|don'?t)\b[^.;\n]{0,25}(?:no-verify|\b(?:salt\w*|skip\w*|bypass\w*|omit\w*)\b)/i;

function ownerAsked(ctx) {
  let p = null;
  try { p = ctx && ctx.lastOwnerPrompt ? ctx.lastOwnerPrompt() : null; } catch (_) { p = null; }
  return typeof p === 'string' && ASKS.test(p) && !FORBIDS.test(p);
}

function bypass(code, raw = code) {
  if (NO_VERIFY.test(code)) return '--no-verify';
  if (COMMIT_N.test(code)) return 'git commit -n (the short form of --no-verify)';
  if (HOOKS_PATH_UNSET.test(code)) return 'git config --unset core.hooksPath, which turns the hooks off';
  for (const part of code.split(/[;|&\n]+/)) {
    const inline = HOOKS_PATH_INLINE.test(part);
    const set = !inline && HOOKS_PATH_SET.test(part) && !HOOKS_PATH_READ.test(part);
    if ((inline || set) && leavesRepo(part, raw)) return 'core.hooksPath set to a path outside the repository, which points git away from its hooks';
  }
  if (HUSKY_OFF.test(code)) return 'HUSKY=0, which turns the hooks off';
  return null;
}

function check(toolInput, ctx) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || command === '') return null;
  const what = bypass(neutralize(command), command);
  if (!what || ownerAsked(ctx)) return null;
  return 'The command contains ' + what + '. Owner rule: the agent does not go around the git hooks of ' +
    'a repository unless the owner asks for it, and the prompt you are answering does not. Do not ' +
    'retry and do not look for another route. If a hook rejected your commit, read what it says and ' +
    'fix the cause; if the hook itself is wrong, stop and tell the owner what it rejected and why.';
}

module.exports = { name: 'no-hook-bypass', tools: ['Bash', 'PowerShell'], check, bypass };
