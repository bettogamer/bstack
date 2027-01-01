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
const specs = require('../scripts/spec.js');
const builds = require('../scripts/build.js');
const reviews = require('../scripts/review.js');
const walks = require('../scripts/proof.js');
const delivers = require('../scripts/pr.js');
const nexts = require('../scripts/next.js');
const hook = require('../hooks/session-next.js');
const notes = require('../scripts/notes.js');
const owed = require('../scripts/lib/owed.js');
const config = require('../scripts/lib/config.js');

const ROOT = path.join(__dirname, '..');
const SPEC = path.join(ROOT, 'scripts', 'spec.js');
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

const TEXT = [
  '# Export the sales of a day', '', 'Spec: draft', '', 'The manager downloads the sales of a day.', '',
  '## Criteria', '', '<!-- bstack:criteria -->',
  '| ID | Criterion | Proven by |', '|---|---|---|',
  '| C1 | The manager taps "Export" and a file with the 3 sales of the day downloads | walk |',
  '| C2 | A day with no sales gives a file with only the header row | unit |',
  '| C3 | A day with one sale gives two rows | unit |',
  '', '## Out', '', '<!-- bstack:out -->', '- Export by month: backlog.', '',
  '## Decisions', '', '<!-- bstack:decisions -->',
  '| ID | Decision | Answer | By | Criteria |', '|---|---|---|---|---|',
  '| D1 | Which format | CSV | owner | C1 |',
  '',
].join('\n');

function repo(prefix, pkg) {
  const root = tmp(prefix);
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(pkg));
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(1);\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  return root;
}

// Two repositories, as in the pilot: `home` is where sessions open and specs are kept, `product`
// holds the code. `home` names the product and the specs folder in .claude/bstack.json.
function setup(config) {
  const product = repo('bstack-next-product-', { name: 'app', scripts: { 'check:full': 'x' } });
  const home = repo('bstack-next-home-', { name: 'docs' });
  fs.mkdirSync(path.join(home, 'docs', 'specs'), { recursive: true });
  writeJson(path.join(home, '.claude', 'bstack.json'), Object.assign({ product, specs: 'docs/specs' }, config));
  const spec = path.join(home, 'docs', 'specs', '01-export.md');
  fs.writeFileSync(spec, TEXT);
  return { product, home, spec };
}
const approve = (spec) => assert.strictEqual(spawnSync(process.execPath, [SPEC, 'approve', '--spec', spec], { encoding: 'utf8' }).status, 0);
const build = (root, ...args) => builds.build(builds.parseArgs(['--repo', root].concat(args)), (command, cwd) => {
  const r = spawnSync(command, { cwd, encoding: 'utf8', shell: true });
  return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
});
const at = (dir) => nexts.next({ repo: dir });
const nextLine = (r) => r.lines.find((l) => l.startsWith('Next:'));
const greenCheck = (root) => checks.writeStamp(root, { script: checks.FULL, tree: checks.headTree(root), at: '2026-12-19T10:00:00.000Z' });
const closedReview = (root) => writeJson(reviews.stampFile(root), { state: 'answered', branch: 'feat', base: 'main', mergeBase: sh(root, ['merge-base', 'main', 'HEAD']), tree: checks.headTree(root), at: '2026-12-19T10:10:00.000Z', total: 2, open: 0 });
const walked = (root, verdict) => writeJson(walks.stampFile(root), { verdict, tree: checks.headTree(root), at: '2026-12-19T10:20:00.000Z' });
const delivered = (t, more) => writeJson(delivers.file(t.product), Object.assign({ state: 'open', branch: 'feat', specFile: t.spec, remote: 'fork', base: 'main', repo: 'acme/shop', number: 7, url: 'https://github.com/acme/shop/pull/7', sha: sh(t.product, ['rev-parse', 'HEAD']) }, more));

// The change of the spec built to the end of `build-from-spec`: C2 red and green, C3 covered, closed.
// `o.branch: false` builds on the branch the copy already has; `o.first` runs on that branch
// before the build opens.
function built(t, o = {}) {
  approve(t.spec);
  if (o.branch !== false) sh(t.product, ['checkout', '-q', '-b', 'feat']);
  if (o.first) o.first();
  assert.strictEqual(build(t.product, 'start', '--spec', t.spec).code, 0);
  build(t.product, 'red', '--criterion', 'C2', '--', 'node app.js');
  fs.writeFileSync(path.join(t.product, 'app.js'), 'process.exit(0);\n');
  build(t.product, 'green', '--criterion', 'C2');
  build(t.product, 'covered', '--criterion', 'C3', '--by', 'C2', '--', 'node app.js');
  sh(t.product, ['commit', '-q', '-am', 'feat: export']);
  greenCheck(t.product);
  const closed = build(t.product, 'close');
  assert.strictEqual(closed.code, 0, closed.lines.join('\n'));
}

test('in a project that is neither web nor an addon, and with nothing under way, there is no next step', () => {
  const plain = repo('bstack-next-plain-', { name: 'docs' });
  let r = at(plain);
  assert.strictEqual(r.flight, false);
  assert.match(nextLine(r), /NONE.*is neither a web project \(its package\.json declares no check\) nor an addon/);
  const product = repo('bstack-next-idle-', { name: 'app', scripts: { check: 'x' } });
  r = at(product);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.flight, false);
  assert.match(nextLine(r), /NONE - no change is under way/);
  assert.strictEqual(at(os.tmpdir()).code, 1);
});

test('a product named in the configuration that is not a repository is an error, not a guess', () => {
  const home = repo('bstack-next-lost-', { name: 'docs' });
  writeJson(path.join(home, '.claude', 'bstack.json'), { product: path.join(os.tmpdir(), 'no-such-product-' + process.pid) });
  const r = at(home);
  assert.strictEqual(r.code, 1);
  assert.match(r.lines[0], /is not a git repository/);
});

test('a draft goes to define, and an approved spec nobody built goes to build in another session', () => {
  const t = setup({ models: { build: 'opus', spec: '' } });
  let r = at(t.home);
  assert.strictEqual(r.flight, true);
  assert.match(nextLine(r), /^Next: write-spec - .*01-export\.md is a draft/);
  assert.ok(!r.lines.some((l) => l.startsWith('Model:')), 'the project turned the line of write-spec off');
  approve(t.spec);
  r = at(t.home);
  assert.match(nextLine(r), /^Next: build-from-spec - .*approved and nothing was built.*session other than the one that defined it/);
  assert.match(r.lines.find((l) => l.startsWith('Model:')), /"build-from-spec" runs on opus \(\.claude\/bstack\.json names it;/);
  // Edited after the approval: back to the owner.
  fs.writeFileSync(t.spec, fs.readFileSync(t.spec, 'utf8').replace('3 sales', '4 sales'));
  assert.match(nextLine(at(t.home)), /^Next: write-spec - .*edited after the owner approved/);
});

test('what can be built is named before a newer draft, and the draft is not lost', () => {
  const t = setup();
  approve(t.spec);
  fs.writeFileSync(path.join(t.home, 'docs', 'specs', '02-labels.md'), TEXT);
  fs.writeFileSync(path.join(t.home, 'docs', 'specs', 'README.md'), '# Specs\n');
  const r = at(t.home);
  assert.match(nextLine(r), /^Next: build-from-spec - .*01-export\.md/);
  assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('Also:')).map((l) => path.basename(l.split(' ')[1])), ['02-labels.md']);
});

test('an open build names the criteria that still have no test, then asks to close', () => {
  const t = setup();
  approve(t.spec);
  sh(t.product, ['checkout', '-q', '-b', 'feat']);
  build(t.product, 'start', '--spec', t.spec);
  let r = at(t.home);
  assert.match(r.lines[0], /^Change: "feat" in .*01-export\.md \(3 criteria\)/);
  assert.match(nextLine(r), /^Next: build-from-spec \(step 4\) - a slice for C2, C3/);
  build(t.product, 'red', '--criterion', 'C2', '--', 'node app.js');
  fs.writeFileSync(path.join(t.product, 'app.js'), 'process.exit(0);\n');
  build(t.product, 'green', '--criterion', 'C2');
  assert.match(nextLine(at(t.home)), /a slice for C3\./);
  build(t.product, 'covered', '--criterion', 'C3', '--by', 'C2', '--', 'node app.js');
  sh(t.product, ['commit', '-q', '-am', 'feat: export']);
  r = at(t.home);
  assert.match(nextLine(r), /^Next: build-from-spec \(step 6\) - every slice is in/);
  // The same answer from inside the product, where the build record names the spec.
  assert.strictEqual(nextLine(at(t.product)), nextLine(r));
});

test('after the build the chain is review, walk and delivery, each read from its record', () => {
  const t = setup();
  built(t);
  assert.match(nextLine(at(t.home)), /^Next: code-review - no review has been recorded/);
  closedReview(t.product);
  assert.match(nextLine(at(t.home)), /^Next: prove-it-works - no walk has been recorded/);
  walked(t.product, 'fail');
  assert.match(nextLine(at(t.home)), /^Next: build-from-spec - the walk of this code ended in FAIL/);
  walked(t.product, 'notes');
  const r = at(t.home);
  assert.match(nextLine(r), /^Next: open-pr - built, reviewed and walked.*nothing was delivered yet/);
  assert.ok(r.lines.length <= hook.MAX, 'the whole answer fits what the hook prints');
});

test('a fix after the review or the walk sends the change back to close before anything else', () => {
  const t = setup();
  built(t);
  closedReview(t.product);
  walked(t.product, 'notes');
  fs.writeFileSync(path.join(t.product, 'app.js'), 'process.exit(0); // fixed\n');
  sh(t.product, ['commit', '-q', '-am', 'fix: the export of an empty day']);
  const r = at(t.home);
  assert.match(r.lines.find((l) => /^\s+build/.test(l)), /CLOSED EARLIER/);
  assert.match(nextLine(r), /^Next: build-from-spec \(step 6\) - the code changed since the build was closed/);
});

test('a spec edited after its approval stops the chain at define, wherever the build stands', () => {
  const t = setup();
  built(t);
  fs.writeFileSync(t.spec, fs.readFileSync(t.spec, 'utf8').replace('3 sales', '4 sales'));
  assert.match(nextLine(at(t.home)), /^Next: write-spec - the spec of this change cannot be built from/);
});

test('a delivered change waits for the owner when green, and asks for landed when merged', () => {
  const t = setup();
  built(t);
  closedReview(t.product);
  walked(t.product, 'pass');
  delivered(t);
  assert.match(nextLine(at(t.home)), /^Next: open-pr \(step 4\) - `pr\.js watch`/);
  delivered(t, { ci: 'red' });
  assert.match(nextLine(at(t.home)), /^Next: open-pr \(step 4\) - read the failed check/);
  delivered(t, { ci: 'green' });
  let r = at(t.home);
  assert.match(nextLine(r), /^Next: nothing until the owner asks/);
  assert.strictEqual(r.flight, true);
  delivered(t, { ci: 'green', state: 'merged' });
  assert.match(nextLine(at(t.home)), /^Next: open-pr \(step 6\) - it is merged/);
  // A commit on top of an open delivery is new code: the chain is read again.
  delivered(t, { ci: 'green' });
  fs.writeFileSync(path.join(t.product, 'app.js'), 'process.exit(0); // more\n');
  sh(t.product, ['commit', '-q', '-am', 'fix: one more']);
  r = at(t.home);
  assert.match(r.lines.find((l) => /^\s+pr\s/.test(l)), /OPEN EARLIER/);
  assert.match(nextLine(r), /^Next: build-from-spec \(step 6\)/);
});

test('a change that landed is over, and its spec is not offered again', () => {
  const t = setup();
  built(t);
  delivered(t, { state: 'landed' });
  assert.strictEqual(specs.markLanded(t.spec, '2026-12-19', 'https://github.com/acme/shop/pull/7'), true);
  const r = at(t.home);
  assert.strictEqual(r.flight, false);
  assert.match(nextLine(r), /NONE - no change is under way/);
});

// The copy of the project on another machine has the spec and none of the records.
test('a copy with no records knows what landed from the spec, and the approval still stands', () => {
  const t = setup();
  approve(t.spec);
  assert.match(nextLine(at(t.home)), /^Next: build-from-spec/);
  assert.strictEqual(specs.markLanded(t.spec, '2026-12-19', 'https://github.com/acme/shop/pull/7'), true);
  const text = fs.readFileSync(t.spec, 'utf8');
  assert.match(text, /^Spec: approved .*\nLanded: 2026-12-19 · https:\/\/github\.com\/acme\/shop\/pull\/7\n/m);
  assert.strictEqual(specs.state(text).kind, 'approved');
  assert.deepStrictEqual(specs.landedOf(text), { at: '2026-12-19', url: 'https://github.com/acme/shop/pull/7' });
  assert.strictEqual(specs.markLanded(t.spec, '2026-12-20', 'other'), false);
  assert.strictEqual(fs.readFileSync(t.spec, 'utf8'), text);
  const r = at(t.home);
  assert.strictEqual(r.flight, false);
  assert.match(nextLine(r), /NONE - no change is under way/);
  // A file with Windows line ends keeps them, and one with no `Spec:` line is not touched.
  const crlf = path.join(path.dirname(t.spec), '02-crlf.md');
  fs.writeFileSync(crlf, TEXT.replace(/\n/g, '\r\n'));
  assert.strictEqual(specs.markLanded(crlf, '2026-12-19', 'u'), true);
  assert.match(fs.readFileSync(crlf, 'utf8'), /Spec: draft\r\nLanded: 2026-12-19 · u\r\n/);
  assert.ok(!/[^\r]\n/.test(fs.readFileSync(crlf, 'utf8')));
  const bare = path.join(path.dirname(t.spec), '03-bare.md');
  fs.writeFileSync(bare, '# No spec line\n');
  assert.strictEqual(specs.markLanded(bare, '2026-12-19', 'u'), null);
  assert.strictEqual(specs.markLanded(path.join(path.dirname(t.spec), 'none.md'), '2026-12-19', 'u'), null);
});

test('a branch with work of its own and no record is said, and no build is opened on it', () => {
  const t = setup();
  approve(t.spec);
  sh(t.product, ['checkout', '-q', '-b', 'feat']);
  fs.writeFileSync(path.join(t.product, 'app.js'), 'process.exit(0);\n');
  sh(t.product, ['commit', '-q', '-am', 'feat: export']);
  let r = at(t.home);
  assert.strictEqual(r.flight, true);
  assert.match(nextLine(r), /^Next: nothing until the owner says what this branch is - "feat" carries 1 commit\(s\) that are in no main branch.*built in another copy, it is finished there/);
  assert.ok(!r.lines.some((l) => l.startsWith('Next: build-from-spec')));
  // A draft is still defined, with the note; with no spec waiting the session start stays silent.
  fs.writeFileSync(t.spec, TEXT);
  r = at(t.home);
  assert.match(nextLine(r), /^Next: write-spec/);
  assert.match(r.lines[r.lines.length - 1], /^Note: "feat" carries 1 commit/);
  fs.rmSync(t.spec);
  r = at(t.home);
  assert.strictEqual(r.flight, false);
  assert.match(r.lines[r.lines.length - 1], /^Note: "feat" carries 1 commit/);
  assert.strictEqual(hook.notice(t.home), null);
  // A build opened here explains the branch, and on main there is nothing to explain.
  fs.writeFileSync(t.spec, TEXT);
  approve(t.spec);
  assert.strictEqual(build(t.product, 'start', '--spec', t.spec).code, 0);
  assert.ok(!at(t.home).lines.some((l) => /carries 1 commit/.test(l)));
  sh(t.product, ['checkout', '-q', 'main']);
  sh(t.product, ['branch', '-q', '-D', 'feat']);
  assert.match(nextLine(at(t.home)), /^Next: build-from-spec/);
});

// Briefly, 2026-12-19: the approved spec of P4 was committed on its branch and not on main, and
// the session was told to ask what that branch was.
test('a branch whose own commits touch only its approved spec goes to build', () => {
  const root = repo('bstack-next-spec-', { name: 'app', scripts: { 'check:full': 'x' } });
  writeJson(path.join(root, '.claude', 'bstack.json'), { specs: 'docs/specs' });
  const dir = path.join(root, 'docs', 'specs');
  fs.mkdirSync(dir, { recursive: true });
  const other = path.join(dir, '01-other.md');
  fs.writeFileSync(other, TEXT);
  approve(other);
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'docs: other']);
  sh(root, ['checkout', '-q', '-b', 'feat']);
  const spec = path.join(dir, '02-contraseña.md');
  const commit = (message) => { sh(root, ['add', '-A']); sh(root, ['commit', '-q', '-m', message]); };
  fs.writeFileSync(spec, TEXT);
  commit('docs: draft');
  approve(spec);
  commit('docs: approved');
  // Two specs could be built: the one this branch carries is the one it is for.
  fs.utimesSync(other, new Date(), new Date(Date.now() + 60000));
  let r = at(root);
  assert.match(nextLine(r), /^Next: build-from-spec - .*02-contraseña\.md is approved and nothing was built/);
  assert.ok(!r.lines.some((l) => /carries \d+ commit/.test(l)), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /^Also: .*01-other\.md \(approved\)/.test(l)));
  // One file more, and it may be a change built in another copy: the owner says.
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(0);\n');
  commit('feat: export');
  r = at(root);
  assert.match(nextLine(r), /^Next: nothing until the owner says what this branch is - "feat" carries 3 commit/);
});

test('`landed` writes down the spec of the change it closes', () => {
  const t = setup();
  built(t);
  delivered(t, { state: 'merged' });
  const sha = sh(t.product, ['rev-parse', 'HEAD']);
  sh(t.product, ['update-ref', 'refs/remotes/fork/main', sha]);
  const bare = tmp('bstack-next-remote-');
  sh(bare, ['init', '-q', '--bare', '-b', 'main']);
  sh(t.product, ['remote', 'add', 'fork', bare]);
  sh(t.product, ['push', '-q', 'fork', 'feat:main']);
  const gh = (args) => (args[0] === 'pr' && args[1] === 'view' ? { status: 0, out: JSON.stringify({ number: 7, state: 'MERGED', url: 'u', headRefOid: sha, mergeCommit: { oid: sha } }), err: '' } : { status: 1, out: '', err: 'unexpected' });
  const r = delivers.deliver(delivers.parseArgs(['--repo', t.product, 'landed']), gh);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /now carries a `Landed:` line\. Commit it where the spec lives/);
  assert.match(fs.readFileSync(t.spec, 'utf8'), /^Landed: \d{4}-\d\d-\d\d · https:\/\/github\.com\/acme\/shop\/pull\/7$/m);
  fs.rmSync(path.dirname(delivers.file(t.product)), { recursive: true });
  assert.strictEqual(at(t.home).flight, false);
});

test('a build left on another branch is named, and forgotten once that branch is gone', () => {
  const t = setup();
  built(t);
  sh(t.product, ['checkout', '-q', 'main']);
  const r = at(t.home);
  assert.match(nextLine(r), /^Next: build-from-spec - switch to "feat"/);
  sh(t.product, ['branch', '-q', '-D', 'feat']);
  // The spec is still approved and unbuilt as far as the records go.
  assert.match(nextLine(at(t.home)), /^Next: build-from-spec - .*approved and nothing was built/);
});

test('a project that asks for a newer bstack than the one on the machine is told first, in every session', () => {
  const t = setup({ minimumVersion: '0.35.0' });
  // The bstack the project asks for, or a newer one: nothing is said.
  for (const version of ['0.35.0', '1.2.0']) assert.ok(!nexts.next({ repo: t.home, version }).lines.some((l) => l.startsWith('Version:')));
  const r = nexts.next({ repo: t.home, version: '0.34.0' });
  assert.strictEqual(r.behind, true);
  assert.match(r.lines[0], /^Version: BEHIND - .*bstack\.json asks for bstack 0\.35\.0 or newer and this machine has 0\.34\.0.*Updating is theirs to do\. Until then `pr\.js` delivers and merges nothing from here; building, reviewing and proving go on\. Do not lower `minimumVersion` and do not deliver another way\.$/);
  assert.match(nextLine(r), /^Next: write-spec - /);

  // The hook says it with nothing under way, and says nothing in a project that asks for no version.
  const idle = repo('bstack-next-behind-', { name: 'app', scripts: { check: 'x' } });
  writeJson(path.join(idle, '.claude', 'bstack.json'), { minimumVersion: '999.0.0' });
  const text = hook.notice(idle);
  assert.match(text, /^Version: BEHIND - .*asks for bstack 999\.0\.0 or newer/);
  assert.strictEqual(text.split('\n').length, 1);
  writeJson(path.join(idle, '.claude', 'bstack.json'), { minimumVersion: '0.1.0' });
  assert.strictEqual(hook.notice(idle), null);
  // With a change under way it is the first line after the head.
  writeJson(path.join(t.home, '.claude', 'bstack.json'), { product: t.product, specs: 'docs/specs', minimumVersion: '999.0.0' });
  assert.match(hook.notice(t.home), /^bstack: there is work under way[^\n]*\nVersion: BEHIND - /);
});

test('the hook speaks only when a change is under way, and in few lines', () => {
  const t = setup();
  const idle = repo('bstack-next-quiet-', { name: 'app', scripts: { check: 'x' } });
  assert.strictEqual(hook.notice(idle), null);
  assert.strictEqual(hook.notice(os.tmpdir()), null);
  const text = hook.notice(t.home);
  assert.match(text, /^bstack: there is work under way/);
  assert.match(text, /\nNext: write-spec - /);
  assert.ok(text.split('\n').length <= hook.MAX + 1);

  const run = (cwd) => spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'session-next.js')], { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd }), encoding: 'utf8' });
  let r = run(idle);
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
  r = run(t.home);
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /Next: write-spec - /);
  r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'session-next.js')], { input: 'not json', encoding: 'utf8', cwd: idle });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
});

test('the command line prints the same lines and exits 0 whatever the records say', () => {
  const t = setup();
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'next.js'), '--repo', t.home], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /Next: write-spec - /);
});

// The map cannot lie: what the `whats-next` skill and the script send work to exists, and every
// skill of the layer can be reached from the map.
test('every skill the router names exists, and every skill of the layer is named by it', () => {
  const skills = fs.readdirSync(path.join(ROOT, 'skills')).filter((d) => fs.existsSync(path.join(ROOT, 'skills', d, 'SKILL.md')));
  const map = fs.readFileSync(path.join(ROOT, 'skills', 'whats-next', 'SKILL.md'), 'utf8');
  const table = map.slice(map.indexOf('## New work'), map.indexOf('## When the project has a plan'));
  const named = new Set((table.match(/`([a-z-]+)`/g) || []).map((s) => s.slice(1, -1)));
  for (const s of skills.filter((x) => !['whats-next', 'record-decision', 'learn-from-mistakes', 'setup-project', 'screen-review', 'pause-safely'].includes(x))) assert.ok(named.has(s), 'the table of `whats-next` does not name the skill `' + s + '`');
  // The core is installed with every layer: the table and the script may send work to its skills.
  const CORE = path.join(ROOT, 'skills');
  const core = fs.readdirSync(CORE).filter((d) => fs.existsSync(path.join(CORE, d, 'SKILL.md')));
  for (const n of named) assert.ok(skills.includes(n) || core.includes(n), 'the table of `whats-next` names `' + n + '`, which is not a skill of this layer or of the core');
  for (const n of ['plan-milestone', 'investigate']) assert.ok(named.has(n), 'the table of `whats-next` does not send anything to `' + n + '` of the core');
  const script = fs.readFileSync(path.join(ROOT, 'scripts', 'next.js'), 'utf8');
  const sent = new Set(Array.from(script.matchAll(/(?:Next: |say\(')([a-z-]+)\b/g), (m) => m[1]).filter((w) => w !== 'nothing'));
  for (const n of sent) assert.ok(skills.includes(n) || core.includes(n), 'next.js sends work to `' + n + '`, which is not a skill of this layer or of the core');
  assert.ok(sent.size >= 5, 'next.js names the five steps');
});

test('every agent of the layer names its model, so none inherits the model of the session', () => {
  const dir = path.join(ROOT, 'agents');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md'))) {
    const front = fs.readFileSync(path.join(dir, f), 'utf8').split('---')[1] || '';
    assert.match(front, /^model: (opus|sonnet|haiku|fable)$/m, f + ' names no model');
  }
});

// ---------------------------------------------------------------- the plan of the core

const PLAN = (signed, states) => [
  '# Plan - Prices', '', 'Goal: the manager changes prices without a spreadsheet.', '',
].concat(signed ? ['Signed: 2026-12-19', ''] : [], [
  '## Phases', '', '<!-- bstack:phases -->',
  '| ID | Phase | State | Shows |', '|----|-------|-------|-------|',
  '| P1 | Export the sales of a day | ' + states[0] + ' | A file with the sales downloads |',
  '| P2 | Change a price | ' + states[1] + ' | The new price shows in the list |',
  '| P3 | Undo a change | ' + states[2] + ' | The old price is back |',
  '',
]).join('\n');
const planned = (t, signed, states, dir) => {
  const folder = path.join(t.home, dir || 'docs');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'plan-prices.md'), PLAN(signed, states));
};
const planLineOf = (r) => r.lines.find((l) => l.startsWith('Plan:'));
const withPhase = (t, id) => fs.writeFileSync(t.spec, fs.readFileSync(t.spec, 'utf8').replace('Spec: draft', 'Spec: draft\nPhase: ' + id));

test('with a signed plan and nothing under way, the next phase without a spec goes to define', () => {
  const t = setup({ models: { spec: 'fable' } });
  fs.rmSync(t.spec);
  planned(t, true, ['planned', 'planned', 'planned'], path.join('docs', 'plan'));
  const r = at(t.home);
  assert.strictEqual(r.flight, true);
  assert.match(nextLine(r), /^Next: write-spec - P1 "Export the sales of a day" is the next phase of docs\/plan\/plan-prices\.md.*phase\.js open P1.*`Phase: P1`/);
  assert.match(planLineOf(r), /0 of 3 phases verified; planned: P1, P2, P3; the next to define is P1/);
  assert.match(r.lines.find((l) => l.startsWith('Model:')), /"write-spec" runs on fable/);
  assert.match(hook.notice(t.home), /Next: write-spec - P1/);
});

test('a plan nobody signed opens no phase', () => {
  const t = setup();
  fs.rmSync(t.spec);
  planned(t, false, ['planned', 'planned', 'planned']);
  const r = at(t.home);
  assert.match(nextLine(r), /^Next: plan-milestone - docs\/plan-prices\.md is not signed/);
  assert.match(planLineOf(r), /It is not signed\.$/);
});

test('a phase whose spec exists is not offered again: the spec is what waits', () => {
  const t = setup();
  withPhase(t, 'P1');
  planned(t, true, ['planned', 'planned', 'planned']);
  const r = at(t.home);
  assert.match(nextLine(r), /^Next: write-spec - .*01-export\.md is a draft/);
  assert.match(planLineOf(r), /the next to define is P2 "Change a price"/);
});

test('a phase that landed and still reads planned is recorded before anything else', () => {
  const t = setup();
  withPhase(t, 'P1');
  planned(t, true, ['planned', 'planned', 'planned']);
  assert.strictEqual(specs.markLanded(t.spec, '2026-12-19', 'https://github.com/acme/shop/pull/7'), true);
  const r = at(t.home);
  assert.strictEqual(r.flight, true);
  assert.match(nextLine(r), /^Next: open-pr - P1 "Export the sales of a day" landed and the plan still reads planned.*phase\.js set P1 built/);
});

test('with two phases waiting for the owner no other is offered, and with one the next is', () => {
  const t = setup();
  fs.rmSync(t.spec);
  planned(t, true, ['built', 'built', 'planned']);
  let r = at(t.home);
  assert.match(nextLine(r), /^Next: nothing until the owner says how it went - P1, P2 landed and wait for the owner's verdict, and with 2 waiting no other phase opens/);
  assert.match(planLineOf(r), /waiting for the owner's verdict: P1, P2; planned: P3/);
  planned(t, true, ['verified', 'built', 'planned']);
  r = at(t.home);
  assert.match(nextLine(r), /^Next: write-spec - P3 "Undo a change"/);
  assert.match(planLineOf(r), /1 of 3 phases verified; waiting for the owner's verdict: P2/);
  // Briefly, 2026-12-19: P2 landed, the next session was opened to push and ended in "done";
  // nobody asked for the verdict again and the editor offered to start P3.
  assert.match(r.lines[0], /^First: P2 landed and the owner has not said how it went\. .*ask for the verdict at the end of your first answer/);
  planned(t, true, ['verified', 'built', 'waived']);
  assert.match(nextLine(at(t.home)), /^Next: nothing until the owner says how it went - P2 landed and waits/);
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('First:')), 'the Next line already says it');
});

test('a plan shown as an example in a code fence asks for no verdict', () => {
  // bstack, 2026-12-20: the README of a repository with no plan shows one in a fenced block.
  const t = setup();
  fs.rmSync(t.spec);
  fs.writeFileSync(path.join(t.home, 'README.md'), ['# A tool', '', '```markdown', PLAN(true, ['verified', 'built', 'planned']), '```', ''].join('\n'));
  const r = at(t.home);
  assert.ok(!r.lines.some((l) => l.startsWith('First:')), r.lines.join(' / '));
  assert.ok(!planLineOf(r), 'an example is not the plan of the project');
  assert.match(nextLine(r), /NONE/);
});

test('a finished plan asks for nothing, and two open plans are named instead of guessed', () => {
  const t = setup();
  fs.rmSync(t.spec);
  planned(t, true, ['verified', 'verified', 'waived']);
  let r = at(t.home);
  assert.strictEqual(r.flight, false);
  assert.ok(!planLineOf(r), 'a plan with nothing open is not the plan of the project any more');
  assert.match(nextLine(r), /NONE/);
  planned(t, true, ['verified', 'planned', 'planned']);
  planned(t, true, ['planned', 'planned', 'planned'], path.join('docs', 'plan'));
  r = at(t.home);
  assert.match(planLineOf(r), /^Plan: UNKNOWN - more than one plan is open \(docs\/plan-prices\.md, docs\/plan\/plan-prices\.md\)/);
  assert.match(nextLine(r), /NONE/);
});

test('while a change is being built the plan is one line, and the step of the change is what comes next', () => {
  const t = setup();
  withPhase(t, 'P1');
  planned(t, true, ['planned', 'planned', 'planned']);
  built(t);
  const r = at(t.home);
  assert.match(nextLine(r), /^Next: code-review/);
  assert.match(planLineOf(r), /0 of 3 phases verified/);
});

// Briefly, 2026-12-19: a project with no file of its own. With the spec of P2 approved,
// the router did not see it and sent the next session to define P2 again.
test('with no folder of specs configured, an approved spec is found next to the spec of the last change', () => {
  const t = setup({ specs: '' });
  built(t);
  delivered(t, { state: 'landed' });
  assert.strictEqual(specs.markLanded(t.spec, '2026-12-19', 'https://github.com/acme/shop/pull/7'), true);
  assert.match(nextLine(at(t.home)), /NONE - no change is under way/);
  const second = path.join(t.home, 'docs', 'specs', '02-labels.md');
  fs.writeFileSync(second, TEXT);
  approve(second);
  assert.match(nextLine(at(t.home)), /^Next: build-from-spec - .*02-labels\.md is approved and nothing was built/);
});

// ---------------------------------------------------------------- the model of a session

// Briefly, 2026-12-20: with no file of the project the `Model:` line came out in 0 of 13
// sessions and the owner changed the model by hand.
test('a project that names no model gets fable to define and opus to build, and the file changes them', () => {
  let t = setup();
  let line = at(t.home).lines.find((l) => l.startsWith('Model:'));
  assert.match(line, /^Model: the session of "write-spec" runs on fable \(nobody named another; `setup\.js models` shows and changes them\); when fable is not available, on opus, which nobody measured for this step\. If this session is on neither, say so/);
  approve(t.spec);
  assert.match(at(t.home).lines.find((l) => l.startsWith('Model:')), /the session of "build-from-spec" runs on opus \(nobody named another;.*when opus is not available, on sonnet/);
  // The file of the project names another.
  t = setup({ models: { spec: 'opus' } });
  line = at(t.home).lines.find((l) => l.startsWith('Model:'));
  assert.match(line, /^Model: the session of "write-spec" runs on opus \(\.claude\/bstack\.json names it;.*on sonnet/);
  // No file at all, the case of Briefly.
  const alone = repo('bstack-next-alone-', { name: 'app', scripts: { 'check:full': 'x' } });
  const spec = path.join(alone, 'docs', 'specs', '01-export.md');
  fs.mkdirSync(path.dirname(spec), { recursive: true });
  fs.writeFileSync(spec, TEXT);
  approve(spec);
  sh(alone, ['add', '-A']);
  sh(alone, ['commit', '-q', '-m', 'docs: spec']);
  built({ product: alone, spec });
  sh(alone, ['branch', '-q', '-m', 'feat', 'gone']);
  sh(alone, ['checkout', '-q', 'main']);
  sh(alone, ['branch', '-q', '-D', 'gone']);
  assert.match(at(alone).lines.join('\n'), /Next: build-from-spec - .*\nModel: the session of "build-from-spec" runs on opus/);
  assert.match(at(alone).lines.find((l) => l.startsWith('Model:')), /ends with one line for the owner: "Next session: build-from-spec, on opus"\.$/);
});

// The owner, 2026-12-22: "the tokens of fable ran out, what do I do?". One line in their own
// file moves every project that names no model.
test('the file of the person changes the model of a project that names none, and not of one that names it', () => {
  const mine = path.join(tmp('bstack-next-person-'), 'bstack.json');
  fs.writeFileSync(mine, JSON.stringify({ models: { spec: 'opus' } }));
  const before = process.env.BSTACK_USER_CONFIG;
  process.env.BSTACK_USER_CONFIG = mine;
  try {
    const plain = setup();
    assert.match(at(plain.home).lines.find((l) => l.startsWith('Model:')), /^Model: the session of "write-spec" runs on opus \(.*bstack\.json names it; `setup\.js models` shows and changes them\); when opus is not available, on sonnet/);
    const named = setup({ models: { spec: 'fable' } });
    assert.match(at(named.home).lines.find((l) => l.startsWith('Model:')), /^Model: the session of "write-spec" runs on fable \(\.claude\/bstack\.json names it;/);
  } finally { process.env.BSTACK_USER_CONFIG = before; }
});

// ---------------------------------------------------------------- a project that is not set up

// The owner, 2026-12-22: a project left alone for months had bstack in it without having asked.
test('a project with no file gets an answer and one line that says so, and nothing when a session opens', () => {
  const alone = repo('bstack-next-unset-', { name: 'app', scripts: { 'check:full': 'x' } });
  const spec = path.join(alone, 'docs', 'specs', '01-export.md');
  fs.mkdirSync(path.dirname(spec), { recursive: true });
  fs.writeFileSync(spec, TEXT);
  sh(alone, ['add', '-A']);
  sh(alone, ['commit', '-q', '-m', 'docs: spec']);
  approve(spec);
  built({ product: alone, spec });
  let r = at(alone);
  assert.strictEqual(r.flight, true);
  assert.strictEqual(r.setUp, false);
  assert.match(r.lines[r.lines.length - 1], /^Setup: .* has no \.claude\/bstack\.json, so bstack says nothing when a session opens here and holds no pull request of it to a check, a review and a proof\. `\/bstack:setup-project` writes the file\. Tell the owner in one line: the command is theirs to type\.$/);
  assert.strictEqual(hook.notice(alone), null);
  writeJson(path.join(alone, '.claude', 'bstack.json'), {});
  r = at(alone);
  assert.strictEqual(r.setUp, true);
  assert.ok(!r.lines.some((l) => l.startsWith('Setup:')));
  assert.match(hook.notice(alone), /bstack: there is work under way/);
});

// ---------------------------------------------------------------- worktrees and the order of the plan

const worktree = (t, branch) => {
  const dir = path.join(tmp('bstack-next-copies-'), branch);
  sh(t.product, ['worktree', 'add', '-q', dir, '-b', branch]);
  return dir;
};

// Briefly, 2026-12-20: P5 and P6 were built in worktrees and the main checkout never saw them.
test('a change built in a worktree is seen from the main checkout, with the folder it is in', () => {
  const t = setup();
  const dir = worktree(t, 'feat');
  assert.deepStrictEqual(nexts.otherCopies(t.product), [dir]);
  built({ product: dir, spec: t.spec }, { branch: false });
  const r = at(t.home);
  assert.strictEqual(r.flight, true);
  assert.match(r.lines[0], new RegExp('^Change: "feat" in ' + dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ', spec '));
  assert.match(nextLine(r), /^Next: code-review/);
  assert.ok(r.lines.some((l) => l.startsWith('Worktree: this change is in ' + dir + ', and this is ' + t.product)), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.endsWith('every script of the step takes `--repo ' + dir + '`, every agent is given that folder as the product repository, and the session stays where it is.')), r.lines.join('\n'));
  assert.ok(!r.lines.some((l) => /01-export\.md \(approved\)/.test(l)), 'the spec being built there is not offered as waiting');
  assert.match(hook.notice(t.home), /Worktree: this change is in/);
  // From inside the worktree nothing changes: its own records, and no line about where.
  const inside = at(dir);
  assert.match(nextLine(inside), /^Next: code-review/);
  assert.ok(!inside.lines.some((l) => l.startsWith('Worktree:')));
  // A worktree whose folder was deleted is not a copy any more.
  fs.rmSync(dir, { recursive: true });
  assert.deepStrictEqual(nexts.otherCopies(t.product), []);
  assert.match(nextLine(at(t.home)), /^Next: build-from-spec - .*approved and nothing was built/);
});

test('the note of a pause left for a change in a copy is said from the main checkout', () => {
  // Two repositories: the note is in the one sessions open in, by the branch of the copy.
  const t = setup();
  approve(t.spec);
  const dir = worktree(t, 'feat');
  build(dir, 'start', '--spec', t.spec);
  fs.mkdirSync(path.join(t.home, 'docs', 'handoff'), { recursive: true });
  fs.writeFileSync(path.join(t.home, 'docs', 'handoff', 'feat.md'), 'x\n');
  assert.ok(at(t.home).lines.some((l) => l.startsWith('Handoff: docs/handoff/feat.md (')), at(t.home).lines.join('\n'));
  // One repository: the note was written in the copy, with the change.
  const own = repo('bstack-next-own-', { name: 'app', scripts: { 'check:full': 'x' } });
  writeJson(path.join(own, '.claude', 'bstack.json'), {});
  sh(own, ['add', '-A']);
  sh(own, ['commit', '-q', '-m', 'chore: bstack']);
  const copy = path.join(tmp('bstack-next-own-copy-'), 'feat');
  sh(own, ['worktree', 'add', '-q', copy, '-b', 'feat']);
  build(copy, 'start', '--spec', t.spec);
  const note = path.join(copy, 'docs', 'handoff', 'feat.md');
  fs.mkdirSync(path.dirname(note), { recursive: true });
  fs.writeFileSync(note, 'x\n');
  assert.ok(at(own).lines.some((l) => l.startsWith('Handoff: ' + note + ' (')), at(own).lines.join('\n'));
});

test('asked about a copy from the repository that names the product, the project is read from its file', () => {
  const t = setup({ models: { build: 'sonnet' } });
  approve(t.spec);
  const dir = worktree(t, 'feat');
  const cli = (cwd) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'next.js'), '--repo', dir], { cwd, encoding: 'utf8' }).stdout;
  assert.match(cli(t.home), /Approved and built by nobody: .*01-export\.md\./);
  assert.doesNotMatch(cli(t.home), /^Setup:|^Project:/m);
  assert.match(cli(os.tmpdir()), /^Setup: /m, 'from anywhere else nobody says whose product it is');
  build(dir, 'start', '--spec', t.spec);
  sh(dir, ['checkout', '-q', '-b', 'other']);
  assert.match(cli(t.home), /Next: build-from-spec - switch to "feat"[\s\S]*runs on sonnet/);
});

// DNexus, 2026-12-30: a session opened for the six prices, in a copy with no record yet, was told
// the step of the templates, which were being built in the main checkout.
test('asked about a copy, it speaks of the change of that copy and of no other', () => {
  const t = setup();
  approve(t.spec);
  sh(t.product, ['checkout', '-q', '-b', 'templates']);
  assert.strictEqual(build(t.product, 'start', '--spec', t.spec).code, 0);
  notes.keep(t.product, [{ class: 'design', text: 'of the templates' }], 'w1', '2026-12-30T10:00:00.000Z');
  const second = path.join(t.home, 'docs', 'specs', '02-prices.md');
  fs.writeFileSync(second, TEXT);
  approve(second);
  const landed = worktree(t, 'old');
  writeJson(delivers.file(landed), { state: 'landed', branch: 'old', sha: sh(landed, ['rev-parse', 'HEAD']), url: 'U', landedAt: '2026-12-29T10:00:00.000Z' });
  owed.add(t.product, { commit: 'abc', base: 'main', url: 'U', branch: 'old', on: 'quick', at: '2026-12-29T10:00:00.000Z' });
  const dir = worktree(t, 'prices');
  assert.strictEqual(config.link(t.product, t.home), true);
  const quiet = (r) => { assert.ok(!r.lines.some((l) => /templates|^(Also|Copies|Full check|Notes|Worktree|Plan|First|Setup):/.test(l)), r.lines.join('\n')); };

  let r = at(dir);
  assert.match(r.lines[0], /^Change: "prices" in .*, with nothing recorded yet\.$/);
  assert.match(nextLine(r), /^Next: NONE - nothing was opened in this copy\..*Approved and built by nobody: [^,]*02-prices\.md\.$/);
  assert.ok(r.lines.some((l) => l.startsWith('Project: ' + t.home.split(path.sep).join('/') + ' - ')));
  quiet(r);
  assert.match(hook.notice(dir), /"prices"/, 'the session is told where it is');

  assert.strictEqual(build(dir, 'start', '--spec', second).code, 0);
  const note = path.join(t.home, 'docs', 'handoff', 'prices.md');
  fs.mkdirSync(path.dirname(note), { recursive: true });
  fs.writeFileSync(note, 'x\n');
  fs.writeFileSync(path.join(path.dirname(note), 'gone.md'), 'x\n');
  r = at(dir);
  assert.match(r.lines[0], /^Change: "prices" in .*02-prices\.md/);
  assert.match(nextLine(r), /^Next: build-from-spec \(step 4\)/);
  assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('Handoff:')).map((l) => l.startsWith('Handoff: ' + note + ' (')), [true], r.lines.join('\n'));
  quiet(r);

  writeJson(delivers.file(dir), { state: 'open', local: true, branch: 'prices', sha: sh(dir, ['rev-parse', 'HEAD']), url: 'the merge', base: 'main' });
  assert.ok(nextLine(at(dir)).endsWith(' It is merged from ' + t.home + ', not from this copy.'), nextLine(at(dir)));
  assert.match(nextLine(at(landed)), /^Next: nothing here - the change of this copy landed\. Its copy is removed from /);
  // The project sees them all, as before.
  const all = at(t.home).lines.join('\n');
  for (const said of [/"templates"/, /^Also: "prices" in the worktree/m, /^Copies: 1 /m, /^Full check: owed/m, /^Notes: 1 /m]) assert.match(all, said);
});

test('a session in a product whose project is another repository is told which CLAUDE.md to read', () => {
  const t = setup();
  const dir = worktree(t, 'feat');
  config.link(t.product, t.home);
  assert.doesNotMatch(String(hook.notice(dir)), /^Read:/m, 'the project has no CLAUDE.md');
  const rules = path.join(t.home, 'CLAUDE.md');
  fs.writeFileSync(rules, 'x\n');
  for (const root of [dir, t.product]) {
    const said = hook.notice(root).split('\n').filter((l) => l.startsWith('Read:'));
    assert.strictEqual(said.length, 1);
    assert.ok(said[0].includes('read whole ' + rules + ','), said[0]);
  }
  assert.doesNotMatch(String(hook.notice(t.home)), /^Read:/m, 'Claude Code loads it there');
});

test('a copy whose project moved says so first, in every session', () => {
  const t = setup();
  const dir = worktree(t, 'feat');
  config.link(t.product, t.home);
  fs.renameSync(t.home, t.home + '-moved');
  assert.match(at(dir).lines[0], /^Project: LOST - .* there is no \.claude\/bstack\.json there now.*`setup\.js --write`/);
  assert.match(hook.notice(dir), /Project: LOST/);
});

// DNexus, 2026-12-23: 11 of its 12 copies were of changes that had landed.
test('the copies of changes that landed are counted until they are removed', () => {
  const t = setup();
  const dir = worktree(t, 'feat');
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('Copies:')));
  writeJson(delivers.file(dir), { state: 'landed', branch: 'feat', sha: sh(dir, ['rev-parse', 'HEAD']), url: 'U', remote: 'fork', base: 'main' });
  assert.ok(at(t.home).lines.some((l) => l.startsWith('Copies: 1 of changes that landed is still on disk. `worktree.js remove --landed`')), at(t.home).lines.join('\n'));
  // The owner, 2026-12-24: the line came out for two days and nobody told them, because it waited
  // for a session with nothing under way. It says when it is told, and since when they are there.
  const second = worktree(t, 'fix-b');
  writeJson(delivers.file(dir), { state: 'landed', branch: 'feat', sha: sh(dir, ['rev-parse', 'HEAD']), url: 'U', remote: 'fork', base: 'main', landedAt: '2026-12-22T10:00:00.000Z' });
  writeJson(delivers.file(second), { state: 'landed', branch: 'fix-b', sha: sh(second, ['rev-parse', 'HEAD']), url: 'V', remote: 'fork', base: 'main', landedAt: '2026-12-20T10:00:00.000Z' });
  sh(t.product, ['checkout', '-q', '-b', 'fix-now']);
  assert.strictEqual(build(t.product, 'fix', '--asked', 'the total is wrong', '--expect', 'the total is 10', '--proof', 'unit').code, 0);
  const busy = at(t.home);
  assert.match(busy.lines[0], /^Change: "fix-now"/);
  const copiesLine = busy.lines.find((l) => l.startsWith('Copies:'));
  assert.match(copiesLine, /^Copies: 2 of changes that landed are still on disk, the oldest since 2026-12-20\. `worktree\.js remove --landed` removes .* Tell the owner in one line at the end of your first answer of this session, whatever it is for: how many, since when and the command that removes them\. Remove them only when they say so: what git ignores in a copy goes with it\.$/);
  assert.ok(hook.notice(t.home).includes(copiesLine), 'a session that opens on a change under way is told too');
  sh(t.product, ['worktree', 'remove', '--force', second]);
  sh(t.product, ['worktree', 'remove', '--force', dir]);
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('Copies:')));
});

// DNexus, 2026-12-24: a fix nobody was making any more was named as the change under way when
// each session opened, for a day, because its branch and its record were still there.
test('a change the owner said to drop is under way no more: its copy is counted, and a checkout left on its branch is told to move', () => {
  const drop = (root) => build(root, 'drop', '--asked', 'suéltalo');
  const t = setup();
  const dir = worktree(t, 'fix-a');
  assert.strictEqual(build(dir, 'fix', '--asked', 'the total is wrong', '--expect', 'the total is 10', '--proof', 'unit').code, 0);
  assert.match(at(t.home).lines[0], /^Change: "fix-a" in /);
  assert.match(hook.notice(t.home), /Change: "fix-a"/);
  assert.strictEqual(drop(dir).code, 0);
  const r = at(t.home);
  assert.ok(!r.lines.some((l) => /^Change: "fix-a"|^Also: "fix-a"/.test(l)), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.startsWith('Copies: 1 of a change the owner said to drop is still on disk: ' + dir + '. `worktree.js remove --repo <that folder>` removes it')), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /^Copies: .*Tell the owner in one line at the end of your first answer of this session/.test(l)));
  assert.doesNotMatch(hook.notice(t.home), /"fix-a"/, 'a session opens with no change of that name');

  // In the main checkout: the branch is still checked out after the drop.
  const m = setup();
  fs.rmSync(m.spec);
  sh(m.product, ['checkout', '-q', '-b', 'fix-old']);
  assert.strictEqual(build(m.product, 'fix', '--asked', 'the total is wrong', '--expect', 'the total is 10', '--proof', 'unit').code, 0);
  fs.writeFileSync(path.join(m.product, 'one.js'), 'one();\n');
  sh(m.product, ['add', '-A']);
  sh(m.product, ['commit', '-q', '-m', 'fix: one']);
  assert.strictEqual(drop(m.product).code, 0);
  const left = at(m.home);
  assert.match(nextLine(left), /^Next: NONE - no change is under way/);
  assert.strictEqual(hook.notice(m.home), null, 'a session opens with nothing to say');
  assert.ok(left.lines.some((l) => /^Note: "fix-old" is the branch of a change that was dropped on \d{4}-\d\d-\d\d at the owner's request, and this checkout is still on it\. Switch it to the branch new work starts from/.test(l)), left.lines.join('\n'));
  assert.ok(!left.lines.some((l) => /no record of this copy says what built them/.test(l)), 'its commits have a record');
  // An approved spec is not offered to be built on top of what was dropped.
  fs.writeFileSync(m.spec, TEXT);
  approve(m.spec);
  assert.match(nextLine(at(m.home)), /^Next: nothing until this checkout is off that branch - "fix-old" is the branch of a change that was dropped/);
  sh(m.product, ['checkout', '-q', 'main']);
  assert.match(nextLine(at(m.home)), /^Next: build-from-spec/);
  assert.ok(!at(m.home).lines.some((l) => /was dropped/.test(l)));
});

test('a change under way here comes first, and the one in a worktree is one more line', () => {
  const t = setup();
  const second = path.join(t.home, 'docs', 'specs', '02-labels.md');
  fs.writeFileSync(second, TEXT);
  const dir = worktree(t, 'labels');
  built({ product: dir, spec: second }, { branch: false });
  built(t);
  const r = at(t.home);
  assert.match(r.lines[0], /^Change: "feat" in /);
  assert.match(nextLine(r), /^Next: code-review/);
  assert.ok(r.lines.some((l) => l.startsWith('Also: "labels" in the worktree ' + dir + ' - code-review')), r.lines.join('\n'));
});

// Briefly, 2026-12-20: the plan was signed again with P5 and P6 before a P4 already built, and
// 7 of 13 sessions were told to switch to the branch of P4.
test('a build left on another branch waits when the signed plan puts a planned phase before it', () => {
  const t = setup();
  withPhase(t, 'P2');
  planned(t, true, ['planned', 'planned', 'planned']);
  built(t);
  sh(t.product, ['checkout', '-q', 'main']);
  let r = at(t.home);
  assert.match(nextLine(r), /^Next: write-spec - P1 "Export the sales of a day" is the next phase/);
  assert.ok(r.lines.includes('Also: "feat" holds a closed build of P2 (' + t.spec + ') that waits: the plan puts P1 before it.'), r.lines.join('\n'));
  assert.ok(!r.lines.some((l) => /approved and nothing was built/.test(l)), 'its spec is not offered as never built');
  // A plan nobody signed orders nothing.
  planned(t, false, ['planned', 'planned', 'planned']);
  assert.match(nextLine(at(t.home)), /^Next: build-from-spec - switch to "feat"/);
  // Once what the plan puts first is done, the build left behind is what comes next.
  planned(t, true, ['verified', 'planned', 'planned']);
  r = at(t.home);
  assert.match(nextLine(r), /^Next: build-from-spec - switch to "feat"/);
  assert.ok(!r.lines.some((l) => l.startsWith('Also: "feat"')));
});

test('the phase of a build left behind is read from its branch when the spec is not in this checkout', () => {
  const root = repo('bstack-next-one-', { name: 'app', scripts: { 'check:full': 'x' } });
  const t = { product: root, home: root, spec: path.join(root, 'docs', 'specs', '01-export.md') };
  fs.mkdirSync(path.dirname(t.spec), { recursive: true });
  planned(t, true, ['planned', 'planned', 'planned']);
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'docs: plan']);
  fs.writeFileSync(t.spec, TEXT);
  withPhase(t, 'P3');
  built(t, { first: () => { sh(root, ['add', '-A']); sh(root, ['commit', '-q', '-m', 'docs: spec']); } });
  sh(root, ['checkout', '-q', 'main']);
  assert.strictEqual(fs.existsSync(t.spec), false);
  const r = at(root);
  assert.match(nextLine(r), /^Next: write-spec - P1/);
  assert.ok(r.lines.some((l) => /^Also: "feat" holds a closed build of P3 .* that waits: the plan puts P1, P2 before it\.$/.test(l)), r.lines.join('\n'));
});

test('between a build left here and a change in a worktree, the plan says which comes first', () => {
  const t = setup();
  withPhase(t, 'P2');
  planned(t, true, ['verified', 'planned', 'planned']);
  const third = path.join(t.home, 'docs', 'specs', '03-undo.md');
  fs.writeFileSync(third, TEXT.replace('Spec: draft', 'Spec: draft\nPhase: P3'));
  const dir = worktree(t, 'undo');
  built({ product: dir, spec: third }, { branch: false });
  built(t);
  sh(t.product, ['checkout', '-q', 'main']);
  let r = at(t.home);
  assert.match(nextLine(r), /^Next: build-from-spec - switch to "feat"/);
  assert.ok(r.lines.some((l) => l.startsWith('Also: "undo" in the worktree ' + dir)), r.lines.join('\n'));
  // The plan signed again with P3 before P2: the worktree is the change, the build here waits.
  fs.writeFileSync(path.join(t.home, 'docs', 'plan-prices.md'), PLAN(true, ['verified', 'planned', 'planned']).replace(/(\| P2 .*\n)(\| P3 .*\n)/, '$2$1'));
  r = at(t.home);
  assert.match(r.lines[0], /^Change: "undo" in /);
  assert.match(nextLine(r), /^Next: code-review/);
  assert.ok(r.lines.includes('Also: "feat" holds a closed build of P2 (' + t.spec + ') that waits: the plan puts P3 before it.'), r.lines.join('\n'));
});

test('the notes nobody answered are said whatever the step, and stop being said when answered', () => {
  const notes = require('../scripts/notes.js');
  const t = setup();
  notes.keep(t.product, [{ class: 'design', text: 'the domain breaks' }], '/w1', '2026-12-19T10:20:00.000Z');
  assert.ok(at(t.home).lines.some((l) => /^Notes: 1 of the walks without an answer \(N1\)/.test(l)), at(t.home).lines.join('\n'));
  notes.notes(notes.parseArgs(['answer', 'N1', '--stays', 'fine', '--repo', t.product]));
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('Notes:')));
});

// What a change found that the recipes lack (lib/learned.js) waits in a file of its own until the
// change lands. With its branch gone and the file still there, nobody passed it to the recipes.
test('what a change found that the recipes lack is said once its branch is gone, in the folder that is never a copy', () => {
  const t = setup();
  sh(t.product, ['checkout', '-q', '-b', 'feat/export']);
  const dir = path.join(t.home, 'docs', 'learned');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'feat-export.md'), '## build-shop\n\n- the export is read with `node:fs`\n');
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('Learned:')), 'its change is under way: the starts of its steps name it');
  sh(t.product, ['checkout', '-q', 'main']);
  sh(t.product, ['branch', '-q', '-D', 'feat/export']);
  const said = at(t.home).lines.filter((l) => l.startsWith('Learned:'));
  assert.strictEqual(said.length, 1);
  assert.match(said[0], /^Learned: docs\/learned\/feat-export\.md - what a change whose branch no longer exists found that the recipes lack or have wrong\. Pass it to the recipes in .*What only describes the code of this change stays out.*delete the file, and commit the recipes and the deletion together\.$/);
  fs.rmSync(path.join(dir, 'feat-export.md'));
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('Learned:')));
});

// The note a session left when it stopped (pause.js): the next one is told where it is, right
// after the step, and of the ones nobody will pick up.
test('the note of a pause is said after the step with its date, and one whose branch is gone is said apart', () => {
  const t = setup();
  sh(t.product, ['checkout', '-q', '-b', 'feat/export']);
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('Handoff:')));
  const dir = path.join(t.home, 'docs', 'handoff');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'feat-export.md'), 'Next session: write-spec, on fable\n');
  let r = at(t.home);
  const i = r.lines.findIndex((l) => l.startsWith('Handoff:'));
  assert.match(r.lines[i], /^Handoff: docs\/handoff\/feat-export\.md \(\d{4}-\d\d-\d\d, not committed\) - the session before left it for "feat\/export"\. Read it before the step/);
  assert.match(r.lines[i - 1], /^Model: /, 'right after the step and its model');
  sh(t.home, ['add', '-A']);
  sh(t.home, ['commit', '-q', '-m', 'docs: handoff of feat/export']);
  assert.match(at(t.home).lines[i], /^Handoff: docs\/handoff\/feat-export\.md \(\d{4}-\d\d-\d\d\) - /);
  assert.match(hook.notice(t.home), /\nHandoff: docs\/handoff\/feat-export\.md/, 'within the lines a session is shown when it opens');
  // The branch is gone: its note is nobody's.
  sh(t.product, ['checkout', '-q', 'main']);
  sh(t.product, ['branch', '-q', '-D', 'feat/export']);
  r = at(t.home);
  assert.deepStrictEqual(r.lines.filter((l) => l.startsWith('Handoff:')), ['Handoff: docs/handoff/feat-export.md - the note of a branch that no longer exists. Read what still waits for the owner and tell them, then delete the file in a commit: git keeps it.']);
  // The project names another folder: the note is looked for there.
  writeJson(path.join(t.home, '.claude', 'bstack.json'), { product: t.product, specs: 'docs/specs', handoff: 'notes' });
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('Handoff:')));
  fs.mkdirSync(path.join(t.home, 'notes'));
  fs.writeFileSync(path.join(t.home, 'notes', 'main.md'), 'Next session: write-spec\n');
  assert.ok(at(t.home).lines.some((l) => l.startsWith('Handoff: notes/main.md (')));
});

// Importaciones, 2027-01-01: a session closed with "go on with N218" and, under it, "Next session:
// nothing is under way". The note names that work, and the session that goes on is told.
test('with nothing under way, the work the note says the owner agreed to is said as what comes next', () => {
  const t = setup();
  fs.rmSync(t.spec);
  const dir = path.join(t.home, 'docs', 'handoff');
  fs.mkdirSync(dir, { recursive: true });
  const note = path.join(dir, 'main.md');
  const handoff = () => at(t.home).lines.filter((l) => l.startsWith('Handoff:'));
  fs.writeFileSync(note, 'Next session: nothing is under way\n');
  assert.ok(at(t.home).lines.some((l) => l.startsWith('Next: NONE')));
  assert.match(handoff()[0], /Read it before the step: .*what waits for their answer \(ask it first\), .*what to know before touching\.$/, 'a note that names nothing');
  fs.writeFileSync(note, 'Next session: fix - N218, the notice of the largest size\n');
  assert.match(handoff()[0], /what to know before touching\. Its first line names work the owner agreed to before that session stopped, which no record holds: "fix - N218, the notice of the largest size"\. That is what comes next, unless the owner asks for something else\.$/);
  // A step that is no skill is not said: the note is read all the same.
  fs.writeFileSync(note, 'Next session: N218 - the notice of the largest size\n');
  assert.match(handoff()[0], /what to know before touching\.$/);
  // The product went on after the note: what it names may be done.
  fs.writeFileSync(note, 'Next session: fix - N218, the notice of the largest size\n');
  sh(t.home, ['add', '-A']);
  sh(t.home, ['commit', '-q', '-m', 'docs: handoff of main']);
  fs.writeFileSync(path.join(t.product, 'later.js'), '1\n');
  sh(t.product, ['add', '-A']);
  const later = new Date(Date.now() + 3600 * 1000).toISOString();
  const c = spawnSync(GIT, ['commit', '-q', '-m', 'fix: later'], { cwd: t.product, encoding: 'utf8', env: Object.assign({}, process.env, { GIT_COMMITTER_DATE: later }) });
  assert.strictEqual(c.status, 0, c.stderr);
  assert.match(handoff()[0], /unless the owner asks for something else; "main" got commits after the note was written, so see first that it was not done since\.$/);
  // With a change under way the records name the step, and the first line of the note is not said.
  sh(t.product, ['checkout', '-q', '-b', 'fix-total']);
  assert.strictEqual(builds.build(builds.parseArgs(['--repo', t.product, 'fix', '--asked', 'the total is wrong', '--expect', 'the total is 10', '--proof', 'unit']), () => ({ status: 1, output: '' })).code, 0);
  fs.writeFileSync(path.join(dir, 'fix-total.md'), 'Next session: fix - N218, the notice of the largest size\n');
  assert.match(handoff()[0], /what to know before touching\.$/);
});

// DNexus, 2026-12-24: the first run a merge started was read by hand, from another session.
test('the full check that landed changes owe is said in every session until it is paid', () => {
  const owed = require('../scripts/lib/owed.js');
  const t = setup();
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('Full check:')));
  const commit = sh(t.product, ['rev-parse', 'HEAD']);
  owed.add(t.product, { commit, base: 'main', remote: 'fork', repo: 'acme/shop', url: 'U', branch: 'feat-export', on: 'change', at: '2026-12-24T19:00:00.000Z' });
  const line = at(t.home).lines.find((l) => l.startsWith('Full check:'));
  assert.match(line, /^Full check: owed for 1 change that landed without it, since 2026-12-24: "feat-export" \([0-9a-f]{8}, on the check of the change\)\. `pr\.js full-check --repo .*` reads whether it ran green since\. Run it now, and tell the owner what it says in one line at the end of your first answer of this session, whatever it is for\. Do not run the full check itself to pay it unless they ask\.$/);
  assert.deepStrictEqual(owed.paidBy(t.product, 'HEAD').map((d) => d.branch), ['feat-export']);
  assert.ok(!at(t.home).lines.some((l) => l.startsWith('Full check:')));
});

// A demo of the whole route, 2026-12-30: with every criterion proven by a test, the change was
// sent to `prove-it-works`, which had nothing to walk.
test('a change of which no criterion is seen in the application goes from its review to its delivery', () => {
  const t = setup();
  fs.writeFileSync(t.spec, TEXT.replace('| walk |', '| unit |'));
  approve(t.spec);
  sh(t.product, ['checkout', '-q', '-b', 'feat']);
  assert.strictEqual(build(t.product, 'start', '--spec', t.spec).code, 0);
  build(t.product, 'red', '--criterion', 'C2', '--', 'node app.js');
  fs.writeFileSync(path.join(t.product, 'app.js'), 'process.exit(0);\n');
  build(t.product, 'green', '--criterion', 'C2');
  build(t.product, 'covered', '--criterion', 'C1', '--by', 'C2', '--', 'node app.js');
  build(t.product, 'covered', '--criterion', 'C3', '--by', 'C2', '--', 'node app.js');
  sh(t.product, ['commit', '-q', '-am', 'feat: export']);
  greenCheck(t.product);
  assert.strictEqual(build(t.product, 'close').code, 0);
  closedReview(t.product);
  const r = at(t.home);
  assert.ok(r.lines.some((l) => /proof\s+NOT NEEDED - no criterion of this spec is seen in the application/.test(l)), r.lines.join('\n'));
  assert.match(nextLine(r), /^Next: open-pr - built and reviewed on this code, with nothing to walk/);
});

// A demo of the whole route, 2026-12-30: see the test of `config.specs`.
test('a project whose file names no folder of specs is still told of the approved spec in docs/specs', () => {
  const t = setup({ specs: undefined });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(t.home, '.claude', 'bstack.json'), 'utf8')).specs, undefined);
  approve(t.spec);
  assert.match(nextLine(at(t.home)), /^Next: build-from-spec - .*01-export\.md is approved and nothing was built/);
});

// The lines of the script are read in every session, by the hook, with the skill closed: what to
// do with a line and what to tell the owner is in the line. The skill explained nine of them
// again, 45 of its 210 lines, each time it opened (docs/research 68, H1).
test('the whats-next skill does not say again what a line of the script says of itself', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'whats-next', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  for (const name of ['Version', 'Handoff', 'Learned', 'Worktree', 'Copies', 'Full check', 'First']) assert.ok(!skill.includes('A line starting with `' + name + ':`') && !skill.includes('A line starting with\n`' + name + ':`'), name);
  for (const name of ['Project', 'Setup', 'Kept', 'PR', 'Branch', 'Stacked', 'Spec']) assert.ok(!skill.includes('`' + name + ':`'), name);
  assert.match(skill, /Every other line says what it is about, what to do with it, and what to tell the owner and when:\ndo that\./);
});
