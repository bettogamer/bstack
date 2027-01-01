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
const delivers = require('../scripts/pr.js');
const nexts = require('../scripts/next.js');

const SPEC = path.join(__dirname, '..', 'scripts', 'spec.js');
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
const ASKED = 'the 90 MB sheet uploads and nothing happens';
const OWN = ['## What changes', '', '```diff', '+ if (file.size > MAX) warn()', '```', '', '## Door', '', 'Door: two-way', 'Blast radius: the upload screen', ''].join('\n');

// A web repository with a remote that is GitHub by name only, on a branch `fix-upload` off main.
function setup() {
  const bare = tmp('bstack-fix-remote-');
  sh(bare, ['init', '-q', '--bare', '-b', 'main']);
  const root = tmp('bstack-fix-');
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  sh(root, ['config', 'url.' + bare + '.insteadOf', 'https://github.com/acme/shop.git']);
  sh(root, ['remote', 'add', 'fork', 'https://github.com/acme/shop.git']);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', scripts: { check: 'x', 'check:full': 'y' } }));
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(1);\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  sh(root, ['push', '-q', 'fork', 'main']);
  sh(root, ['checkout', '-q', '-b', 'fix-upload']);
  return root;
}
const go = (root, ...args) => builds.build(builds.parseArgs(['--repo', root].concat(args)), (command, cwd) => {
  const r = spawnSync(command, { cwd, encoding: 'utf8', shell: true });
  return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
});
const last = (r) => r.lines[r.lines.length - 1];
const open = (root, ...more) => go(root, 'fix', '--asked', ASKED, '--expect', 'A sheet over the limit is refused at once with its size', '--proof', 'e2e', ...more);
const stamp = (root, script) => checks.writeStamp(root, { script, tree: checks.headTree(root), at: '2026-12-19T10:00:00.000Z' });
// Red, the fix, green and a commit.
function fixed(root) {
  assert.strictEqual(go(root, 'red', '--criterion', 'F1', '--', 'node app.js').code, 0);
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(0);\n');
  assert.strictEqual(go(root, 'green', '--criterion', 'F1').code, 0);
  sh(root, ['commit', '-q', '-am', 'fix: refuse a sheet over the limit']);
}
const oneReader = (root) => writeJson(reviews.stampFile(root), { state: 'answered', branch: 'fix-upload', base: 'main', mergeBase: sh(root, ['merge-base', 'main', 'HEAD']), tree: checks.headTree(root), at: '2026-12-19T10:10:00.000Z', axes: ['bugs'], total: 0, open: 0 });

test('a fix opens from the owner\'s words and up to three criteria written before the code, with no approval', () => {
  const root = setup();
  assert.match(last(go(root, 'fix', '--expect', 'x', '--proof', 'unit')), /NOT OPENED.*--asked/);
  assert.match(last(go(root, 'fix', '--asked', ASKED)), /NOT OPENED.*--expect/);
  assert.match(last(go(root, 'fix', '--asked', ASKED, '--expect', 'x')), /NOT OPENED.*how it is proven/);
  assert.match(last(go(root, 'fix', '--asked', ASKED, '--expect', 'a', '--proof', 'unit', '--expect', 'b', '--proof', 'unit', '--expect', 'c', '--proof', 'unit', '--expect', 'd', '--proof', 'unit')), /NOT OPENED.*up to 3.*write-spec/);
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(0);\n');
  assert.match(last(open(root)), /NOT OPENED.*opened before its code/);
  sh(root, ['checkout', '-q', '--', 'app.js']);
  sh(root, ['checkout', '-q', 'main']);
  assert.match(last(open(root)), /NOT OPENED.*branch of its own/);
  sh(root, ['checkout', '-q', 'fix-upload']);

  const r = open(root);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /F1 {2}\[e2e\] {2}no test seen failing/);
  assert.match(r.lines.join('\n'), /up to 60 lines/);
  assert.strictEqual(builds.fixOn(root).asked, ASKED);
  // A change that landed days ago is named when the fix opens; an old one is not.
  assert.ok(!r.lines.some((l) => l.startsWith('Landed in the last')));
  const project = tmp('bstack-fix-landed-');
  writeJson(path.join(project, '.claude', 'bstack.json'), { specs: 'specs' });
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  fs.mkdirSync(path.join(project, 'specs'));
  fs.writeFileSync(path.join(project, 'specs', 'a.md'), '# A\n\nSpec: draft\nLanded: ' + day(2) + ' · https://github.com/acme/shop/pull/7\n');
  fs.writeFileSync(path.join(project, 'specs', 'b.md'), '# B\n\nSpec: draft\nLanded: ' + day(30) + ' · https://github.com/acme/shop/pull/3\n');
  fs.writeFileSync(path.join(project, 'specs', 'c.md'), '# C\n\nSpec: draft\n');
  const again = open(root, '--project', project).lines.find((l) => l.startsWith('Landed in the last 7 days'));
  assert.match(again, /pull\/7 \(\d{4}-\d\d-\d\d\)\. If what is broken came with one of them.*revert first/);
  assert.ok(!/pull\/3/.test(again));
  // The criteria file is one the review and the walk can read, and nobody approved it.
  assert.match(fs.readFileSync(builds.read(root).specFile, 'utf8'), /Asked: the 90 MB sheet[\s\S]*<!-- bstack:criteria -->[\s\S]*\| F1 \|/);
});

test('the reproduction has to fail, and the fix closes on the quick check', () => {
  const root = setup();
  open(root);
  fs.writeFileSync(path.join(root, 'ok.js'), 'process.exit(0);\n');
  assert.match(last(go(root, 'red', '--criterion', 'F1', '--', 'node ok.js')), /RED NOT RECORDED.*does not reproduce what the owner reported/);
  fs.unlinkSync(path.join(root, 'ok.js'));
  fixed(root);
  assert.match(go(root, 'close').lines.join('\n'), /NOT CLOSED/);
  stamp(root, checks.QUICK);
  const r = go(root, 'close');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /Build: CLOSED - the fix: 1 reproduction\(s\).*2 lines of product code/);
  assert.match(last(r), /--axes bugs.*no walk/);
  assert.strictEqual(go(root, '--status').code, 0);
});

test('a change built from a spec does not close on the quick check', () => {
  const root = setup();
  const spec = path.join(tmp('bstack-fix-spec-'), 'spec.md');
  fs.writeFileSync(spec, ['# Export', '', 'Spec: draft', '', '<!-- bstack:criteria -->', '| ID | Criterion | Proven by |', '|---|---|---|', '| C1 | A file downloads | unit |', '', '<!-- bstack:out -->', '- Nothing.', ''].join('\n'));
  assert.strictEqual(spawnSync(process.execPath, [SPEC, 'approve', '--spec', spec], { encoding: 'utf8' }).status, 0);
  assert.strictEqual(go(root, 'start', '--spec', spec).code, 0);
  go(root, 'red', '--criterion', 'C1', '--', 'node app.js');
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(0);\n');
  go(root, 'green', '--criterion', 'C1');
  sh(root, ['commit', '-q', '-am', 'feat: export']);
  stamp(root, checks.QUICK);
  assert.match(go(root, 'close').lines.join('\n'), /the full check is not green.*"check", not "check:full"/);
  // And what is found in it is a slice of it, not a fix; nor is a fix opened beside it.
  assert.match(last(open(root)), /NOT OPENED.*goes back to it as a slice/);
  sh(root, ['checkout', '-q', '-b', 'fix-other', 'main']);
  assert.match(last(open(root)), /NOT OPENED.*another change is under way.*worktree/);
});

test('a fix that outgrew the route, or touches what the project says a fix never touches, does not close', () => {
  const root = setup();
  const project = tmp('bstack-fix-project-');
  writeJson(path.join(project, '.claude', 'bstack.json'), { fix: { maxLines: 10, never: ['**/migrations/**'] } });
  assert.match(open(root, '--project', project).lines.join('\n'), /up to 10 lines.*away from: \*\*\/migrations\/\*\*/);
  fs.mkdirSync(path.join(root, 'db', 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(root, 'db', 'migrations', '002.sql'), 'alter table x;\n');
  fs.writeFileSync(path.join(root, 'big.js'), 'x();\n'.repeat(12));
  fs.writeFileSync(path.join(root, 'big.test.js'), 'x();\n'.repeat(200));
  sh(root, ['add', '-A']);
  fixed(root);
  stamp(root, checks.QUICK);
  const text = go(root, 'close').lines.join('\n');
  assert.match(text, /changes 15 lines of product code, tests apart, and a fix is up to 10/);
  assert.match(text, /touches db\/migrations\/002\.sql.*write-spec/);
  assert.match(text, /NOT CLOSED/);
});

test('the quick check is a stamp only a fix can use', () => {
  const root = setup();
  const r = checks.check(checks.parseArgs(['--repo', root, '--quick']), () => ({ status: 0, output: '' }));
  assert.strictEqual(r.code, 0);
  assert.match(last(r), /PASS - "check".*quick check/);
  const tree = checks.workingTree(root);
  assert.strictEqual(checks.stampCovers(root, tree).ok, false);
  assert.strictEqual(checks.stampCovers(root, tree, true).ok, true);
});

test('a review can be read on one axis, the record says which, and a fix asks the bug hunter two more questions', () => {
  const root = setup();
  open(root);
  fixed(root);
  const review = (...args) => reviews.review(reviews.parseArgs(['--repo', root].concat(args)));
  assert.match(last(review('start', '--base', 'main', '--axes', 'bugs,looks')), /NOT OPENED.*--axes/);
  const r = review('start', '--base', 'main', '--axes', 'bugs', '--criteria', builds.read(root).specFile);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  const text = r.lines.join('\n');
  assert.match(text, /standards {2}NOT RUN/);
  assert.match(text, /spec {7}NOT RUN/);
  assert.match(text, /F1 {2}A sheet over the limit/);
  assert.match(text, /This change is a fix\. The owner asked: "the 90 MB sheet/);
  assert.match(text, /hides the cause[\s\S]*same fault remain/);
  const run = JSON.parse(fs.readFileSync(reviews.runFile(root), 'utf8'));
  assert.deepStrictEqual(Object.keys(run.reports), ['bugs']);
  writeJson(run.reports.bugs, { read: ['app.js'], ran: [], findings: [], notReviewed: [] });
  assert.match(last(review('record')), /CLOSED - no finding\. Read only on: bugs\./);
  assert.deepStrictEqual(reviews.readStamp(root).axes, ['bugs']);
});

test('a fix is delivered on its quick check and one reader, and the page opens with what the owner asked', () => {
  const root = setup();
  open(root);
  fixed(root);
  stamp(root, checks.QUICK);
  assert.strictEqual(go(root, 'close').code, 0);
  oneReader(root);
  const own = path.join(tmp('bstack-fix-own-'), 'own.md');
  fs.writeFileSync(own, OWN);
  const r = delivers.deliver(delivers.parseArgs(['open', '--repo', root, '--remote', 'fork', '--base', 'main', '--title', 'fix: refuse a big sheet', '--body', own, '--dry-run']), () => ({ status: 1, out: '', err: '' }));
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  const page = r.lines.join('\n');
  assert.match(page, /## For you\n\nYou asked: "the 90 MB sheet uploads and nothing happens"\n\nIt was understood as:\n- F1: A sheet over the limit/);
  assert.match(page, /short route[^\n]*Nobody walked the application/);
  assert.match(page, /- Fix: 1 criteria; 1 with a reproduction seen failing and then passing; 2 lines of product code\./);
  assert.match(page, /- Check: green check recorded/);
  assert.match(page, /- Review \(read only on bugs\)/);
  assert.match(page, /- Proof: none\./);
});

// The line of `open` says where a red full check goes back to: for a fix, to this route and not
// to a slice of a spec it never had.
test('a fix that lands by a local merge is told that a red full check it caused goes back to the fix route', () => {
  const root = setup();
  writeJson(path.join(root, '.claude', 'bstack.json'), { land: 'local-merge' });
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'chore: land by a local merge']);
  open(root);
  fixed(root);
  stamp(root, checks.QUICK);
  assert.strictEqual(go(root, 'close').code, 0);
  oneReader(root);
  const own = path.join(tmp('bstack-fix-own-'), 'own.md');
  fs.writeFileSync(own, OWN);
  const r = delivers.deliver(delivers.parseArgs(['open', '--repo', root, '--base', 'main', '--title', 'fix: refuse a big sheet', '--body', own]), () => { throw new Error('gh was called'); });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[1], /^Full check: not green on this code yet: .*Red for something the change caused \(.*\): it goes back to `fix`, with a test that fails first, and it is delivered again\. Red for something it does not touch/);
});

test('next reads a fix in progress and names the step', () => {
  const root = setup();
  const at = () => nexts.next({ repo: root }).lines;
  const next = () => at().find((l) => l.startsWith('Next:'));
  open(root);
  assert.match(at()[0], /a fix: "the 90 MB sheet/);
  assert.match(next(), /fix \(step 2\)/);
  go(root, 'red', '--criterion', 'F1', '--', 'node app.js');
  assert.match(next(), /fix \(step 3\)/);
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(0);\n');
  go(root, 'green', '--criterion', 'F1');
  sh(root, ['commit', '-q', '-am', 'fix: refuse a sheet over the limit']);
  assert.match(next(), /fix \(step 4\)/);
  stamp(root, checks.QUICK);
  go(root, 'close');
  assert.match(next(), /fix \(step 5\)/);
  oneReader(root);
  assert.ok(at().some((l) => /proof\s+NOT NEEDED/.test(l)));
  assert.match(next(), /fix \(step 7\)/);
});

test('opening a fix names the file of what the technology adds to one', () => {
  const root = setup();
  const r = open(root);
  const line = r.lines.find((l) => l.startsWith('Knowledge: '));
  assert.match(line, /^Knowledge: .*tech[\\/]web[\\/]fix\.md - what a web project adds to a fix\. Read it before the reproduction\.$/);
  assert.ok(fs.existsSync(line.slice('Knowledge: '.length).split(' - ')[0]));
});
