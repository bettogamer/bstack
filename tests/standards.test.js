'use strict';
// The standards a project gets when it wrote none (docs/research 58, §4).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const standards = require('../scripts/lib/standards.js');

const NAMES = ['data-shape-first', 'domain-in-one-place', 'validate-at-boundary', 'types-reject-impossible', 'safe-to-run-twice', 'separate-shared-state', 'easy-to-trace', 'code-in-english'];

test('the file holds the eight rules, each with a name to cite, a rule and the question that checks it', () => {
  const rules = standards.rules();
  assert.deepStrictEqual(rules.map((r) => r.name), NAMES);
  for (const r of rules) {
    assert.match(r.name, /^[a-z]+(-[a-z]+)+$/, r.name + ': a name that can be cited as it is');
    assert.ok(r.rule.length > 40, r.name + ' says its rule');
    assert.match(r.ask, /\?$/, r.name + ' ends in the question that checks it');
  }
});

// Both the builder and the standards reviewer read it whole, in every build and every review.
test('the file stays under 2.6 KB', () => {
  assert.ok(fs.statSync(standards.FILE).size < 2600, fs.statSync(standards.FILE).size + ' bytes');
});
