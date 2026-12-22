'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n');
const asked = (text) => [...text.matchAll(/^\s*- `([a-z]+)`, \*\*/gm)].map((m) => m[1]);

const core = read('agents', 'screen-reviewer.md');
const wow = read('plugins', 'bstack-wow', 'screens.md');

test('the game adds its three questions and repeats none of the core', () => {
  assert.deepStrictEqual(asked(wow), ['escape', 'combat', 'backdrop']);
  assert.strictEqual(asked(core).length, 5);
  for (const q of asked(wow)) assert.ok(!asked(core).includes(q), q + ' is already asked by the core');
});

test('what it says about the common questions names ones the core asks', () => {
  const here = wow.split('## The common questions, here')[1].split('\n## ')[0];
  const named = [...here.matchAll(/^- `([a-z]+)`:/gm)].map((m) => m[1]);
  assert.ok(named.length > 0);
  for (const q of named) assert.ok(asked(core).includes(q), q + ' is not a question of the core');
});

test('its limits are for a verdict the core has', () => {
  assert.match(wow, /^## Limits, for the verdict `platform`$/m);
  assert.match(core, /^- `platform`:/m);
});
