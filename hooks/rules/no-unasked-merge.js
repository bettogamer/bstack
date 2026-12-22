'use strict';
// Rule: the merge is the owner's second gate. `pr.js merge` runs only when the prompt being
// answered asks for a merge by name.

const { neutralize } = require('../lib/shell.js');
const { said } = require('../lib/pr.js');

// `node <path>/pr.js [--option value]... merge`.
const MERGE = /\bnode(?:\.exe)?\s+(?:Q|\S*pr\.js)(?:\s+--[\w-]+\s+(?:Q|\S+))*\s+merge\b/i;
const NAMES_SCRIPT = /pr\.js["']?(?:\s|$)/i;
// "fusiona el PR", "haz el merge", "merge it", "mergea".
const ASKS = /(?<![\p{L}\p{N}])(?:fusi[oó]n|merg)[\p{L}]*/iu;
const FORBIDS = /\b(?:no|sin|nunca|ni|never|not|don'?t|without)\b[^.,;\n]{0,25}(?<![\p{L}\p{N}])(?:fusi[oó]n|merg)/iu;

function check(toolInput, ctx) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || !NAMES_SCRIPT.test(command) || !MERGE.test(neutralize(command))) return null;
  const prompt = said(ctx);
  if (typeof prompt === 'string' && ASKS.test(prompt) && !FORBIDS.test(prompt)) return null;
  if (prompt === null) {
    return 'The command runs `pr.js merge`. Owner rule: the merge is the owner\'s, and this session ' +
      'has no prompt typed by a person: it was started by a program (`claude -p` or the SDK). Do not retry and do not merge another way. ' +
      'Leave the pull request open and green, and tell the owner it waits for them.';
  }
  return 'The command runs `pr.js merge`. Owner rule: the merge is the owner\'s second gate, and the ' +
    'prompt you are answering does not ask for a merge. Do not retry and do not merge another way. Give the owner the link and what the ' +
    'page says waits for them, and stop; merge when they answer that they want it merged.';
}

module.exports = { name: 'no-unasked-merge', tools: ['Bash', 'PowerShell'], check };
