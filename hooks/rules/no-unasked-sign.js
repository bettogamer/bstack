'use strict';
// Rule: a plan is signed by the owner. `phase.js sign` runs only when the prompt being answered
// says so by name ("firmo", "sign it"); with no such prompt, or when it cannot be read, it is
// blocked. A "Signed:" line is never written by hand into a plan: `sign` checks the plan first.

const { neutralize } = require('../lib/shell.js');

// `node <path>/phase.js [--option value]... sign`. The path is usually quoted, so it is looked
// for after quoted text is replaced with Q, and the raw command must name the script.
const SIGN = /\bnode(?:\.exe)?\s+(?:Q|\S*phase\.js)(?:\s+--[\w-]+\s+(?:Q|\S+))*\s+sign\b/i;
const NAMES_SCRIPT = /phase\.js["']?(?:\s|$)/i;

// "firmo", "firma", "fírmalo", "sign", "signed": the owner works in Spanish and in English.
const ASKS = /(?<![\p{L}\p{N}])(?:f[ií]rm|sign)[\p{L}]*/iu;
// "no firmo todavía", "sin firmar", "don't sign yet". A comma ends the reach of the negation:
// "no veo problemas, firmo" is a signature.
const FORBIDS = /\b(?:no|sin|nunca|ni|never|not|don'?t|without)\b[^.,;\n]{0,25}(?<![\p{L}\p{N}])(?:f[ií]rm|sign)/iu;

const PHASES_MARK = '<!-- bstack:phases -->';
const SIGNED_LINE = /^[ \t]*\**Signed:.*$/m;

function ownerSigns(ctx) {
  let prompt = null;
  try { prompt = ctx && ctx.lastOwnerPrompt ? ctx.lastOwnerPrompt() : null; } catch (_) { prompt = null; }
  return typeof prompt === 'string' && ASKS.test(prompt) && !FORBIDS.test(prompt);
}

const BY_HAND = 'This writes a "Signed:" line into a plan by hand. Owner rule: the signature is ' +
  'written by `phase.js sign`, which checks the plan first, and only after the owner says they ' +
  'sign. Leave the line out; when the owner signs, run `phase.js sign`.';

function checkFile(toolInput, ctx) {
  const file = toolInput.file_path;
  if (typeof file !== 'string' || !/\.md$/i.test(file)) return null;
  const text = typeof toolInput.content === 'string' ? toolInput.content : toolInput.new_string;
  if (typeof text !== 'string') return null;
  const line = text.match(SIGNED_LINE);
  if (!line) return null;
  let current = null;
  try { current = ctx.readFile(file); } catch (_) { current = null; }
  if (typeof toolInput.content === 'string') {
    // Write: the new text is the whole plan. A signature the file already carries may stay.
    if (!text.includes(PHASES_MARK)) return null;
    if (typeof current === 'string' && current.split(/\r?\n/).includes(line[0].replace(/\r$/, ''))) return null;
    return BY_HAND;
  }
  // Edit: the file must be a plan, and the line must be new.
  if (typeof current !== 'string' || !current.includes(PHASES_MARK)) return null;
  if (typeof toolInput.old_string === 'string' && SIGNED_LINE.test(toolInput.old_string)) return null;
  return BY_HAND;
}

function check(toolInput, ctx) {
  if (!toolInput) return null;
  if (typeof toolInput.file_path === 'string') return checkFile(toolInput, ctx);
  const command = toolInput.command;
  if (typeof command !== 'string' || command === '') return null;
  if (!NAMES_SCRIPT.test(command) || !SIGN.test(neutralize(command))) return null;
  if (ownerSigns(ctx)) return null;
  return 'The command runs `phase.js sign`. Owner rule: the owner signs the plan, and the prompt ' +
    'you are answering does not say they sign. Do not retry and do not write the line by hand. ' +
    'Run `phase.js check`, show the owner the phases and what is out of scope, and ask them to ' +
    'sign by name; run `sign` when they answer that they do.';
}

module.exports = { name: 'no-unasked-sign', tools: ['Bash', 'PowerShell', 'Edit', 'Write'], check };
