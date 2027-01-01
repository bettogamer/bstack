'use strict';
require('./lib/no-user-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const checks = require('../scripts/check.js');
const builds = require('../scripts/build.js');
const reviews = require('../scripts/review.js');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'build.js');
const SPEC = path.join(__dirname, '..', 'scripts', 'spec.js');
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

const TEXT = [
  '# Export the sales of a day', '', 'Spec: draft', '', 'The manager downloads the sales of a day.', '',
  '## Criteria', '', '<!-- bstack:criteria -->',
  '| ID | Criterion | Proven by |', '|---|---|---|',
  '| C1 | The manager taps "Export" and a file with the 3 sales of the day downloads | walk |',
  '| C2 | A day with no sales gives a file with only the header row | unit |',
  '| C3 | A seller who asks for the export gets "No permission" | walk + integration |',
  '', '## Out', '', '<!-- bstack:out -->', '- Export by month: backlog.', '',
].join('\n');

// A web repository on a branch `feat`, and an approved spec kept outside it.
function setup(approve = true) {
  const root = tmp('bstack-build-');
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', scripts: { 'check:full': 'x' } }));
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(1);\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  sh(root, ['checkout', '-q', '-b', 'feat']);
  const spec = path.join(tmp('bstack-build-spec-'), 'spec.md');
  fs.writeFileSync(spec, TEXT);
  if (approve) assert.strictEqual(spawnSync(process.execPath, [SPEC, 'approve', '--spec', spec], { encoding: 'utf8' }).status, 0);
  return { root, spec };
}
const go = (root, ...args) => builds.build(builds.parseArgs(['--repo', root].concat(args)), (command, cwd) => {
  const r = spawnSync(command, { cwd, encoding: 'utf8', shell: true });
  return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
});
const last = (r) => r.lines[r.lines.length - 1];
const pass = (root) => fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(0);\n');
const greenCheck = (root) => checks.writeStamp(root, { script: checks.FULL, tree: checks.headTree(root), at: new Date().toISOString() });

test('a build opens only from a spec the owner approved, and on a branch of its own', () => {
  const draft = setup(false);
  assert.match(last(go(draft.root, 'start', '--spec', draft.spec)), /NOT OPENED.*draft/);

  const { root, spec } = setup();
  assert.match(last(go(root, 'start')), /NOT OPENED.*--spec/);
  sh(root, ['checkout', '-q', 'main']);
  assert.match(last(go(root, 'start', '--spec', spec)), /NOT OPENED.*branch of its own/);
  sh(root, ['checkout', '-q', 'feat']);

  const r = go(root, 'start', '--spec', spec);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  const text = r.lines.join('\n');
  assert.match(text, /C1 {2}\[walk\] {2}walk/);
  assert.match(text, /C2 {2}\[unit\] {2}no test seen failing/);
  assert.match(text, /C3 {2}\[walk \+ integration\] {2}no test seen failing/);

  fs.writeFileSync(spec, fs.readFileSync(spec, 'utf8').replace('only the header row', 'nothing'));
  assert.match(last(go(root, 'red', '--criterion', 'C2', '--', 'node app.js')), /RED NOT RECORDED.*edited after the owner approved/);
});

test('red is recorded only for a test that fails, and green only after red', () => {
  const { root, spec } = setup();
  go(root, 'start', '--spec', spec);

  assert.match(last(go(root, 'green', '--criterion', 'C2')), /GREEN NOT RECORDED.*nobody saw the test of C2 fail/);
  assert.match(last(go(root, 'red', '--criterion', 'C9', '--', 'node app.js')), /"C9" is not a criterion.*C1, C2, C3/);
  assert.match(last(go(root, 'red', '--', 'node app.js')), /name the criterion/);
  assert.match(last(go(root, 'red', '--criterion', 'C2')), /give the command/);

  assert.match(last(go(root, 'red', '--criterion', 'C2', '--', 'node', '-e', 'process.exit(0)')), /RED NOT RECORDED.*passes before the code/);
  assert.strictEqual(builds.read(root).slices.C2, undefined);

  let r = go(root, 'red', '--criterion', 'C2', '--', 'node app.js');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /RED recorded for C2 \(exit 1\)/);

  assert.match(last(go(root, 'green', '--criterion', 'C2')), /GREEN NOT RECORDED.*still fails/);
  pass(root);
  r = go(root, 'green', '--criterion', 'C2');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /GREEN recorded for C2\.\n.*Still without red and green: C3/);
  assert.strictEqual(builds.read(root).slices.C2.green.command, 'node app.js');
});

test('a command keeps its words whole, and a green run with another command is told apart', () => {
  // The quote is the one the shell of the system knows: `cmd.exe` has no single quote.
  const q = process.platform === 'win32' ? '"' : "'";
  assert.strictEqual(builds.commandLine(['pnpm', 'vitest', 'run', 'a.test.ts', '-t', 'no sales']), 'pnpm vitest run a.test.ts -t ' + q + 'no sales' + q);
  assert.strictEqual(builds.commandLine(['pnpm vitest run "a b"']), 'pnpm vitest run "a b"');

  const { root, spec } = setup();
  go(root, 'start', '--spec', spec);
  go(root, 'red', '--criterion', 'C2', '--', 'node app.js');
  const r = go(root, 'green', '--criterion', 'C2', '--', 'node', '-e', 'process.exit(0)');
  assert.match(r.lines[0], /another command than red/);
  assert.match(go(root, '--status').lines.join('\n'), /C2 .*green.*red ran another command: `node app\.js`/);
});

test('the build closes when every criterion a test proves went red and green, on committed code with a green check', () => {
  const { root, spec } = setup();
  go(root, 'start', '--spec', spec);
  go(root, 'red', '--criterion', 'C2', '--', 'node app.js');
  pass(root);
  go(root, 'green', '--criterion', 'C2');

  let r = go(root, 'close');
  assert.strictEqual(r.code, 1);
  const text = r.lines.join('\n');
  assert.match(text, /C3 \[walk \+ integration\]: no test was seen failing/);
  assert.match(text, /not committed/);
  assert.match(text, /full check is not green/);
  assert.doesNotMatch(text, /C1 \[/);

  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(1);\n');
  go(root, 'red', '--criterion', 'C3', '--', 'node app.js');
  pass(root);
  go(root, 'green', '--criterion', 'C3');
  sh(root, ['commit', '-q', '-am', 'feat: export']);
  assert.match(last(go(root, 'close')), /NOT CLOSED - 1 thing/);
  greenCheck(root);
  r = go(root, 'close');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /CLOSED - 2 criteria with a test seen red and then green.*For the walk: C1, C3\./);
  assert.strictEqual(go(root, '--status').code, 0);

  fs.writeFileSync(path.join(root, 'more.js'), '1;\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: more']);
  const after = go(root, '--status');
  assert.strictEqual(after.code, 1);
  assert.match(last(after), /CLOSED EARLIER/);
});

test('opening again keeps what was seen for the criteria that did not change', () => {
  const { root, spec } = setup();
  go(root, 'start', '--spec', spec);
  go(root, 'red', '--criterion', 'C2', '--', 'node app.js');
  go(root, 'red', '--criterion', 'C3', '--', 'node app.js');

  fs.writeFileSync(spec, fs.readFileSync(spec, 'utf8').replace('gets "No permission"', 'gets "Not allowed"').replace(/^Spec:.*$/m, 'Spec: draft'));
  assert.strictEqual(spawnSync(process.execPath, [SPEC, 'approve', '--spec', spec], { encoding: 'utf8' }).status, 0);
  assert.match(last(go(root, 'red', '--criterion', 'C2', '--', 'node app.js')), /not the ones this build was opened with/);

  const r = go(root, 'start', '--spec', spec);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  const run = builds.read(root);
  assert.ok(run.slices.C2 && run.slices.C2.red);
  assert.strictEqual(run.slices.C3, undefined);
});

test('a second change does not write over the records of one still open in the same checkout', () => {
  const { root, spec } = setup();
  assert.strictEqual(go(root, 'start', '--spec', spec).code, 0);
  go(root, 'red', '--criterion', 'C2', '--', 'node app.js');
  const seen = JSON.stringify(builds.read(root));
  const other = path.join(path.dirname(spec), 'other.md');
  fs.copyFileSync(spec, other);
  sh(root, ['checkout', '-q', '-b', 'feat-2', 'main']);
  const r = go(root, 'start', '--spec', other);
  assert.strictEqual(r.code, 1);
  assert.match(last(r), /NOT OPENED.*another change is under way in this checkout \(the build of "feat"\).*copy of its own.*worktree\.js add/);
  assert.strictEqual(JSON.stringify(builds.read(root)), seen);
  // Back on its branch the first build opens again; once its branch is gone the second one may open.
  sh(root, ['checkout', '-q', 'feat']);
  assert.strictEqual(go(root, 'start', '--spec', spec).code, 0);
  sh(root, ['checkout', '-q', 'feat-2']);
  sh(root, ['branch', '-q', '-D', 'feat']);
  assert.strictEqual(go(root, 'start', '--spec', other).code, 0);
  // A pull request of another branch that has not landed holds the checkout too.
  fs.writeFileSync(path.join(path.dirname(builds.file ? builds.file(root) : ''), 'pr.json'), JSON.stringify({ state: 'open', branch: 'feat', url: 'https://github.com/acme/shop/pull/7' }));
  sh(root, ['checkout', '-q', '-b', 'feat-3', 'main']);
  assert.match(last(go(root, 'start', '--spec', spec)), /NOT OPENED.*the build of "feat-2" and the pull request https:\/\/github\.com\/acme\/shop\/pull\/7/);
});

test('a list of criteria nobody approved opens no build, and the review is shown what the build recorded', () => {
  const { root, spec } = setup();
  const list = path.join(tmp('bstack-build-list-'), 'criteria.md');
  fs.writeFileSync(list, '# Old change\n\n<!-- bstack:criteria -->\n- C1: the button downloads a file\n');
  assert.match(last(go(root, 'start', '--spec', list)), /NOT OPENED.*no `Spec:` line.*write-spec/);
  assert.strictEqual(builds.read(root), null);
  assert.strictEqual(builds.needsTest({ proof: 'walk' }), false);
  assert.strictEqual(builds.needsTest({}), false);
  assert.strictEqual(builds.needsTest({ proof: 'walk + integration' }), true);

  go(root, 'start', '--spec', spec);
  pass(root);
  const opened = reviews.review(reviews.parseArgs(['start', '--base', 'main', '--criteria', spec, '--repo', root]));
  assert.strictEqual(opened.code, 0, opened.lines.join('\n'));
  assert.match(opened.lines.join('\n'), /What the build recorded.*NOT closed[\s\S]*C1 {2}\[walk\] {2}walk/);
});

test('a criterion an earlier slice already made true is recorded as covered, and the build can close', () => {
  const { root, spec } = setup();
  go(root, 'start', '--spec', spec);
  const ok = ['--', 'node', '-e', 'process.exit(0)'];

  assert.match(last(go(root, 'covered', '--criterion', 'C3', ...ok)), /COVERED NOT RECORDED.*--by <ID>.*C1, C2/);
  assert.match(last(go(root, 'covered', '--criterion', 'C3', '--by', 'C3', ...ok)), /COVERED NOT RECORDED.*--by <ID>/);
  assert.match(last(go(root, 'covered', '--criterion', 'C3', '--by', 'C2', ...ok)), /COVERED NOT RECORDED.*C2 has no red and green of its own/);

  const passes = go(root, 'red', '--criterion', 'C3', ...ok);
  assert.match(last(passes), /RED NOT RECORDED.*covered --criterion C3 --by/);

  go(root, 'red', '--criterion', 'C2', '--', 'node app.js');
  pass(root);
  go(root, 'green', '--criterion', 'C2');
  assert.match(last(go(root, 'covered', '--criterion', 'C3', '--by', 'C2')), /COVERED NOT RECORDED.*give the command/);
  const fails = go(root, 'covered', '--criterion', 'C3', '--by', 'C2', '--', 'node', '-e', 'process.exit(1)');
  assert.match(last(fails), /COVERED NOT RECORDED.*That is a red/);
  assert.strictEqual(builds.read(root).slices.C3, undefined);

  let r = go(root, 'covered', '--criterion', 'C3', '--by', 'C2', '--', 'node app.js');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[0], /COVERED recorded for C3/);
  assert.match(go(root, '--status').lines.join('\n'), /C3 {2}\[walk \+ integration\] {2}covered by C2, never seen failing {2}`node app\.js`/);
  // A criterion that is only covered cannot stand for another one.
  assert.match(last(go(root, 'covered', '--criterion', 'C1', '--by', 'C3', ...ok)), /C3 has no red and green of its own/);

  sh(root, ['commit', '-q', '-am', 'feat: export']);
  greenCheck(root);
  r = go(root, 'close');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /CLOSED - 1 criteria with a test seen red and then green.*Covered by another slice, test never seen failing: C3\./);
});

test('the script runs from the command line', () => {
  const { root, spec } = setup();
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, '--repo', root].concat(args), { encoding: 'utf8' });
  assert.strictEqual(cli('--status').status, 1);
  assert.strictEqual(cli('start', '--spec', spec).status, 0);
  const r = cli('red', '--criterion', 'C2', '--', 'node', '-e', 'console.log("expected 1 row, got 0"); process.exit(1)');
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /\| expected 1 row, got 0\nBuild: RED recorded for C2/);
  assert.strictEqual(cli('nonsense').status, 1);
});

// Briefly, 2026-12-19: C13, C15 and C18 of P2 passed at once on slices proven by walking, and
// `covered` refused all three. The owner had to be asked, twice.
test('a criterion can lean on one proven by walking, and the record says nothing shows that slice', () => {
  const { root, spec } = setup();
  go(root, 'start', '--spec', spec);
  const r = go(root, 'covered', '--criterion', 'C2', '--by', 'C1', '--', 'node', '-e', 'process.exit(0)');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /COVERED recorded for C2 .*never seen failing\. C1 is proven by walking, so no record shows its slice either/);
  assert.match(go(root, '--status').lines.join('\n'), /C2 {2}\[unit\] {2}covered by C1 \(walk\), never seen failing/);
  // One that asks for a test and has none seen is still refused.
  assert.match(last(go(root, 'covered', '--criterion', 'C2', '--by', 'C3', '--', 'node', '-e', 'process.exit(0)')), /C3 has no red and green of its own/);
});

// Briefly, 2026-12-19: the code came out in Spanish because nothing told the first builder.
test('start says the languages of the project and the model of the builder when somebody changed it, and nothing otherwise', () => {
  const { root, spec } = setup();
  const plain = go(root, 'start', '--spec', spec).lines;
  assert.ok(!plain.some((l) => /^(Launch|Language):/.test(l)), plain.join('\n'));
  const home = tmp('bstack-home-');
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'bstack.json'), JSON.stringify({ language: { code: 'en', screens: ['es'] }, models: { builder: 'sonnet' } }));
  const lines = go(root, 'start', '--spec', spec, '--project', home).lines;
  assert.deepStrictEqual(lines.slice(plain.length), [
    'Launch: builder on sonnet (.claude/bstack.json names it): pass that model when you launch it. Only opus is tested for this agent.',
    'Language: the code is written in en (files, folders, functions, types, commands, routes, tables and columns); what a person reads on a screen is in es. The project says so in .claude/bstack.json.',
  ]);
  // The one line that differs is where the change keeps what it finds: in the project, when it is apart.
  const but = (all) => all.filter((l) => !l.startsWith('Learned:'));
  assert.deepStrictEqual(but(lines.slice(0, plain.length)), but(plain));
  assert.ok(plain.some((l) => l.startsWith('Learned: ' + path.join(root, 'docs', 'learned', 'feat.md') + ' (not written yet) - what this change found that the recipes lack or have wrong.') && l.includes('(`## build-<app>`)')), plain.join('\n'));
  assert.ok(lines.some((l) => l.startsWith('Learned: ' + path.join(home, 'docs', 'learned', 'feat.md') + ' (not written yet)')), lines.join('\n'));
});

// docs/research 58, §4: what holds in a project that wrote no rule of its own reaches the builder
// before the code is written, and while the product has little code each builder says what it set.
test('start names the default standards, and says so while the product has little code to imitate', () => {
  const standards = require('../scripts/lib/standards.js');
  const { root, spec } = setup();
  let lines = go(root, 'start', '--spec', spec).lines;
  const at = lines.findIndex((l) => l.startsWith('Standards: '));
  assert.ok(lines[at].startsWith('Standards: ' + standards.FILE + ' - the rules on the shape of code that hold in any project'), lines.join('\n'));
  assert.match(lines[at], /Where the project wrote its own rule, that one wins\.$/);
  assert.match(lines[at + 1], /^Conventions: .* has \d file\(s\) of code of its own, so a builder has little to imitate\. Each one lists in its report the conventions it set/);
  // With code of its own to imitate, tests apart, the line is gone.
  fs.mkdirSync(path.join(root, 'src', 'tests'), { recursive: true });
  for (let i = 0; i < standards.FEW; i++) fs.writeFileSync(path.join(root, 'src', 'tests', 'case-' + i + '.test.ts'), '');
  for (let i = 0; i < standards.FEW - 2; i++) fs.writeFileSync(path.join(root, 'src', 'part-' + i + '.ts'), '');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: parts']);
  lines = go(root, 'start', '--spec', spec).lines;
  assert.ok(lines.some((l) => l.startsWith('Conventions: ')), 'tests do not count: ' + standards.ownCode(root).length);
  fs.writeFileSync(path.join(root, 'src', 'one-more.ts'), '');
  fs.writeFileSync(path.join(root, 'src', 'and-another.ts'), '');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: more']);
  lines = go(root, 'start', '--spec', spec).lines;
  assert.ok(lines.some((l) => l.startsWith('Standards: ')) && !lines.some((l) => l.startsWith('Conventions: ')), lines.join('\n'));
  // A fix has no builder and gets neither line.
  assert.ok(!go(root, 'fix', '--asked', 'x', '--expect', 'y', '--proof', 'unit').lines.some((l) => /^(Standards|Conventions):/.test(l)));
});
