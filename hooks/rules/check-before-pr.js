'use strict';
// Rule: a command that opens a pull request (`gh pr create`) is blocked unless the commit it
// would publish carries a green stamp of the full check, written by scripts/check.js.

const checks = require('../../scripts/check.js');
const { target, script } = require('../lib/pr.js');

function check(toolInput, ctx) {
  const t = target(toolInput, ctx);
  if (!t) return null;
  const cover = checks.stampCovers(t.root, t.head);
  if (cover.ok) return null;
  return 'This command opens a pull request, and the commit it would publish has not passed the full check: ' +
    cover.why + '. Run `node "' + script('check.js') + '" --repo "' + t.root + '"`, commit whatever it makes you fix, and open the ' +
    'pull request when it prints "Verdict: PASS". The stamp covers the committed code, so uncommitted edits do not count. ' +
    'Do not open the pull request another way.';
}

module.exports = { name: 'check-before-pr', tools: ['Bash', 'PowerShell'], check };
