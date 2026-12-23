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

const path = require('node:path');
const agent = (name) => fs.readFileSync(path.join(__dirname, '..', 'agents', name + '.md'), 'utf8').replace(/\r\n/g, '\n');

// Decision 18 of docs/research 48: a standard no builder ever names is one to delete, so the
// report says which one changed a choice, and says so too when none did.
test('the builder reads the standards before it writes and names in its report the one that changed a choice', () => {
  const text = agent('builder');
  assert.match(text, /Read the file the `Standards:` line names, whole\. Before you write, put the question of each\n\s+rule to what you are about to build\./);
  assert.match(text, /One line starts with `Standards:` and names each default standard that changed a choice/);
  assert.match(text, /`Standards: none changed a choice`/);
  assert.match(text, /With a `Conventions:` line, one more line lists what you set that nobody told you\./);
  assert.ok(standards.names().includes((text.match(/"`([a-z-]+)`: /) || [])[1]), 'its example names a rule that exists');
});

// Briefly, 14 reviews: 19 of its 20 findings of standards were a `judgement`. Eight wide rules
// cited without a case would multiply them, and each finding costs an answer.
test('the standards reviewer reads the default standards and cites one only with a case of the change', () => {
  const text = agent('standards-reviewer');
  assert.match(text, /then the file the `Standards:`\n\s+line of `start` names: the default standards\./);
  assert.match(text, /A default standard is cited by its name, and only with a case of this change that answers\n\s+its question/);
  assert.match(text, /without one there is no finding/);
  assert.match(text, /Where a rule of the project\n\s+says otherwise, the project's wins\./);
  assert.doesNotMatch(text, /report no findings/, 'a project with no standards of its own still has the default ones');
});
