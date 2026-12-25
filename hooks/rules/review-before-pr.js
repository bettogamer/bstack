'use strict';
// Rule: a pull request also needs the work on its branch reviewed, with an answer to every
// finding, recorded by scripts/review.js.

const reviews = require('../../scripts/review.js');
const { target, script } = require('../lib/pr.js');

function check(toolInput, ctx, tool) {
  const t = target(toolInput, ctx, tool);
  if (!t) return null;
  const read = reviews.stampCovers(t.root);
  if (read.ok) return null;
  return 'This command opens a pull request, and the work it would publish has no closed review: ' +
    read.why + '. The owner merges without reading the diff, so somebody else has to. Follow the `code-review` skill of bstack: three ' +
    'agents read the change apart (standards, spec, bugs), and `node "' + script('review.js') + '" close --repo "' + t.root + '"` closes the review ' +
    'when every finding has an answer. Do not answer findings you did not look into.';
}

module.exports = { name: 'review-before-pr', tools: ['Bash', 'PowerShell'], check };
