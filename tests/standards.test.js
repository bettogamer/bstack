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
  assert.match(text, /without one there is no\n\s+finding/);
  for (const n of standards.names()) assert.ok(!text.includes(n), 'it names no rule as its example: ' + n);
  assert.match(text, /Where a rule of the project says otherwise, the project's wins\./);
  assert.doesNotMatch(text, /report no findings/, 'a project with no standards of its own still has the default ones');
});

// Decision 18 of docs/research 48, and 58 §4: the counter reads what the steps already keep.
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const GIT = require('../scripts/lib/bin.js').bin('git');
const checks = require('../scripts/check.js');

function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-standards-')));
  spawnSync(GIT, ['init', '-q', '-b', 'main'], { cwd: root });
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  write('.claude/bstack.json', JSON.stringify({ specs: 'docs/specs' }));
  const spec = (rows) => ['# x', '', 'Spec: draft', '', '## Decisions', '', '<!-- bstack:decisions -->', '| ID | Decision | Answer | By | Criteria |', '|---|---|---|---|---|'].concat(rows, ['']).join('\n');
  write('docs/specs/01.md', spec(['| D1 | How the import writes | It upserts by reference (`safe-to-run-twice`) | agent | C2 |', '| D2 | Which format | CSV, the owner mentioned easy-to-trace | owner | C1 |']));
  write('docs/specs/02.md', spec(['| D1 | `safe-to-run-twice`: the job claims the row before it sends | a claim column | agent | C1 |', '| D2 | `code-in-english`: the table is `orders` | orders | agent | C3 |']));
  const review = (name, read, findings) => {
    const dir = path.join(path.dirname(checks.stampFile(root)), 'review', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'standards.json'), JSON.stringify({ read, findings: [] }));
    fs.writeFileSync(path.join(dir, 'findings.json'), JSON.stringify(findings));
  };
  const cite = (rule, answer) => ({ id: 'S1', axis: 'standards', cites: rule, answer, note: 'x' });
  review('20261220-000000-aaaaaaaa', ['docs/standards.md'], [cite('docs/standards.md: validate-at-boundary by another name', 'fixed')]);
  review('20261224-000000-bbbbbbbb', ['docs/standards.md', standards.FILE], [cite('tech/default-standards.md: validate-at-boundary', 'declined'), cite('`validate-at-boundary`', 'declined'), cite('validate-at-boundary', 'fixed'), { id: 'B1', axis: 'bugs', cites: 'safe-to-run-twice', answer: 'fixed' }]);
  review('20261225-000000-cccccccc', [standards.FILE], [cite('`easy-to-trace`', 'owner'), cite('docs/standards.md: rule 4', 'fixed')]);
  return root;
}

test('the counter reads which standard a builder named in the decisions of the specs and which one a review cited, with its answers', () => {
  const u = standards.usage(project());
  assert.strictEqual(u.changes, 2, 'only the reviews that read the default standards');
  assert.deepStrictEqual(u.named, { 'safe-to-run-twice': 2, 'code-in-english': 1 }, 'a row of the owner is not a builder naming it');
  assert.deepStrictEqual(u.cited, { 'validate-at-boundary': { fixed: 1, declined: 2, owner: 0, open: 0 }, 'easy-to-trace': { fixed: 0, declined: 0, owner: 1, open: 0 } });
  assert.deepStrictEqual(standards.usageLines(u), [
    '  Default standards, over 2 change(s) reviewed against them',
    '    named by a builder: safe-to-run-twice 2, code-in-english 1',
    '    cited in a review: validate-at-boundary 3 (1 fixed, 2 declined), easy-to-trace 1 (1 owner)',
    '    never named or cited: data-shape-first, domain-in-one-place, types-reject-impossible, separate-shared-state',
    '    declined more often than not: validate-at-boundary. The rule is not needed here, or it is badly written.',
  ]);
});

test('after ten changes a standard nobody named or cited is one to propose deleting, and a project that never used them gets no line', () => {
  assert.deepStrictEqual(standards.usageLines({ changes: 0, named: {}, cited: {} }), []);
  const lines = standards.usageLines({ changes: standards.ENOUGH, named: { 'easy-to-trace': 1 }, cited: {} }, ['easy-to-trace', 'code-in-english']);
  assert.strictEqual(lines[3], '    never named or cited: code-in-english. After 10 changes, each is one to propose deleting.');
  const none = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-standards-none-')));
  assert.deepStrictEqual(standards.usage(none), { changes: 0, named: {}, cited: {} });
});

test('the scoreboard shows the lines of the standards under the figures of a repository', () => {
  const { render } = require('../scripts/scoreboard.js');
  const text = render([{ repo: 'shop', git: null, sessions: null, oldestSession: null, standards: { changes: 3, named: { 'easy-to-trace': 1 }, cited: {} } }], { now: Date.parse('2026-12-23T00:00:00Z'), days: 30, big: 150000 });
  assert.match(text, /\n {2}Default standards, over 3 change\(s\) reviewed against them\n {4}named by a builder: easy-to-trace 1\n {4}cited in a review: none\n/);
});
