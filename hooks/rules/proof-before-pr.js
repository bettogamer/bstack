'use strict';
// Rule: a pull request also needs a verdict of pass or notes from a walk through the running
// application on the commit it would publish, written by scripts/proof.js.

const proofs = require('../../scripts/proof.js');
const { target, script } = require('../lib/pr.js');

function check(toolInput, ctx, tool) {
  const t = target(toolInput, ctx, tool);
  if (!t) return null;
  const walked = proofs.stampCovers(t.root, t.head);
  if (walked.ok) return null;
  return 'This command opens a pull request, and nobody has walked the running application on the commit it would publish: ' +
    walked.why + '. The check is green, but green tests are not a verdict. Follow the `prove-it-works` skill of bstack: an agent that did not ' +
    'write the code walks the acceptance criteria on every viewport, and `node "' + script('proof.js') + '" record --repo "' + t.root + '"` writes the verdict. ' +
    'Open the pull request when it prints PASS or NOTES. Do not record a verdict for a walk that did not happen.';
}

module.exports = { name: 'proof-before-pr', tools: ['Bash', 'PowerShell'], check };
