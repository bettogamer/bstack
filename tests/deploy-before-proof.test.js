'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const gate = require('../hooks/deploy-before-proof.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'deploy-before-proof.js');

// A throwaway addon repo, set up for bstack: .git marker, a .toc, one source file, a test file
// and a deploy script.
function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-deploy-test-'));
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), '{}\n');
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

// Sentences taken from real closing messages of addon sessions.
const ASKS = [
  'Please /reload and check the panel.',
  'Ready to test in-game.',
  'Can you /reload in-game and test it?',
  'Deployed; please /reload and tell me what /sack shows.',
  'Pruébalo en el juego.',
  'Haz /RELOAD y mira BugSack.',
  'Para comprobarlo, haz `/reload` y mira estas cuatro cosas:',
  '`/reload` y luego `/sack`.',
  '`/reload`, abre una run del historial y pulsa Esc.',
  'Otro `/reload` y leo la sonda.',
  'Ya está corregido y desplegado, pero falta que confirmes en el juego que ahora sale como compatible.',
  'Pasan los tests y luacheck; falta tu prueba in-game.',
  '**Prueba (tras `/reload` en cada cliente):**',
  'Con `/reload` lo ves.',
];
const DOES_NOT_ASK = [
  'Tests pass, committed.',
  'I reloaded the config module.',
  'El juego de datos está completo.',
  'I did not ask you for an in-game test, so I have not deployed.',
  'Green here does not mean the addon works in the game.',
  'The zoom survives a /reload.',
  'No lo he probado en el juego.',
  'Los dos ajustes están hechos, desplegados y commiteados, pero sin probar in-game.',
  '- **Tras un `/reload`:** no recupera las tiradas que estaban abiertas.',
  'El juego solo guarda los datos al hacer `/reload` o al salir.',
  'En el juego son filas planas con una línea debajo.',
  'No hace falta probarlo en el juego.',
  '',
];

test('recognises a request for an in-game test, in English and Spanish', () => {
  for (const m of ASKS) assert.ok(gate.asksForInGameTest(m), m);
});

test('mentioning the game or /reload is not asking for a test', () => {
  for (const m of DOES_NOT_ASK) assert.ok(!gate.asksForInGameTest(m), m);
  assert.ok(!gate.asksForInGameTest(undefined));
});

test('one asking sentence is enough in a longer message', () => {
  assert.ok(gate.asksForInGameTest('F2 está hecha.\n\nNo lo he probado en el juego. Haz `/reload` y dime qué sale.'));
});

test('a code block is not a request', () => {
  assert.ok(!gate.asksForInGameTest('The macro is:\n\n```\n/reload\n```\n\nIt is committed.'));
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

test('the heading of a proof is a request, in the form of now and in the one of before', () => {
  for (const m of ['Listo.\n\n## Proof: P1, añadir una quest\nCliente: Forever.', '## Prueba: P1, añadir una quest\nCliente: Forever.', 'Listo.\n\n## Pull: panel de botones\n\n1. Abre el panel.', '### **Pull** - window resize\n1. Open it.', '**Pull: fuente nueva**\n1. Mira el título.']) {
    assert.ok(gate.hasProofHeading(m), m);
  }
  for (const m of ['I will pull the data from the dump.', 'Pull requests are not used here.', 'El pull salió bien.', 'The proof passed.', 'La prueba pasó.']) assert.ok(!gate.hasProofHeading(m), m);
});

test('recognises the prove-it-works skill by name, with or without the plugin prefix', () => {
  assert.ok(gate.isProofSkill({ skill: 'bstack:prove-it-works' }));
  assert.ok(gate.isProofSkill({ skill: 'prove-it-works' }));
  assert.ok(!gate.isProofSkill({ skill: 'bstack:run-checks' }));
  assert.ok(!gate.isProofSkill({ skill: 'other:prove-it-works-later' }));
  assert.ok(!gate.isProofSkill(undefined));
});

test('the deploy of a proof counts as a deploy, and looking at its status does not', () => {
  assert.ok(gate.isDeployCommand('node "/plugins/bstack/scripts/proof.js" deploy --repo /c/Spotter'));
  assert.ok(gate.isDeployCommand('node /plugins/bstack/scripts/proof.js deploy'));
  assert.ok(!gate.isDeployCommand('node /plugins/bstack/scripts/proof.js --status'));
  assert.ok(!gate.isDeployCommand('node /plugins/bstack/scripts/proof.js record'));
});

test('blocks on the heading of a proof even when no sentence reads as a request', () => {
  const repo = makeRepo();
  assert.match(stop(repo, 'F2 hecha.\n\n## Proof: panel\n\nCliente: Forever.'), /^bstack \[deploy-before-proof\]/);
  assert.match(stop(repo, 'F2 hecha.\n\n## Pull: panel\n\n1. El panel muestra 3 botones.'), /deploy-before-proof/);
});

test('the prove-it-works skill opened in this turn makes a mention of the game count', () => {
  const repo = makeRepo();
  const message = 'Está listo; se ve con un `/reload`.';
  assert.strictEqual(stop(repo, message, { prompt_id: 'turn-1' }), null);
  gate.recordProof(repo.root, repo.state, 'turn-1');
  assert.match(stop(repo, message, { prompt_id: 'turn-1' }), /deploy-before-proof/);
  assert.strictEqual(stop(repo, message, { prompt_id: 'turn-2' }), null, 'a later turn is not a proof');
  assert.strictEqual(stop(repo, 'The ready check failed; nothing to test yet.', { prompt_id: 'turn-1' }), null);
});

test('recording a proof keeps the deploy time, and the other way round', () => {
  const repo = makeRepo();
  gate.recordDeploy(repo.root, repo.state, 1234);
  gate.recordProof(repo.root, repo.state, 'turn-9');
  assert.strictEqual(gate.readLastDeploy(repo.root, repo.state), 1234);
  gate.recordDeploy(repo.root, repo.state, 5678);
  assert.match(stop(repo, 'Se ve con un `/reload`.', { prompt_id: 'turn-9' }) || '', /deploy-before-proof/);
});

test('blocks when there is no record of a deploy', () => {
  const repo = makeRepo();
  const reason = stop(repo, 'Done. Please /reload and test.');
  assert.match(reason, /deploy-before-proof/);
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

test('does nothing in an addon whose project is not set up for bstack', () => {
  const repo = makeRepo();
  fs.rmSync(path.join(repo.root, '.claude'), { recursive: true });
  assert.strictEqual(stop(repo, 'Done. Please /reload and test.'), null);
});

test('names the deploy command the project wrote down, for its first client', () => {
  const repo = makeRepo();
  fs.writeFileSync(path.join(repo.root, '.claude', 'bstack.json'), JSON.stringify({ proof: { clients: ['forever', 'retail'], deploy: 'powershell -File scripts/deploy-local.ps1 -Flavor {client}' } }));
  const reason = stop(repo, 'Done. Please /reload and test.');
  assert.match(reason, /`proof\.js deploy` does it and prints what to say\. Otherwise run `powershell -File scripts\/deploy-local\.ps1 -Flavor forever` \(the deploy \.claude\/bstack\.json names\) now/);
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
  const run = (payload) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), env, encoding: 'utf8' });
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
  const r = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
});

test('the deploy of a proof is read from the record of the proof, whether or not this hook saw the command', () => {
  const { spawnSync: git } = require('node:child_process');
  const repo = makeRepo();
  fs.rmSync(path.join(repo.root, '.git'), { recursive: true });
  assert.strictEqual(git('git', ['init', '-q'], { cwd: repo.root }).status, 0);
  const message = 'Listo.\n\n## Proof: P1, añadir una quest\nCliente: Forever.';
  assert.match(stop(repo, message), /no record of a deploy/);
  const runFile = require('../scripts/proof.js').runFile(fs.realpathSync(repo.root));
  fs.mkdirSync(path.dirname(runFile), { recursive: true });
  fs.writeFileSync(runFile, JSON.stringify({ driver: 'pg', state: 'waiting', deployed: { at: new Date(Date.now() + 5000).toISOString() } }));
  assert.strictEqual(stop(repo, message), null);
  // Source edited after that deploy is not what the game runs.
  touch(path.join(repo.root, 'core', 'Main.lua'), Date.now() + 60000);
  assert.match(stop(repo, message), /Main\.lua/);
});
