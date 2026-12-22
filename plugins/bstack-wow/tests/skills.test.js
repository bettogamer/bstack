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
  assert.deepStrictEqual(lines.map(verdictOf), ['pass', 'fail', 'incomplete']);
});

test('ready-check: the script the skill names exists', () => {
  assert.ok(fs.existsSync(path.join(DIR, 'ready-check', 'scripts', 'ready-check.js')));
});

test('pull: the verdict of a phase goes through the prove-it-works skill of the core, which says how', () => {
  const text = fs.readFileSync(path.join(DIR, 'pull', 'SKILL.md'), 'utf8');
  assert.match(text, /as the\s+\*\*prove-it-works\*\* skill of the bstack core says for a phase of a plan/);
  const core = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'skills', 'prove-it-works', 'SKILL.md'), 'utf8');
  assert.match(core, /^## When the owner judged a phase of a plan$/m);
  assert.doesNotMatch(text, /phase\.js/, 'pull cannot name a script of another plugin');
});
