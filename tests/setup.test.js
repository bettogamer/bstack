'use strict';
require('./lib/no-user-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const setups = require('../scripts/setup.js');
const config = require('../scripts/lib/config.js');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'setup.js');
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
// A repository with the files given, all committed. A value that is not a string is written as JSON.
function repo(files) {
  const root = tmp('bstack-setup-');
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  for (const [rel, value] of Object.entries(Object.assign({ 'README.md': '# x\n' }, files))) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), typeof value === 'string' ? value : JSON.stringify(value));
  }
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  return root;
}
const go = (root, ...args) => setups.run(setups.parseArgs(['--repo', root].concat(args)), { BSTACK_USER_CONFIG: process.env.BSTACK_USER_CONFIG });
const last = (r) => r.lines[r.lines.length - 1];
const line = (r, start) => r.lines.find((l) => l.startsWith(start));
const WEB = { name: 'app', scripts: { check: 'x', 'check:full': 'y' } };
const ENGLISH = { 'src/create-client.ts': '', 'src/edit-project.ts': '', 'src/user-list.tsx': '', 'src/login-form.tsx': '', 'src/price-table.tsx': '', 'src/save-order.ts': '' };
const SPANISH = { 'src/crear-cliente.ts': '', 'src/editar-proyecto.ts': '', 'src/lista-de-usuarios.tsx': '', 'src/formulario-acceso.tsx': '', 'src/tabla-de-precios.tsx': '', 'src/guardar-pedido.ts': '' };

// Briefly, 2026-12-19: its code came out in Spanish; before `cb25643` its files were named like these.
test('the names of the code say its language, and too few of them say nothing', () => {
  assert.strictEqual(setups.codeLanguage(Object.keys(ENGLISH)).code, 'en');
  assert.strictEqual(setups.codeLanguage(Object.keys(SPANISH)).code, 'es');
  const few = setups.codeLanguage(['src/kiosk.ts', 'src/zap.ts', 'src/user.ts']);
  assert.strictEqual(few.code, null);
  assert.deepStrictEqual(few.sample, ['user', 'src', 'kiosk', 'zap']);
  // Half and half says nothing either: someone reads the sample.
  assert.strictEqual(setups.codeLanguage(Object.keys(ENGLISH).concat(Object.keys(SPANISH))).code, null);
  // What is not theirs is not read: libraries, the output of a build.
  assert.strictEqual(setups.codeLanguage(Object.keys(SPANISH).map((f) => 'node_modules/x/' + f).concat(Object.keys(ENGLISH))).code, 'en');
});

test('a project that has its file is told what it says and what is seen, with nothing left to ask, and a model equal to the default is left out', () => {
  const product = repo(Object.assign({ 'package.json': WEB, 'apps/web/index.html': '<!doctype html>\n<html lang="es">\n', 'apps/web/src/es.json': '{}' }, ENGLISH));
  const here = repo({
    '.claude/bstack.json': { product, specs: 'docs/specs', models: { spec: 'fable', build: 'opus', builder: 'sonnet' }, fix: { maxLines: 80, never: ['db/**'] } },
    'docs/client/questions.md': '# What is still not known\n',
    '.claude/skills/spec-shop/SKILL.md': 'x', '.claude/skills/build-shop/SKILL.md': 'x', '.claude/skills/define-shop/SKILL.md': 'x',
  });
  const r = go(here);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.deepStrictEqual(r.file, {
    minimumVersion: config.VERSION, product, specs: 'docs/specs', language: { code: 'en', screens: ['es'] },
    client: { evidence: 'docs/client', said: 'docs/client/said.md', questions: 'docs/client/questions.md' },
    fix: { maxLines: 80, never: ['db/**'] }, models: { builder: 'sonnet' },
  });
  assert.ok(!r.lines.some((l) => l.startsWith('Not seen')), r.lines.join('\n'));
  assert.match(line(r, 'Models:'), /^Models: builder: sonnet \(kept\)\. Not written, because it is the default: spec: fable, build: opus\./);
  assert.match(line(r, 'Recipes:'), /^Recipes: spec-shop, build-shop\. Not written yet: review-<app>, proof-<app>, pr-<app>, screen-review-<app>/);
  assert.match(last(r), /^Setup: nothing was written\. Run it again with --write\.$/);

  const w = go(here, '--write');
  assert.match(w.lines.join('\n'), /Setup: WRITTEN - .*bstack\.json\. Nothing was committed/);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(here, '.claude', 'bstack.json'), 'utf8')), r.file);
  // Run again: the file already says it.
  const again = go(here);
  assert.match(last(again), /^Setup: nothing to write\.$/);
  assert.deepStrictEqual(again.file, r.file);
});

test('what the file already says wins over what is seen, and a flag wins over both', () => {
  const here = repo(Object.assign({ 'package.json': WEB, '.claude/bstack.json': { language: { code: 'es', screens: ['pt'] }, note: 'mine' } }, ENGLISH));
  let r = go(here);
  assert.deepStrictEqual(r.file, { language: { code: 'es', screens: ['pt'] }, note: 'mine' });
  assert.match(line(r, 'Code:'), /^Code: es \(the file says so\)\. bstack writes code in English unless the project says another: this one does, and it is noted as it is\. Nothing here proposes to move it\.$/);
  assert.match(line(r, 'Kept as written'), /no script reads it: note\./);
  r = go(here, '--code-language', 'en', '--screen-languages', 'es,en', '--specs', 'specs');
  assert.deepStrictEqual(r.file, { minimumVersion: config.VERSION, specs: 'specs', language: { code: 'en', screens: ['es', 'en'] }, note: 'mine' });
});

test('what the script cannot see it names, with the flag that answers it, and writes the rest', () => {
  // No code yet: English, and only the languages of the screens are asked.
  const empty = repo({ 'package.json': WEB });
  let r = go(empty);
  assert.match(line(r, 'Code:'), /^Code: en \(there is no code yet/);
  assert.match(line(r, 'Screens:'), /^Screens: NOT SEEN - .*--screen-languages <code,code>\.$/);
  assert.match(line(r, 'Not seen'), /^Not seen \(1\): the languages of the screens: --screen-languages <code,code>\.$/);
  r = go(empty, '--write');
  assert.match(r.lines.join('\n'), /Setup: WRITTEN - .* Still not seen: the languages of the screens/);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(empty, '.claude', 'bstack.json'), 'utf8')), { minimumVersion: config.VERSION, language: { code: 'en' } });
  assert.strictEqual(config.setUp(empty), true);
  // Names that say nothing clearly: the sample is printed for someone to read.
  const odd = repo({ 'package.json': WEB, 'src/kiosk.ts': '', 'src/zap.ts': '' });
  r = go(odd);
  assert.match(line(r, 'Code:'), /^Code: NOT SEEN - .*Read these and say it with --code-language <code>: src, kiosk, zap$/);
  // A repository that is neither web nor an addon, with no product named.
  const docs = repo({});
  assert.match(line(go(docs), 'Not seen'), /where the code is, if it is another repository: --product <dir>/);
});

test('an addon says its languages in its .toc, and a product that is no repository is refused', () => {
  const addon = repo({ 'Addon/Addon.toc': '## Interface: 1\n## Title: Addon\n## Notes: x\n## Notes-esES: y\n## Notes-esMX: y\n', 'Addon/core/Config.lua': '', 'Addon/libs/LibStub/LibStub.lua': '' });
  const r = go(addon);
  assert.match(line(r, 'Product:'), /a World of Warcraft addon \(Addon\/Addon\.toc\)/);
  assert.deepStrictEqual(r.file.language.screens, ['en', 'es']);
  const gone = go(addon, '--product', path.join(os.tmpdir(), 'no-such-product-' + process.pid));
  assert.strictEqual(gone.code, 1);
  assert.match(last(gone), /^Setup: NOT WRITTEN - the product ".*" is not a git repository .* Give the folder of the code with --product <dir>\.$/);
  assert.match(last(go(addon, '--wirte')), /^Setup: NOT WRITTEN - "--wirte" is not something this script takes\. usage:/);
});

test('a file that cannot be read is not written over', () => {
  const here = repo({ 'package.json': WEB, '.claude/bstack.json': '{ "specs": ' });
  const r = go(here, '--write');
  assert.strictEqual(r.code, 1);
  assert.match(last(r), /^Setup: NOT WRITTEN - .*bstack\.json cannot be read \(.*\)\. Fix the file, or delete it and run this again/);
  assert.strictEqual(fs.readFileSync(path.join(here, '.claude', 'bstack.json'), 'utf8'), '{ "specs": ');
});

test('models shows who names each one, and writes in the file of the person or of the project', () => {
  const here = repo({ 'package.json': WEB, '.claude/bstack.json': { specs: 'docs/specs' } });
  let r = go(here, 'models');
  assert.strictEqual(r.code, 0);
  assert.match(r.lines.join('\n'), /\n {2}spec \(session\) +fable +- +- +fable, then opus\n {2}build \(session\) +opus +- +- +opus, then sonnet\n/);
  assert.match(r.lines.join('\n'), /\n {2}builder +opus +- +- +opus\n/);
  assert.match(last(r), /^Only the defaults are tested\./);

  r = go(here, 'models', '--user', 'spec=opus', 'builder=inherit');
  assert.match(r.lines[0], /^Setup: WRITTEN - .*: spec on opus, builder on inherit\.$/);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(process.env.BSTACK_USER_CONFIG, 'utf8')), { models: { spec: 'opus', builder: 'inherit' } });
  assert.match(r.lines.join('\n'), /\n {2}spec \(session\) +fable +opus +- +opus, then sonnet\n/);
  assert.match(r.lines.join('\n'), /\n {2}builder +opus +inherit +- +the model of the session\n/);

  r = go(here, 'models', '--project', 'spec=fable');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(here, '.claude', 'bstack.json'), 'utf8')).models.spec, 'fable');
  assert.match(r.lines.join('\n'), /\n {2}spec \(session\) +fable +opus +fable +fable, then opus\n/);
  // An empty value removes it, and the key goes with the last one.
  go(here, 'models', '--project', 'spec=');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(here, '.claude', 'bstack.json'), 'utf8')), { specs: 'docs/specs' });
  go(here, 'models', '--user', 'spec=', 'builder=');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(process.env.BSTACK_USER_CONFIG, 'utf8')), {});
  fs.rmSync(process.env.BSTACK_USER_CONFIG);
});

test('models refuses what cannot be a model, a name that is none, and a project with no file of its own', () => {
  const here = repo({ 'package.json': WEB });
  assert.match(last(go(here, 'models', 'spec=opus')), /NOT WRITTEN - say where to write: --user .* or --project/);
  assert.match(last(go(here, 'models', '--user', 'define=opus')), /NOT WRITTEN - "define" is no session or agent of bstack\. They are: spec, build, acceptance-tester, /);
  assert.match(last(go(here, 'models', '--user', 'builder=gpt')), /NOT WRITTEN - "builder=gpt": an agent is launched on fable, opus, sonnet, haiku or inherit/);
  assert.match(last(go(here, 'models', '--user', 'spec=inherit')), /NOT WRITTEN - "spec=inherit": `inherit` is for an agent/);
  assert.match(last(go(here, 'models', '--project', 'spec=opus')), /NOT WRITTEN - .* has no \.claude\/bstack\.json\. `setup\.js --write` writes it; then name the model\.$/);
  assert.strictEqual(fs.existsSync(process.env.BSTACK_USER_CONFIG), false);
});

test('the script runs from the command line and exits with its code', () => {
  const here = repo({ 'package.json': WEB });
  const env = Object.assign({}, process.env);
  let r = spawnSync(process.execPath, [SCRIPT, '--repo', here], { encoding: 'utf8', env });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /^Project: .* - not set up: it has no \.claude\/bstack\.json\n/);
  r = spawnSync(process.execPath, [SCRIPT, '--repo', os.tmpdir()], { encoding: 'utf8', env });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /^Setup: NOT WRITTEN - .* is not inside a git repository\./);
});

// Spotter, 2026-12-22: these four things are all its files say about how it is proven in the game.
const ADDON = {
  'Addon/Addon.toc': '## Interface: 1\n## Title: Addon\n', 'Addon/core/Config.lua': '', 'Addon/dev/PGPull.lua': 'local PULL = {}\n',
  'scripts/deploy-local.ps1': 'param(\n    [ValidateSet("retail", "forever", "both")]\n    [string]$Flavor\n)\n',
  'AGENTS.md': '5. The verdict is one line of the reader:\n   `powershell -NoProfile -ExecutionPolicy Bypass -File ../ProvingGrounds/scripts/read-pg.ps1 -Flavor forever -Brief -Addon Addon -Script <id>`\n',
};
const PROOF = {
  driver: 'pg', script: 'Addon/dev/PGPull.lua', clients: ['forever', 'retail'],
  deploy: 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts/deploy-local.ps1 -Flavor {client}',
  reader: 'powershell -NoProfile -ExecutionPolicy Bypass -File ../ProvingGrounds/scripts/read-pg.ps1 -Flavor {client} -Brief -Addon Addon -Script {script}',
};

test('an addon registered in ProvingGrounds says how it is proven from its own files', () => {
  const addon = repo(ADDON);
  const r = go(addon, '--code-language', 'en');
  assert.deepStrictEqual(r.file.proof, PROOF);
  assert.match(line(r, 'Proof:'), /^Proof: pg, the owner walks a script in the game/);
  assert.match(line(r, '  clients'), /forever, retail \(seen: .*\)\. A proof runs on forever unless it is told another\.$/);
  assert.ok(!line(r, 'Not seen'), 'nothing is left to ask about the proof');
  assert.ok(!/proof-<app>/.test(line(r, 'Recipes:')), 'its proof needs no recipe');
  go(addon, '--code-language', 'en', '--write');
  assert.deepStrictEqual(config.proof(addon), PROOF);
  // What the file says wins over what is seen, and a flag wins over both.
  fs.writeFileSync(path.join(addon, '.claude', 'bstack.json'), JSON.stringify({ proof: Object.assign({}, PROOF, { clients: ['retail'] }), check: { command: 'make check' } }));
  let again = go(addon);
  assert.deepStrictEqual(again.file.proof.clients, ['retail']);
  assert.deepStrictEqual(again.file.check, { command: 'make check' });
  again = go(addon, '--proof-clients', 'forever,retail', '--proof-deploy', 'copy {client}');
  assert.deepStrictEqual(again.file.proof.clients, ['forever', 'retail']);
  assert.strictEqual(again.file.proof.deploy, 'copy {client}');
});

test('an addon that ProvingGrounds does not know is told what a proof in the game needs', () => {
  const addon = repo({ 'Addon/Addon.toc': '## Interface: 1\n## Title: Addon\n', 'Addon/core/Config.lua': '' });
  const r = go(addon, '--code-language', 'en');
  assert.deepStrictEqual(r.file.proof, { driver: 'pg' });
  assert.match(line(r, '  script'), /NOT SEEN - no script file of ProvingGrounds .*--proof-script <file>\.$/);
  assert.match(line(r, '  reader'), /NOT SEEN - .*--proof-reader "<command>"/);
  assert.match(line(r, 'Not seen'), /^Not seen \(4\): the script file ProvingGrounds loads: --proof-script <file>; the clients of the game/);
  // A web project is asked nothing about a proof: its technology says it.
  const web = go(repo(Object.assign({ 'package.json': WEB }, ENGLISH)));
  assert.strictEqual(web.file.proof, undefined);
  assert.ok(!web.lines.some((l) => l.startsWith('Proof:')));
});

test('--client says the project has one, in the usual folder or in another, and never leaves a record behind', () => {
  const root = repo({ 'package.json': '{}' });
  assert.match(line(go(root), 'Client'), /^Client: none \(no record in docs\/client\)\. If the project has one: --client\.$/);
  assert.strictEqual(go(root).file.client, undefined);
  assert.deepStrictEqual(go(root, '--client').file.client, { evidence: 'docs/client', said: 'docs/client/said.md', questions: 'docs/client/questions.md' });
  assert.deepStrictEqual(go(root, '--client', './material/', '--code-language', 'en').file.client, { evidence: 'material', said: 'material/said.md', questions: 'material/questions.md' });
  assert.match(go(root, '--client', '../out').lines[0], /is not one\. Give it from the root/);

  assert.strictEqual(go(root, '--client', 'material', '--write').code, 0);
  assert.strictEqual(go(root, '--client').file.client.evidence, 'material', 'the file wins over the usual folder');
  fs.mkdirSync(path.join(root, 'material'));
  fs.writeFileSync(path.join(root, 'material', 'said.md'), '# What the client said\n');
  assert.match(go(root, '--client', 'docs/client').lines[0], /^Setup: NOT WRITTEN - the record of the client is already written in material\/said\.md, and nothing here moves it to docs\/client\./);
  assert.strictEqual(go(root, '--client', 'material').code, 0);
});

test('the folder of the notes of a pause is shown, and written only when it is not the usual one', () => {
  const root = repo({ 'package.json': WEB });
  assert.match(line(go(root), 'Handoff'), /^Handoff: docs\/handoff \(the usual folder; --handoff <folder> names another\)\./);
  assert.strictEqual(go(root).file.handoff, undefined);
  assert.strictEqual(go(root, '--handoff', 'docs/handoff/').file.handoff, undefined);
  assert.strictEqual(go(root, '--handoff', './notes/pause').file.handoff, 'notes/pause');
  assert.match(go(root, '--handoff', '/tmp/notes').lines[0], /^Setup: NOT WRITTEN - the note of a pause travels with this repository, and "\/tmp\/notes" is not a folder of it\. Give it from the root/);
  assert.strictEqual(go(root, '--handoff', 'notes/pause', '--code-language', 'en', '--screen-languages', 'es', '--write').code, 0);
  assert.match(line(go(root), 'Handoff'), /^Handoff: notes\/pause\. /);
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(root, config.FILE), 'utf8'))).slice(0, 3), ['minimumVersion', 'handoff', 'language']);
});

// The owner, 2026-12-29: two machines, and the one left on an older bstack read the file of a
// project without the keys it did not know.
test('the file says the oldest bstack the project works with: a run that changes it raises it, and nothing else does', () => {
  const on = (version, root, ...args) => setups.run(Object.assign(setups.parseArgs(['--repo', root].concat(args)), { version }));
  const read = (root) => JSON.parse(fs.readFileSync(path.join(root, config.FILE), 'utf8'));
  const here = repo(Object.assign({ 'package.json': WEB }, ENGLISH));
  let r = on('0.35.0', here, '--screen-languages', 'es', '--write');
  assert.match(line(r, 'Version:'), /^Version: bstack 0\.35\.0 or newer \(the bstack on this machine: this run writes the file/);
  assert.deepStrictEqual(Object.keys(read(here)), ['minimumVersion', 'language']);
  assert.strictEqual(config.minimumVersion(here), '0.35.0');
  // A newer bstack that changes nothing leaves it; one that writes a key raises it.
  r = on('0.40.0', here);
  assert.match(last(r), /^Setup: nothing to write\.$/);
  assert.match(line(r, 'Version:'), /^Version: bstack 0\.35\.0 or newer \(the file says so\)/);
  r = on('0.40.0', here, '--land', 'local-merge', '--write');
  assert.match(line(r, 'Version:'), /^Version: bstack 0\.40\.0 or newer \(raised from 0\.35\.0: this run writes the file/);
  assert.strictEqual(read(here).minimumVersion, '0.40.0');
  // An older bstack that writes never lowers it; the owner does, by the flag.
  assert.strictEqual(on('0.36.0', here, '--worktree', 'always').file.minimumVersion, '0.40.0');
  assert.strictEqual(on('0.40.0', here, '--minimum-version', '0.38.0', '--write').code, 0);
  assert.strictEqual(read(here).minimumVersion, '0.38.0');
  assert.match(last(on('0.40.0', here, '--minimum-version', 'newest')), /NOT WRITTEN - --minimum-version is a version of bstack, three numbers like 0\.40\.0, and "newest" is not one/);
  assert.match(last(on('0.40.0', here, '--minimum-version', '0.41.0')), /NOT WRITTEN - --minimum-version 0\.41\.0 is newer than the bstack on this machine \(0\.40\.0\)/);
  // A project set up before the key existed, with nothing to change, is left without it.
  const old = repo(Object.assign({ 'package.json': WEB, '.claude/bstack.json': { language: { code: 'en', screens: ['es'] } } }, ENGLISH));
  r = on('0.40.0', old);
  assert.match(last(r), /^Setup: nothing to write\.$/);
  assert.strictEqual(r.file.minimumVersion, undefined);
  assert.strictEqual(on('0.40.0', old, '--minimum-version', '0.40.0').file.minimumVersion, '0.40.0');
  // What is not a version is read as nothing, and said.
  const odd = repo(Object.assign({ 'package.json': WEB, '.claude/bstack.json': { minimumVersion: 'latest', language: { code: 'en', screens: ['es'] } } }, ENGLISH));
  assert.strictEqual(config.minimumVersion(odd), null);
  assert.strictEqual(config.behind(odd, '0.1.0'), null);
  assert.match(line(on('0.40.0', odd), 'Version:'), /Left out: "latest", which is not a version\./);
});

test('a version is older, the same or newer by its numbers, not by its letters', () => {
  assert.ok(config.compareVersions('0.9.0', '0.10.0') < 0);
  assert.ok(config.compareVersions('1.0.0', '0.99.99') > 0);
  assert.strictEqual(config.compareVersions('0.35.0', '0.35.0'), 0);
  assert.ok(config.isVersion(config.VERSION), 'the plugin says its version');
  assert.strictEqual(config.isVersion('0.35'), false);
  assert.strictEqual(config.isVersion('v0.35.0'), false);
  const here = repo({ 'package.json': WEB, '.claude/bstack.json': { minimumVersion: '0.35.0' } });
  assert.deepStrictEqual(config.behind(here, '0.34.0'), { needs: '0.35.0', has: '0.34.0' });
  assert.strictEqual(config.behind(here, '0.35.0'), null);
  assert.strictEqual(config.behind(here, '0.36.2'), null);
  assert.strictEqual(config.behind(repo({ 'package.json': WEB, '.claude/bstack.json': {} }), '0.1.0'), null);
});

test('when a change gets a copy is written only when somebody chose it, and only as one of its three words', () => {
  const here = repo(Object.assign({ 'package.json': WEB }, ENGLISH));
  let r = go(here);
  assert.match(line(r, 'Worktree:'), /^Worktree: when-needed \(what a project that names nothing gets\)/);
  assert.strictEqual(r.file.worktree, undefined);
  assert.match(last(go(here, '--worktree', 'sometimes')), /NOT WRITTEN - --worktree is never, when-needed, always, and "sometimes" is none of them/);
  r = go(here, '--worktree', 'always', '--write');
  assert.strictEqual(config.worktree(here), 'always');
  assert.match(line(go(here), 'Worktree:'), /^Worktree: always \(the file says so\): every change is built in a copy of its own/);
  const odd = go(repo(Object.assign({ 'package.json': WEB, '.claude/bstack.json': { worktree: 'sometimes' } }, ENGLISH)));
  assert.match(line(odd, 'Worktree:'), /Left out: "sometimes"/);
  assert.strictEqual(odd.file.worktree, undefined);
});

test('how a change lands is written only when somebody chose it, and kept when the file says it', () => {
  const here = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-setup-land-'));
  spawnSync(require('../scripts/lib/bin.js').bin('git'), ['init', '-q'], { cwd: here });
  fs.writeFileSync(path.join(here, 'package.json'), '{"name":"app"}');
  const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'setup.js'), '--repo', here].concat(args), { encoding: 'utf8' });
  let r = run();
  assert.match(r.stdout, /Land: pull-request \(what a project that names nothing gets\).*--land local-merge is for one person who works alone/);
  assert.strictEqual(config.land(here), 'pull-request');
  r = run('--land', 'by-hand', '--write');
  assert.match(r.stdout, /--land is pull-request or local-merge, and "by-hand" is neither/);
  r = run('--land', 'local-merge', '--write');
  assert.match(r.stdout, /Land: local-merge \(told\): a change is merged into its base branch on this machine when the owner asks/);
  assert.strictEqual(config.land(here), 'local-merge');
  r = run('--write');
  assert.match(r.stdout, /Land: local-merge \(the file says so\)/);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(here, '.claude', 'bstack.json'), 'utf8')).land, 'local-merge');
});
