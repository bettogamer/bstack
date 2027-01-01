'use strict';
require('./lib/no-user-file.js');
// The `pg` driver of proof.js: the owner proves a change of an addon in the game, with a script
// loaded into ProvingGrounds. No test here needs the game or PowerShell: the deploy and the
// reader are faked, with the lines the real reader prints (ProvingGrounds, scripts/read-pg.lua,
// read on 2026-12-22). The loader of the script file runs for real where the machine has Lua.

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const checks = require('../scripts/check.js');
const walks = require('../scripts/proof.js');
const reviews = require('../scripts/review.js');
const nexts = require('../scripts/next.js');
const builds = require('../scripts/build.js');
const specs = require('../scripts/spec.js');
const delivers = require('../scripts/pr.js');
const phases = require('../scripts/phase.js');
const pg = require('../tech/wow/proof.js');
const gate = require('./lib/gate.js');

const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const PROOF = { driver: 'pg', script: 'Addon/dev/PGPull.lua', clients: ['forever', 'retail'], deploy: 'deploy -Flavor {client}', reader: 'read -Flavor {client} -Brief -Addon Addon -Script {script}' };

// A throwaway addon set up for bstack, on a branch of its own, with a green check and a closed review.
function makeAddon(proof) {
  const root = tmp('bstack-ingame-');
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  const files = {
    'Addon/Addon.toc': '## Interface: 110207\n## Title: Addon\ncore/Engine.lua\ndev/PGPull.lua\n', 'Addon/core/Engine.lua': 'local x = 1\n',
    'Addon/dev/PGPull.lua': 'local PULL = { id = "old", title = "old", steps = {} }\n',
    '.claude/bstack.json': JSON.stringify({ proof: proof === undefined ? PROOF : proof }),
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  sh(root, ['checkout', '-q', '-b', 'p1-add-a-quest']);
  checks.writeStamp(root, { script: checks.CHAIN, full: true, tree: checks.headTree(root), at: '2026-12-22T10:00:00.000Z' });
  const first = sh(root, ['rev-parse', 'HEAD']);
  fs.mkdirSync(path.dirname(reviews.stampFile(root)), { recursive: true });
  fs.writeFileSync(reviews.stampFile(root), JSON.stringify({ state: 'answered', branch: 'p1-add-a-quest', base: first, mergeBase: first, at: '2026-12-22T10:00:00.000Z', total: 0, open: 0 }));
  return root;
}
function criteriaFile(text) {
  const file = path.join(tmp('bstack-criteria-'), 'spec.md');
  fs.writeFileSync(file, text || '# Add a quest\n\n<!-- bstack:criteria -->\n| ID | Criterion | Proven by |\n|---|---|---|\n| C1 | The menu of a quest shows "Add to Spotter" | owner |\n| C2 | The button reads 3/5 after three kills | owner |\n| C3 | A quest with no objectives adds nothing | unit |\n');
  return file;
}
const NOW = new Date('2026-12-22T15:30:12.000Z');
const ID = 'proof-20261222-153012';
const go = (root, extra) => walks.walk(Object.assign({ command: null, repo: root, criteria: null, viewports: null, clients: null, note: null, status: false, now: NOW }, extra));
const verdict = (r) => r.lines[r.lines.length - 1];
const run = (root) => JSON.parse(fs.readFileSync(walks.runFile(root), 'utf8'));
const SCRIPT = { id: ID, title: 'P1: add a quest', steps: [
  { kind: 'wait', macro: 0, text: 'Ten una quest de matar en el registro.' },
  { kind: 'run', macro: 0, text: 'C2: lee el contador del botón.' },
  { kind: 'ask', macro: 0, text: 'C1: ¿El menú de la quest dice «Añadir a Spotter»?' },
  { kind: 'ask', macro: 0, text: 'C2: ¿El botón dice 3/5?' },
] };
// What the agent does between `start` and `deploy`: it rewrites the script file.
const rewrite = (root) => fs.writeFileSync(path.join(root, 'Addon', 'dev', 'PGPull.lua'), 'local PULL = { id = "' + ID + '" }\n');
// A machine: every command it is asked to run is kept, and `answers` says what the reader prints.
function machine(reader, deployStatus) {
  const calls = [];
  const tools = {
    load: () => SCRIPT,
    run: (line) => { calls.push(line); return line.startsWith('deploy') ? { status: deployStatus || 0, output: 'copied\n' } : reader(line); },
  };
  return { calls, tools };
}
const says = (line, status) => () => ({ status: status || 0, output: '== forever\n' + line + '\n' });
const NAME = 'Addon / ' + ID + ' «P1: add a quest»';
const PASA = NAME + ': PASA (4 pasan, 0 fallan, 0 sin responder); respondido 2026-12-22 21:03';
const FALLA = NAME + ': FALLA (2 pasan, 1 fallan, 1 sin responder); falla el paso 4 (dice 2/5, no 3/5); respondido 2026-12-22 21:03';
const A_MEDIAS = NAME + ': A MEDIAS (2 pasan, 0 fallan, 2 sin responder); respondido 2026-12-22 21:03';
const SIN_RESPONDER = NAME + ': SIN RESPONDER (4 pasos)';
const NO_CARGADO = 'Addon / ' + ID + ': NO ESTÁ CARGADO en la última sesión guardada (2026-12-22 14:00); falta desplegar, entrar y recargar';
// Opens a proof, rewrites the script and deploys it.
function deployed(root, m, extra) {
  assert.strictEqual(go(root, Object.assign({ command: 'start', criteria: criteriaFile() }, extra)).code, 0);
  rewrite(root);
  const r = go(root, { command: 'deploy', tools: m.tools });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  return r;
}

// ---- the line of the reader ---------------------------------------------------------------------

test('the five forms of the line of the reader are told apart, and a client with no save too', () => {
  assert.deepStrictEqual(pg.verdict('== forever\n' + PASA, ID), { state: 'pass', line: PASA, pass: 4, failed: 0, pending: 0, failures: [], errors: 0, answered: '2026-12-22 21:03' });
  const f = pg.verdict(FALLA, ID);
  assert.strictEqual(f.state, 'fail');
  assert.deepStrictEqual(f.failures, [{ n: 4, note: 'dice 2/5, no 3/5' }]);
  assert.strictEqual(f.pending, 1);
  assert.strictEqual(pg.verdict(A_MEDIAS, ID).state, 'incomplete');
  assert.deepStrictEqual([pg.verdict(SIN_RESPONDER, ID).state, pg.verdict(SIN_RESPONDER, ID).steps], ['unanswered', 4]);
  assert.deepStrictEqual([pg.verdict(NO_CARGADO, ID).state, pg.verdict(NO_CARGADO, ID).why], ['not-loaded', '2026-12-22 14:00']);
  assert.strictEqual(pg.verdict('== forever\nsin guardado de ProvingGrounds en forever (falta entrar al juego con el addon y recargar)', ID).state, 'no-save');
  // An answer saved for another version of the script is no answer: the reader says why.
  assert.strictEqual(pg.verdict(NAME + ': SIN RESPONDER (4 pasos; la respuesta guardada es de otra versión del guion)', ID).why, 'la respuesta guardada es de otra versión del guion');
});

test('several failed steps keep each its note, and errors of the addon during the script turn a pass into a fail', () => {
  const line = NAME + ': FALLA (1 pasan, 3 fallan, 0 sin responder); falla el paso 2 (attempt to index (a nil value)), 3, 4 (dice 2/5, y el icono no sale); 2 errores durante el guion; respondido 2026-12-22 21:03';
  const v = pg.verdict(line, ID);
  assert.deepStrictEqual(v.failures, [{ n: 2, note: 'attempt to index (a nil value)' }, { n: 3, note: '' }, { n: 4, note: 'dice 2/5, y el icono no sale' }]);
  assert.strictEqual(v.errors, 2);
  const threw = pg.verdict(NAME + ': PASA (4 pasan, 0 fallan, 0 sin responder); 1 error durante el guion; respondido 2026-12-22 21:03', ID);
  assert.deepStrictEqual([threw.state, threw.errors], ['fail', 1]);
});

test('a line that names another script, or words the reader never prints, is not a verdict', () => {
  assert.strictEqual(pg.verdict('Addon / proof-20261221-090000 «old»: PASA (4 pasan, 0 fallan, 0 sin responder); respondido 2026-12-21 09:10', ID), null);
  assert.strictEqual(pg.verdict(NAME + ': OK', ID), null);
  assert.strictEqual(pg.verdict('lua: cannot open read-pg.lua', ID), null);
  // A console that is not UTF-8 loses the accent, not the verdict.
  assert.strictEqual(pg.verdict('Addon / ' + ID + ': NO EST\ufffd CARGADO en la \ufffdltima sesi\ufffdn guardada (?)', ID).state, 'not-loaded');
});

// ---- the script file ---------------------------------------------------------------------------

test('a script is refused for what the bench or the reading of the verdict would trip on', () => {
  const criteria = [{ id: 'C1' }, { id: 'C2' }];
  assert.deepStrictEqual(pg.problems(SCRIPT, ID, criteria), []);
  const has = (script, re) => assert.ok(pg.problems(script, ID, criteria).some((b) => re.test(b)), String(re) + ' in ' + JSON.stringify(pg.problems(script, ID, criteria)));
  has({ error: 'PGPull.lua:3: unexpected symbol' }, /^it does not load outside the game: PGPull\.lua:3/);
  has(Object.assign({}, SCRIPT, { id: 'pull-2026-12-18-1' }), /^its id is "pull-2026-12-18-1" and this proof is "proof-20261222-153012"/);
  has(Object.assign({}, SCRIPT, { title: '' }), /^it has no title/);
  has(Object.assign({}, SCRIPT, { steps: Array.from({ length: 11 }, (_, i) => ({ kind: 'ask', macro: 0, text: 'C' + (1 + (i % 2)) + ': ¿sí?' })) }), /^it has 11 steps and the limit is 10/);
  has(Object.assign({}, SCRIPT, { steps: SCRIPT.steps.slice(0, 3) .filter((s) => !s.text.startsWith('C2')) }), /^C2 has no step: a step that proves a criterion starts with its ID \("C2: \.\.\."\)$/);
  has(Object.assign({}, SCRIPT, { steps: SCRIPT.steps.concat([{ kind: 'ask', macro: 0, text: 'C1: ' + 'ñ'.repeat(160) }]) }), /^step 5 has 324 bytes of text and the bench cuts it at 300/);
  has(Object.assign({}, SCRIPT, { steps: SCRIPT.steps.concat([{ kind: 'unknown', macro: 0, text: '' }]) }), /^step 5 is none of ask, wait, run, show, click/);
  has(Object.assign({}, SCRIPT, { steps: SCRIPT.steps.concat([{ kind: 'click', macro: 300, text: 'C1: pulsa' }]) }), /^step 5: its macro is 300 bytes and the game takes 255$/);
});

test('each step is kept with the criterion its text starts with, and a step that only prepares has none', () => {
  assert.deepStrictEqual(pg.steps(SCRIPT, ['C1', 'C2']).map((s) => [s.n, s.kind, s.criterion]), [[1, 'wait', null], [2, 'run', 'C2'], [3, 'ask', 'C1'], [4, 'ask', 'C2']]);
  assert.strictEqual(pg.criterionOf('**C2**: ¿sí?', ['C2']), 'C2');
  assert.strictEqual(pg.criterionOf('C9: not one of ours', ['C1', 'C2']), null);
});

const hasLua = ['lua5.1', 'lua'].some((cmd) => { const r = spawnSync(cmd, ['-v'], { encoding: 'utf8' }); return !r.error && r.status === 0; });
test('the script file of an addon is loaded with Lua, outside the game, the way the bench will load it', { skip: !hasLua && 'this machine has no Lua' }, () => {
  const dir = tmp('bstack-pgscript-');
  const file = path.join(dir, 'PGPull.lua');
  // The shape of the template of ProvingGrounds (plantilla/PGPull.lua).
  fs.writeFileSync(file, [
    'local ADDON, ns = ...', 'local PULL = {', '  id = "' + ID + '",', '  title = "P1: add a quest",', '  steps = {',
    '    { wait = "Ten una quest de matar en el registro." },',
    '    { run = function() return { count = ns.engine:count() } end, text = "C2: lee el contador." },',
    '    { show = function() return "AddonWindow" end, text = "C1: abre la ventana." },',
    '    { click = "/click AddonButton", text = "C1: pulsa el botón." },',
    '    { ask = "C2: ¿El botón dice 3/5?\\tSí o no." },', '    { nonsense = true },', '  },', '}',
    'local f = CreateFrame("Frame")', 'f:RegisterEvent("PLAYER_LOGIN")', 'f:SetScript("OnEvent", function()', '  local PG = _G.ProvingGrounds',
    '  if not (PG and PG.RegisterScript) then return end', '  PG.RegisterScript(ADDON, PULL)', 'end)', '',
  ].join('\n'));
  const script = pg.load(file, dir);
  assert.strictEqual(script.id, ID);
  assert.strictEqual(script.title, 'P1: add a quest');
  assert.deepStrictEqual(script.steps.map((s) => s.kind), ['wait', 'run', 'show', 'click', 'ask', 'unknown']);
  assert.strictEqual(script.steps[3].macro, '/click AddonButton'.length);
  assert.strictEqual(script.steps[4].text, 'C2: ¿El botón dice 3/5? Sí o no.');
  fs.writeFileSync(file, 'local PULL = { id = = 1 }\n');
  assert.match(pg.load(file, dir).error, /PGPull\.lua:1:/);
  fs.writeFileSync(file, 'local ADDON, ns = ...\nns.Panel.open()\n');
  assert.match(pg.load(file, dir).error, /PGPull\.lua:2:.*nil/);
  fs.writeFileSync(file, 'local x = 1\n');
  assert.match(pg.load(file, dir).error, /registered no script/);
});

// ---- start --------------------------------------------------------------------------------------

test('start opens the proof on the first client, gives the script its id and names the file to rewrite', () => {
  const root = makeAddon();
  const r = go(root, { command: 'start', criteria: criteriaFile() });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[0], /^Proof opened for the code as it is now \([0-9a-f]{8}\): the owner proves it in the game, on forever\.$/);
  assert.deepStrictEqual(r.lines.slice(1, 4), ['Criteria (2):', '  C1  The menu of a quest shows "Add to Spotter"', '  C2  The button reads 3/5 after three kills']);
  assert.ok(r.lines.some((l) => /^Not proven in the game, because the spec says a test proves them .*: C3 \(unit\)$/.test(l)));
  assert.ok(r.lines.some((l) => /^Not proven on retail: each client costs the owner a trip\./.test(l)));
  assert.ok(r.lines.includes('Script file to rewrite: ' + path.join(root, 'Addon', 'dev', 'PGPull.lua')));
  assert.ok(r.lines.some((l) => l.startsWith('Script id:              ' + ID + ' ')));
  const knowledge = r.lines.find((l) => l.startsWith('Knowledge: '));
  assert.match(fs.readFileSync(knowledge.slice('Knowledge: '.length).split(' - ')[0], 'utf8'), /^# Proving a change of a World of Warcraft addon$/m);
  const opened = run(root);
  assert.deepStrictEqual([opened.driver, opened.state, opened.script.id, opened.clients], ['pg', 'open', ID, ['forever']]);
  assert.strictEqual(go(root, { command: 'start', criteria: criteriaFile(), clients: ['retail', 'forever'] }).code, 0);
  assert.deepStrictEqual(run(root).clients, ['retail', 'forever']);
});

test('start refuses a project that does not say how it is proven, a client it does not name, and code that is not checked', () => {
  let r = go(makeAddon({ driver: 'pg', script: 'Addon/dev/PGPull.lua' }), { command: 'start', criteria: criteriaFile() });
  assert.match(verdict(r), /^Verdict: BLOCKED - a proof in the game needs `proof\.clients`, `proof\.deploy`, `proof\.reader` in \.claude\/bstack\.json, and the file does not name them\. `setup\.js` sees them/);
  r = go(makeAddon(Object.assign({}, PROOF, { script: 'Addon/dev/Missing.lua' })), { command: 'start', criteria: criteriaFile() });
  assert.match(verdict(r), /^Verdict: BLOCKED - the script file .*Missing\.lua \(`proof\.script` in \.claude\/bstack\.json\) does not exist/);
  const root = makeAddon();
  assert.match(verdict(go(root, { command: 'start', criteria: criteriaFile(), clients: ['classic'] })), /^Verdict: BLOCKED - "classic" is no client of this project: \.claude\/bstack\.json names forever, retail\.$/);
  fs.writeFileSync(path.join(root, 'Addon', 'core', 'Engine.lua'), 'local x = 2\n');
  assert.match(verdict(go(root, { command: 'start', criteria: criteriaFile() })), /^Verdict: BLOCKED - the code to prove has not passed its check: the code changed after the last green check/);
  // Every criterion proven by a test: there is nothing to see in the game.
  const tests = criteriaFile('<!-- bstack:criteria -->\n| ID | Criterion | Proven by |\n|---|---|---|\n| C1 | x | unit |\n');
  assert.match(verdict(go(makeAddon(), { command: 'start', criteria: tests })), /^Verdict: BLOCKED - no criterion of .* is proven by the owner/);
  assert.match(verdict(go(makeAddon(Object.assign({}, PROOF, { driver: 'telepathy' })), { command: 'start', criteria: criteriaFile() })), /^Verdict: BLOCKED - `proof\.driver` in \.claude\/bstack\.json is "telepathy"/);
});

// ---- deploy -------------------------------------------------------------------------------------

test('deploy loads the script, runs the deploy command of the project and leaves the proof waiting for the owner', () => {
  const root = makeAddon();
  const m = machine(says(SIN_RESPONDER));
  const r = deployed(root, m);
  assert.deepStrictEqual(m.calls, ['deploy -Flavor forever']);
  assert.match(r.lines[0], /^Deployed to forever: the script "P1: add a quest" \(proof-20261222-153012, 4 steps\), on the code [0-9a-f]{8}\. The proof waits for the owner since 2026-12-22 15:30\.$/);
  // The four lines the owner reads, under the heading the rule about deploying looks for.
  assert.deepStrictEqual(r.lines.slice(2, 6), [
    '## Proof: P1: add a quest',
    'Client: forever. Loaded: "P1: add a quest" (4 steps). It asks them to prepare: Ten una quest de matar en el registro.',
    'Do: /reload, open /pg, walk that script and press "save and reload".',
    'Tell me with one word when you are done.',
  ]);
  const left = run(root);
  assert.strictEqual(left.state, 'waiting');
  assert.deepStrictEqual(left.deployed.steps.map((s) => s.criterion), [null, 'C2', 'C1', 'C2']);
  // Rewriting the script file did not undo the check: it is not code of the product.
  assert.strictEqual(checks.stampCovers(root, checks.workingTree(root)).ok, true);
  assert.match(verdict(go(root, { status: true })), /^Verdict: WAITING - the script "P1: add a quest" \(proof-20261222-153012\) is deployed to forever since 2026-12-22 15:30/);
});

test('deploy refuses code that changed since the proof was opened, a script with problems and a deploy that failed', () => {
  let root = makeAddon();
  go(root, { command: 'start', criteria: criteriaFile() });
  fs.writeFileSync(path.join(root, 'Addon', 'core', 'Engine.lua'), 'local x = 2\n');
  let m = machine(says(PASA));
  assert.match(verdict(go(root, { command: 'deploy', tools: m.tools })), /^Verdict: NOT DEPLOYED - the code is not the code this proof was opened on/);
  assert.deepStrictEqual(m.calls, []);

  root = makeAddon();
  go(root, { command: 'start', criteria: criteriaFile() });
  m = machine(says(PASA));
  let r = go(root, { command: 'deploy', tools: Object.assign({}, m.tools, { load: () => Object.assign({}, SCRIPT, { id: 'pull-2026-12-18-1', steps: SCRIPT.steps.slice(0, 3) }) }) });
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.lines[0], 'The script cannot be deployed:');
  assert.ok(r.lines.some((l) => /^  - its id is "pull-2026-12-18-1"/.test(l)));
  assert.match(verdict(r), /^Verdict: NOT DEPLOYED - 1 problem\(s\) in .*PGPull\.lua\. .*the owner was asked nothing\.$/);
  assert.deepStrictEqual(m.calls, [], 'nothing was copied into the game');
  assert.strictEqual(run(root).state, 'open');

  m = machine(says(PASA), 1);
  r = go(root, { command: 'deploy', tools: m.tools });
  assert.match(verdict(r), /^Verdict: NOT DEPLOYED - `deploy -Flavor forever` exited with 1\. The game does not run this code on forever, so the owner is asked nothing\./);
  assert.strictEqual(run(root).state, 'open');
  // No Lua on the machine is the environment, not the script.
  r = go(root, { command: 'deploy', tools: { load: () => ({ error: 'lua is not installed', blocked: true }) } });
  assert.match(verdict(r), /^Verdict: BLOCKED - lua is not installed\. Nothing was deployed\.$/);
});

test('a proof walked by an agent has nothing to deploy', () => {
  const root = makeAddon();
  fs.writeFileSync(walks.runFile(root), JSON.stringify({ tree: checks.headTree(root), criteria: [] }));
  assert.match(verdict(go(root, { command: 'deploy' })), /^Verdict: BLOCKED - the proof that is open is walked by an agent/);
});

// ---- record -------------------------------------------------------------------------------------

test('record keeps waiting while the script is not loaded, not answered or walked halfway, and records nothing', () => {
  for (const [line, status, re] of [
    [NO_CARGADO, 1, /^  the script is not in the last saved session of forever \(2026-12-22 14:00\): the owner has not done \/reload since the deploy$/],
    [SIN_RESPONDER, 0, /^  the script is loaded on forever and has no answer \(4 steps\): the owner has not walked it, or has not pressed "save and reload"$/],
    ['sin guardado de ProvingGrounds en forever (falta entrar al juego con el addon y recargar)', 1, /^  forever has no save of the bench/],
    [A_MEDIAS, 0, /^  forever: 2 of 4 steps have no answer \(2 pass\)$/],
  ]) {
    const root = makeAddon();
    const m = machine(says(line, status));
    deployed(root, m);
    const r = go(root, { command: 'record', tools: m.tools });
    assert.strictEqual(r.code, 1);
    assert.match(r.lines[0], re);
    assert.match(verdict(r), /^Verdict: WAITING - /);
    assert.strictEqual(walks.readStamp(root), null);
    assert.strictEqual(run(root).state, 'waiting', 'the proof stays open for the next record');
    assert.strictEqual(m.calls[1], 'read -Flavor forever -Brief -Addon Addon -Script ' + ID);
  }
});

test('a failed step is a FAIL with its step, its criterion and the note of the owner', () => {
  const root = makeAddon();
  const m = machine(says(FALLA));
  deployed(root, m);
  const r = go(root, { command: 'record', tools: m.tools });
  assert.strictEqual(r.code, 1);
  assert.strictEqual(r.lines[0], '  not met  C2  step 4 on forever ("C2: ¿El botón dice 3/5?"): dice 2/5, no 3/5');
  assert.match(verdict(r), /^Verdict: FAIL - 0 of 2 criteria met, proven by the owner in the game on forever; 1 not met, 0 defect\(s\)\. .*a NEW proof is opened, with a new script the owner walks again\. No pull request on this code\.$/);
  const stamp = walks.readStamp(root);
  assert.deepStrictEqual([stamp.verdict, stamp.notMet, stamp.driver], ['fail', ['C2'], 'pg']);
  assert.strictEqual(gate.evaluate('gh pr create --title x --body y', root).rule, 'proof-before-pr');
});

test('every step passed and no error of the addon is a PASS, and the pull request gate takes it', () => {
  const root = makeAddon();
  const m = machine(says(PASA));
  deployed(root, m);
  assert.strictEqual(gate.evaluate('gh pr create --title x --body y', root).rule, 'proof-before-pr');
  const r = go(root, { command: 'record', tools: m.tools });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(verdict(r), /^Verdict: PASS - 2 of 2 criteria met, proven by the owner in the game on forever \(answered 2026-12-22 21:03\)\. The line of the reader: .*reader-forever\.txt$/);
  const stamp = walks.readStamp(root);
  assert.deepStrictEqual([stamp.verdict, stamp.met, stamp.clients, stamp.script.id, stamp.designRead], ['pass', ['C1', 'C2'], ['forever'], ID, false]);
  assert.match(fs.readFileSync(path.join(stamp.evidence, 'reader-forever.txt'), 'utf8'), /PASA \(4 pasan/);
  // The script is committed with the change: the verdict still covers the commit.
  sh(root, ['commit', '-qam', 'dev: the script of the proof']);
  assert.strictEqual(gate.evaluate('gh pr create --title x --body y', root), null);
  assert.match(verdict(go(root, { status: true })), /^Verdict: VERIFIED - pass recorded/);
  assert.match(verdict(go(root, { command: 'record', tools: m.tools })), /^Verdict: BLOCKED - the proof proof-20261222-153012 already has its verdict/);
});

test('errors of the addon while the script was open, and a failed step that names no criterion, fail the proof', () => {
  const root = makeAddon();
  const line = NAME + ': FALLA (3 pasan, 1 fallan, 0 sin responder); falla el paso 1 (no tengo esa quest); 2 errores durante el guion; respondido 2026-12-22 21:03';
  const m = machine(says(line));
  deployed(root, m);
  const r = go(root, { command: 'record', tools: m.tools });
  assert.strictEqual(r.lines[0], '  defect   step 1 on forever ("Ten una quest de matar en el registro."): no tengo esa quest. It names no criterion, and it failed');
  assert.match(r.lines[1], /^  defect   the addon threw 2 error\(s\) while the script was open on forever/);
  assert.match(verdict(r), /^Verdict: FAIL - 2 of 2 criteria met, .*; 0 not met, 2 defect\(s\)\./);
});

test('record refuses code that changed after the deploy, a proof never deployed and a reader that says nothing', () => {
  let root = makeAddon();
  go(root, { command: 'start', criteria: criteriaFile() });
  assert.match(verdict(go(root, { command: 'record' })), /^Verdict: NOT RECORDED - nothing was deployed for the proof proof-20261222-153012/);

  let m = machine(says(PASA));
  deployed(root, m);
  fs.writeFileSync(path.join(root, 'Addon', 'core', 'Engine.lua'), 'local x = 2\n');
  assert.match(verdict(go(root, { command: 'record', tools: m.tools })), /^Verdict: NOT RECORDED - the code is not the code that was deployed .* a verdict stands for the code that was loaded\./);
  assert.strictEqual(walks.readStamp(root), null);

  root = makeAddon();
  m = machine(() => ({ status: 127, output: 'sh: powershell: command not found\n' }));
  deployed(root, m);
  const r = go(root, { command: 'record', tools: m.tools });
  assert.strictEqual(r.lines[0], '  | sh: powershell: command not found');
  assert.match(verdict(r), /^Verdict: BLOCKED - the reader gave no line for the script proof-20261222-153012 on forever .*neither a pass nor a fail\./);
  assert.strictEqual(walks.readStamp(root), null);
});

test('a proof on two clients needs both: one that passed does not cover one still waiting', () => {
  const root = makeAddon();
  const m = machine((line) => ({ status: 0, output: line.includes('retail') ? SIN_RESPONDER : PASA }));
  deployed(root, m, { clients: ['forever', 'retail'] });
  assert.deepStrictEqual(m.calls, ['deploy -Flavor forever', 'deploy -Flavor retail']);
  const r = go(root, { command: 'record', tools: m.tools });
  assert.match(verdict(r), /^Verdict: WAITING - the owner has not walked "P1: add a quest" on retail yet/);
  assert.strictEqual(walks.readStamp(root), null);
});

// ---- what the other steps see ---------------------------------------------------------------------

// A build closed on this code, so that next.js follows the change.
function building(root, file) {
  const criteria = walks.parseCriteria(fs.readFileSync(file, 'utf8')).map((c) => ({ id: c.id, text: c.text, proof: c.proof || '', mark: 'x' }));
  fs.writeFileSync(builds.file(root), JSON.stringify({ state: 'closed', branch: 'p1-add-a-quest', specFile: file, spec: 'none', criteria, slices: { C3: { red: {}, green: {} } }, tree: checks.headTree(root) }));
}

test('while the owner has not answered, next.js says which script waits, on which client and since when', () => {
  const root = makeAddon();
  const file = criteriaFile();
  building(root, file);
  go(root, { command: 'start', criteria: file });
  let r = nexts.next({ repo: root });
  assert.ok(r.lines.includes('  proof     OPEN - the proof proof-20261222-153012 was opened and its script was not deployed'), r.lines.join('\n'));
  rewrite(root);
  const m = machine(says(SIN_RESPONDER));
  go(root, { command: 'deploy', tools: m.tools });
  r = nexts.next({ repo: root });
  assert.strictEqual(r.flight, true);
  assert.ok(r.lines.includes('  proof     WAITING FOR THE OWNER - the script "P1: add a quest" (proof-20261222-153012) is deployed to forever since 2026-12-22 15:30'), r.lines.join('\n'));
  // The spec of this build was never approved, so that comes first; the proof is still said.
  const m2 = machine(says(PASA));
  go(root, { command: 'record', tools: m2.tools });
  r = nexts.next({ repo: root });
  assert.ok(r.lines.some((l) => /^  proof     VERIFIED - pass recorded/.test(l)), r.lines.join('\n'));
});

test('the script file of the project is not code, and any other file of the addon is', () => {
  const root = makeAddon();
  const before = checks.headTree(root);
  assert.strictEqual(checks.proofScript(root), 'Addon/dev/PGPull.lua');
  rewrite(root);
  assert.strictEqual(checks.sameCode(root, before, checks.workingTree(root)), true);
  fs.writeFileSync(path.join(root, 'Addon', 'dev', 'Other.lua'), 'x = 1\n');
  assert.strictEqual(checks.sameCode(root, before, checks.workingTree(root)), false);
});

// ---- the word of a criterion the owner proves ---------------------------------------------------

const SPEC = [
  '# Add a quest from its menu', '', 'Spec: draft', '', 'Today the player types the name of the quest. With this they add it from its menu.', '',
  '## Criteria', '', '<!-- bstack:criteria -->', '| ID | Criterion | Proven by |', '|---|---|---|',
  '| C1 | The menu of a quest shows "Add to Spotter" | owner |',
  '| C2 | A quest with no objectives adds nothing | unit |',
  '', '## Out', '', '<!-- bstack:out -->', '- Quests of a campaign: backlog.', '',
].join('\n');
const spec = (file, command) => specs.spec({ command, spec: file, maxLines: specs.MAX_LINES, status: false, now: NOW });
// Writes a spec inside a repository: its project says how its criteria are proven.
function specIn(root, text) {
  const file = path.join(root, 'docs', 'specs', 'p1.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

test('in an addon a criterion seen in the game is proven by `owner`, and `walk` is refused with the word to write', () => {
  const root = makeAddon();
  let r = spec(specIn(root, SPEC), 'check');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[r.lines.length - 1], /^Spec: READY - 2 criteria, 1 proven by the owner in the game and 1 by a test\./);
  r = spec(specIn(root, SPEC.replace('| owner |', '| walk |')), 'check');
  assert.strictEqual(r.code, 1);
  assert.ok(r.lines.includes('  - C1 says `walk`, and no agent can walk a game: here what is seen in the product is proven by the owner, with a script of the bench. Write `owner`'), r.lines.join('\n'));
  r = spec(specIn(root, SPEC.replace('| owner |', '|  |')), 'check');
  assert.ok(r.lines.some((l) => /C1 does not say how it is proven: .*"proven by" is `owner` or the level of the test$/.test(l)));
});

test('in a web project the word is `walk`, and where nothing says how a change is proven both are taken', () => {
  const web = tmp('bstack-web-');
  sh(web, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(web, 'package.json'), JSON.stringify({ name: 'app', scripts: { 'check:full': 'x' } }));
  const r = spec(specIn(web, SPEC), 'check');
  assert.strictEqual(r.code, 1);
  assert.ok(r.lines.some((l) => /^  - C1 says `owner`, and in this project what is seen in the application is proven by an agent that walks it\. Write `walk`/.test(l)), r.lines.join('\n'));
  assert.strictEqual(spec(specIn(web, SPEC.replace('| owner |', '| walk |')), 'check').code, 0);
  const nowhere = path.join(tmp('bstack-nowhere-'), 'p1.md');
  fs.writeFileSync(nowhere, SPEC);
  assert.strictEqual(spec(nowhere, 'check').code, 0);
  // Either word is proven in the product and asks for no test.
  assert.strictEqual(specs.isWalked({ proof: 'owner' }), true);
  assert.strictEqual(builds.needsTest({ proof: 'owner' }), false);
  assert.strictEqual(builds.needsTest({ proof: 'owner + unit' }), true);
});

test('a fix of an addon names `owner` for what only the game shows, and `walk` is refused', () => {
  const root = makeAddon();
  const fix = (...proof) => builds.build(builds.parseArgs(['--repo', root, 'fix', '--asked', 'el botón dice 2/5', '--expect', 'The button reads 3/5 after three kills', '--proof'].concat(proof)), () => ({ status: 0, output: '' }));
  let r = fix('walk');
  assert.strictEqual(r.code, 1);
  assert.match(r.lines[0], /^Build: NOT OPENED - "The button reads 3\/5 after three kills" says `walk`, and no agent can walk a game: .* Write `owner`\.$/);
  r = fix('owner');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.ok(r.lines.includes('  F1  [owner]  owner'));
  assert.ok(r.lines.some((l) => /^No criterion names a test, .* the owner in the game is the only proof\./.test(l)));
  // What an addon adds to a fix is named, so that reading it does not hang on memory.
  const knowledge = r.lines.find((l) => l.startsWith('Knowledge: '));
  assert.match(knowledge, /tech[\\/]wow[\\/]fix\.md - what a World of Warcraft addon adds to a fix\. Read it before the reproduction\.$/);
  assert.match(fs.readFileSync(knowledge.slice('Knowledge: '.length).split(' - ')[0], 'utf8'), /bstack:wow-api-researcher/);
});

test('after a FAIL in the game the change goes back to the build, and a new proof gets a new id', () => {
  const root = makeAddon();
  const file = specIn(root, SPEC);
  assert.strictEqual(spec(file, 'approve').code, 0);
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-qm', 'docs: the spec']);
  checks.writeStamp(root, { script: checks.CHAIN, full: true, tree: checks.headTree(root), at: '2026-12-22T10:00:00.000Z' });
  building(root, file);
  const m = machine(says(NAME + ': FALLA (0 pasan, 1 fallan, 0 sin responder); falla el paso 1 (no sale en el menú); respondido 2026-12-22 21:03'));
  go(root, { command: 'start', criteria: file });
  rewrite(root);
  const one = Object.assign({}, SCRIPT, { steps: [{ kind: 'ask', macro: 0, text: 'C1: ¿El menú dice «Añadir a Spotter»?' }] });
  assert.strictEqual(go(root, { command: 'deploy', tools: Object.assign({}, m.tools, { load: () => one }) }).code, 0);
  go(root, { command: 'record', tools: m.tools });
  sh(root, ['commit', '-qam', 'dev: the script of the proof']);
  const r = nexts.next({ repo: root });
  assert.ok(r.lines.some((l) => /^Next: build-from-spec - the proof of this code in the game ended in FAIL\. .* a new proof, with a new script\.$/.test(l)), r.lines.join('\n'));
  const again = go(root, { command: 'start', criteria: file, now: new Date('2026-12-22T16:00:00.000Z') });
  assert.ok(again.lines.some((l) => l.startsWith('Script id:              proof-20261222-160000 ')));
});

// ---- the proof in the game as the verdict of a phase -------------------------------------------

const PLAN = ['# Milestone', '', 'Signed: 2026-12-20', '', '<!-- bstack:phases -->', '| ID | Phase | State | Shows |', '|----|-------|-------|-------|',
  '| P1 | Add a quest from its menu | planned | Right click on a quest, "Add to Spotter" |', '| P2 | Remove it | planned | The same menu removes it |', ''].join('\n');

// An addon whose change of P1 was proven in the game with `verdict`, delivered and merged.
function merged(stampOf) {
  const bare = tmp('bstack-ingame-remote-');
  sh(bare, ['init', '-q', '--bare', '-b', 'main']);
  const root = makeAddon();
  sh(root, ['remote', 'add', 'origin', bare]);
  const file = specIn(root, SPEC.replace('Spec: draft', 'Spec: draft\nPhase: P1'));
  fs.writeFileSync(path.join(root, 'docs', 'plan.md'), PLAN);
  assert.strictEqual(spec(file, 'approve').code, 0);
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-qm', 'feat: add a quest from its menu']);
  const sha = sh(root, ['rev-parse', 'HEAD']);
  const tree = checks.headTree(root);
  fs.writeFileSync(walks.stampFile(root), JSON.stringify(stampOf(tree)));
  sh(root, ['push', '-q', 'origin', 'HEAD:main']);
  fs.writeFileSync(delivers.file(root), JSON.stringify({ state: 'merged', branch: 'p1-add-a-quest', kind: 'change', specFile: file, remote: 'origin', base: 'main', repo: 'acme/addon', number: 3, url: 'https://github.com/acme/addon/pull/3', sha, tree, at: '2026-12-22T22:00:00.000Z' }));
  const gh = () => ({ status: 0, out: JSON.stringify({ number: 3, state: 'MERGED', url: 'https://github.com/acme/addon/pull/3', headRefOid: sha, mergedAt: 'now', mergeCommit: { oid: sha } }), err: '' });
  const r = delivers.deliver(Object.assign(delivers.parseArgs(['--repo', root, 'landed']), { now: new Date(2026, 11, 22, 23, 0) }), gh);
  return { root, sha, r, plan: () => phases.parsePlan(fs.readFileSync(path.join(root, 'docs', 'plan.md'), 'utf8')) };
}

test('a change the owner proved in the game lands with its phase verified: nobody asks them to look again', () => {
  const t = merged((tree) => ({ verdict: 'pass', tree, at: '2026-12-22T21:05:00.000Z', driver: 'pg', clients: ['forever'], script: { id: ID, title: 'P1: add a quest' }, met: ['C1'], notMet: [], na: [] }));
  assert.strictEqual(t.r.code, 0, t.r.lines.join('\n'));
  assert.ok(t.r.lines.some((l) => /^Plan: P1 is verified in .*plan\.md\. The owner proved it in the game on forever before the merge, .* commit the plan, do not set the phase to built, and do not ask them to look at this phase again\.$/.test(l)), t.r.lines.join('\n'));
  const plan = t.plan();
  assert.deepStrictEqual(plan.phases.map((p) => p.state), ['verified', 'planned']);
  assert.deepStrictEqual(plan.verdicts, [{ date: '2026-12-22', phase: 'P1', client: 'forever', verdict: 'pass - proven in the game before the merge (' + ID + ')', commit: t.sha.slice(0, 7) }]);
});

test('a change nobody proved in the game leaves its phase for the owner to judge', () => {
  // The owner waived the proof: nothing was seen working.
  let t = merged((tree) => ({ verdict: 'waived', tree, at: '2026-12-22T21:05:00.000Z', note: 'only a text' }));
  assert.ok(!t.r.lines.some((l) => l.startsWith('Plan:')));
  assert.deepStrictEqual(t.plan().phases.map((p) => p.state), ['planned', 'planned']);
  // A walk by an agent is not the owner's look.
  t = merged((tree) => ({ verdict: 'pass', tree, at: '2026-12-22T21:05:00.000Z', met: ['C1'], notMet: [], na: [] }));
  assert.deepStrictEqual(t.plan().phases.map((p) => p.state), ['planned', 'planned']);
  // A proof of other code than the code that landed.
  t = merged(() => ({ verdict: 'pass', tree: '4b825dc642cb6eb9a060e54bf8d69288fbee4904', at: '2026-12-22T21:05:00.000Z', driver: 'pg', clients: ['forever'], script: { id: ID, title: 'x' } }));
  assert.deepStrictEqual(t.plan().phases.map((p) => p.state), ['planned', 'planned']);
});
