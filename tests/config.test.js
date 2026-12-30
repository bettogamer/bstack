'use strict';
require('./lib/no-user-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('../scripts/lib/config.js');

const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
// A project folder with the files given: { '.claude/bstack.json': {...} }.
function project(files) {
  const dir = tmp('bstack-config-');
  fs.mkdirSync(path.join(dir, '.git'));
  for (const [rel, value] of Object.entries(files || {})) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof value === 'string' ? value : JSON.stringify(value));
  }
  return dir;
}
// The environment of a person whose own file says `value`.
function person(value) {
  const file = path.join(tmp('bstack-person-'), 'bstack.json');
  if (value !== undefined) fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return { BSTACK_USER_CONFIG: file };
}

test('a project with no file is not set up, and one with the file is', () => {
  const none = config.project(project());
  assert.strictEqual(none.setUp, false);
  assert.deepStrictEqual(none.values, {});
  assert.strictEqual(none.named, config.FILE);
  const own = config.project(project({ '.claude/bstack.json': { specs: 'docs/specs' } }));
  assert.strictEqual(own.setUp, true);
  assert.strictEqual(own.values.specs, 'docs/specs');
  // A file that cannot be read as JSON still says the project is set up, and what is wrong.
  const broken = config.project(project({ '.claude/bstack.json': '{ "specs": ' }));
  assert.strictEqual(broken.setUp, true);
  assert.deepStrictEqual(broken.values, {});
  assert.ok(broken.error);
});

test('with no file that names a model, every session and agent runs on its default', () => {
  const m = config.models(project(), person());
  assert.deepStrictEqual(m.spec, { model: 'fable', from: 'default', base: 'fable', second: 'opus' });
  assert.deepStrictEqual(m.build, { model: 'opus', from: 'default', base: 'opus', second: 'sonnet' });
  // The default of an agent is the model its own file names.
  for (const name of ['builder', 'acceptance-tester', 'screen-reviewer', 'standards-reviewer', 'spec-reviewer', 'bug-hunter']) {
    assert.deepStrictEqual(m[name], { model: 'opus', from: 'default', base: 'opus' }, name);
  }
  assert.deepStrictEqual(config.launchLines(project(), ['builder'], person()), []);
});

test('the file of the person changes a project that names no model, and a project that names one keeps it', () => {
  const who = person({ models: { spec: 'opus', builder: 'sonnet' } });
  const plain = config.models(project({ '.claude/bstack.json': {} }), who);
  assert.deepStrictEqual(plain.spec, { model: 'opus', from: 'user', base: 'fable', second: 'sonnet' });
  assert.strictEqual(plain.builder.model, 'sonnet');
  assert.strictEqual(plain.build.from, 'default');
  const named = config.models(project({ '.claude/bstack.json': { models: { spec: 'fable', builder: 'haiku' } } }), who);
  assert.deepStrictEqual(named.spec, { model: 'fable', from: 'project', base: 'fable', second: 'opus' });
  assert.deepStrictEqual(named.builder, { model: 'haiku', from: 'project', base: 'opus' });
});

test('the second model is the next one down, and the last one has none', () => {
  assert.strictEqual(config.second('fable'), 'opus');
  assert.strictEqual(config.second('opus'), 'sonnet');
  assert.strictEqual(config.second('sonnet'), 'haiku');
  assert.strictEqual(config.second('haiku'), null);
  assert.strictEqual(config.second('claude-opus-5-6'), null);
});

test('a value that cannot be a model is skipped, and each one says why', () => {
  const dir = project({ '.claude/bstack.json': { models: { spec: 'inherit', build: 7, builder: 'gpt', 'bug-hunter': 'inherit', 'spec-reviewer': '' } } });
  const m = config.models(dir, person({ models: { 'spec-reviewer': 'sonnet' } }));
  assert.strictEqual(m.spec.model, 'fable');
  assert.strictEqual(m.build.model, 'opus');
  assert.strictEqual(m.builder.model, 'opus');
  assert.deepStrictEqual(m['bug-hunter'], { model: 'inherit', from: 'project', base: 'opus' });
  // An empty word in the project gives the agent back its own model, over the file of the person.
  assert.deepStrictEqual(m['spec-reviewer'], { model: 'opus', from: 'default', base: 'opus' });
  assert.match(config.modelProblem('spec', 'inherit'), /is for an agent/);
  assert.match(config.modelProblem('builder', 'gpt'), /fable, opus, sonnet, haiku or inherit, and "gpt" is none of them/);
  assert.match(config.modelProblem('build', 7), /a model is a word/);
  assert.strictEqual(config.modelProblem('spec', 'claude-opus-5-6'), null);
  assert.strictEqual(config.modelProblem('builder', 'sonnet'), null);
});

test('a start says the model of an agent only when somebody changed it, and who did', () => {
  const who = person({ models: { builder: 'sonnet', 'bug-hunter': 'opus' } });
  const dir = project({ '.claude/bstack.json': { models: { 'spec-reviewer': 'inherit' } } });
  const lines = config.launchLines(dir, ['builder', 'spec-reviewer', 'bug-hunter', 'standards-reviewer'], who);
  assert.strictEqual(lines.length, 2);
  assert.match(lines[0], /^Launch: builder on sonnet \(.*bstack\.json names it\): pass that model when you launch it\. Only opus is tested for this agent\.$/);
  assert.strictEqual(lines[1], 'Launch: spec-reviewer on the model of this session (.claude/bstack.json names `inherit`): pass your own model when you launch it.');
});

test('the languages of a project come out in one line, and a project that names none gets no line', () => {
  assert.strictEqual(config.languageLine(project()), null);
  assert.strictEqual(config.languageLine(project({ '.claude/bstack.json': { language: {} } })), null);
  const dir = project({ '.claude/bstack.json': { language: { code: 'en', screens: ['es', 'en'] } } });
  assert.deepStrictEqual(config.language(dir), { code: 'en', screens: ['es', 'en'] });
  assert.strictEqual(config.languageLine(dir), 'Language: the code is written in en (files, folders, functions, types, commands, routes, tables and columns); what a person reads on a screen is in es, en. The project says so in .claude/bstack.json.');
  assert.match(config.languageLine(project({ '.claude/bstack.json': { language: { screens: ['es'] } } })), /^Language: what a person reads on a screen is in es\./);
});

test('the file of a project is looked for where the script was told, in the product, and where the command runs', () => {
  const product = project();
  const home = project({ '.claude/bstack.json': { product } });
  const other = project({ '.claude/bstack.json': { product: '../somewhere-else' } });
  assert.strictEqual(config.home(product, null, home), home);
  assert.strictEqual(config.home(product, null, path.join(home, '.claude')), home);
  assert.strictEqual(config.home(product, null, other), product);
  assert.strictEqual(config.home(product, other, home), other);
  assert.strictEqual(config.covers(product, [home]), true);
  assert.strictEqual(config.covers(product, [other, null]), false);
  fs.mkdirSync(path.join(product, '.claude'));
  fs.writeFileSync(path.join(product, config.FILE), '{}');
  assert.strictEqual(config.home(product, null, home), product);
  assert.strictEqual(config.covers(product, []), true);
});

test('a product and its copies say which project they are of, and only while it still names them', () => {
  const git = (cwd, ...args) => assert.strictEqual(spawnSync(require('../scripts/lib/bin.js').bin('git'), ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd }).status, 0);
  const product = project();
  git(product, 'init', '-q', '-b', 'main');
  git(product, 'commit', '-q', '--allow-empty', '-m', 'one');
  const copy = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-config-copy-'))), 'a');
  git(product, 'worktree', 'add', '-q', copy, '-b', 'a');
  const home = project({ '.claude/bstack.json': { product, land: 'local-merge' } });
  const other = project({ '.claude/bstack.json': { product: '../somewhere-else' } });
  const away = os.tmpdir();
  assert.strictEqual(config.home(copy, null, away), copy);
  assert.strictEqual(config.link(copy, other), false, 'a project that names another product is not written');
  assert.strictEqual(config.linked(copy), null);
  assert.strictEqual(config.link(copy, home), true);
  for (const root of [product, copy]) assert.strictEqual(config.home(root, null, away), home);
  assert.strictEqual(config.home(product, copy, away), home, 'a session says its copy as its --project');
  assert.strictEqual(config.homeOf(copy), home);
  assert.strictEqual(config.covers(copy, []), true, 'the rules of a pull request run in the copy');
  assert.strictEqual(spawnSync('git', ['status', '--porcelain'], { cwd: product, encoding: 'utf8' }).stdout, '', 'nothing is left in the repository');
  assert.deepStrictEqual([config.desk(copy, copy), config.inCopy(copy, copy), config.inCopy(copy, product), config.inCopy(copy, home)], [home, true, false, false]);
  fs.writeFileSync(path.join(home, config.FILE), JSON.stringify({ product: '../moved' }));
  assert.strictEqual(config.home(copy, null, away), copy);
  assert.match(config.linked(copy).why, /does not name this product/);
  assert.strictEqual(config.covers(copy, []), false);
});

test('the file of the person is the one of the environment, then the folder of Claude Code', () => {
  assert.strictEqual(config.userFile({ BSTACK_USER_CONFIG: '/x/mine.json' }), '/x/mine.json');
  assert.strictEqual(config.userFile({ CLAUDE_CONFIG_DIR: path.join('/x', 'claude') }), path.join('/x', 'claude', 'bstack.json'));
  assert.strictEqual(config.userFile({}), path.join(os.homedir(), '.claude', 'bstack.json'));
  assert.strictEqual(config.userFileNamed({}), '~/.claude/bstack.json');
});

test('a project names another command for its check, and how its changes are proven', () => {
  const none = project({ '.claude/bstack.json': {} });
  assert.strictEqual(config.checkCommand(none), null);
  assert.deepStrictEqual(config.proof(none), { driver: null, script: null, clients: [], deploy: null, reader: null });
  const addon = project({ '.claude/bstack.json': { check: { command: ' make check ' }, proof: { driver: 'pg', script: 'Addon/dev/PGPull.lua', clients: ['forever', '', 'retail'], deploy: 'deploy {client}', reader: 'read {client} {script}' } } });
  assert.strictEqual(config.checkCommand(addon), 'make check');
  assert.deepStrictEqual(config.proof(addon), { driver: 'pg', script: 'Addon/dev/PGPull.lua', clients: ['forever', 'retail'], deploy: 'deploy {client}', reader: 'read {client} {script}' });
  // What is not the shape it should be is as if nobody had written it.
  const odd = project({ '.claude/bstack.json': { check: 'make', proof: ['pg'] } });
  assert.strictEqual(config.checkCommand(odd), null);
  assert.strictEqual(config.proof(odd).driver, null);
});

test('the note of a pause goes in docs/handoff unless the project names another folder', () => {
  assert.strictEqual(config.handoff(project()), 'docs/handoff');
  assert.strictEqual(config.handoff(project({ '.claude/bstack.json': { handoff: ' notes/pause/ ' } })), 'notes/pause');
  assert.strictEqual(config.handoff(project({ '.claude/bstack.json': { handoff: ['x'] } })), 'docs/handoff');
});

test('what a change found that the recipes lack goes in docs/learned unless the project names another folder', () => {
  assert.strictEqual(config.learned(project()), 'docs/learned');
  assert.strictEqual(config.learned(project({ '.claude/bstack.json': { learned: ' notes/found/ ' } })), 'notes/found');
  assert.strictEqual(config.learned(project({ '.claude/bstack.json': { learned: ['x'] } })), 'docs/learned');
});

test('the check of one change is read as the project wrote it, and is nothing when it names nothing to run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-config-change-'));
  const write = (value) => { fs.mkdirSync(path.join(dir, '.claude'), { recursive: true }); fs.writeFileSync(path.join(dir, '.claude', 'bstack.json'), JSON.stringify(value)); };
  write({});
  assert.strictEqual(config.checkOfChange(dir), null);
  write({ check: { command: 'make check' } });
  assert.strictEqual(config.checkOfChange(dir), null);
  write({ check: { change: { always: [' pnpm check ', '', 3], when: [{ touches: ['api/**'], run: ['pnpm it'] }, { touches: [], run: ['never'] }, 'odd', { touches: ['web/**'] }], whole: ['pnpm-lock.yaml'] } } });
  assert.deepStrictEqual(config.checkOfChange(dir), { always: ['pnpm check'], when: [{ touches: ['api/**'], run: ['pnpm it'] }, { touches: ['web/**'], run: [] }], whole: ['pnpm-lock.yaml'] });
  write({ check: { change: { when: [{ touches: ['web/**'] }], whole: ['x'] } } });
  assert.strictEqual(config.checkOfChange(dir), null);
});

// A demo of the whole route, 2026-12-30: the project was set up before its first spec, its file
// named no folder, and `next.js` said nothing was under way with two approved specs in docs/specs.
test('the folder of specs is the one the file names, or docs/specs once it holds a spec', () => {
  assert.strictEqual(config.specs(project({ '.claude/bstack.json': { specs: 'notes/specs' }, 'docs/specs/a.md': '# A\n\nSpec: draft\n' })), 'notes/specs');
  assert.strictEqual(config.specs(project({ '.claude/bstack.json': {}, 'docs/specs/a.md': '# A\n\nSpec: draft\n' })), 'docs/specs');
  assert.strictEqual(config.specs(project({ '.claude/bstack.json': {}, 'docs/specs/readme.md': '# Not a spec\n' })), null);
  assert.strictEqual(config.specs(project({ '.claude/bstack.json': {} })), null);
});
