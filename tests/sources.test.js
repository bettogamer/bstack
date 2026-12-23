'use strict';
require('./lib/no-user-file.js');
// The contract of a source of a spec (scripts/sources/), and that spec.js follows it without
// knowing any source by name. What the client's record asks of a spec is in spec.test.js.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tech = require('../scripts/lib/tech.js');
const specs = require('../scripts/spec.js');

const ROOT = path.join(__dirname, '..');
const SPEC = path.join(ROOT, 'scripts', 'spec.js');
const GOOD = '# Export\n\nSpec: draft\n\n<!-- bstack:criteria -->\n| ID | Criterion | Proven by |\n|---|---|---|\n| C1 | a file | walk |\n\n<!-- bstack:out -->\n- nothing\n\n' +
  '<!-- bstack:decisions -->\n| ID | Decision | Answer | By | Criteria |\n|---|---|---|---|---|\n| D1 | Whole or per product | Whole | client | C1 |\n';

test('every source is a module that holds the contract', () => {
  assert.deepStrictEqual(tech.SOURCES, ['client']);
  assert.deepStrictEqual(fs.readdirSync(path.join(ROOT, 'scripts', 'sources')).sort(), tech.SOURCES.map((n) => n + '.js'));
  for (const n of tech.SOURCES) {
    const s = require('../scripts/sources/' + n + '.js');
    assert.strictEqual(s.name, n);
    assert.deepStrictEqual(s.problems(GOOD, path.join(os.tmpdir(), 'nowhere', 'spec.md')), []);
  }
});

test('there is one reader of the questions of the client, and it is not in spec.js', () => {
  const text = fs.readFileSync(SPEC, 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(text, /questions|State:|client\.js|clientRecord/);
});

test('a spec is held against every source it has', (t) => {
  tech.SOURCES.push('../../tests/lib/other-source');
  t.after(() => tech.SOURCES.pop());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-source-'));
  const file = path.join(dir, 'spec.md');
  fs.writeFileSync(file, GOOD);
  const r = specs.spec(specs.parseArgs(['check', '--spec', file]));
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /- the other source says no to spec\.md/);
});

// Run as a command, spec.js is the main module: a source that asks it for the decisions must
// still get them.
test('from the command line the record is read too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-source-'));
  fs.mkdirSync(path.join(dir, '.git'));
  fs.mkdirSync(path.join(dir, 'docs', 'client'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'client', 'questions.md'), '## Q-001\nState: open\nQuestion: q\nMeanwhile: m\n');
  fs.writeFileSync(path.join(dir, 'spec.md'), GOOD);
  const r = spawnSync(process.execPath, [SPEC, 'check', '--spec', path.join(dir, 'spec.md')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /decision D1 waits on the client and cites no question of docs\/client\/questions\.md/);
});
