'use strict';
// Rule: only the owner lets code go to a pull request without a walk. `proof.js waive` runs only
// when the prompt being answered asks for it by name.

const { neutralize } = require('../lib/shell.js');
const { said } = require('../lib/pr.js');

// `node <path>/proof.js [--option value]... waive`, with the path usually quoted.
const WAIVE = /\bnode(?:\.exe)?\s+(?:Q|\S*proof\.js)(?:\s+--[\w-]+\s+(?:Q|\S+))*\s+waive\b/i;
const NAMES_SCRIPT = /proof\.js["']?(?:\s|$)/i;
// "dispensa el recorrido", "sin verificar", "waive it", "skip the walk".
const ASKS = /(?<![\p{L}\p{N}])(?:dispens[\p{L}]*|waiv[\p{L}]*|sin\s+(?:el\s+|la\s+)?(?:recorrido|verificar|verificaci[oó]n)|skip\s+(?:the\s+)?(?:walk|verif[\p{L}]*))/iu;
const FORBIDS = /\b(?:no|nunca|ni|never|not|don'?t)\b[^.,;\n]{0,25}(?<![\p{L}\p{N}])(?:dispens|waiv|skip)/iu;

function check(toolInput, ctx) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || !NAMES_SCRIPT.test(command) || !WAIVE.test(neutralize(command))) return null;
  const prompt = said(ctx);
  if (typeof prompt === 'string' && ASKS.test(prompt) && !FORBIDS.test(prompt)) return null;
  return 'The command runs `proof.js waive`. Owner rule: only the owner lets code go to a pull ' +
    'request without a walk, and the prompt you are answering does not ask for that. Do not retry. Either have an acceptance-tester walk the ' +
    'application, or tell the owner what blocks the walk and let them decide.';
}

module.exports = { name: 'no-unasked-waiver', tools: ['Bash', 'PowerShell'], check };
