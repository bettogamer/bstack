'use strict';
// Rule: the agent does not go around the repository's git hooks. A commit hook is a gate someone
// put there; skipping it is the owner's call. Blocked unless the prompt being answered asks for it:
//   git commit | push | merge | pull | am | rebase ... --no-verify      git commit -n
//   core.hooksPath pointed outside the repository: `git -c core.hooksPath=/dev/null`, `git config`,
//   `--config-env`, and the variables git reads settings from (GIT_CONFIG_KEY_0, GIT_CONFIG_PARAMETERS)
//   HUSKY=0 ...
// Reading the setting is allowed, and so is pointing it at a folder of the repository.
//
// The command is read as the shell runs it (lib/shell.js): a bypass handed to another shell is a
// bypass, quotes around an option do not hide it, and the same words where git does not read an
// option (a message, a path after `--`, a comment) are not one.

const { commands, gitCalls, onlyNames } = require('../lib/shell.js');

// git takes any spelling of a long option that is short of it and still names only one.
// `--no-ver` could also be `--no-verbose`, and `--no-verify-signatures` is another option.
const NO_VERIFY = new Set(['--no-verify', '--no-verif', '--no-veri']);
const RUN_HOOKS = new Set(['commit', 'push', 'merge', 'pull', 'am', 'rebase']);
// Options whose value is the next word, so that word is not an option: `git commit -m --no-verify`
// has a message. The short ones differ: `-s` and `-o` take a value everywhere but in `commit`.
const LONG_TAKES_VALUE = new Set(['--message', '--file', '--author', '--date', '--reuse-message', '--reedit-message', '--fixup', '--squash',
  '--template', '--cleanup', '--trailer', '--pathspec-from-file', '--push-option', '--strategy', '--strategy-option', '--onto', '--exec']);
const SHORT_TAKES_VALUE = { commit: 'mFCct' };
const SHORT_TAKES_VALUE_ELSEWHERE = 'mFsXox';
// `-uno` and `-Skey`: the rest of the word is the value, never the next word.
const SHORT_VALUE_ATTACHED = 'uS';

// The options among the words after a git subcommand, one by one (`-am` is `-a` and `-m`), without
// the values of other options and without what follows `--`.
function options(sub, args) {
  const out = [];
  const takesValue = SHORT_TAKES_VALUE[sub] || SHORT_TAKES_VALUE_ELSEWHERE;
  for (let i = 0; i < args.length && args[i] !== '--'; i++) {
    const w = args[i];
    if (w.startsWith('--')) {
      out.push(w.split('=')[0]);
      if (LONG_TAKES_VALUE.has(w)) i++;
    } else if (w.startsWith('-')) {
      for (let k = 1; k < w.length; k++) {
        if (SHORT_VALUE_ATTACHED.includes(w[k])) break;
        if (takesValue.includes(w[k])) { if (k === w.length - 1) i++; break; }
        out.push('-' + w[k]);
      }
    }
  }
  return out;
}

// core.hooksPath: pointing it at a folder of the repository installs its hooks (`.githooks`); pointing
// it anywhere else, or at nothing, turns them off. A value the shell fills in (`$TMPDIR/x`) is outside.
const OUTSIDE = /^(?:$|[/\\~$]|\.\.(?:[/\\]|$)|[a-z]:|nul$)/i;
const HOOKS_PATH = /^core\.hookspath$/i;
const AWAY = 'core.hooksPath set to a path outside the repository, which points git away from its hooks';

function inGit(g) {
  if (RUN_HOOKS.has(g.sub)) {
    const given = options(g.sub, g.args);
    const skip = given.find((o) => NO_VERIFY.has(o));
    if (skip) return skip;
    if (g.sub === 'commit' && given.includes('-n')) return 'git commit -n (the short form of --no-verify)';
  }
  for (const setting of g.config) {
    const at = setting.indexOf('=');
    if (HOOKS_PATH.test(at < 0 ? setting : setting.slice(0, at)) && (at < 0 || OUTSIDE.test(setting.slice(at + 1)))) return AWAY;
  }
  if (g.fromEnv.some((setting) => HOOKS_PATH.test(setting.split('=')[0]))) {
    return 'core.hooksPath taken from a variable with --config-env, which points git wherever the variable says';
  }
  if (g.sub !== 'config') return null;
  const at = g.args.findIndex((w) => HOOKS_PATH.test(w));
  if (at < 0) return null;
  const before = g.args.slice(0, at);
  if (before.some((w) => /^(?:--unset(?:-all)?|unset)$/.test(w))) return 'git config --unset core.hooksPath, which turns the hooks off';
  const reads = g.args.some((w) => /^(?:--get(?:-all|-regexp)?|--list|-l|--show-origin|--show-scope)$/.test(w)) || before.some((w) => w === 'get' || w === 'list');
  if (reads || at === g.args.length - 1) return null;
  return OUTSIDE.test(g.args[at + 1]) ? AWAY : null;
}

// What may stand before an assignment that the command after it will see: `env HUSKY=0 git commit`.
const BEFORE_ASSIGNMENT = /^(?:export|env|set|declare|typeset|readonly|local|sudo|command|exec|nohup|time|cross-env|\w+=.*|-.*)$/i;

function inEnvironment(argv) {
  const husky = argv.findIndex((w) => /^HUSKY=0$/.test(w));
  if (husky >= 0 && argv.slice(0, husky).every((w) => BEFORE_ASSIGNMENT.test(w))) return 'HUSKY=0, which turns the hooks off';
  if (/^\$env:HUSKY\s*=\s*0$/i.test(argv.join(' '))) return 'HUSKY=0, which turns the hooks off';
  // git also takes settings from the environment: GIT_CONFIG_KEY_<n> with GIT_CONFIG_VALUE_<n>, and
  // GIT_CONFIG_PARAMETERS.
  for (const w of argv) {
    const key = /^GIT_CONFIG_KEY_(\d+)=core\.hookspath$/i.exec(w);
    const value = key && argv.find((x) => x.startsWith('GIT_CONFIG_VALUE_' + key[1] + '='));
    if ((key && (!value || OUTSIDE.test(value.slice(value.indexOf('=') + 1)))) || /^GIT_CONFIG_PARAMETERS=(?:.*[\s'"])?core\.hookspath/i.test(w)) {
      return 'core.hooksPath given to git through the environment (GIT_CONFIG_*), which points git away from its hooks';
    }
  }
  return null;
}

// What in the words of one command goes around the hooks, or null.
function bypass(argv) {
  if (!argv.length || onlyNames(argv)) return null;
  for (const g of gitCalls(argv)) {
    const what = inGit(g);
    if (what) return what;
  }
  return inEnvironment(argv);
}

// "con --no-verify", "sáltate los hooks", "sin hooks", "skip the hooks", "bypass the hook".
const ASKS = /no-verify|\b(?:salt\w*|sin|skip\w*|bypass\w*|omit\w*|without|desactiv\w*|disable\w*)\b[^.;\n]{0,25}\bhooks?\b/i;
const FORBIDS = /\b(?:no|nunca|never|not|don'?t)\b[^.;\n]{0,25}(?:no-verify|\b(?:salt\w*|skip\w*|bypass\w*|omit\w*)\b)/i;

function ownerAsked(ctx) {
  let p = null;
  try { p = ctx && ctx.lastOwnerPrompt ? ctx.lastOwnerPrompt() : null; } catch (_) { p = null; }
  return typeof p === 'string' && ASKS.test(p) && !FORBIDS.test(p);
}

function check(toolInput, ctx, tool) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || command === '') return null;
  let what = null;
  let via = null;
  for (const c of commands(command, tool === 'PowerShell')) {
    what = bypass(c.argv);
    if (what) { via = c.via; break; }
  }
  if (!what || ownerAsked(ctx)) return null;
  return 'The command contains ' + what + (via ? ' ' + via + ', which the shell runs' : '') + '. Owner rule: the agent does not go around the git hooks of ' +
    'a repository unless the owner asks for it, and the prompt you are answering does not. Do not ' +
    'retry and do not look for another route. If a hook rejected your commit, read what it says and ' +
    'fix the cause; if the hook itself is wrong, stop and tell the owner what it rejected and why.';
}

module.exports = { name: 'no-hook-bypass', tools: ['Bash', 'PowerShell'], check, bypass };
