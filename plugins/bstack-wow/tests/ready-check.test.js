'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classify, chunk, formatReport, exitCode, parseArgs, verdictLine } = require('../skills/ready-check/scripts/ready-check.js');

const FILES = [
  'MyAddon/MyAddon.toc', 'MyAddon/core/Engine.lua', 'MyAddon/ui/Panel.lua',
  'MyAddon/libs/LibStub/LibStub.lua', 'MyAddon/libs/Craft/Craft.toc',
  'tests/run.lua', 'tests/core/engine_spec.lua', 'scripts/gen-data.lua',
  'related-addons/Other/Other.toc', 'related-addons/Other/Core.lua', 'dist/MyAddon/core/Engine.lua', 'README.md',
];

test('luac covers our Lua, tests included, and nothing vendored or third-party', () => {
  assert.deepStrictEqual(classify(FILES).lua,
    ['MyAddon/core/Engine.lua', 'MyAddon/ui/Panel.lua', 'tests/run.lua', 'tests/core/engine_spec.lua', 'scripts/gen-data.lua']);
});

test('luacheck covers only the addon that ships', () => {
  assert.deepStrictEqual(classify(FILES).addonLua, ['MyAddon/core/Engine.lua', 'MyAddon/ui/Panel.lua']);
});

test('taintlint gets each folder with our own .toc, not a vendored or reference one', () => {
  assert.deepStrictEqual(classify(FILES).addonDirs, ['MyAddon']);
  assert.deepStrictEqual(classify(['Flat.toc', 'Flat.lua']).addonDirs, ['.']);
});

test('chunk keeps every argument and respects the limit', () => {
  const args = Array.from({ length: 200 }, (_, i) => 'Addon/module/File' + i + '.lua');
  const groups = chunk(args, 500);
  assert.deepStrictEqual(groups.flat(), args);
  assert.ok(groups.length > 1);
  for (const g of groups) assert.ok(g.join(' ').length <= 500);
  assert.deepStrictEqual(chunk([]), []);
});

test('the report lists each stage and only the failing lines, capped', () => {
  const report = formatReport([
    { stage: 'luac -p', status: 'PASS', note: '3 files' },
    { stage: 'luacheck', status: 'FAIL', note: '40', lines: Array.from({ length: 40 }, (_, i) => 'a.lua:' + i + ':1: unused variable') },
  ], 5);
  assert.match(report, /^luac -p   : PASS \(3 files\)$/m);
  assert.match(report, /^luacheck  : FAIL \(40\)$/m);
  assert.strictEqual(report.split('\n').filter((l) => l.includes('unused variable')).length, 5);
  assert.match(report, /\.\.\. 35 more lines/);
});

test('a missing tool is never a pass', () => {
  assert.strictEqual(exitCode([{ status: 'PASS' }, { status: 'SKIP' }]), 0);
  assert.strictEqual(exitCode([{ status: 'PASS' }, { status: 'BLOCKED' }]), 1);
  assert.strictEqual(exitCode([{ status: 'FAIL' }]), 1);
});

test('arguments: stages, line cap and files', () => {
  const o = parseArgs(['--only', 'luac,nope,tests', '--max-lines', '9', 'A\\core\\X.lua']);
  assert.deepStrictEqual(o.only, ['luac', 'tests']);
  assert.strictEqual(o.maxLines, 9);
  assert.deepStrictEqual(o.files, ['A/core/X.lua']);
});

test('the verdict line says what the result allows', () => {
  const pass = { stage: 'luac -p', status: 'PASS' };
  const skip = { stage: 'tests', status: 'SKIP', note: 'no tests/run.lua and no .busted' };
  const blocked = { stage: 'taintlint', status: 'BLOCKED', note: 'taintlint not found' };
  const fail = { stage: 'luacheck', status: 'FAIL', note: '2' };
  assert.match(verdictLine([pass, blocked, fail]), /^Verdict: FAIL .*Do not commit\.$/);
  assert.match(verdictLine([pass, blocked, skip]), /^Verdict: BLOCKED - taintlint did not run \(taintlint not found\)\..*not a pass\.$/);
  assert.strictEqual(verdictLine([pass, skip]), 'Verdict: offline chain green (skipped: tests). This is not an in-game check.');
  assert.strictEqual(verdictLine([pass]), 'Verdict: offline chain green. This is not an in-game check.');
});

test('a run of some files or some stages does not call the chain green without saying so', () => {
  assert.match(verdictLine([{ stage: 'luac -p', status: 'PASS' }], true), /for the part that ran\. Run it whole/);
});
