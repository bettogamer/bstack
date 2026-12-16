'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const gate = require('../hooks/deploy-gate.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'deploy-gate.js');

// A throwaway addon repo: .git marker, a .toc, one source file, a test file and a deploy script.
function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-wow-test-'));
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(path.join(root, 'core'));
  fs.mkdirSync(path.join(root, 'tests'));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(path.join(root, 'MyAddon.toc'), '## Interface: 120105\ncore/Main.lua\n');
  fs.writeFileSync(path.join(root, 'core', 'Main.lua'), 'print("hi")\n');
  fs.writeFileSync(path.join(root, 'tests', 'main_spec.lua'), '-- spec\n');
  fs.writeFileSync(path.join(root, 'scripts', 'deploy-local.ps1'), '# deploy\n');
  return { root, state: path.join(root, '.state') };
}
const touch = (file, ms) => fs.utimesSync(file, new Date(ms), new Date(ms));
const stop = (repo, message, extra) => gate.checkStop(
  Object.assign({ cwd: repo.root, last_assistant_message: message, stop_hook_active: false }, extra), repo.state);

test('recognises a request for an in-game test, in English and Spanish', () => {
  for (const m of ['Please /reload and check the panel.', 'Ready to test in-game.', 'Pruébalo en el juego.', 'Haz /RELOAD y mira BugSack.']) {
    assert.ok(gate.asksForInGameTest(m), m);
  }
});

test('ignores messages that ask for nothing in the game', () => {
  for (const m of ['Tests pass, committed.', 'I reloaded the config module.', 'El juego de datos está completo.', '', undefined]) {
    assert.ok(!gate.asksForInGameTest(m), String(m));
  }
});

test('recognises a deploy script being run', () => {
  for (const c of [
    'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/deploy-local.ps1',
    '& .\\scripts\\deploy-local.ps1 -Flavor forever',
    'cd /c/repo && ./scripts/deploy.sh',
    'luacheck . ; scripts\\deploy.bat',
  ]) assert.ok(gate.isDeployCommand(c), c);
});

test('does not count reading or searching the deploy script as a deploy', () => {
  for (const c of [
    'cat scripts/deploy-local.ps1',
    'Get-Content scripts\\deploy-local.ps1',
    'git log -- scripts/deploy-local.ps1',
    'grep -n folders scripts/deploy-local.ps1 | head',
    'npm test',
  ]) assert.ok(!gate.isDeployCommand(c), c);
});

test('blocks when there is no record of a deploy', () => {
  const repo = makeRepo();
  const reason = stop(repo, 'Done. Please /reload and test.');
  assert.match(reason, /deploy-before-test/);
  assert.match(reason, /no record of a deploy/);
});

test('allows right after a deploy', () => {
  const repo = makeRepo();
  gate.recordDeploy(repo.root, repo.state, Date.now() + 1000);
  assert.strictEqual(stop(repo, 'Done. Please /reload and test.'), null);
});

test('blocks when source changed after the deploy, and names the file', () => {
  const repo = makeRepo();
  const now = Date.now();
  gate.recordDeploy(repo.root, repo.state, now + 1000);
  touch(path.join(repo.root, 'core', 'Main.lua'), now + 5000);
  const reason = stop(repo, 'Done. Please /reload and test.');
  assert.match(reason, /Main\.lua/);
});

test('a change under tests/, docs/ or scripts/ does not need a deploy', () => {
  const repo = makeRepo();
  const now = Date.now();
  gate.recordDeploy(repo.root, repo.state, now + 1000);
  touch(path.join(repo.root, 'tests', 'main_spec.lua'), now + 5000);
  assert.strictEqual(stop(repo, 'Done. Please /reload and test.'), null);
});

test('allows when the message does not ask for an in-game test', () => {
  const repo = makeRepo();
  assert.strictEqual(stop(repo, 'Refactor committed; tests pass.'), null);
});

test('does nothing in a repository without a .toc', () => {
  const repo = makeRepo();
  fs.rmSync(path.join(repo.root, 'MyAddon.toc'));
  assert.strictEqual(stop(repo, 'Run /reload in the game.'), null);
});

test('never blocks twice in the same turn', () => {
  const repo = makeRepo();
  assert.strictEqual(stop(repo, 'Please /reload and test.', { stop_hook_active: true }), null);
});

test('finds the repository root from a subfolder', () => {
  const repo = makeRepo();
  assert.strictEqual(gate.repoRoot(path.join(repo.root, 'core')), repo.root);
});

test('end to end: Stop blocks, a deploy command clears it', () => {
  const repo = makeRepo();
  const env = Object.assign({}, process.env, { CLAUDE_PLUGIN_DATA: repo.state });
  const run = (payload) => spawnSync('node', [HOOK], { input: JSON.stringify(payload), env, encoding: 'utf8' });
  const stopPayload = { hook_event_name: 'Stop', cwd: repo.root, stop_hook_active: false, last_assistant_message: 'Please /reload and test.' };

  const first = run(stopPayload);
  assert.strictEqual(first.status, 0);
  assert.strictEqual(JSON.parse(first.stdout).decision, 'block');

  // Source files must be older than the deploy that is about to be recorded.
  for (const f of ['MyAddon.toc', path.join('core', 'Main.lua')]) touch(path.join(repo.root, f), Date.now() - 60000);
  const deploy = run({ hook_event_name: 'PostToolUse', cwd: repo.root, tool_name: 'PowerShell',
    tool_input: { command: 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/deploy-local.ps1' } });
  assert.strictEqual(deploy.status, 0);

  const second = run(stopPayload);
  assert.strictEqual(second.stdout, '');
});

test('fails open on input it does not understand', () => {
  const r = spawnSync('node', [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
});
