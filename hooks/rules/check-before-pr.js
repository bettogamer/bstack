'use strict';
// Rule: a command that opens a pull request (`gh pr create`) is blocked unless the commit it
// would publish carries a green stamp of its check, written by scripts/check.js: the full check,
// or the check of the change in a project that says what that is.

const checks = require('../../scripts/check.js');
const { target, script } = require('../lib/pr.js');

function check(toolInput, ctx, tool) {
  const t = target(toolInput, ctx, tool);
  if (!t) return null;
  const cover = checks.stampCovers(t.root, t.head);
  if (cover.ok) return null;
  return 'This command opens a pull request, and the commit it would publish has not passed its check: ' +
    cover.why + '. Run `node "' + script('check.js') + '" --repo "' + t.root + '"` (with `--base <remote>/<base branch>` where the project says what the check of one change is), commit whatever it makes you fix, and open the ' +
    'pull request when it prints "Verdict: PASS". The stamp covers the committed code, so uncommitted edits do not count. ' +
    'Do not open the pull request another way.';
}

module.exports = { name: 'check-before-pr', tools: ['Bash', 'PowerShell'], check };
