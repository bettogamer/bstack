'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'skills');
const EXPECTED = ['post-wipe', 'pull', 'ready-check'];

test('the skill set is exactly the expected one', () => {
  assert.deepStrictEqual(fs.readdirSync(DIR).sort(), EXPECTED);
});

for (const name of EXPECTED) {
  test(name + ': valid SKILL.md', () => {
    const text = fs.readFileSync(path.join(DIR, name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    assert.ok(m, 'frontmatter block');
    const meta = {};
    for (const line of m[1].split('\n')) { const i = line.indexOf(':'); meta[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
    assert.strictEqual(meta.name, name);
    assert.match(meta.description, /\bUse (when|before|for)\b/);
    assert.ok(!meta.description.includes(': '), 'description has no ": "');
    assert.ok(meta.description.length <= 1024);
    assert.ok(m[2].split('\n').length <= 120, 'at most 120 lines');
  });
}

test('pull: the verdict lines it prescribes are the ones the scoreboard counts', () => {
  const { verdictOf } = require('../../../scripts/scoreboard.js');
  const text = fs.readFileSync(path.join(DIR, 'pull', 'SKILL.md'), 'utf8');
  const lines = text.split(/\r?\n/).filter((l) => /^Pull verdict:/.test(l));
  assert.deepStrictEqual(lines.map(verdictOf), ['pass', 'fail']);
});

// Spotter, 2026-12-14 and 2026-12-15: the owner found a select where the design had a combobox and
// a hand-made stepper where the UI library had a slider, both after being asked to test.
test('pull: a visible change is compared with its design before the owner sees it', () => {
  const text = fs.readFileSync(path.join(DIR, 'pull', 'SKILL.md'), 'utf8');
  const steps = text.split(/\r?\n/).filter((l) => /^## \d+\. /.test(l)).map((l) => l.replace(/^## /, ''));
  assert.deepStrictEqual(steps.map((l) => parseInt(l, 10)), [1, 2, 3, 4, 5, 6, 7]);
  const design = steps.findIndex((l) => /design/i.test(l));
  const ask = steps.findIndex((l) => /^\d+\. Ask/.test(l));
  assert.ok(design >= 0 && design < ask, 'the design step comes before asking');
  assert.match(text, /\| Control \| Built with \| Design says \| Same\? \|/);
});

test('ready-check: the script the skill names exists', () => {
  assert.ok(fs.existsSync(path.join(DIR, 'ready-check', 'scripts', 'ready-check.js')));
});

test('pull: the verdict of a phase goes through the phase skill of the core, which exists', () => {
  const text = fs.readFileSync(path.join(DIR, 'pull', 'SKILL.md'), 'utf8');
  assert.match(text, /step 6 of the \*\*phase\*\* skill of the bstack core/);
  const core = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'skills', 'phase', 'SKILL.md'), 'utf8');
  assert.match(core, /^## 6\. Record the verdict$/m);
  assert.doesNotMatch(text, /phase\.js/, 'pull cannot name a script of another plugin');
});
