'use strict';
// Rule: the agent never publishes to a remote. Pushing is always the owner's job.

const { gitSub, neutralize } = require('../lib/shell.js');

const GIT_PUSH = gitSub('push');
const GH_PUBLISHES = /\bgh(?:\.exe)?\s+(?:pr\s+create|release\s+create)\b/i;
const GH_REPO_PUSH = /\bgh(?:\.exe)?\s+repo\s+create\b[^\n;|&]*\s--push\b/i;

function check(toolInput) {
  const command = toolInput && toolInput.command;
  if (typeof command !== 'string' || command === '') return null;
  const code = neutralize(command);
  let what = null;
  if (GIT_PUSH.test(code)) what = 'git push';
  else if (GH_PUBLISHES.test(code)) what = 'a gh command that publishes to the remote';
  else if (GH_REPO_PUSH.test(code)) what = 'gh repo create --push';
  if (!what) return null;
  return 'The command contains ' + what + '. Owner rule: the agent NEVER pushes or publishes to ' +
    'a remote, in any repository; the owner always does that. Do not retry and do not look for ' +
    'another route. Leave the work committed locally and tell the owner exactly what is left to ' +
    'push (branch and/or tags).';
}

module.exports = { name: 'no-push', tools: ['Bash', 'PowerShell'], check };
