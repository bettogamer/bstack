'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const hook = require('../hooks/session-errors.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'session-errors.js');
const READER = 'powershell -NoProfile -ExecutionPolicy Bypass -File ../Bench/scripts/read-pg.ps1 -Flavor {client} -Brief -Addon Spotter -Script {script}';

// A workspace with an addon repo whose project file names the reader, and the reader next to it.
// `proof` is what the file says under that key; null leaves the project with no file.
function makeRepo(proof = { reader: READER, clients: ['retail', 'forever'] }) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-se-'));
  const root = path.join(ws, 'Spotter');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'Bench', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'Bench', 'scripts', 'read-pg.ps1'), '# reader\n');
  if (proof !== null) {
    fs.mkdirSync(path.join(root, '.claude'));
    fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), JSON.stringify({ proof }));
  }
  return { root, state: path.join(ws, '.state') };
}

// What the reader prints for one client, in the format of `read-pg.ps1 -Errors`.
const out = (flavor, savedAt, errors) => [`== ${flavor}`,
  `guardado 2026-12-18 21:57 (savedAt ${savedAt}): ${errors.length ? errors.length + ' errores nuevos' : 'nada nuevo'}`]
  .concat(errors).join('\n');

function fakeReader(byFlavor) {
  const calls = [];
  const run = (script, flavor, addon, since) => { calls.push({ script, flavor, addon, since }); return byFlavor[flavor]; };
  return { run, calls };
}

test('findReader takes the script, the addon and the clients from the file of the project', () => {
  const repo = makeRepo();
  const r = hook.findReader(repo.root);
  assert.strictEqual(r.addon, 'Spotter');
  assert.strictEqual(r.script, path.resolve(repo.root, '../Bench/scripts/read-pg.ps1'));
  assert.deepStrictEqual(r.clients, ['retail', 'forever']);
  // A project that names one client is asked about that one alone.
  assert.deepStrictEqual(hook.findReader(makeRepo({ reader: READER, clients: ['forever'] }).root).clients, ['forever']);
});

test('a project that is not set up, or that names no reader of the bench, pays nothing', () => {
  for (const proof of [null, {}, { reader: 'node read.js {client}' }]) {
    const repo = makeRepo(proof);
    const f = fakeReader({});
    assert.strictEqual(hook.notice(repo.root, { stateDir: repo.state, run: f.run }), null);
    assert.strictEqual(f.calls.length, 0);
  }
});

test('new errors are put in front of the agent, with the client and the time of the save', () => {
  const repo = makeRepo();
  const f = fakeReader({
    retail: out('retail', 100, []),
    forever: out('forever', 200, ['Interface/AddOns/Spotter/Panel.lua:12: boom (3 veces en total; última 2026-12-18 21:50)']),
  });
  const text = hook.notice(repo.root, { stateDir: repo.state, run: f.run, now: 1000000 });
  assert.match(text, /new errors of Spotter/);
  assert.match(text, /forever: guardado 2026-12-18 21:57: 1 errores nuevos\n {2}Interface\/AddOns\/Spotter\/Panel\.lua:12: boom/);
  assert.match(text, /retail: guardado 2026-12-18 21:57: nada nuevo/);
  assert.doesNotMatch(text, /savedAt/);
  assert.deepStrictEqual(f.calls.map((c) => [c.flavor, c.addon, c.since]),
    [['retail', 'Spotter', 1000000 - 7 * 24 * 3600], ['forever', 'Spotter', 1000000 - 7 * 24 * 3600]]);
});

test('each error is told once: the next session reads from the save it was told from', () => {
  const repo = makeRepo();
  const first = fakeReader({ retail: out('retail', 100, []), forever: out('forever', 200, ['x (1 vez en total)']) });
  assert.ok(hook.notice(repo.root, { stateDir: repo.state, run: first.run }));
  const second = fakeReader({ retail: out('retail', 100, []), forever: out('forever', 200, []) });
  assert.strictEqual(hook.notice(repo.root, { stateDir: repo.state, run: second.run }), null);
  assert.deepStrictEqual(second.calls.map((c) => c.since), [100, 200]);
});

test('a client with no save, or a reader that fails, is skipped and keeps its mark', () => {
  const repo = makeRepo();
  const f = fakeReader({ retail: null, forever: 'sin guardado de ProvingGrounds en forever' });
  assert.strictEqual(hook.notice(repo.root, { stateDir: repo.state, run: f.run, now: 1000000 }), null);
  const again = fakeReader({});
  hook.notice(repo.root, { stateDir: repo.state, run: again.run, now: 1000000 });
  assert.deepStrictEqual(again.calls.map((c) => c.since), [1000000 - 7 * 24 * 3600, 1000000 - 7 * 24 * 3600]);
});

test('the hook prints nothing and exits 0 outside an addon that uses the bench', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-se-none-'));
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ cwd: dir }), encoding: 'utf8',
    env: Object.assign({}, process.env, { CLAUDE_PLUGIN_DATA: path.join(dir, '.data') }) });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
});
