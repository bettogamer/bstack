'use strict';
// The check of an addon: the chain of tech/wow/check.js (luac, luacheck, taintlint, tests), and
// scripts/check.js running it and stamping the code. No test here needs Lua: the tools are faked.

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const checks = require('../scripts/check.js');
const gate = require('./lib/gate.js');
const { classify, chunk, report, summary, chain } = require('../tech/wow/check.js');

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
  const text = report([
    { stage: 'luac -p', status: 'PASS', note: '3 files' },
    { stage: 'luacheck', status: 'FAIL', note: '40', lines: Array.from({ length: 40 }, (_, i) => 'a.lua:' + i + ':1: unused variable') },
  ], 5);
  assert.match(text, /^luac -p   : PASS \(3 files\)$/m);
  assert.match(text, /^luacheck  : FAIL \(40\)$/m);
  assert.strictEqual(text.split('\n').filter((l) => l.includes('unused variable')).length, 5);
  assert.match(text, /\.\.\. 35 more lines/);
});

test('the summary tells failed, blocked and skipped stages apart', () => {
  const s = summary([{ stage: 'luac -p', status: 'PASS' }, { stage: 'luacheck', status: 'FAIL', note: '2' },
    { stage: 'luac -p', status: 'BLOCKED', note: 'luac is not installed' }, { stage: 'tests', status: 'SKIP', note: 'no tests' },
    { stage: 'taintlint', status: 'NOT INSTALLED', note: 'how to add it', install: 'npm install -g taintlint' }]);
  assert.deepStrictEqual(s, { failed: ['luacheck'], blocked: ['luac -p did not run (luac is not installed)'], skipped: ['tests'], absent: [{ stage: 'taintlint', install: 'npm install -g taintlint' }] });
});

// ---- the chain, with the tools of a machine faked ----------------------------------------------

const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
// A throwaway addon with one commit, set up for bstack. `extra` adds or replaces files.
function makeAddon(extra) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-addon-')));
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  const files = Object.assign({
    'Addon/Addon.toc': '## Interface: 110207\n## Title: Addon\ncore/Engine.lua\n', 'Addon/core/Engine.lua': 'local x = 1\n',
    'Addon/libs/LibStub/LibStub.lua': 'x\n', 'tests/run.lua': 'print("1 spec files, 1 ok")\n', '.claude/bstack.json': '{}\n',
  }, extra);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  return root;
}
const ok = (lines) => ({ status: 0, missing: false, lines: lines || [] });
const gone = () => ({ status: 127, missing: true, lines: [] });
// A machine: `has` maps a tool to what it answers, { status, lines } or a function of its arguments.
// A tool it does not name is not installed. Every call is kept in `calls`.
function machine(has) {
  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd].concat(args).join(' '));
    const tool = has[cmd];
    if (tool === undefined) return gone();
    const r = typeof tool === 'function' ? tool(args) : tool;
    return { status: r.status || 0, missing: false, lines: r.lines || [] };
  };
  return { run, calls };
}
const V51 = (args) => (args[0] === '-v' ? ok(['Lua 5.1.5  Copyright (C) 1994-2012 Lua.org, PUC-Rio']) : ok());
const V55 = (args) => (args[0] === '-v' ? ok(['Lua 5.5.0  Copyright (C) 1994-2025 Lua.org, PUC-Rio']) : ok());
// A machine where no variable names taintlint: it is looked for on the PATH and through npx.
function withoutTaintlint(fn) {
  const before = process.env.BSTACK_TAINTLINT;
  delete process.env.BSTACK_TAINTLINT;
  try { return fn(); } finally { if (before !== undefined) process.env.BSTACK_TAINTLINT = before; }
}
// taintlint is found through an environment variable that names a file that exists.
function withTaintlint(fn) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-taintlint-')), 'cli.js');
  fs.writeFileSync(file, '');
  const before = process.env.BSTACK_TAINTLINT;
  process.env.BSTACK_TAINTLINT = file;
  try { return fn(); } finally { if (before === undefined) delete process.env.BSTACK_TAINTLINT; else process.env.BSTACK_TAINTLINT = before; }
}
const whole = (has) => Object.assign({ 'luac5.1': V51, 'lua5.1': (a) => (a[0] === '-v' ? V51(a) : ok(['3 spec files, 3 ok'])), luacheck: ok(), node: ok() }, has);
const go = (root, extra, m) => checks.check(Object.assign({ repo: root, script: null, maxLines: null, status: false, only: null, files: [] }, extra), m.run);
const verdict = (r) => r.lines[r.lines.length - 1];

test('the stages that run Lua use the 5.1 of the game when the machine has it, and say so', () => withTaintlint(() => {
  const root = makeAddon();
  const m = machine(whole({ luac: V55, lua: V55 }));
  const { results, partial } = chain(root, {}, { run: m.run });
  assert.strictEqual(partial, false);
  assert.deepStrictEqual(results.map((r) => r.stage + ' ' + r.status), ['luac -p PASS', 'luacheck PASS', 'taintlint PASS', 'tests PASS']);
  assert.strictEqual(results[0].note, '2 files, Lua 5.1');
  assert.ok(m.calls.includes('luac5.1 -p Addon/core/Engine.lua') && m.calls.includes('lua5.1 tests/run.lua'));
  assert.ok(!m.calls.some((c) => c.startsWith('luac ') || c.startsWith('lua ')), 'the newer Lua is not run when 5.1 is there');
  assert.ok(!m.calls.some((c) => c.includes('LibStub')), 'a vendored library is not compiled');
}));

test('a failure on another Lua than the one of the game says that it may be legal there', () => withTaintlint(() => {
  const root = makeAddon();
  const luac = (args) => (args[0] === '-v' ? V55(args) : { status: 1, lines: ["luac: Addon/core/Engine.lua:157: attempt to assign to const variable 'line'"] });
  const m = machine({ luac, lua: V55, luacheck: ok(), node: ok() });
  const { results } = chain(root, { only: ['luac'] }, { run: m.run });
  assert.strictEqual(results[0].status, 'FAIL');
  assert.strictEqual(results[0].note, '2 of 2 files, with Lua 5.5, not the 5.1 of the game: what fails here may be legal there');
}));

test('a tool that is not installed blocks its stage, never passes it; taintlint is said as not installed, with how to add it', () => withoutTaintlint(() => {
  const root = makeAddon();
  const { results } = chain(root, {}, { run: machine({}).run });
  assert.deepStrictEqual(results.map((r) => r.status), ['BLOCKED', 'BLOCKED', 'NOT INSTALLED', 'BLOCKED']);
  assert.strictEqual(results[2].install, 'npm install -g taintlint');
  assert.match(results[2].note, /^nothing looked for secret values or taint; `npm install -g taintlint` adds it, or BSTACK_TAINTLINT names its dist\/cli\.js$/);
}));

test('taintlint installed for the whole machine is found on the PATH, and through npx when it is only there', () => withoutTaintlint(() => {
  const root = makeAddon();
  // What the real one does: `--help` exits with 2, explaining a rule exits clean.
  const real = (args) => (args.includes('--help') ? { status: 2, lines: ['usage: taintlint <addon-dir>'] } : ok());
  let m = machine(whole({ taintlint: real }));
  let { results } = chain(root, { only: ['taintlint'] }, { run: m.run });
  assert.strictEqual(results[0].status, 'PASS');
  assert.ok(m.calls.includes('taintlint Addon --min-severity warning'));
  assert.ok(!m.calls.some((c) => c.startsWith('npx ')), 'npx is not asked when the PATH has it');
  m = machine(whole({ npx: real }));
  ({ results } = chain(root, { only: ['taintlint'] }, { run: m.run }));
  assert.strictEqual(results[0].status, 'PASS');
  assert.ok(m.calls.includes('npx --no-install taintlint Addon --min-severity warning'));
}));

// ---- check.js in an addon ----------------------------------------------------------------------

test('a green chain passes, says each stage and stamps the code as a full check', () => withTaintlint(() => {
  const root = makeAddon();
  const r = go(root, {}, machine(whole()));
  assert.strictEqual(r.code, 0);
  assert.match(r.lines[0], /^luac -p   : PASS \(2 files, Lua 5\.1\)\nluacheck  : PASS \(1 files\)\ntaintlint : PASS \(Addon\)\ntests     : PASS \(3 spec files, 3 ok\)$/);
  assert.match(verdict(r), /^Verdict: PASS - the chain is green \(\d+ s\) for the code as it is now\. .* not that the addon works in the game\.$/);
  const stamp = checks.readStamp(root);
  assert.strictEqual(stamp.script, 'chain');
  assert.strictEqual(stamp.full, true);
  assert.strictEqual(stamp.tree, checks.headTree(root));
  assert.deepStrictEqual(checks.stampCovers(root, checks.headTree(root)).ok, true);
  assert.match(verdict(go(root, { status: true }, machine({}))), /^Verdict: PASS - green chain recorded /);
}));

test('the quick check of an addon is the same chain, and its stamp is a full one', () => withTaintlint(() => {
  const root = makeAddon();
  const r = go(root, { quick: true }, machine(whole()));
  assert.strictEqual(r.code, 0);
  assert.strictEqual(checks.stampCovers(root, checks.headTree(root)).ok, true, 'it opens a pull request, not only a fix');
}));

test('a failed stage records nothing and names the stage', () => withTaintlint(() => {
  const root = makeAddon();
  const r = go(root, {}, machine(whole({ luacheck: { status: 1, lines: ['Addon/core/Engine.lua:1:7: unused variable x'] } })));
  assert.strictEqual(r.code, 1);
  assert.match(r.lines[0], /^luacheck  : FAIL \(1\)$/m);
  assert.match(r.lines[0], /--- luacheck\nAddon\/core\/Engine\.lua:1:7: unused variable x/);
  assert.match(verdict(r), /^Verdict: FAIL - luacheck failed\. Nothing was recorded\. .*do not commit\.$/);
  assert.strictEqual(checks.readStamp(root), null);
}));

test('a missing tool is blocked, not a pass, and records nothing', () => withTaintlint(() => {
  const root = makeAddon();
  const r = go(root, {}, machine(whole({ luacheck: undefined })));
  assert.strictEqual(r.code, 1);
  assert.match(verdict(r), /^Verdict: BLOCKED - luacheck did not run \(luacheck is not installed or not on the PATH\)\. Nothing was recorded\. Tell the owner which tool is missing; this is not a pass\.$/);
  assert.strictEqual(checks.readStamp(root), null);
}));

test('a machine without taintlint passes the chain without it: the owner is told how to add it, and the stamp says what it lacked', () => withoutTaintlint(() => {
  const root = makeAddon();
  const r = go(root, {}, machine(whole()));
  assert.strictEqual(r.code, 0);
  assert.match(r.lines[0], /^taintlint : NOT INSTALLED \(nothing looked for secret values or taint; `npm install -g taintlint` adds it, .*\)$/m);
  assert.strictEqual(r.lines[r.lines.length - 2], 'Missing: taintlint is not on this machine, so its stage did not run. Tell the owner once, with the command that adds it: `npm install -g taintlint`. Whether to install it is theirs to say; the work goes on without it.');
  assert.match(verdict(r), /^Verdict: PASS - the chain is green \(\d+ s\) for the code as it is now, without taintlint\. Any edit after this needs a new run\./);
  assert.deepStrictEqual(checks.readStamp(root).without, ['taintlint']);
  assert.strictEqual(checks.stampCovers(root, checks.headTree(root)).ok, true, 'it opens a proof and a pull request');
  assert.match(verdict(go(root, { status: true }, machine({}))), /^Verdict: PASS - green chain recorded .*, without taintlint/);
}));

test('a machine with taintlint leaves no word of it in the stamp, and a red chain without it still says how to add it', () => {
  const root = makeAddon();
  withTaintlint(() => go(root, {}, machine(whole())));
  assert.strictEqual('without' in checks.readStamp(root), false);
  withoutTaintlint(() => {
    const r = go(root, {}, machine(whole({ luacheck: { status: 1, lines: ['Addon/core/Engine.lua:1:7: unused variable x'] } })));
    assert.strictEqual(r.code, 1);
    assert.match(r.lines[r.lines.length - 2], /^Missing: taintlint is not on this machine/);
    assert.match(verdict(r), /^Verdict: FAIL - luacheck failed\./);
  });
});

test('some files or some stages are a part of the check: green, said as a part, and no stamp', () => withTaintlint(() => {
  const root = makeAddon({ 'Addon/ui/Panel.lua': 'local y = 2\n' });
  const m = machine(whole());
  let r = go(root, { files: [path.join(root, 'Addon', 'ui', 'Panel.lua')], only: ['luac', 'luacheck'] }, m);
  assert.strictEqual(r.code, 0);
  assert.match(r.lines[0], /^luac -p   : PASS \(1 files, Lua 5\.1\)\nluacheck  : PASS \(1 files\)$/);
  assert.match(verdict(r), /^Verdict: PARTIAL - the part of the chain that ran is green\. It leaves no stamp: run it whole/);
  assert.ok(m.calls.includes('luac5.1 -p Addon/ui/Panel.lua') && !m.calls.includes('luac5.1 -p Addon/core/Engine.lua'));
  assert.strictEqual(checks.readStamp(root), null);
  r = go(root, { only: ['tests'] }, machine(whole()));
  assert.match(verdict(r), /^Verdict: PARTIAL/);
  assert.strictEqual(checks.readStamp(root), null);
}));

test('a stage with nothing to look at is skipped, said, and does not stop a pass', () => withTaintlint(() => {
  const root = makeAddon();
  fs.rmSync(path.join(root, 'tests'), { recursive: true });
  const r = go(root, {}, machine(whole()));
  assert.strictEqual(r.code, 0);
  assert.match(verdict(r), /for the code as it is now \(skipped: tests\)\./);
}));

test('the gate of a pull request reads the stamp of an addon like the one of a web project', () => withTaintlint(() => {
  const root = makeAddon();
  const before = gate.evaluate('gh pr create --title x --body y', root);
  assert.strictEqual(before.rule, 'check-before-pr');
  go(root, {}, machine(whole()));
  const after = gate.evaluate('gh pr create --title x --body y', root);
  assert.notStrictEqual(after && after.rule, 'check-before-pr');
  fs.writeFileSync(path.join(root, 'Addon', 'core', 'Engine.lua'), 'local x = 2\n');
  sh(root, ['commit', '-qam', 'fix: two']);
  assert.strictEqual(gate.evaluate('gh pr create --title x --body y', root).rule, 'check-before-pr');
}));

test('arguments: stages, line cap and files', () => {
  const o = checks.parseArgs(['--only', 'luac,tests', '--max-lines', '9', 'Addon/core/X.lua', '--quick']);
  assert.deepStrictEqual(o.only, ['luac', 'tests']);
  assert.strictEqual(o.maxLines, 9);
  assert.deepStrictEqual(o.files, [path.resolve('Addon/core/X.lua')]);
  assert.strictEqual(o.quick, true);
  assert.strictEqual(checks.parseArgs([]).maxLines, null);
});
