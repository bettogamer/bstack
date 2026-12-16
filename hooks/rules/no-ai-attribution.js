'use strict';
// Rule: no commit, tag, PR or release carries AI co-authorship or tool attribution.

const { ARG, gitSub } = require('../lib/shell.js');

const GIT_WRITES = gitSub('commit|merge|tag|revert|cherry-pick|rebase|notes|am');
const GH_WRITES = /\bgh(?:\.exe)?\s+(?:pr|release|issue)\s+(?:create|edit|comment|review)\b/i;

const AI = String.raw`(?:claude|anthropic|copilot|cursor|codex|openai|chatgpt|gpt-?\d|gemini|aider|devin|windsurf|\bai\b|\bbot\b)`;

const FORBIDDEN = [
  { name: 'an AI Co-Authored-By trailer', re: new RegExp(String.raw`co-authored-by\s*:[^\n]*${AI}`, 'i') },
  { name: 'a "Generated with/by ..." line', re: new RegExp(String.raw`generated\s+(?:with|by)[^\n]*${AI}`, 'i') },
  { name: 'an Anthropic noreply address', re: /noreply@anthropic\.com/i },
  { name: 'a robot-emoji signature', re: /\u{1F916}/u },
];

const FILE_ARG = new RegExp(String.raw`\s(?:-F|--file)(?:\s+|=)(${ARG})`, 'g');

function messageFiles(command) {
  const out = [];
  for (const m of command.matchAll(FILE_ARG)) {
    const f = m[1].replace(/^["']|["']$/g, '');
    if (f && f !== '-') out.push(f);
  }
  return out;
}

// Returns null to allow, or the reason for blocking.
function check(toolInput, ctx) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || command === '') return null;
  if (!GIT_WRITES.test(command) && !GH_WRITES.test(command)) return null;
  const texts = [{ where: 'the command', text: command }];
  for (const f of messageFiles(command)) {
    let text = null;
    try { text = ctx.readFile(f); } catch (_) { /* unreadable: cannot judge */ }
    if (typeof text === 'string') texts.push({ where: 'the file ' + f, text });
  }
  for (const t of texts) {
    for (const rule of FORBIDDEN) {
      if (rule.re.test(t.text)) {
        return 'Found ' + rule.name + ' in ' + t.where + '. ' +
          'Owner rule: commits, tags, PRs and releases never carry AI co-authorship or tool ' +
          'attribution (no "Co-Authored-By: Claude ..." and no "Generated with ..."), in every ' +
          'repository, public or private. Run the command again with the same message minus those lines.';
      }
    }
  }
  return null;
}

module.exports = { name: 'no-ai-attribution', tools: ['Bash', 'PowerShell'], check, FORBIDDEN };
