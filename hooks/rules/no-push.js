'use strict';
// Rule: the agent publishes to a remote only when the owner asks for it. A push is allowed when
// the prompt being answered asks for one; with no such prompt, or when it cannot be read, it is
// blocked. Opening a pull request or a release follows the same rule with its own words: asking
// for a push does not ask for a pull request, and naming a release is not asking to create one.
// Merging a pull request is asked for by its own word too: "fusiona el PR", "merge it".

const { gitSub, neutralize } = require('../lib/shell.js');

const GIT_PUSH = gitSub('push');
const GH_PR = /\bgh(?:\.exe)?\s+pr\s+create\b/i;
const GH_RELEASE = /\bgh(?:\.exe)?\s+release\s+create\b/i;
const GH_MERGE = /\bgh(?:\.exe)?\s+pr\s+merge\b(?![^\n;|&]*\s--help\b)/i;
const ASKS_MERGE = /(?<![\p{L}\p{N}])(?:fusi[oó]n|merg)[\p{L}]*/iu;
const FORBIDS_MERGE = /\b(?:no|sin|nunca|ni|never|not|don'?t|without)\b[^.;\n]{0,25}(?<![\p{L}\p{N}])(?:fusi[oó]n|merg)/iu;
const GH_REPO_PUSH = /\bgh(?:\.exe)?\s+repo\s+create\b[^\n;|&]*\s--push\b/i;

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

function check(toolInput, ctx) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || command === '') return null;
  const code = neutralize(command);
  for (const [re, thing, name] of [[GH_PR, PR, 'a pull request'], [GH_RELEASE, RELEASE, 'a release']]) {
    if (re.test(code) && !ownerAskedFor(ctx, thing)) {
      return 'The command contains a gh command that opens ' + name + '. Owner rule: the agent opens ' +
        'one only when the owner asks for it, and the prompt you are answering does not ask for ' + name +
        '. Do not retry and do not look for another route. Leave the work as it is and tell the ' +
        'owner what is left to publish; they will ask if they want you to do it.';
    }
  }
  if (GH_MERGE.test(code)) {
    const prompt = ownerPrompt(ctx);
    if (prompt === null || !ASKS_MERGE.test(prompt) || FORBIDS_MERGE.test(prompt)) {
      return 'The command merges a pull request. Owner rule: the merge is the owner\'s, and the prompt you are answering does not ' +
        'ask for a merge. Do not retry and do not look for another route. Tell the owner the pull request waits for them; ' +
        'they will merge it or ask you to.';
    }
  }
  const what = GIT_PUSH.test(code) ? 'git push' : GH_REPO_PUSH.test(code) ? 'gh repo create --push' : null;
  if (!what || ownerAsked(ctx)) return null;
  return 'The command contains ' + what + '. Owner rule: the agent pushes only when the owner asks ' +
    'for it, and the prompt you are answering does not ask for a push. Do not retry and do not ' +
    'look for another route. Leave the work committed locally and tell the owner exactly what is ' +
    'left to push (branch and/or tags); they will ask if they want you to push it.';
}

module.exports = { name: 'no-push', tools: ['Bash', 'PowerShell'], check };
