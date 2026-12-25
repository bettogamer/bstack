'use strict';
// Rule: the agent publishes to a remote only when the owner asks for it. A push is allowed when
// the prompt being answered asks for one; with no such prompt, or when it cannot be read, it is
// blocked. Opening a pull request or a release follows the same rule with its own words: asking
// for a push does not ask for a pull request, and naming a release is not asking to create one.
// Merging a pull request is asked for by its own word too: "fusiona el PR", "merge it".

const { commands, gitCalls, ghCalls } = require('../lib/shell.js');

// What the words of one command do. The command is read as the shell runs it (lib/shell.js), so
// a push handed to another shell (`bash -c "git push"`, `eval`, a heredoc into `sh`) or run while
// a string is built (`"$(git push)"`) is a push, and one that is only text is not.
const gh = (group, action, also = () => true) => (argv) => ghCalls(argv).some((g) => g.group === group && g.action === action && also(g.args));
const GIT_PUSH = (argv) => gitCalls(argv).some((g) => g.sub === 'push');
const GH_PR = gh('pr', 'create');
const GH_RELEASE = gh('release', 'create');
const GH_MERGE = gh('pr', 'merge', (args) => !args.includes('--help') && !args.includes('-h'));
const GH_REPO_PUSH = gh('repo', 'create', (args) => args.includes('--push'));
const ASKS_MERGE = /(?<![\p{L}\p{N}])(?:fusi[oó]n|merg)[\p{L}]*/iu;
const FORBIDS_MERGE = /\b(?:no|sin|nunca|ni|never|not|don'?t|without)\b[^.;\n]{0,25}(?<![\p{L}\p{N}])(?:fusi[oó]n|merg)/iu;

// "push", "pushea", "pushes": the owner works in Spanish and in English. In Spanish a push is
// also asked for with the verb: "sube main", "súbelo", "sube los commits a main". The verb only,
// so "subagente" or "subdirectorio" ask for nothing, and "sube la versión" is a bump, not a push.
const SUBE = "(?<![\\p{L}\\p{N}])s[uú]b(?:e|a|o|í|ir|an|en|as|es)(?:l[oa]s?|me)?(?![\\p{L}\\p{N}])(?!\\s+(?:(?:la|de|el)\\s+)?(?:n[uú]mero\\s+de\\s+)?versi[oó]n)";
const ASKS = new RegExp('\\bpush\\w*|' + SUBE, 'iu');
// "no hagas push", "sin push", "don't push yet", "no lo subas": a prompt that names the push to
// forbid it.
const FORBIDS = new RegExp("\\b(?:no|sin|nunca|ni|never|not|don'?t|without)\\b[^.;\\n]{0,25}(?:\\bpush|" + SUBE + ')', 'iu');

// A pull request or a release is asked for with a verb: "abre un PR", "crea la release",
// "open a pull request". "Revisa el PR 12" and "arranca P6, el release" ask for neither.
const VERB = "(?:crea|cree|create|abr[aei]|open|haz|hagas|make|publi|sube|lanza|mand|send|submit)\\w*";
const NOT = "(?:no|sin|nunca|ni|never|not|don'?t|without)";
const asksFor = (thing) => new RegExp('\\b' + VERB + '\\b[^.;\\n]{0,40}\\b(?:' + thing + ')\\b', 'i');
const forbids = (thing) => new RegExp('\\b' + NOT + '\\b[^.;\\n]{0,40}\\b(?:' + thing + ')\\b', 'i');
const PR = 'prs?|pull\\s+requests?';
const RELEASE = 'releases?';

function ownerPrompt(ctx) {
  try { const p = ctx && ctx.lastOwnerPrompt ? ctx.lastOwnerPrompt() : null; return typeof p === 'string' ? p : null; } catch (_) { return null; }
}
function ownerAsked(ctx) {
  const prompt = ownerPrompt(ctx);
  return prompt !== null && ASKS.test(prompt) && !FORBIDS.test(prompt);
}
function ownerAskedFor(ctx, thing) {
  const prompt = ownerPrompt(ctx);
  return prompt !== null && asksFor(thing).test(prompt) && !forbids(thing).test(prompt);
}

// The first command that does it, or undefined.
const first = (run, does) => run.find((c) => does(c.argv));
// "git push inside `bash -c`, which the shell runs": where it is, when it is not in the line itself.
const where = (c) => (c.via ? ' ' + c.via + ', which the shell runs' : '');

function check(toolInput, ctx, tool) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || command === '') return null;
  const run = commands(command, tool === 'PowerShell');
  for (const [does, thing, name] of [[GH_PR, PR, 'a pull request'], [GH_RELEASE, RELEASE, 'a release']]) {
    const c = first(run, does);
    if (c && !ownerAskedFor(ctx, thing)) {
      return 'The command contains a gh command that opens ' + name + where(c) + '. Owner rule: the agent opens ' +
        'one only when the owner asks for it, and the prompt you are answering does not ask for ' + name +
        '. Do not retry and do not look for another route. Leave the work as it is and tell the ' +
        'owner what is left to publish; they will ask if they want you to do it.';
    }
  }
  const merge = first(run, GH_MERGE);
  if (merge) {
    const prompt = ownerPrompt(ctx);
    if (prompt === null || !ASKS_MERGE.test(prompt) || FORBIDS_MERGE.test(prompt)) {
      return 'The command merges a pull request' + where(merge) + '. Owner rule: the merge is the owner\'s, and the prompt you are answering does not ' +
        'ask for a merge. Do not retry and do not look for another route. Tell the owner the pull request waits for them; ' +
        'they will merge it or ask you to.';
    }
  }
  const push = first(run, GIT_PUSH);
  const repo = push ? null : first(run, GH_REPO_PUSH);
  if ((!push && !repo) || ownerAsked(ctx)) return null;
  return 'The command contains ' + (push ? 'git push' : 'gh repo create --push') + where(push || repo) + '. Owner rule: the agent pushes only when the owner asks ' +
    'for it, and the prompt you are answering does not ask for a push. Do not retry and do not ' +
    'look for another route. Leave the work committed locally and tell the owner exactly what is ' +
    'left to push (branch and/or tags); they will ask if they want you to push it.';
}

module.exports = { name: 'no-push', tools: ['Bash', 'PowerShell'], check };
