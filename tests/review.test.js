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
const reviews = require('../scripts/review.js');
const gate = require('./lib/gate.js');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'review.js');
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

// A throwaway web repository: `main` with one commit, and a branch `feat` with a committed
// change, an uncommitted one and a file git has not seen yet.
function makeRepo() {
  const root = tmp('bstack-review-');
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', packageManager: 'pnpm@10.0.0', scripts: { 'check:full': 'x' } }));
  // The project is set up for bstack: without this file the rules of a pull request say nothing.
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), '{}\n');
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(root, 'old.ts'), 'export const old = 1;\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  sh(root, ['checkout', '-q', '-b', 'feat']);
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 2;\n');
  sh(root, ['commit', '-q', '-am', 'feat: two']);
  fs.writeFileSync(path.join(root, 'app.test.ts'), 'test("a", () => {});\n');
  fs.writeFileSync(path.join(root, 'new.ts'), 'export const b = 1;\n');
  sh(root, ['add', 'app.test.ts']);
  return root;
}
function criteriaFile() {
  const file = path.join(tmp('bstack-criteria-'), 'spec.md');
  fs.writeFileSync(file, '# Export\n\n<!-- bstack:criteria -->\n- C1: the button downloads a file\n- C2: a seller does not see the button\n');
  return file;
}
const go = (root, extra) => reviews.review(Object.assign({ command: null, repo: root, base: null, criteria: null, status: false, now: null }, extra));
const last = (result) => result.lines[result.lines.length - 1];
const run = (root) => JSON.parse(fs.readFileSync(reviews.runFile(root), 'utf8'));
const edit = (file, change) => { const v = JSON.parse(fs.readFileSync(file, 'utf8')); change(v); fs.writeFileSync(file, JSON.stringify(v)); };

// Fills the three reports as reviewers that found nothing would, then applies `change`.
function fill(root, change) {
  const r = run(root);
  const reports = {};
  for (const axis of Object.keys(r.reports)) reports[axis] = JSON.parse(fs.readFileSync(r.reports[axis], 'utf8'));
  reports.standards.read.push('CONTRIBUTING.md');
  reports.bugs.read.push('app.ts');
  reports.bugs.ran.push({ command: 'pnpm test app', outcome: '3 passed' });
  if (reports.spec) for (const c of reports.spec.criteria) { c.state = 'implemented'; c.code = 'app.ts:1'; c.test = 'app.test.ts:1'; }
  if (change) change(reports);
  for (const axis of Object.keys(r.reports)) fs.writeFileSync(r.reports[axis], JSON.stringify(reports[axis]));
}
const answerAll = (root, answer) => edit(run(root).findings, (list) => { for (const f of list) { f.answer = answer; f.note = 'looked into it'; } });

test('a review does not open without a base, on a base that is not a commit, or when nothing changed', () => {
  const root = makeRepo();
  assert.match(last(go(root, { command: 'start' })), /^Review: NOT OPENED - `start` needs --base/);
  assert.match(last(go(root, { command: 'start', base: 'nope' })), /"nope" is not a commit/);
  assert.match(last(go(root, { command: 'start', base: 'main', criteria: path.join(root, 'none.md') })), /cannot be read/);
  assert.match(last(go(root, { command: 'record' })), /^Review: NOT RECORDED - no review is open/);
  const clean = makeRepo();
  sh(clean, ['checkout', '-q', '--', '.']);
  sh(clean, ['reset', '-q', '--hard']);
  fs.unlinkSync(path.join(clean, 'new.ts'));
  assert.match(last(go(clean, { command: 'start', base: 'HEAD' })), /nothing changed since "HEAD"/);
});

test('start pins the change, uncommitted and new files included, and leaves one report per axis', () => {
  const root = makeRepo();
  const opened = go(root, { command: 'start', base: 'main', criteria: criteriaFile() });
  assert.strictEqual(opened.code, 0);
  // Every reader is told where this change keeps what it found that the recipe lacks.
  assert.ok(opened.lines.some((l) => l.startsWith('Learned: ' + path.join(root, 'docs', 'learned', 'feat.md') + ' (not written yet) - ') && l.includes('(`## review-<app>`)')), opened.lines.join('\n'));
  const r = run(root);
  assert.deepStrictEqual(r.files, ['app.test.ts', 'app.ts', 'new.ts']);
  assert.strictEqual(r.branch, 'feat');
  assert.match(fs.readFileSync(path.join(r.folder, 'diff.patch'), 'utf8'), /\+export const a = 2;/);
  assert.match(fs.readFileSync(path.join(r.folder, 'files.txt'), 'utf8'), /new\.ts {2}\(new, not yet in git/);
  assert.match(fs.readFileSync(path.join(r.folder, 'commits.txt'), 'utf8'), /feat: two/);
  assert.deepStrictEqual(Object.keys(r.reports).sort(), ['bugs', 'spec', 'standards']);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(r.reports.spec, 'utf8')).criteria.map((c) => c.id), ['C1', 'C2']);
  assert.match(opened.lines.join('\n'), /C1 {2}the button downloads a file/);
  assert.ok(r.folder.startsWith(path.join(root, '.bstack', 'review')), 'agents cannot write inside the git directory');
  assert.doesNotMatch(sh(root, ['status', '--porcelain']), /bstack/, 'git ignores the work folder in this clone');
  assert.deepStrictEqual(run(root).files, ['app.test.ts', 'app.ts', 'new.ts']);
  go(root, { command: 'start', base: 'main' });
  assert.deepStrictEqual(run(root).files, ['app.test.ts', 'app.ts', 'new.ts'], 'a second start does not review the first one');
});

test('without criteria the spec axis does not run, and every line of the record says so', () => {
  const root = makeRepo();
  const opened = go(root, { command: 'start', base: 'main' });
  assert.match(opened.lines.join('\n'), /spec {7}NOT RUN: no --criteria was given/);
  assert.strictEqual(run(root).reports.spec, undefined);
  fill(root);
  const done = go(root, { command: 'record' });
  assert.match(done.lines.join('\n'), /## spec\n {2}NOT RUN/);
  assert.match(last(done), /^Review: CLOSED - the three reports hold no finding\. The spec axis did not run\./);
  assert.strictEqual(reviews.readStamp(root).spec, 'none');
});

test('reports with no finding close the review at once', () => {
  const root = makeRepo();
  go(root, { command: 'start', base: 'main', criteria: criteriaFile() });
  fill(root);
  const done = go(root, { command: 'record' });
  assert.strictEqual(done.code, 0);
  assert.match(last(done), /^Review: CLOSED - the three reports hold no finding\.$/);
  assert.strictEqual(reviews.stampCovers(root).ok, true);
  assert.strictEqual(fs.existsSync(path.join(root, '.bstack')), false, 'a closed review leaves the working tree');
  assert.ok(fs.existsSync(path.join(reviews.readStamp(root).folder, 'standards.json')), 'and is kept in the git directory');
  // `close` run after it, as the steps are written, has nothing to do and says so.
  assert.match(last(go(root, { command: 'close' })), /^Review: CLOSED already/);
});

test('a finding that cannot be checked is refused, with the hole named', () => {
  const root = makeRepo();
  go(root, { command: 'start', base: 'main', criteria: criteriaFile() });
  fill(root, (r) => {
    r.standards.read = [];
    r.bugs.read = [];
    r.standards.findings.push({ file: 'old.ts', line: 1, kind: 'violation', rule: 'x', text: 'y' });
    r.standards.findings.push({ file: 'app.ts', line: 1, kind: 'opinion', rule: '', text: 'y' });
    r.spec.criteria[0].state = 'partial';
    r.spec.criteria[1].state = 'implemented';
    r.spec.criteria[1].code = 'gone.ts:3';
    r.spec.criteria[1].test = 'somewhere';
    r.spec.unasked.push({ file: 'app.ts', text: 'x' });
    r.bugs.findings.push({ file: 'new.ts', line: 1, severity: 'high', proof: 'run', text: 'crashes on empty' });
    r.bugs.findings.push({ file: 'new.ts', line: 1, severity: 'huge', text: 'x' });
  });
  const out = go(root, { command: 'record' });
  const text = out.lines.join('\n');
  assert.strictEqual(out.code, 1);
  assert.match(text, /standards: "read" is empty/);
  assert.match(text, /standards finding 1 names no file of files\.txt \(old\.ts\)/);
  assert.match(text, /standards finding 2 has no kind/);
  assert.match(text, /standards finding 2 cites no rule/);
  assert.match(text, /spec: C1 is partial without a note/);
  assert.match(text, /spec: C2 is implemented but "code" is not file:line of a file of this repository \(gone\.ts:3\)/);
  assert.match(text, /spec: C2 names a test that is not file:line/);
  assert.match(text, /spec unasked 1 has no line number/);
  assert.match(text, /bugs: "read" is empty/);
  assert.match(text, /bugs finding 1 says it was run but names no command/);
  assert.match(text, /bugs finding 2 has no severity/);
  assert.match(text, /bugs finding 2 does not say how it is known/);
  assert.match(last(out), /^Review: NOT RECORDED - 12 hole\(s\)/);
  assert.strictEqual(reviews.readStamp(root), null);
  edit(run(root).reports.spec, (sp) => { sp.criteria.pop(); });
  assert.match(go(root, { command: 'record' }).lines.join('\n'), /spec: C2 is missing from the report/);
});

test('findings get an ID per axis, a criterion without a test is a finding, and the axes stay apart', () => {
  const root = makeRepo();
  go(root, { command: 'start', base: 'main', criteria: criteriaFile() });
  fill(root, (r) => {
    r.standards.findings.push({ file: 'app.ts', line: 1, kind: 'violation', rule: 'CONTRIBUTING.md: money is never a number', text: 'price typed as number', fix: 'use Money' });
    r.spec.criteria[0].test = '';
    r.spec.criteria[1].state = 'missing';
    r.spec.criteria[1].code = '';
    r.spec.criteria[1].test = '';
    r.spec.criteria[1].note = 'nothing hides the button from a seller';
    r.spec.unasked.push({ file: 'new.ts', line: 1, text: 'an export to PDF nobody asked for' });
    r.bugs.findings.push({ file: 'app.ts', line: 1, severity: 'high', proof: 'run', command: 'pnpm test app -t empty', text: 'an empty list throws' });
    r.bugs.findings.push({ file: 'new.ts', line: 1, severity: 'low', proof: 'read', text: 'the date is read in local time' });
  });
  const out = go(root, { command: 'record' });
  assert.strictEqual(out.code, 0);
  const text = out.lines.join('\n');
  assert.match(text, /## standards \(1\)\n {2}S1 {2}\[violation\] {2}app\.ts:1 {2}price typed as number {2}<- CONTRIBUTING\.md: money is never a number/);
  assert.match(text, /## spec \(3\)\n {2}P1 {2}\[untested\] {2}app\.ts:1 {2}no test proves this criterion {2}<- C1: the button downloads a file\n {2}P2 {2}\[missing\] {2}\(nowhere\) {2}nothing hides the button/);
  assert.match(text, /P3 {2}\[unasked\] {2}new\.ts:1/);
  assert.match(text, /## bugs \(2\)\n {2}B1 {2}\[high, proven by a run\] {2}app\.ts:1 {2}an empty list throws {2}<- pnpm test app -t empty\n {2}B2 {2}\[low, read, not run\]/);
  assert.match(last(out), /^Give each one an "answer"/);
  assert.match(out.lines[out.lines.length - 2], /^Review: OPEN - 6 finding\(s\) to answer in /);
  assert.strictEqual(reviews.stampCovers(root).ok, false);
  assert.match(reviews.stampCovers(root).why, /6 finding\(s\) without an answer/);
});

test('the review closes only when every finding has an answer and a note, and none was removed', () => {
  const root = makeRepo();
  go(root, { command: 'start', base: 'main' });
  fill(root, (r) => {
    r.bugs.findings.push({ file: 'app.ts', line: 1, severity: 'high', proof: 'read', text: 'one' });
    r.bugs.findings.push({ file: 'app.ts', line: 1, severity: 'low', proof: 'read', text: 'two' });
  });
  assert.match(last(go(root, { command: 'close' })), /^Review: NOT CLOSED - no recorded review is open/);
  go(root, { command: 'record' });
  edit(run(root).findings, (list) => { list[0].answer = 'fixed'; list[0].note = 'guard added, app.test.ts:9 fails without it'; list[1].answer = 'declined'; });
  const half = go(root, { command: 'close' });
  assert.strictEqual(half.code, 1);
  assert.match(half.lines.join('\n'), /B2 is "declined" without a note/);
  assert.match(last(half), /^Review: OPEN - 1 of 2 finding\(s\) without an answer/);
  edit(run(root).findings, (list) => { list.pop(); });
  assert.match(last(go(root, { command: 'close' })), /A finding is answered, never removed/);
  go(root, { command: 'record' });
  edit(run(root).findings, (list) => { list[0].answer = 'fixed'; list[0].note = 'guard added'; list[1].answer = 'owner'; list[1].note = 'local time or UTC? I recommend UTC'; });
  const done = go(root, { command: 'close' });
  assert.strictEqual(done.code, 0);
  assert.match(done.lines.join('\n'), /B2 {2}\[low, read, not run\].*\n {6}owner: local time or UTC\?/);
  assert.match(last(done), /^Review: CLOSED - 2 finding\(s\): 1 fixed, 0 declined, 1 for the owner\. The spec axis did not run\. What was fixed has not been reviewed again/);
  assert.deepStrictEqual([reviews.readStamp(root).fixed, reviews.readStamp(root).owner], [1, 1]);
  assert.strictEqual(fs.existsSync(path.join(root, '.bstack')), false);
  assert.ok(fs.existsSync(path.join(reviews.readStamp(root).folder, 'findings.json')));
});

test('a closed review still covers the branch after the fixes, and not another branch or later work from a new base', () => {
  const root = makeRepo();
  go(root, { command: 'start', base: 'main' });
  fill(root);
  go(root, { command: 'record' });
  assert.strictEqual(reviews.stampCovers(root).ok, true);
  fs.writeFileSync(path.join(root, 'new.ts'), 'export const b = 2;\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'fix: after the review']);
  assert.strictEqual(reviews.stampCovers(root).ok, true);
  assert.match(go(root, { status: true }).lines.join('\n'), /^Review: CLOSED - .*\nThe code changed after the review/);
  sh(root, ['checkout', '-q', '-b', 'other']);
  assert.match(reviews.stampCovers(root).why, /was of the branch "feat", and this is "other"/);
  sh(root, ['checkout', '-q', 'main']);
  sh(root, ['merge', '-q', '--ff-only', 'feat']);
  sh(root, ['branch', '-q', '-D', 'feat']);
  sh(root, ['checkout', '-q', '-b', 'feat']);
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 3;\n');
  sh(root, ['commit', '-q', '-am', 'feat: three']);
  assert.match(reviews.stampCovers(root).why, /started from another point of "main"/);
});

test('the gate asks for the review after the check and before the walk, and the script runs from the command line', () => {
  const root = makeRepo();
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: rest']);
  checks.check({ repo: root, script: null, maxLines: 40, status: false }, () => ({ status: 0, output: '' }));
  const blocked = gate.evaluate('gh pr create --fill', root);
  assert.strictEqual(blocked.rule, 'review-before-pr');
  assert.match(blocked.reason, /no closed review: no review has been recorded/);
  assert.match(blocked.reason, /review\.js" close --repo "/);
  const r = spawnSync(process.execPath, [SCRIPT, 'start', '--base', 'main', '--repo', root], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /^Review opened: 3 file\(s\) changed since "main"/);
  fill(root, (reports) => { reports.bugs.findings.push({ file: 'app.ts', line: 1, severity: 'low', proof: 'read', text: 'x' }); });
  go(root, { command: 'record' });
  assert.match(gate.evaluate('gh pr create --fill', root).reason, /has 1 finding\(s\) without an answer/);
  answerAll(root, 'declined');
  go(root, { command: 'close' });
  assert.strictEqual(gate.evaluate('gh pr create --fill', root).rule, 'proof-before-pr');
  const s = spawnSync(process.execPath, [SCRIPT, '--status', '--repo', root], { encoding: 'utf8' });
  assert.strictEqual(s.status, 0);
  assert.match(s.stdout, /^Review: CLOSED - review closed/);
});

// Briefly, 2026-12-19: 13 of 26 findings were "no test proves this criterion" on criteria the
// approved spec proves by walking, each declined with the same paragraph.
test('a criterion the spec proves by walking is not a finding for having no test', () => {
  const root = makeRepo();
  const file = path.join(tmp('bstack-criteria-'), 'spec.md');
  fs.writeFileSync(file, ['# Export', '', '<!-- bstack:criteria -->', '| ID | Criterion | Proven by |', '|---|---|---|',
    '| C1 | The button downloads a file | walk |', '| C2 | A seller does not see the button | unit |', ''].join('\n'));
  assert.strictEqual(go(root, { command: 'start', base: 'main', criteria: file }).code, 0);
  fill(root, (r) => { for (const c of r.spec.criteria) c.test = ''; });
  const out = go(root, { command: 'record' });
  assert.strictEqual(out.code, 0);
  const text = out.lines.join('\n');
  assert.match(text, /## spec \(1\)\n {2}P1 {2}\[untested\] {2}app\.ts:1 {2}no test proves this criterion {2}<- C2: /);
  assert.doesNotMatch(text, /<- C1: /);
});

test('start says the model of the readers somebody changed, of the axes that run only, and the languages of the project', () => {
  const root = makeRepo();
  const plain = go(root, { command: 'start', base: 'main', criteria: criteriaFile() }).lines;
  assert.ok(!plain.some((l) => /^(Launch|Language):/.test(l)), plain.join('\n'));
  const home = tmp('bstack-home-');
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'bstack.json'), JSON.stringify({ language: { code: 'en' }, models: { 'bug-hunter': 'inherit', 'spec-reviewer': 'haiku', 'standards-reviewer': 'opus' } }));
  let lines = go(root, { command: 'start', base: 'main', criteria: criteriaFile(), project: home }).lines.filter((l) => /^(Launch|Language):/.test(l));
  assert.strictEqual(lines.length, 3);
  assert.match(lines[0], /^Launch: spec-reviewer on haiku /);
  assert.match(lines[1], /^Launch: bug-hunter on the model of this session /);
  assert.match(lines[2], /^Language: the code is written in en /);
  lines = go(root, { command: 'start', base: 'main', axes: ['bugs'], project: home }).lines.filter((l) => /^Launch:/.test(l));
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0], /^Launch: bug-hunter /);
});

// docs/research 58, §4: the standards reviewer may cite a default standard, so it is told where they are.
test('start names the default standards when the standards axis reads, and not for a fix', () => {
  const standards = require('../scripts/lib/standards.js');
  const root = makeRepo();
  const all = go(root, { command: 'start', base: 'main', criteria: criteriaFile() }).lines;
  assert.ok(all.includes(standards.line()), all.join('\n'));
  assert.ok(all.some((l) => l.includes('"rule": the file and the rule it breaks (a default standard, by its name)')));
  const fix = go(root, { command: 'start', base: 'main', axes: ['bugs'] }).lines;
  assert.ok(!fix.some((l) => l.startsWith('Standards: ')));
});

test('the review of a copy departs from what its change started from, and a --base still wins', () => {
  const root = makeRepo();
  const copies = require('../scripts/lib/copies.js');
  copies.write(root, { branch: 'other', from: 'main' });
  assert.match(last(go(root, { command: 'start' })), /needs --base/, 'the record of another branch is not read');
  copies.write(root, { branch: sh(root, ['rev-parse', '--abbrev-ref', 'HEAD']), from: 'main' });
  const r = go(root, { command: 'start' });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.strictEqual(run(root).base, 'main');
  assert.match(last(go(root, { command: 'start', base: 'nope' })), /"nope" is not a commit/);
});

// A demo of the whole route, 2026-12-30: `record` closed a review that had no finding, and
// `close`, run after it as the steps are written, answered "NOT CLOSED ... Run `record` first".
test('closing a review that is already closed says so and asks for nothing', () => {
  const root = makeRepo();
  go(root, { command: 'start', base: 'main' });
  fill(root, () => {});
  assert.match(last(go(root, { command: 'record' })), /^Review: CLOSED - the three reports hold no finding/);
  const again = go(root, { command: 'close' });
  assert.strictEqual(again.code, 0);
  assert.match(last(again), /^Review: CLOSED already - `record` closed it, because no reviewer left a finding/);
});
