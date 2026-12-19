#!/usr/bin/env node
'use strict';
// bstack-web · pull request gate (PreToolUse hook). Three rules about `gh pr create` in a
// web project (a repository whose package.json declares a check):
//   check-before-pr   the commit it would publish carries a green stamp of the full check,
//                     written by scripts/check.js;
//   review-before-pr  the work on this branch was reviewed and every finding has an answer,
//                     recorded by scripts/review.js;
//   verify-before-pr  and a verdict of pass or notes from a walk through the running
//                     application, written by scripts/verify.js.
// A fourth rule guards the way out of the third: `verify.js waive` runs only when the prompt
// being answered asks for it by name. A fifth guards the start of the chain: a spec is approved
// by the owner, so `spec.js approve` runs only when the prompt being answered approves, and an
// approval line is never written into a file by hand. A sixth guards the end: the merge is the
// owner's second gate, so `deliver.js merge` runs only when the prompt being answered asks for it.
// Fails open: an error of our own never stops the work.

const fs = require('fs');
const path = require('path');
const checks = require('../scripts/check.js');
const walks = require('../scripts/verify.js');
const reviews = require('../scripts/review.js');

const GH_PR_CREATE = /\bgh(?:\.exe)?\s+pr\s+create\b/i;
const CHECK_SCRIPT = path.join(__dirname, '..', 'scripts', 'check.js');
const VERIFY_SCRIPT = path.join(__dirname, '..', 'scripts', 'verify.js');
const REVIEW_SCRIPT = path.join(__dirname, '..', 'scripts', 'review.js');
const SPEC_SCRIPT = path.join(__dirname, '..', 'scripts', 'spec.js');

// `node <path>/verify.js [--option value]... waive`, with the path usually quoted.
const WAIVE = /\bnode(?:\.exe)?\s+(?:Q|\S*verify\.js)(?:\s+--[\w-]+\s+(?:Q|\S+))*\s+waive\b/i;
const NAMES_VERIFY = /verify\.js["']?(?:\s|$)/i;
// "dispensa el recorrido", "sin verificar", "waive it", "skip the walk".
const ASKS_WAIVER = /(?<![\p{L}\p{N}])(?:dispens[\p{L}]*|waiv[\p{L}]*|sin\s+(?:el\s+|la\s+)?(?:recorrido|verificar|verificaci[oó]n)|skip\s+(?:the\s+)?(?:walk|verif[\p{L}]*))/iu;
const FORBIDS_WAIVER = /\b(?:no|nunca|ni|never|not|don'?t)\b[^.,;\n]{0,25}(?<![\p{L}\p{N}])(?:dispens|waiv|skip)/iu;

// `node <path>/spec.js [--option value]... approve [--option value]...`.
const APPROVE = /\bnode(?:\.exe)?\s+(?:Q|\S*spec\.js)(?:\s+--[\w-]+\s+(?:Q|\S+))*\s+approve\b/i;
const NAMES_SPEC = /spec\.js["']?(?:\s|$)/i;
// "apruebo", "aprobado", "aprueba el spec", "approved", "I approve".
const ASKS_APPROVAL = /(?<![\p{L}\p{N}])(?:aprueb|aprob|approv)[\p{L}]*/iu;
const FORBIDS_APPROVAL = /\b(?:no|sin|nunca|ni|never|not|don'?t|without)\b[^.,;\n]{0,25}(?<![\p{L}\p{N}])(?:aprueb|aprob|approv)/iu;
// `node <path>/deliver.js [--option value]... merge`.
const MERGE = /\bnode(?:\.exe)?\s+(?:Q|\S*deliver\.js)(?:\s+--[\w-]+\s+(?:Q|\S+))*\s+merge\b/i;
const NAMES_DELIVER = /deliver\.js["']?(?:\s|$)/i;
// "fusiona el PR", "haz el merge", "merge it", "mergea".
const ASKS_MERGE = /(?<![\p{L}\p{N}])(?:fusi[oó]n|merg)[\p{L}]*/iu;
const FORBIDS_MERGE = /\b(?:no|sin|nunca|ni|never|not|don'?t|without)\b[^.,;\n]{0,25}(?<![\p{L}\p{N}])(?:fusi[oó]n|merg)/iu;
const APPROVED_LINE = /^[ \t]*\**Spec:\**[ \t]*approved\b.*$/im;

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

function ownerWaives(prompt) {
  return typeof prompt === 'string' && ASKS_WAIVER.test(prompt) && !FORBIDS_WAIVER.test(prompt);
}

function ownerMerges(prompt) {
  return typeof prompt === 'string' && ASKS_MERGE.test(prompt) && !FORBIDS_MERGE.test(prompt);
}

function ownerApproves(prompt) {
  return typeof prompt === 'string' && ASKS_APPROVAL.test(prompt) && !FORBIDS_APPROVAL.test(prompt);
}

// A Write or an Edit that puts an approval line into a Markdown file. Returns null to allow.
// A file that already carries that same line may keep it: editing the rest of an approved spec
// is the business of the fingerprint, not of this rule.
function evaluateFile(toolInput) {
  if (!toolInput || typeof toolInput.file_path !== 'string' || !/\.md$/i.test(toolInput.file_path)) return null;
  const text = typeof toolInput.content === 'string' ? toolInput.content : toolInput.new_string;
  if (typeof text !== 'string') return null;
  const line = text.match(APPROVED_LINE);
  if (!line) return null;
  let current = '';
  try { current = fs.readFileSync(toolInput.file_path, 'utf8'); } catch (_) { current = ''; }
  if (current.split(/\r?\n/).some((l) => l.trim() === line[0].trim())) return null;
  return { rule: 'no-unasked-approval', reason: 'This writes a "Spec: approved" line into a file by hand. Owner rule: the approval of a spec is ' +
    'written by `spec.js approve`, which checks the spec first, and only after the owner approves it. Write `Spec: draft`; when the ' +
    'owner approves, run `node "' + SPEC_SCRIPT + '" approve --spec <file>`.' };
}

// Returns null to allow, or { rule, reason }. `prompt()` gives the owner's last prompt.
function evaluate(command, cwd, prompt) {
  if (typeof command !== 'string') return null;
  const bare = stripQuotes(neutralize(command));
  if (NAMES_SPEC.test(command) && APPROVE.test(bare)) {
    let said = null;
    try { said = prompt ? prompt() : null; } catch (_) { said = null; }
    if (ownerApproves(said)) return null;
    if (said === null) {
      return { rule: 'no-unasked-approval', reason: 'The command runs `spec.js approve`. Owner rule: a spec is approved by the owner, and ' +
        'this session has no prompt typed by a person: it was started by a program (`claude -p` or the SDK), where an approval cannot be ' +
        'told from text another agent wrote. Do not retry. Leave the spec in draft and tell the owner to approve it in an interactive ' +
        'session, or to run the command themselves.' };
    }
    return { rule: 'no-unasked-approval', reason: 'The command runs `spec.js approve`. Owner rule: a spec is approved by the owner, and the ' +
      'prompt you are answering does not approve it. Do not retry. Show the owner the criteria, what stays out and the decisions you ' +
      'took for them, and stop; run it when they answer that they approve.' };
  }
  if (NAMES_DELIVER.test(command) && MERGE.test(bare)) {
    let said = null;
    try { said = prompt ? prompt() : null; } catch (_) { said = null; }
    if (ownerMerges(said)) return null;
    if (said === null) {
      return { rule: 'no-unasked-merge', reason: 'The command runs `deliver.js merge`. Owner rule: the merge is the owner\'s, and this session ' +
        'has no prompt typed by a person: it was started by a program (`claude -p` or the SDK). Do not retry and do not merge another way. ' +
        'Leave the pull request open and green, and tell the owner it waits for them.' };
    }
    return { rule: 'no-unasked-merge', reason: 'The command runs `deliver.js merge`. Owner rule: the merge is the owner\'s second gate, and the ' +
      'prompt you are answering does not ask for a merge. Do not retry and do not merge another way. Give the owner the link and what the ' +
      'page says waits for them, and stop; merge when they answer that they want it merged.' };
  }
  if (NAMES_VERIFY.test(command) && WAIVE.test(bare)) {
    let said = null;
    try { said = prompt ? prompt() : null; } catch (_) { said = null; }
    if (ownerWaives(said)) return null;
    return { rule: 'no-unasked-waiver', reason: 'The command runs `verify.js waive`. Owner rule: only the owner lets code go to a pull ' +
      'request without a walk, and the prompt you are answering does not ask for that. Do not retry. Either have a verifier walk the ' +
      'application, or tell the owner what blocks the walk and let them decide.' };
  }
  if (!GH_PR_CREATE.test(bare)) return null;
  const dir = targetDir(neutralize(command), cwd);
  if (!fs.existsSync(dir)) return null;
  const root = checks.repoRoot(dir);
  if (!root || !checks.isWebProject(root)) return null;
  const head = checks.headTree(root);
  if (head === null) return null;
  const cover = checks.stampCovers(root, head);
  if (!cover.ok) {
    return { rule: 'check-before-pr', reason: 'This command opens a pull request, and the commit it would publish has not passed the full check: ' +
      cover.why + '. Run `node "' + CHECK_SCRIPT + '" --repo "' + root + '"`, commit whatever it makes you fix, and open the ' +
      'pull request when it prints "Verdict: PASS". The stamp covers the committed code, so uncommitted edits do not count. ' +
      'Do not open the pull request another way.' };
  }
  const read = reviews.stampCovers(root);
  if (!read.ok) {
    return { rule: 'review-before-pr', reason: 'This command opens a pull request, and the work it would publish has no closed review: ' +
      read.why + '. The owner merges without reading the diff, so somebody else has to. Follow the `review` skill of bstack-web: three ' +
      'agents read the change apart (standards, spec, bugs), and `node "' + REVIEW_SCRIPT + '" close --repo "' + root + '"` closes the review ' +
      'when every finding has an answer. Do not answer findings you did not look into.' };
  }
  const walked = walks.stampCovers(root, head);
  if (walked.ok) return null;
  return { rule: 'verify-before-pr', reason: 'This command opens a pull request, and nobody has walked the running application on the commit it would publish: ' +
    walked.why + '. The check is green, but green tests are not a verdict. Follow the `verify` skill of bstack-web: an agent that did not ' +
    'write the code walks the acceptance criteria on every viewport, and `node "' + VERIFY_SCRIPT + '" record --repo "' + root + '"` writes the verdict. ' +
    'Open the pull request when it prints PASS or NOTES. Do not record a verdict for a walk that did not happen.' };
}

function main() {
  let input;
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (_) { return; }
  if (!input || input.hook_event_name !== 'PreToolUse') return;
  const hit = /^(?:Write|Edit)$/.test(input.tool_name || '')
    ? evaluateFile(input.tool_input)
    : evaluate(input.tool_input && input.tool_input.command, input.cwd || process.cwd(), () => lastOwnerPrompt(input.transcript_path));
  if (!hit) return;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: 'bstack-web [' + hit.rule + ']: blocked. ' + hit.reason,
    },
  }));
}

if (require.main === module) {
  try { main(); } catch (_) { /* fail open */ }
  process.exit(0);
}

module.exports = { evaluate, evaluateFile, targetDir, lastOwnerPrompt };
