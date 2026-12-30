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
  // The files a test reads back are the bytes it wrote, whatever git of the machine does with line ends.
  sh(root, ['config', 'core.autocrlf', 'false']);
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
// Git writes a path with `/` on Windows too, and node with `\`: both name the same folder.
const slashes = (s) => s.replace(/\\/g, '/');
const starts = (r, line, message) => assert.ok(slashes(last(r)).startsWith(slashes(line)), message || last(r));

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

// DNexus, 2026-12-23 and 24: two changes the owner gave up had no way out. A fix whose fault was
// not there left its copy through a patch made by hand, `git worktree remove --force` and
// `git branch -D`; one that other pull requests had already delivered held the main checkout for
// a day, and every script named it as the change under way.
const fixIn = (root, project, ...more) => builds.build(builds.parseArgs(['--repo', root, '--project', project, 'fix', '--asked', 'the total is wrong', '--expect', 'the total is 10', '--proof', 'unit'].concat(more)), () => ({ status: 1, output: '' }));
const drop = (root, ...args) => builds.build(Object.assign(builds.parseArgs(['--repo', root, 'drop'].concat(args)), { now: new Date('2026-12-24T12:00:00.000Z') }), () => ({ status: 1, output: '' }));

test('a fix the owner says to drop leaves its copy with what was never committed kept as a patch, and its branch goes when nothing of it would be lost', () => {
  const t = setup();
  go(t, 'add', '--branch', 'fix-a', '--base', 'main', '--remote', 'fork');
  const a = path.join(path.dirname(t.root), 'shop-worktrees', 'fix-a');
  assert.strictEqual(fixIn(a, t.project).code, 0);
  fs.writeFileSync(path.join(a, 'total.test.js'), 'assert(total() === 10);\n');
  fs.writeFileSync(path.join(a, 'package.json'), fs.readFileSync(path.join(a, 'package.json'), 'utf8') + '\n');
  assert.match(text(from(a, t, 'remove')), /stays.*an open fix.*or that the owner said to drop.*`build\.js drop --asked "<their words>" --repo .*fix-a`/);
  assert.match(last(drop(a)), /NOT DROPPED.*needs --asked.*only when they ask/);
  assert.strictEqual(fs.existsSync(builds.file(a)), true, 'a refusal moves nothing');

  // What it found that the recipes lack is in the project, and is not lost with the change.
  fs.mkdirSync(path.join(t.project, 'docs', 'learned'), { recursive: true });
  fs.writeFileSync(path.join(t.project, 'docs', 'learned', 'fix-a.md'), '## build-shop\n\n- the totals are in cents\n');
  const r = drop(a, '--project', t.project, '--asked', 'olvídalo, ese fallo no existe');
  assert.strictEqual(r.code, 0, text(r));
  assert.match(text(r), /Learned: .*docs.learned.fix-a\.md - what "fix-a" found that the recipes lack or have wrong\. The change was dropped, and what it found may still hold\. Pass it to the recipes in /);
  const kept = path.join(t.root, '.git', 'bstack', 'dropped', 'fix-a-2026-12-24');
  assert.match(r.lines[0], /^Build: DROPPED - the change of "fix-a" in .*at the owner's request: "olvídalo, ese fallo no existe"\. Its records are kept in .*dropped.fix-a-2026-12-24, and no script counts it as under way/);
  assert.match(text(r), /Kept: 2 file\(s\) that were never committed, as .*uncommitted\.patch.*: package\.json, total\.test\.js\. They are still in /);
  assert.match(text(r), /Branch: "fix-a" holds no commit that another branch or a remote does not hold: it goes with its copy\./);
  assert.match(last(r), /^Next: stop what you started in .*fix-a .*`worktree\.js remove --repo .*fix-a` from another folder/);
  assert.strictEqual(builds.read(a), null, 'the copy holds no open record any more');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(kept, 'build.json'), 'utf8')).asked, 'the total is wrong');
  assert.deepStrictEqual(['fix.md', 'worktree.json', 'dropped.json'].map((n) => fs.existsSync(path.join(kept, n))), [true, true, true]);
  assert.strictEqual(fs.existsSync(path.join(a, 'total.test.js')), true, 'nothing on disk was touched');
  assert.match(last(drop(a, '--asked', 'otra vez')), /NOT DROPPED.*"fix-a" was already dropped on 2026-12-24.*`worktree\.js remove --repo .*fix-a` removes its copy/);
  assert.match(last(builds.build(builds.parseArgs(['--repo', a, '--status']))), /^Build: DROPPED - the change of "fix-a" was dropped on 2026-12-24 at the owner's request/);

  assert.match(text(go(t, 'list')), /fix-a"  dropped on 2026-12-24 at the owner's request \("olvídalo, ese fallo no existe"\), 2 file\(s\) not committed[\s\S]*1 cop.*0 of changes that landed, 1 of changes that were dropped \(`remove --repo <the copy>` removes each\), 0 under way/);
  assert.match(text(go(t, 'remove', '--landed')), /stays .*fix-a - dropped on.*`remove --landed` takes only what landed: `worktree\.js remove --repo .*fix-a` removes this one/);
  assert.strictEqual(fs.existsSync(a), true);

  // What was written after the drop is kept too, before the folder goes.
  fs.writeFileSync(path.join(a, 'later.txt'), 'written after the drop\n');
  const gone = from(a, t, 'remove');
  assert.strictEqual(gone.code, 0, text(gone));
  assert.match(text(gone), /removed .*fix-a - dropped on 2026-12-24.*Records kept in .*dropped.fix-a-2026-12-24\. What was not committed \(.*later\.txt.*\) is kept as .*uncommitted\.patch.*Its branch "fix-a" is deleted: every commit of it is in another branch or in a remote\./);
  assert.strictEqual(fs.existsSync(a), false);
  assert.strictEqual(spawnSync(GIT, ['rev-parse', '--verify', '--quiet', 'refs/heads/fix-a'], { cwd: t.root }).status !== 0, true);
  // The patch brings back the three files on the commit the copy was on.
  sh(t.root, ['apply', path.join(kept, 'uncommitted.patch')]);
  assert.strictEqual(fs.readFileSync(path.join(t.root, 'total.test.js'), 'utf8'), 'assert(total() === 10);\n');
  assert.strictEqual(fs.readFileSync(path.join(t.root, 'later.txt'), 'utf8'), 'written after the drop\n');
  assert.match(sh(t.root, ['status', '--porcelain']), /^M package\.json/);
});

test('a change dropped in the main checkout stops holding it, and a branch with commits that are nowhere else stays and names them', () => {
  const t = setup();
  assert.match(last(drop(t.root, '--asked', 'suéltalo')), /NOT DROPPED.*no record of .* says a change is under way here/);
  sh(t.root, ['checkout', '-q', '-b', 'fix-old']);
  assert.strictEqual(fixIn(t.root, t.project).code, 0);
  for (const n of ['one', 'two']) {
    fs.writeFileSync(path.join(t.root, n + '.js'), n + '();\n');
    sh(t.root, ['add', '-A']);
    sh(t.root, ['commit', '-q', '-m', 'fix: ' + n]);
  }
  // Until it is dropped it holds the checkout, and the refusal names the way out.
  sh(t.root, ['checkout', '-q', '-b', 'fix-new', 'main']);
  const held = last(fixIn(t.root, t.project));
  assert.match(held, /another change is under way.*If the owner says to drop it, `build\.js drop --asked "<their words>"` closes it.*never delete its branch or its records by hand/);
  assert.doesNotMatch(held, /abandoned/);
  sh(t.root, ['checkout', '-q', 'fix-old']);

  const r = drop(t.root, '--asked', 'ya salió en otros PR, suéltalo');
  assert.strictEqual(r.code, 0, text(r));
  assert.doesNotMatch(text(r), /^Kept:/m, 'nothing was uncommitted');
  assert.match(text(r), /Branch: "fix-old" stays: it holds 2 commit\(s\) that no other branch and no remote holds \(\w+ fix: two; \w+ fix: one\)\. Deleting it loses them, and that is another thing for the owner to say, by its name \(`git branch -D fix-old`\)\./);
  assert.match(last(r), /^Next: switch .* to the branch new work starts from/);
  assert.strictEqual(sh(t.root, ['rev-parse', '--abbrev-ref', 'HEAD']), 'fix-old', 'the checkout is not moved');
  assert.strictEqual(sh(t.root, ['rev-list', '--count', 'main..fix-old']), '2', 'no commit is lost');
  assert.strictEqual(fs.existsSync(path.join(t.root, '.git', 'bstack', 'dropped', 'fix-old-2026-12-24', 'build.json')), true);
  // The next change opens in the same checkout, with nothing in its way.
  sh(t.root, ['checkout', '-q', 'fix-new']);
  assert.strictEqual(fixIn(t.root, t.project).code, 0);
  assert.match(last(builds.build(builds.parseArgs(['--repo', t.root, '--status']))), /OPEN - branch "fix-new"/);
});

test('a dropped change whose branch is checked out nowhere loses it only when a remote holds its commits, and its open pull request is named', () => {
  const t = setup();
  sh(t.root, ['checkout', '-q', '-b', 'fix-old']);
  assert.strictEqual(fixIn(t.root, t.project).code, 0);
  fs.writeFileSync(path.join(t.root, 'one.js'), 'one();\n');
  sh(t.root, ['add', '-A']);
  sh(t.root, ['commit', '-q', '-m', 'fix: one']);
  sh(t.root, ['push', '-q', 'fork', 'fix-old']);
  const delivery = { branch: 'fix-old', url: 'https://github.com/acme/shop/pull/9', number: 9, repo: 'acme/shop', remote: 'fork', base: 'main', sha: sh(t.root, ['rev-parse', 'HEAD']) };
  writeJson(delivers.file(t.root), Object.assign({ state: 'merged' }, delivery));
  assert.match(last(drop(t.root, '--asked', 'suéltalo')), /NOT DROPPED.*pull\/9 is merged: the change landed, it was not dropped\. `pr\.js landed` records it/);
  writeJson(delivers.file(t.root), Object.assign({ state: 'open' }, delivery));
  sh(t.root, ['checkout', '-q', 'main']);
  // On another branch, what is on disk is not of the change: it is neither kept nor named.
  fs.writeFileSync(path.join(t.root, 'other.txt'), 'of something else\n');
  const r = drop(t.root, '--asked', 'suéltalo');
  assert.strictEqual(r.code, 0, text(r));
  assert.doesNotMatch(text(r), /^Kept:/m);
  assert.match(text(r), /PR: https:\/\/github\.com\/acme\/shop\/pull\/9 is still open as far as its record says.*closing it is theirs to ask for \(`gh pr close 9 -R acme\/shop`\)/);
  assert.match(last(r), /^Branch: "fix-old" is deleted: every commit of it is in another branch or in a remote\.$/);
  assert.strictEqual(spawnSync(GIT, ['rev-parse', '--verify', '--quiet', 'refs/heads/fix-old'], { cwd: t.root }).status !== 0, true);
  assert.strictEqual(delivers.read(t.root), null, 'its delivery left with its records');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(t.root, '.git', 'bstack', 'dropped', 'fix-old-2026-12-24', 'pr.json'), 'utf8')).number, 9);

  // A change that landed is over: there is nothing to drop.
  const done = setup();
  go(done, 'add', '--branch', 'fix-a', '--base', 'main', '--remote', 'fork');
  const a = path.join(path.dirname(done.root), 'shop-worktrees', 'fix-a');
  writeJson(delivers.file(a), { state: 'landed', branch: 'fix-a', url: 'https://github.com/acme/shop/pull/7', remote: 'fork', base: 'main' });
  assert.match(last(drop(a, '--asked', 'suéltalo')), /NOT DROPPED.*"fix-a", landed \(.*pull\/7\).*`worktree\.js remove`/);
});

test('the commits only a branch holds are told from the ones another branch or a remote holds, whatever its name', () => {
  const t = setup();
  const commit = (name) => { fs.writeFileSync(path.join(t.root, name + '.js'), name + '();\n'); sh(t.root, ['add', '-A']); sh(t.root, ['commit', '-q', '-m', 'fix: ' + name]); };
  sh(t.root, ['checkout', '-q', '-b', 'fix/total']);
  commit('one');
  assert.deepStrictEqual(builds.onlyOn(t.root, 'fix/total').map((l) => l.replace(/^\w+ /, '')), ['fix: one']);
  sh(t.root, ['branch', '-q', 'fix/total-2']);
  assert.deepStrictEqual(builds.onlyOn(t.root, 'fix/total'), [], 'another branch holds it');
  sh(t.root, ['branch', '-q', '-D', 'fix/total-2']);
  sh(t.root, ['update-ref', 'refs/remotes/fork/fix/total', 'HEAD']);
  commit('two');
  assert.deepStrictEqual(builds.onlyOn(t.root, 'fix/total').map((l) => l.replace(/^\w+ /, '')), ['fix: two'], 'the remote holds the first and not the second');
  assert.strictEqual(builds.onlyOn(t.root, 'no-such-branch'), null, 'no answer is not "nothing would be lost"');
  assert.match(builds.wouldLose(null), /git could not say/);
});

test('a change built on one that is dropped is named, and the branch of the dropped one stays while that copy departs from it', () => {
  const t = setup();
  go(t, 'add', '--branch', 'feat-a', '--base', 'main', '--remote', 'fork');
  const a = path.join(path.dirname(t.root), 'shop-worktrees', 'feat-a');
  assert.strictEqual(fixIn(a, t.project).code, 0);
  fs.writeFileSync(path.join(a, 'a.js'), 'a();\n');
  sh(a, ['add', '-A']);
  sh(a, ['commit', '-q', '-m', 'feat: a']);
  go(t, 'add', '--branch', 'feat-b', '--on', 'feat-a');
  const b = path.join(path.dirname(t.root), 'shop-worktrees', 'feat-b');
  const r = drop(a, '--asked', 'descarta feat-a');
  assert.match(text(r), /Stacked: .*feat-b \("feat-b"\) builds on this change, and cannot land while it does not\. Tell the owner/);
  const gone = from(a, t, 'remove');
  assert.match(text(gone), /removed .*feat-a.*Its branch "feat-a" stays: .*feat-b \("feat-b"\) departs from it\./);
  assert.strictEqual(sh(t.root, ['rev-parse', '--verify', 'refs/heads/feat-a']).length > 0, true);
  assert.strictEqual(fs.existsSync(b), true);
});

test('with no --repo, the copies asked about are the ones of the product the repository of the session names', () => {
  const t = setup();
  sh(t.project, ['init', '-q', '-b', 'main']);
  go(t, 'add', '--branch', 'fix-a', '--base', 'main', '--remote', 'fork');
  const here = (cwd, ...args) => worktrees.worktree(Object.assign(worktrees.parseArgs(args), { cwd }));
  // DNexus, 2026-12-23: `list` from the repository that names the product said NONE, with 12 copies on disk.
  const listed = here(t.project, 'list');
  assert.strictEqual(listed.code, 0, text(listed));
  assert.match(text(listed), /shop-worktrees.fix-a/);
  starts(listed, 'Worktree: 1 copy of ' + t.root + ': ');
  fs.mkdirSync(path.join(t.project, 'docs'));
  starts(here(path.join(t.project, 'docs'), 'list'), 'Worktree: 1 copy of ' + t.root + ': ', 'from a folder inside the repository too');
  starts(here(t.project, '--status'), 'Worktree: MAIN - ' + t.root + ' is the main checkout.');
  // A copy made from there is a copy of the product, never of the repository that names it.
  const added = here(t.project, 'add', '--branch', 'fix-b', '--base', 'main');
  assert.strictEqual(added.code, 0, text(added));
  assert.match(added.lines[0], /ADDED.*shop-worktrees.fix-b, on "fix-b" from main/);
  assert.strictEqual(copies.list(t.project).length, 1);
  assert.match(last(here(t.project, 'remove')), /NOT REMOVED.*shop is the main checkout\. Name the copy with --repo/);
  // The repository it is told wins, and a repository that names no product is its own.
  starts(here(t.project, '--repo', t.project, 'list'), 'Worktree: NONE - ' + t.project + ' has no copy');
  starts(here(t.root, 'list'), 'Worktree: 2 copies of ' + t.root + ': ');
  starts(here(path.join(path.dirname(t.root), 'shop-worktrees', 'fix-a'), 'list'), 'Worktree: 2 copies of ' + t.root + ': ');
  // A product that is not there is said, with the file that names it.
  writeJson(path.join(t.project, '.claude', 'bstack.json'), { product: '../gone' });
  const lost = here(t.project, 'list');
  assert.strictEqual(lost.code, 1);
  starts(lost, 'Worktree: the product named in ' + path.join(t.project, '.claude/bstack.json') + ' (' + path.join(path.dirname(t.project), 'gone') + ') is not a git repository.');
  const nowhere = tmp('bstack-worktree-nowhere-');
  assert.strictEqual(last(here(nowhere, 'list')), 'Worktree: ' + nowhere + ' is not inside a git repository.');
});

// Each script run as a person's session runs it, from inside the copy, with nothing said of the project.
test('a session opened in a copy made from the project finds its handoff, its client, its decisions and its file', () => {
  const t = setup();
  sh(t.project, ['init', '-q', '-b', 'main']);
  const file = path.join(t.project, '.claude', 'bstack.json');
  writeJson(file, { product: t.root, client: {}, land: 'local-merge' });
  const r = go(t, 'add', '--branch', 'prices', '--base', 'main');
  assert.strictEqual(r.code, 0, text(r));
  assert.match(text(r), /Optional: .*they open .*prices\.code-workspace .*speaks of this change only/);
  const dir = copies.folderFor(t.root, 'prices');
  const run = (name, ...args) => { const x = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', name + '.js'), ...args], { cwd: dir, encoding: 'utf8' }); return x.stdout + x.stderr; };
  const note = path.join(t.project, 'docs', 'handoff', 'prices.md');
  assert.ok(slashes(run('pause', 'start')).startsWith('Handoff: ' + slashes(note) + ' in '), run('pause', 'start'));
  const asked = run('client', 'ask', 'Six prices or five?', '--meanwhile', 'six');
  assert.ok(fs.existsSync(path.join(t.project, 'docs', 'client', 'questions.md')), asked);
  run('adr', 'new', 'Six prices');
  assert.ok(fs.existsSync(path.join(t.project, 'docs')) && !fs.existsSync(path.join(dir, 'docs')), 'nothing of the project is written in the product');
  assert.match(run('setup', '--write'), /NOT WRITTEN - .* is the product of the project in /);
  assert.strictEqual(sh(dir, ['status', '--porcelain']), '');
  assert.match(run('phase', 'status'), /plan/i);
});

test('the file of a project written by setup.js tells the product whose it is', () => {
  const t = setup();
  sh(t.project, ['init', '-q', '-b', 'main']);
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'setup.js'), '--write', '--repo', t.project], { encoding: 'utf8' });
  assert.match(r.stdout, /^Copies: .* its project is this one/m, r.stdout + r.stderr);
  assert.deepStrictEqual(config.linked(t.root), { dir: t.project, why: null });
});

// DNexus, 2026-12-30: a session in the window of a copy had no recipe, no memory and no CLAUDE.md of its project.
test('a copy made from the project opens in a window with what the project loads, and git sees none of it', () => {
  const t = setup();
  sh(t.project, ['init', '-q', '-b', 'main']);
  const claude = tmp('bstack-worktree-claude-');
  const env = Object.assign({}, process.env, { CLAUDE_CONFIG_DIR: claude });
  const add = (branch) => worktrees.worktree(Object.assign(worktrees.parseArgs(['add', '--repo', t.root, '--project', t.project, '--branch', branch, '--base', 'main']), { cwd: t.project, env }));
  const settings = (dir) => path.join(dir, '.claude', 'settings.local.json');

  const bare = add('early');
  const early = copies.folderFor(t.root, 'early');
  assert.match(text(bare), /The memory there is not the one of the project: Claude Code has kept nothing of/);
  assert.ok(!fs.existsSync(settings(early)), 'no memory is made up');

  const kept = path.join(claude, 'projects', t.project.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(kept, { recursive: true });
  const r = add('prices');
  assert.match(text(r), /the recipes and the memory of the project/);
  const dir = copies.folderFor(t.root, 'prices');
  const file = dir + '.code-workspace';
  const folders = JSON.parse(fs.readFileSync(file, 'utf8')).folders.map((f) => path.resolve(path.dirname(file), f.path));
  assert.deepStrictEqual(folders, [dir, t.project], 'the session is born in the first folder: the copy');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(settings(dir), 'utf8')), { autoMemoryDirectory: path.join(kept, 'memory') });
  for (const d of [dir, t.root]) assert.strictEqual(sh(d, ['status', '--porcelain']), '');

  // The copy from before gets it from setup.js, and what a person wrote in either file stays.
  fs.mkdirSync(path.dirname(settings(early)), { recursive: true });
  writeJson(settings(early), { model: 'opus' });
  writeJson(file, { folders: [], settings: { mine: true } });
  const again = () => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'setup.js'), '--write', '--repo', t.project], { encoding: 'utf8', env }).stdout;
  assert.match(again(), /^Window: .*early\.code-workspace opens "early" with the recipes and the memory of this project\.$/m);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(settings(early), 'utf8')), { model: 'opus', autoMemoryDirectory: path.join(kept, 'memory') });
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).settings.mine, true);
  writeJson(settings(early), { autoMemoryDirectory: '/elsewhere' });
  assert.match(again(), /early\.code-workspace.*names another folder, and it stays/);

  // The window goes with the copy.
  writeJson(delivers.file(dir), { state: 'landed', branch: 'prices', sha: sh(dir, ['rev-parse', 'HEAD']), url: 'U', base: 'main' });
  const gone = worktrees.worktree(Object.assign(worktrees.parseArgs(['remove', '--repo', dir]), { cwd: t.project, env }));
  assert.strictEqual(gone.code, 0, text(gone));
  assert.deepStrictEqual([fs.existsSync(file), fs.existsSync(early + '.code-workspace')], [false, true]);
});
