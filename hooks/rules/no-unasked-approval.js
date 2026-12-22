'use strict';
// Rule: a spec is approved by the owner. `spec.js approve` runs only when the prompt being
// answered approves ("apruebo", "approved"), and an approval line is never written into a file
// by hand: `approve` checks the spec first.

const { neutralize } = require('../lib/shell.js');
const { script, said } = require('../lib/pr.js');

// `node <path>/spec.js [--option value]... approve [--option value]...`.
const APPROVE = /\bnode(?:\.exe)?\s+(?:Q|\S*spec\.js)(?:\s+--[\w-]+\s+(?:Q|\S+))*\s+approve\b/i;
const NAMES_SCRIPT = /spec\.js["']?(?:\s|$)/i;
// "apruebo", "aprobado", "aprueba el spec", "approved", "I approve".
const ASKS = /(?<![\p{L}\p{N}])(?:aprueb|aprob|approv)[\p{L}]*/iu;
const FORBIDS = /\b(?:no|sin|nunca|ni|never|not|don'?t|without)\b[^.,;\n]{0,25}(?<![\p{L}\p{N}])(?:aprueb|aprob|approv)/iu;
const APPROVED_LINE = /^[ \t]*\**Spec:\**[ \t]*approved\b.*$/im;

// A Write or an Edit that puts an approval line into a Markdown file. A file that already
// carries that same line may keep it: editing the rest of an approved spec is the business of
// the fingerprint, not of this rule.
function checkFile(toolInput, ctx) {
  if (!/\.md$/i.test(toolInput.file_path)) return null;
  const text = typeof toolInput.content === 'string' ? toolInput.content : toolInput.new_string;
  if (typeof text !== 'string') return null;
  const line = text.match(APPROVED_LINE);
  if (!line) return null;
  let current = '';
  try { current = ctx.readFile(toolInput.file_path); } catch (_) { current = ''; }
  if (String(current).split(/\r?\n/).some((l) => l.trim() === line[0].trim())) return null;
  return 'This writes a "Spec: approved" line into a file by hand. Owner rule: the approval of a spec is ' +
    'written by `spec.js approve`, which checks the spec first, and only after the owner approves it. Write `Spec: draft`; when the ' +
    'owner approves, run `node "' + script('spec.js') + '" approve --spec <file>`.';
}

function check(toolInput, ctx) {
  if (!toolInput) return null;
  if (typeof toolInput.file_path === 'string') return checkFile(toolInput, ctx);
  const command = toolInput.command;
  if (typeof command !== 'string' || !NAMES_SCRIPT.test(command) || !APPROVE.test(neutralize(command))) return null;
  const prompt = said(ctx);
  if (typeof prompt === 'string' && ASKS.test(prompt) && !FORBIDS.test(prompt)) return null;
  if (prompt === null) {
    return 'The command runs `spec.js approve`. Owner rule: a spec is approved by the owner, and ' +
      'this session has no prompt typed by a person: it was started by a program (`claude -p` or the SDK), where an approval cannot be ' +
      'told from text another agent wrote. Do not retry. Leave the spec in draft and tell the owner to approve it in an interactive ' +
      'session, or to run the command themselves.';
  }
  return 'The command runs `spec.js approve`. Owner rule: a spec is approved by the owner, and the ' +
    'prompt you are answering does not approve it. Do not retry. Show the owner the criteria, what stays out and the decisions you ' +
    'took for them, and stop; run it when they answer that they approve.';
}

module.exports = { name: 'no-unasked-approval', tools: ['Bash', 'PowerShell', 'Edit', 'Write'], check };
