'use strict';
require('./lib/no-user-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const worktrees = require('../scripts/worktree.js');
const builds = require('../scripts/build.js');
const delivers = require('../scripts/pr.js');
const copies = require('../scripts/lib/copies.js');
const config = require('../scripts/lib/config.js');
const reviews = require('../scripts/review.js');

const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

// A web product with a remote `fork` whose `main` it pushed, and a project that names it.
function setup(mode) {
  const bare = tmp('bstack-worktree-remote-');
  sh(bare, ['init', '-q', '--bare', '-b', 'main']);
  const root = path.join(tmp('bstack-worktree-'), 'shop');
  fs.mkdirSync(root);
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  sh(root, ['remote', 'add', 'fork', bare]);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', scripts: { check: 'x', 'check:full': 'y' } }));
  fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n.env\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  sh(root, ['push', '-q', 'fork', 'main']);
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1\n');
  fs.mkdirSync(path.join(root, 'node_modules'));
  const project = tmp('bstack-worktree-project-');
  writeJson(path.join(project, '.claude', 'bstack.json'), Object.assign({ product: root }, mode ? { worktree: mode } : {}));
  return { root, bare, project };
}
const go = (t, ...args) => worktrees.worktree(Object.assign(worktrees.parseArgs(['--repo', t.root, '--project', t.project].concat(args)), { cwd: t.project }));
const from = (dir, t, ...args) => worktrees.worktree(Object.assign(worktrees.parseArgs(['--repo', dir, '--project', t.project].concat(args)), { cwd: t.project }));
const last = (r) => r.lines[r.lines.length - 1];
const text = (r) => r.lines.join('\n');

test('a copy starts from the base as the remote has it, in one folder next to the product, and says what it lacks', () => {
  const t = setup();
  assert.match(last(go(t, 'add')), /NOT ADDED.*needs --branch/);
  assert.match(last(go(t, 'add', '--branch', 'fix-total')), /NOT ADDED.*needs --base/);
  assert.match(last(go(t, 'add', '--branch', 'main', '--base', 'main')), /NOT ADDED.*deployed or merged into/);
  const r = go(t, 'add', '--branch', 'fix-total', '--base', 'main', '--remote', 'fork');
  assert.strictEqual(r.code, 0, text(r));
  const dir = path.join(path.dirname(t.root), 'shop-worktrees', 'fix-total');
  assert.match(r.lines[0], /ADDED.*shop-worktrees.fix-total, on "fix-total" from fork\/main/);
  assert.match(text(r), /Prepare:.*In the main checkout and not here: \.env, node_modules\//);
  assert.strictEqual(sh(dir, ['rev-parse', '--abbrev-ref', 'HEAD']), 'fix-total');
  assert.strictEqual(spawnSync(GIT, ['rev-parse', '--abbrev-ref', 'fix-total@{upstream}'], { cwd: dir }).status !== 0, true, 'the branch does not follow the base');
  assert.deepStrictEqual([copies.of(dir).from, copies.of(dir).on], ['fork/main', null]);
  assert.strictEqual(copies.isMain(t.root) && !copies.isMain(dir), true);
  assert.strictEqual(config.covers(dir, [t.project]), true, 'a copy of the product is the product');
  assert.match(last(go(t, 'add', '--branch', 'fix-total', '--base', 'main')), /NOT ADDED.*already checked out.*its copy/);
  assert.match(last(from(dir, t, '--status')), /on "fix-total" from fork\/main/);
});

// `EnterWorktree` takes a worktree of the repository the session is in and refuses any other (tried 2026-12-23).
test('a session of its own in the copy is offered only where the session can enter it', () => {
  const t = setup();
  const apart = go(t, 'add', '--branch', 'fix-a', '--base', 'main');
  assert.doesNotMatch(text(apart), /EnterWorktree/);
  assert.match(last(apart), /^Next: every script and every agent of this change takes this folder as the repository \(`--repo .*fix-a`\); the session stays where it is/);
  writeJson(path.join(t.root, '.claude', 'bstack.json'), {});
  const own = worktrees.worktree(Object.assign(worktrees.parseArgs(['--repo', t.root, 'add', '--branch', 'fix-b', '--base', 'main']), { cwd: t.root }));
  assert.match(text(own), /Optional: .*open a new tab .*`EnterWorktree` tool, with `path` .*shop-worktrees.fix-b\./);
});

test('the main checkout is found from any copy, and a folder that is no copy is its own', () => {
  const t = setup();
  go(t, 'add', '--branch', 'fix/a', '--base', 'main');
  const dir = path.join(path.dirname(t.root), 'shop-worktrees', 'fix-a');
  assert.strictEqual(fs.realpathSync(config.mainOf(dir)), t.root);
  assert.strictEqual(config.mainOf(t.root), t.root);
  assert.strictEqual(config.mainOf(t.project), t.project);
});

test('a change that needs a pull request that has not landed starts from its branch, and never from one that landed', () => {
  const t = setup();
  const first = path.join(path.dirname(t.root), 'shop-worktrees', 'fix-a');
  go(t, 'add', '--branch', 'fix-a', '--base', 'main', '--remote', 'fork');
  fs.writeFileSync(path.join(first, 'a.js'), 'a();\n');
  sh(first, ['add', '-A']);
  sh(first, ['commit', '-q', '-m', 'fix: a']);
  writeJson(delivers.file(first), { state: 'open', branch: 'fix-a', url: 'https://github.com/acme/shop/pull/7', remote: 'fork', base: 'main' });
  assert.match(last(go(t, 'add', '--branch', 'fix-b', '--on', 'nope')), /NOT ADDED.*not a branch/);
  const r = go(t, 'add', '--branch', 'fix-b', '--on', 'fix-a');
  assert.strictEqual(r.code, 0, text(r));
  assert.match(text(r), /Stacked: it builds on "fix-a" \(https:\/\/github\.com\/acme\/shop\/pull\/7\)/);
  const second = path.join(path.dirname(t.root), 'shop-worktrees', 'fix-b');
  assert.strictEqual(fs.existsSync(path.join(second, 'a.js')), true);
  assert.strictEqual(copies.of(second).on, 'fix-a');
  writeJson(delivers.file(first), { state: 'landed', branch: 'fix-a', url: 'https://github.com/acme/shop/pull/7', remote: 'fork', base: 'main' });
  assert.match(last(go(t, 'add', '--branch', 'fix-c', '--on', 'fix-a')), /NOT ADDED.*already landed.*Leave --on out/);
});

test('only the copy of a change that landed, with nothing uncommitted, is removed, and its records are kept', () => {
  const t = setup();
  go(t, 'add', '--branch', 'fix-a', '--base', 'main', '--remote', 'fork');
  go(t, 'add', '--branch', 'fix-b', '--base', 'main', '--remote', 'fork');
  const a = path.join(path.dirname(t.root), 'shop-worktrees', 'fix-a');
  const b = path.join(path.dirname(t.root), 'shop-worktrees', 'fix-b');
  assert.match(last(from(a, t, 'remove')), /NOT REMOVED/);
  assert.match(text(from(a, t, 'remove')), /stays.*no record of bstack.*Only the copy of a change that landed/);
  fs.writeFileSync(path.join(a, 'a.js'), 'a();\n');
  sh(a, ['add', '-A']);
  sh(a, ['commit', '-q', '-m', 'fix: a']);
  sh(a, ['push', '-q', 'fork', 'fix-a:main']);
  sh(t.root, ['fetch', '-q', 'fork', 'main']);
  writeJson(delivers.file(a), { state: 'landed', branch: 'fix-a', url: 'https://github.com/acme/shop/pull/7', remote: 'fork', base: 'main', landedAt: '2026-12-23T10:00:00.000Z' });
  fs.mkdirSync(path.join(a, 'node_modules'));
  fs.writeFileSync(path.join(a, 'notes.txt'), 'not committed\n');
  assert.match(text(from(a, t, 'remove')), /stays.*1 file\(s\) not committed \(notes\.txt\)/);
  fs.rmSync(path.join(a, 'notes.txt'));
  const shown = text(go(t, 'list'));
  assert.match(shown, /fix-a.*landed \(https:\/\/github\.com\/acme\/shop\/pull\/7\)/);
  assert.match(shown, /2 copies of .*1 of changes that landed \(`remove --landed` removes the 1 with nothing uncommitted\), 0 under way, 1 that no record explains/);
  const r = go(t, 'remove', '--landed');
  assert.match(text(r), /removed .*fix-a.*Records kept in .*landed.fix-a-2026-12-23.*Its branch "fix-a" is deleted/);
  assert.match(text(r), /stays .*fix-b/);
  assert.match(last(r), /REMOVED - 1 of 2 copies/);
  assert.strictEqual(fs.existsSync(a), false);
  assert.strictEqual(fs.existsSync(b), true);
  assert.strictEqual(spawnSync(GIT, ['rev-parse', '--verify', '--quiet', 'refs/heads/fix-a'], { cwd: t.root }).status !== 0, true);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(t.root, '.git', 'bstack', 'landed', 'fix-a-2026-12-23', 'pr.json'), 'utf8')).state, 'landed');
  assert.match(last(go(t, 'remove')), /NOT REMOVED.*main checkout/);
});

test('the project says when a change gets a copy: never, when needed or always', () => {
  const fix = (root, project) => builds.build(builds.parseArgs(['--repo', root, '--project', project, 'fix', '--asked', 'the total is wrong', '--expect', 'the total is 10', '--proof', 'unit']), () => ({ status: 1, output: '' }));
  assert.strictEqual(config.worktree(setup().project), 'when-needed');
  assert.strictEqual(config.worktree(setup('sometimes').project), 'when-needed');

  const always = setup('always');
  sh(always.root, ['checkout', '-q', '-b', 'fix-total']);
  assert.match(last(fix(always.root, always.project)), /NOT OPENED.*main checkout.*`worktree` in \.claude\/bstack\.json is `always`.*worktree\.js add/);
  sh(always.root, ['checkout', '-q', 'main']);
  sh(always.root, ['branch', '-q', '-D', 'fix-total']);
  go(always, 'add', '--branch', 'fix-total', '--base', 'main', '--remote', 'fork');
  assert.strictEqual(fix(path.join(path.dirname(always.root), 'shop-worktrees', 'fix-total'), always.project).code, 0);

  const needed = setup();
  sh(needed.root, ['checkout', '-q', '-b', 'fix-total']);
  assert.strictEqual(fix(needed.root, needed.project).code, 0, 'a project that names nothing still opens a change in its main checkout');
  sh(needed.root, ['checkout', '-q', '-b', 'fix-other', 'main']);
  assert.match(last(fix(needed.root, needed.project)), /another change is under way.*copy of its own.*worktree\.js add/);

  const never = setup('never');
  assert.match(last(go(never, 'add', '--branch', 'fix-total', '--base', 'main')), /NOT ADDED.*one change at a time.*is `never`/);
  sh(never.root, ['checkout', '-q', '-b', 'fix-total']);
  assert.strictEqual(fix(never.root, never.project).code, 0);
  sh(never.root, ['checkout', '-q', '-b', 'fix-other', 'main']);
  assert.match(last(fix(never.root, never.project)), /another change is under way.*one change at a time.*is `never`.*lands first/);
});

// Audit of 2026-12-23: a change built on the branch of another (`add --on`). The one below
// landed, `remove` took its copy and deleted its branch, and the record of the one on top still
// said it departs from that branch: `review.js start` answered "is not a commit", and the review
// it already had no longer covered it, so it could not be delivered again.
test('the branch a copy departs from stays when the copy of the change below is removed, and goes with the last copy that departs from it', () => {
  const t = setup();
  const dirOf = (b) => path.join(path.dirname(t.root), 'shop-worktrees', b);
  const has = (b) => spawnSync(GIT, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + b], { cwd: t.root }).status === 0;
  const commit = (dir, file) => { fs.writeFileSync(path.join(dir, file), 'x();\n'); sh(dir, ['add', '-A']); sh(dir, ['commit', '-q', '-m', 'fix: ' + file]); };
  const lands = (b, pushed) => {
    if (pushed) { sh(dirOf(b), ['push', '-q', 'fork', b + ':main']); sh(t.root, ['fetch', '-q', 'fork', 'main']); }
    writeJson(delivers.file(dirOf(b)), { state: 'landed', branch: b, url: 'https://github.com/acme/shop/pull/' + b, remote: 'fork', base: 'main', landedAt: '2026-12-23T10:00:00.000Z' });
  };
  const start = (dir) => reviews.review({ command: 'start', repo: dir, base: null, criteria: null, status: false, now: null });
  const answer = (dir) => {
    writeJson(reviews.stampFile(dir), { state: 'answered', branch: sh(dir, ['rev-parse', '--abbrev-ref', 'HEAD']), base: copies.of(dir).from, mergeBase: sh(dir, ['merge-base', copies.of(dir).from, 'HEAD']), at: '2026-12-23T09:00:00.000Z', total: 0, open: 0 });
  };

  go(t, 'add', '--branch', 'fix-a', '--base', 'main', '--remote', 'fork');
  commit(dirOf('fix-a'), 'a.js');
  go(t, 'add', '--branch', 'fix-b', '--on', 'fix-a');
  commit(dirOf('fix-b'), 'b.js');
  answer(dirOf('fix-b'));
  assert.strictEqual(reviews.stampCovers(dirOf('fix-b')).ok, true);

  // The one below lands and its copy goes. Its branch stays: the copy on top departs from it.
  lands('fix-a', true);
  const below = from(dirOf('fix-a'), t, 'remove');
  assert.strictEqual(below.code, 0, text(below));
  assert.match(text(below), /removed .*fix-a - landed.*Its branch "fix-a" stays: .*shop-worktrees.fix-b \("fix-b"\) departs from it.*It goes when that copy is removed/);
  assert.strictEqual(has('fix-a'), true);
  // So the change on top is still reviewed from there, as what it adds, and the review it has covers it.
  assert.strictEqual(reviews.stampCovers(dirOf('fix-b')).ok, true, reviews.stampCovers(dirOf('fix-b')).why);
  const opened = start(dirOf('fix-b'));
  assert.strictEqual(opened.code, 0, text(opened));
  assert.match(opened.lines[0], /^Review opened: 1 file\(s\) changed since "fix-a"/);
  fs.rmSync(path.join(dirOf('fix-b'), '.bstack'), { recursive: true, force: true });

  // The one on top lands: its copy goes, its branch, and the one it was built on.
  lands('fix-b', true);
  const top = go(t, 'remove', '--landed');
  assert.match(text(top), /removed .*fix-b.*Its branch "fix-b" is deleted.*The branch it was built on, "fix-a", is deleted too: every commit of it is in the base and no copy departs from it any more/);
  assert.deepStrictEqual([has('fix-a'), has('fix-b')], [false, false]);

  // A branch whose commits are not in the base as they were (a squash) is never deleted here.
  go(t, 'add', '--branch', 'fix-c', '--base', 'main', '--remote', 'fork');
  commit(dirOf('fix-c'), 'c.js');
  go(t, 'add', '--branch', 'fix-d', '--on', 'fix-c');
  go(t, 'add', '--branch', 'fix-e', '--on', 'fix-c');
  for (const b of ['fix-c', 'fix-d']) lands(b, false);
  assert.match(text(go(t, 'remove', '--landed')), /removed .*fix-c.*Its branch "fix-c" stays: .*fix-d \("fix-d"\) and .*fix-e \("fix-e"\) depart from it/);
  // One copy that departs from it was removed with it; the other is still there.
  assert.deepStrictEqual([fs.existsSync(dirOf('fix-d')), fs.existsSync(dirOf('fix-e')), has('fix-c')], [false, true, true]);
  lands('fix-e', false);
  assert.match(text(from(dirOf('fix-e'), t, 'remove')), /removed .*fix-e.*The branch it was built on, "fix-c", stays: git does not see its commits in "fork\/main"/);
  assert.strictEqual(has('fix-c'), true);
});

test('a copy whose record names a branch that is no longer there is told so, and what to give', () => {
  const t = setup();
  const dirOf = (b) => path.join(path.dirname(t.root), 'shop-worktrees', b);
  go(t, 'add', '--branch', 'fix-a', '--base', 'main', '--remote', 'fork');
  go(t, 'add', '--branch', 'fix-b', '--on', 'fix-a');
  fs.writeFileSync(path.join(dirOf('fix-b'), 'b.js'), 'b();\n');
  sh(dirOf('fix-b'), ['add', '-A']);
  sh(dirOf('fix-b'), ['commit', '-q', '-m', 'fix: b']);
  writeJson(reviews.stampFile(dirOf('fix-b')), { state: 'answered', branch: 'fix-b', base: 'fix-a', mergeBase: sh(dirOf('fix-b'), ['merge-base', 'fix-a', 'HEAD']), at: '2026-12-23T09:00:00.000Z', total: 0, open: 0 });
  // Somebody deleted the branch by hand.
  sh(t.root, ['worktree', 'remove', '--force', dirOf('fix-a')]);
  sh(t.root, ['branch', '-D', 'fix-a']);
  const r = reviews.review({ command: 'start', repo: dirOf('fix-b'), base: null, criteria: null, status: false, now: null });
  assert.strictEqual(r.code, 1);
  assert.match(text(r), /NOT OPENED - this copy was made on "fix-a" and that is no longer a commit of .*: the branch was deleted\. Give --base <ref>/);
  assert.match(reviews.stampCovers(dirOf('fix-b')).why, /the last review started from "fix-a", which is no longer a commit of this repository/);
  // Told the base, the review opens.
  assert.strictEqual(reviews.review({ command: 'start', repo: dirOf('fix-b'), base: 'fork/main', criteria: null, status: false, now: null }).code, 0);
});

// Audit of 2026-12-23: after a squash, `remove` deleted the branch and said "every commit of it
// is in the base". None is: `git branch -d` passed because the branch follows the one that was
// pushed (`pr.js open` pushes with --set-upstream), which holds them.
test('a branch that landed as a squash is deleted for what is true of it: the remote holds its commits, the base holds other ones', () => {
  const t = setup();
  const dirOf = (b) => path.join(path.dirname(t.root), 'shop-worktrees', b);
  const has = (b) => spawnSync(GIT, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + b], { cwd: t.root }).status === 0;
  // A change delivered from its copy, and landed as one commit of the base.
  const squashed = (b) => {
    go(t, 'add', '--branch', b, '--base', 'main', '--remote', 'fork');
    fs.writeFileSync(path.join(dirOf(b), b + '.js'), 'x();\n');
    sh(dirOf(b), ['add', '-A']);
    sh(dirOf(b), ['commit', '-q', '-m', 'fix: ' + b]);
    sh(dirOf(b), ['push', '-q', '--set-upstream', 'fork', b]);
    sh(t.root, ['merge', '-q', '--squash', b]);
    sh(t.root, ['commit', '-q', '-m', 'fix: ' + b + ' (#7)']);
    sh(t.root, ['push', '-q', 'fork', 'main']);
    writeJson(delivers.file(dirOf(b)), { state: 'landed', branch: b, url: 'https://github.com/acme/shop/pull/7', remote: 'fork', base: 'main', landedAt: '2026-12-23T10:00:00.000Z' });
  };
  squashed('fix-a');
  const r = from(dirOf('fix-a'), t, 'remove');
  assert.strictEqual(r.code, 0, text(r));
  assert.match(text(r), /Its branch "fix-a" is deleted: the base holds this change as other commits \(a squash rewrites them\), and "fork\/fix-a" holds every commit of the branch, as it was pushed\./);
  assert.doesNotMatch(text(r), /every commit of it is in the base/);
  assert.strictEqual(has('fix-a'), false);

  // With a commit that was never pushed, the branch stays: that one would be lost.
  squashed('fix-b');
  fs.writeFileSync(path.join(dirOf('fix-b'), 'later.js'), 'y();\n');
  sh(dirOf('fix-b'), ['add', '-A']);
  sh(dirOf('fix-b'), ['commit', '-q', '-m', 'fix: later']);
  assert.match(text(from(dirOf('fix-b'), t, 'remove')), /Its branch "fix-b" stays: git does not see it merged/);
  assert.strictEqual(has('fix-b'), true);
});

// Audit of 2026-12-23: `add` took a branch that was already there as it was, said "from <base>"
// and wrote that down, wherever the branch really was. One made on the branch of a change that
// had not landed, added with --base, had its review read the commits of that change as its own.
test('a branch that was already there is read before its copy is made, and the line says where it stands', () => {
  const t = setup();
  const dirOf = (b) => path.join(path.dirname(t.root), 'shop-worktrees', b);
  const commit = (dir, file) => { fs.writeFileSync(path.join(dir, file), 'x();\n'); sh(dir, ['add', '-A']); sh(dir, ['commit', '-q', '-m', 'fix: ' + file]); };
  const start = (dir) => reviews.review({ command: 'start', repo: dir, base: null, criteria: null, status: false, now: null });

  // A new branch is started from the base, and nothing is said of one that was there.
  const fresh = go(t, 'add', '--branch', 'fix-a', '--base', 'main', '--remote', 'fork');
  assert.match(fresh.lines[0], /ADDED.*on "fix-a" from fork\/main/);
  assert.doesNotMatch(text(fresh), /Existing:/);
  commit(dirOf('fix-a'), 'a.js');

  // Made by hand on the branch of a change that has not landed: with --base its review would
  // read that change too. It is refused, and told what to give.
  sh(t.root, ['branch', 'fix-b', 'fix-a']);
  const mixed = go(t, 'add', '--branch', 'fix-b', '--base', 'main', '--remote', 'fork');
  assert.strictEqual(mixed.code, 1);
  assert.match(last(mixed), /NOT ADDED - "fix-b" already exists and holds 1 commit\(s\) of "fix-a" \(.*shop-worktrees.fix-a\), a change that has not landed.*Give --on fix-a in place of --base/);
  assert.strictEqual(fs.existsSync(dirOf('fix-b')), false);
  const stacked = go(t, 'add', '--branch', 'fix-b', '--on', 'fix-a');
  assert.strictEqual(stacked.code, 0, text(stacked));
  assert.match(stacked.lines[0], /ADDED.*on "fix-b", a branch that was already there and is taken as it is \([0-9a-f]{8}\)\. Its change departs from fix-a\./);
  assert.match(text(stacked), /Existing: "fix-b" is where "fix-a" is: it holds no commit of its own\./);
  commit(dirOf('fix-b'), 'b.js');
  assert.match(start(dirOf('fix-b')).lines[0], /^Review opened: 1 file\(s\) changed since "fix-a"/);

  // The branch of the change below is added again after its copy was taken away by hand: the
  // copy on top holds its commits because it was built on it, and that is no reason to refuse.
  sh(t.root, ['worktree', 'remove', '--force', dirOf('fix-a')]);
  const again = go(t, 'add', '--branch', 'fix-a', '--base', 'main', '--remote', 'fork');
  assert.strictEqual(again.code, 0, text(again));
  assert.match(text(again), /Existing: "fix-a" holds 1 commit\(s\) "fork\/main" does not, since it departed from it at [0-9a-f]{8}: they are part of this change, and its review and its pull request carry them\./);

  // Built on nothing of the change it is said to build on: said, with what makes it true.
  sh(t.root, ['branch', 'fix-c', 'main']);
  const apart = go(t, 'add', '--branch', 'fix-c', '--on', 'fix-a');
  assert.strictEqual(apart.code, 0, text(apart));
  assert.match(text(apart), /Existing: "fix-c" holds no commit of its own\. It lacks 1 commit\(s\) of "fix-a": the change it builds on is not all here\. Merge "fix-a" into it in this copy \(`git merge fix-a`\) before anything is built on it\./);

  // Left behind by the base, with a commit of its own.
  sh(t.root, ['checkout', '-q', '-b', 'fix-d']);
  commit(t.root, 'd.js');
  sh(t.root, ['checkout', '-q', 'main']);
  commit(t.root, 'm.js');
  sh(t.root, ['push', '-q', 'fork', 'main']);
  const behind = go(t, 'add', '--branch', 'fix-d', '--base', 'main', '--remote', 'fork');
  assert.strictEqual(behind.code, 0, text(behind));
  assert.match(text(behind), /Existing: "fix-d" holds 1 commit\(s\) "fork\/main" does not, since it departed from it at [0-9a-f]{8}: .*It lacks 1 commit\(s\) "fork\/main" has now: `pr\.js open` refuses a branch that no longer merges with them without conflicts\./);
  assert.strictEqual(copies.of(dirOf('fix-d')).from, 'fork/main');

  // A branch of another history is the change of nothing here.
  sh(t.root, ['checkout', '-q', '--orphan', 'fix-e']);
  sh(t.root, ['commit', '-q', '--allow-empty', '-m', 'chore: other']);
  sh(t.root, ['checkout', '-q', '-f', 'main']);
  assert.match(last(go(t, 'add', '--branch', 'fix-e', '--base', 'main')), /NOT ADDED - "fix-e" already exists and shares no history with "main"/);
  assert.strictEqual(fs.existsSync(dirOf('fix-e')), false);
});
