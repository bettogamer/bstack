'use strict';
require('./lib/no-user-file.js');
// A change under way was recorded by the version of bstack that was installed when it began. The
// version that is installed next has to find those records: a project is not asked to finish its
// change before it updates. So the folder and the name of each record are pinned here, and a
// rename of a step, of a script or of a skill does not reach them.
// Found the hard way on 2026-12-22: renaming the script of the walk took its record with it, and
// next.js told Briefly that nobody had walked a change that had a verdict.
// On 0.24.0 the records got the names of today, and the ones a version of before left are moved
// by the first script that runs (check.js). The second half of this file proves that move, and
// goes with it on the day tests/names.test.js gives.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const checks = require('../scripts/check.js');
const builds = require('../scripts/build.js');
const reviews = require('../scripts/review.js');
const proofs = require('../scripts/proof.js');
const prs = require('../scripts/pr.js');
const notes = require('../scripts/notes.js');

const sh = (cwd, args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout.trim(); };
function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-records-')));
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first']);
  return root;
}
const at = (root, file) => path.relative(root, file).split(path.sep).join('/');
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n'); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const all = (root) => [
  checks.stampFile(root), builds.file(root), reviews.runFile(root), reviews.stampFile(root),
  proofs.runFile(root), proofs.stampFile(root), prs.file(root), notes.file(root),
];

test('the records of a change are in the folder `bstack` of the git directory, each under the name of its step', () => {
  const root = repo();
  assert.deepStrictEqual(all(root).map((f) => at(root, f)).sort(), [
    '.git/bstack/build.json',
    '.git/bstack/check.json',
    '.git/bstack/notes.json',
    '.git/bstack/pr.json',
    '.git/bstack/proof-run.json',
    '.git/bstack/proof.json',
    '.git/bstack/review-run.json',
    '.git/bstack/review.json',
  ]);
  assert.strictEqual(checks.WORK, '.bstack');
  // A record a new step adds is one more thing `build.js drop` has to take away with its change.
  for (const f of all(root).filter((x) => x !== notes.file(root))) assert.ok(builds.OF_A_CHANGE.includes(path.basename(f)), path.basename(f) + ' leaves with a change that is dropped');
});

// What a version before 0.24.0 left in a repository with a change open: Briefly with P17, read
// on 2026-12-23. The paths are the ones its records held.
function before(root, gitDir) {
  const old = path.join(gitDir, 'bstack-web');
  const evidence = path.join(old, 'walk', '20261222T2216-ab12cd34');
  write(path.join(old, 'check.json'), { tree: 'abc', script: 'check:full' });
  write(path.join(old, 'build.json'), { state: 'open', specFile: path.join(old, 'fix.md') });
  write(path.join(old, 'fix.md'), '# The fix\n');
  write(path.join(old, 'walk.json'), { verdict: 'notes', evidence });
  write(path.join(old, 'walk-run.json'), { evidence, report: path.join(evidence, 'report.json') });
  write(path.join(evidence, 'report.json'), { ran: ['x'] });
  write(path.join(old, 'deliver.json'), { state: 'open', url: 'https://example.test/pull/7' });
  write(path.join(old, 'deliver-body.md'), 'The page\n');
  write(path.join(old, 'review-run.json'), { folder: path.join(root, '.bstack-web', 'review', 'r1'), criteriaFile: path.join(old, 'fix.md'), reader: '/home/me/.claude/plugins/cache/bstack-local/bstack-web/0.20.0/tech/web/screen-review.md' });
  write(path.join(root, '.bstack-web', 'review', 'r1', 'bugs.json'), { findings: [] });
  write(path.join(old, 'late.sh'), 'a file a session put there\n');
  return { old, evidence };
}

test('the records a version of before left are moved by the first script that runs, with the paths they hold', () => {
  const root = repo();
  const git = path.join(root, '.git');
  before(root, git);
  write(path.join(git, 'bstack-web', 'notes.json'), [{ id: 'N1', class: 'design', text: 'the button is low', walk: path.join(git, 'bstack-web', 'walk', '20261222T2216-ab12cd34'), answer: null }]);

  assert.deepStrictEqual(checks.readStamp(root), { tree: 'abc', script: 'check:full' }, 'the check of before is found');
  assert.strictEqual(fs.existsSync(path.join(git, 'bstack-web')), false, 'the folder of before is gone');
  assert.strictEqual(fs.existsSync(path.join(root, '.bstack-web')), false, 'and the work folder of an open review');
  const now = path.join(git, 'bstack');
  const evidence = path.join(now, 'proof', '20261222T2216-ab12cd34');
  assert.deepStrictEqual(fs.readdirSync(now).sort(), ['build.json', 'check.json', 'fix.md', 'late.sh', 'notes.json', 'pr-body.md', 'pr.json', 'proof', 'proof-run.json', 'proof.json', 'review-run.json']);
  assert.strictEqual(proofs.readStamp(root).verdict, 'notes', 'the verdict of the walk is found: the case of 2026-12-22');
  assert.strictEqual(proofs.readStamp(root).evidence, evidence);
  assert.deepStrictEqual(read(proofs.runFile(root)), { evidence, report: path.join(evidence, 'report.json') });
  assert.strictEqual(fs.existsSync(read(proofs.runFile(root)).report), true, 'the report an open walk was filling is where its run says');
  assert.strictEqual(read(builds.file(root)).specFile, path.join(now, 'fix.md'));
  assert.strictEqual(fs.existsSync(read(builds.file(root)).specFile), true, 'an open fix still has its criteria');
  assert.strictEqual(read(prs.file(root)).url, 'https://example.test/pull/7');
  const review = read(reviews.runFile(root));
  assert.strictEqual(review.folder, path.join(root, '.bstack', 'review', 'r1'));
  assert.strictEqual(fs.existsSync(path.join(review.folder, 'bugs.json')), true, 'an open review still has the reports its readers were filling');
  assert.strictEqual(sh(root, ['status', '--porcelain', '--', '.bstack']), '', 'and git ignores the work folder under its name of today: the clone only ignored the name of before (Briefly, 2026-12-23)');
  assert.strictEqual(review.criteriaFile, path.join(now, 'fix.md'));
  assert.match(review.reader, /cache\/bstack-local\/bstack-web\/0\.20\.0\//, 'a path that only looks like the folder is left as it is');
  assert.strictEqual(notes.read(root)[0].walk, evidence, 'a note is still of the walk that saw it');
});

test('a copy made with `git worktree` has its records moved, and the notes of the repository with them', () => {
  const root = repo();
  const copy = path.join(path.dirname(root), path.basename(root) + '-copy');
  sh(root, ['worktree', 'add', '-q', '-b', 'feature', copy]);
  const main = path.join(root, '.git');
  const own = path.join(main, 'worktrees', path.basename(copy));
  before(copy, own);
  write(path.join(main, 'bstack-web', 'check.json'), { tree: 'main', script: 'check:full' });
  write(path.join(main, 'bstack-web', 'walk.json'), { verdict: 'pass' });
  write(path.join(main, 'bstack-web', 'notes.json'), [{ id: 'N7', class: 'decision', text: 'kept', walk: path.join(own, 'bstack-web', 'walk', 'w1'), answer: null }]);

  // The first script runs in the copy: the notes are of the repository, so its folder moves too.
  assert.strictEqual(at(root, notes.file(copy)), '.git/bstack/notes.json');
  assert.strictEqual(notes.read(copy)[0].id, 'N7');
  assert.strictEqual(proofs.readStamp(copy).verdict, 'notes');
  assert.strictEqual(read(builds.file(copy)).specFile, path.join(own, 'bstack', 'fix.md'));
  assert.strictEqual(fs.existsSync(path.join(own, 'bstack-web')), false);
  assert.strictEqual(fs.existsSync(path.join(main, 'bstack-web')), false);
  // And the main copy finds its own, moved already.
  assert.strictEqual(checks.readStamp(root).tree, 'main');
  assert.strictEqual(proofs.readStamp(root).verdict, 'pass');
});

test('records of today are never written over: a folder of before that appears later stays where it is', () => {
  const root = repo();
  const git = path.join(root, '.git');
  write(path.join(git, 'bstack', 'check.json'), { tree: 'today', script: 'check:full' });
  write(path.join(git, 'bstack-web', 'check.json'), { tree: 'before', script: 'check:full' });
  assert.strictEqual(checks.readStamp(root).tree, 'today');
  assert.strictEqual(read(path.join(git, 'bstack-web', 'check.json')).tree, 'before');
});
