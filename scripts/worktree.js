#!/usr/bin/env node
'use strict';
// bstack · makes, lists and removes the copies of a product a change is built in. A change of a
// web project lives in a copy of its own from its first line to the day it lands, so the main
// checkout stays on its base branch and a pull request that waits for its checks holds nothing
// else back. DNexus, 2026-12-23: a pull request waits 11 minutes for its checks, 25 of them in
// three days; the agents made 12 copies by hand, one in a temporary folder, and 11 of changes
// that had landed were still on disk at 730 MB each.
//
//   node worktree.js add --branch <name> --base <branch> [--remote <name>] [--project <dir>] [--repo <dir>]
//   node worktree.js add --branch <name> --on <branch of a pull request that has not landed> [--project <dir>] [--repo <dir>]
//   node worktree.js list [--repo <dir>]
//   node worktree.js remove --repo <the copy>
//   node worktree.js remove --landed [--repo <dir>]
//   node worktree.js --status [--repo <dir>]
//
// `add` starts the branch from the base as the remote has it now (`--remote`), or from the local
// base. A change that needs the code of a pull request that has not landed starts from the
// branch of that one (`--on`): pr.js opens its pull request against that branch and moves it to
// the base once that one lands. A change that needs nothing of another never starts from one.
// A branch that was already there is taken as it is and never moved: `add` says what it holds
// and what it lacks of what it is said to depart from, and refuses one that holds the commits of
// a change that has not landed unless it is added on that one (`--on`).
// `remove` takes the copy of a change that landed and has nothing uncommitted, keeps its records
// in the git directory and deletes its branch when no commit of it would be lost and no other
// copy departs from it (a change built on it with `--on`): that branch goes with the last copy
// that departs from it. It never forces: what it does not remove it names, with the reason.
// The copy of a change the owner said to drop (`build.js drop`) is removed too, by its name:
// what is not committed in it by then is kept as a patch with its records before the folder
// goes, and its branch goes only when no other branch and no remote lacks a commit of it.
// The project says when a change gets a copy (`worktree` in .claude/bstack.json: `never`,
// `when-needed` or `always`); where it says `never`, `add` makes none.
// A project that lists its ports (`ports` in .claude/bstack.json) has each copy given its own
// (lib/ports.js): `add` says which, `--status` says them again to whoever starts the application
// by hand, and `remove` gives them back.
// `add` run from a project that names the product also writes in the git directory of the product which
// project it is of (lib/config.js), so a session opened in the copy finds it.
// Every command takes --repo <dir>: the copy, or any copy of the product. Without it, the product
// is the repository the command runs in, or the one the file of that repository names as its
// product (`product` in .claude/bstack.json): the copies asked about from the repository of a
// project are the ones of what it builds. DNexus, 2026-12-23: `list` run from the repository
// that names it answered that there was no copy, with 12 on disk.
// Exit code: 0 when the command did what it was asked.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const checks = require('./check.js');
const builds = require('./build.js');
const delivers = require('./pr.js');
const copies = require('./lib/copies.js');
const config = require('./lib/config.js');
const ports = require('./lib/ports.js');
const windows = require('./lib/window.js');

const SHOWN = 8;

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status === null ? 1 : r.status, out: (r.stdout || '').replace(/\s+$/, ''), err: (r.stderr || '').replace(/\s+$/, '') };
}
const gitOut = (root, args) => { const r = git(root, args); return r.status === 0 ? r.out : null; };
const hasBranch = (root, name) => gitOut(root, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + name]) !== null;
const refused = (what, why) => ({ code: 1, lines: ['Worktree: ' + what + ' - ' + why] });
const inside = (dir, parent) => { const rel = path.relative(parent, dir); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

// What the folder `dir` holds of the ports of the project, as lines. None when the project lists no port.
function portLines(dir, home, o) {
  const p = ports.of(dir, home, { listening: o.listening, env: o.env, now: o.now });
  if (!p) return [];
  if (p.problem) return ['Ports: ' + p.problem];
  const lines = [];
  const fixed = Object.entries(p.fixed).map(([k, v]) => v + ' (' + k + ')');
  if (Object.keys(p.env).length) {
    lines.push(p.slot === 0
      ? 'Ports: ' + ports.line(p) + ', the ones of the project: the main checkout keeps them, and every copy gets its own.'
      : 'Ports: ' + ports.line(p) + ', of this copy alone (copy ' + p.slot + ' of ' + p.main + '). check.js, build.js and proof.js set them for what they run; whoever starts the application by hand writes them in front of the command (`env ' + ports.line(p) + ' <command>`).' + (p.lent ? ports.LENT : ''));
  }
  if (fixed.length) lines.push('Ports: ' + fixed.join(' and ') + ' ' + (fixed.length === 1 ? 'is' : 'are') + ' written in the code and no variable changes ' + (fixed.length === 1 ? 'it' : 'them') + ': two copies cannot run what takes ' + (fixed.length === 1 ? 'it' : 'them') + ' at the same time. Making ' + (fixed.length === 1 ? 'it a variable' : 'them variables') + ' is a change of the product, and the owner\'s to ask for.');
  return lines;
}

function parseArgs(argv) {
  const o = { command: null, repo: null, branch: null, base: null, remote: null, on: null, landed: false, status: false, now: null, cwd: null, project: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = argv[++i];
    else if (a === '--branch') o.branch = argv[++i];
    else if (a === '--base') o.base = argv[++i];
    else if (a === '--remote') o.remote = argv[++i];
    else if (a === '--on') o.on = argv[++i];
    else if (a === '--project') o.project = argv[++i];
    else if (a === '--landed') o.landed = true;
    else if (a === '--status') o.status = true;
    else if (!a.startsWith('--') && o.command === null) o.command = a;
  }
  return o;
}

// What git ignores in the main checkout and the copy does not have: an install brings some of
// it back and nothing brings back the rest (a file of secrets, local data). Files first.
function notHere(main, dir) {
  const all = (gitOut(main, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory']) || '').split('\n')
    .filter((e) => e && e !== checks.WORK + '/' && !fs.existsSync(path.join(dir, e)));
  return all.filter((e) => !e.endsWith('/')).concat(all.filter((e) => e.endsWith('/')));
}

// Where a branch that was already there stands against what its change is said to depart from:
// { refusal } or { line }. `add` takes such a branch as it is, so what it holds is read before a
// record says what it departs from (audit of 2026-12-23): one made on the branch of a change that
// has not landed and added with --base had its review read the commits of that change as its own.
function standing(main, o, from, all) {
  const name = '"' + o.branch + '"';
  if (gitOut(main, ['merge-base', from, o.branch]) === null) return { refusal: name + ' already exists and shares no history with "' + from + '": it is the change of nothing here. A new change gets a new name.' };
  const count = (range) => Number(gitOut(main, ['rev-list', '--count', range]) || 0);
  const own = count(from + '..' + o.branch);
  const behind = count(o.branch + '..' + from);
  if (!o.on && own > 0) {
    // The copies built on this branch hold its commits too, and that is not this case: the
    // records say which they are, and so does a branch that holds all of this one and more.
    const tip = gitOut(main, ['rev-parse', o.branch]);
    const above = new Set([o.branch]);
    for (let grew = true; grew;) {
      grew = false;
      for (const c of all) {
        const made = c.main || c.gone || above.has(c.branch) ? null : copies.read(c.dir);
        if (made && made.branch === c.branch && (above.has(made.on) || above.has(made.from))) { above.add(c.branch); grew = true; }
      }
    }
    let below = null;
    for (const c of all) {
      if (c.gone || !c.branch || above.has(c.branch) || c.branch === o.base || delivers.NEVER.includes(c.branch)) continue;
      const shared = gitOut(main, ['merge-base', c.branch, o.branch]);
      if (shared === null || (shared === tip && gitOut(main, ['rev-parse', c.branch]) !== tip)) continue;
      // Only a branch a record of bstack knows as a change: a long-lived one is not "a change
      // that has not landed", and the line below says what the branch holds either way.
      const d = delivers.read(c.dir);
      const known = [copies.read(c.dir), builds.read(c.dir), d].some((r) => r && r.branch === c.branch);
      const n = known && !(d && d.branch === c.branch && d.state === 'landed') ? count(from + '..' + shared) : 0;
      if (n > 0 && (!below || n > below.n)) below = { c, n };
    }
    if (below) {
      return { refusal: name + ' already exists and holds ' + below.n + ' commit(s) of "' + below.c.branch + '" (' + below.c.dir + '), a change that has not landed: it was made on that branch. With --base, its review and its pull request would carry that change too. Give --on ' + below.c.branch + ' in place of --base.' };
    }
  }
  const lacks = !behind ? '' : o.on
    ? ' It lacks ' + behind + ' commit(s) of "' + o.on + '": the change it builds on is not all here. Merge "' + o.on + '" into it in this copy (`git merge ' + o.on + '`) before anything is built on it.'
    : ' It lacks ' + behind + ' commit(s) "' + from + '" has now: `pr.js open` refuses a branch that no longer merges with them without conflicts.';
  const holds = own
    ? name + ' holds ' + own + ' commit(s) "' + from + '" does not, since it departed from it at ' + String(gitOut(main, ['merge-base', from, o.branch])).slice(0, 8) + ': they are part of this change, and its review and its pull request carry them.'
    : behind ? name + ' holds no commit of its own.' : name + ' is where "' + from + '" is: it holds no commit of its own.';
  return { line: 'Existing: ' + holds + lacks };
}

function add(root, o) {
  const what = 'NOT ADDED';
  const main = copies.mainOf(root);
  if (config.worktree(config.home(main, o.project)) === 'never') return refused(what, 'this project works on one change at a time in its main checkout (`worktree` in ' + config.FILE + ' is `never`). Changing that is the owner\'s.');
  if (!o.branch) return refused(what, '`add` needs --branch <name>: the branch of the change, named as the recipe `build-<app>` of the project says.');
  if (git(main, ['check-ref-format', '--branch', o.branch]).status !== 0) return refused(what, '"' + o.branch + '" cannot be the name of a branch.');
  if (!o.on && !o.base) return refused(what, '`add` needs --base <branch>: the branch the pull request of this change merges into, as the recipe `pr-<app>` says (with --remote <name>, as that remote has it now). Or --on <branch>, when it needs the code of a pull request that has not landed.');
  if (delivers.NEVER.includes(o.branch) || o.branch === o.base || o.branch === o.on) return refused(what, '"' + o.branch + '" is a branch that is deployed or merged into. A change has a branch of its own.');
  const all = copies.list(main);
  const held = all.find((c) => c.branch === o.branch);
  if (held) {
    return refused(what, '"' + o.branch + '" is already checked out in ' + held.dir + (held.main
      ? ', the main checkout. A change that is under way there stays there until it lands; a new one gets a new branch.'
      : ': that is its copy. Work there, with `--repo ' + held.dir + '`.'));
  }

  let from;
  let parent = null;
  if (o.on) {
    if (!hasBranch(main, o.on)) return refused(what, '--on names "' + o.on + '", which is not a branch of ' + main + '.');
    const holder = all.find((c) => c.branch === o.on && !c.gone);
    const d = holder ? delivers.read(holder.dir) : null;
    if (d && d.branch === o.on && d.state === 'landed') return refused(what, '"' + o.on + '" already landed (' + d.url + '): its code is in the base. Leave --on out and give --base.');
    from = o.on;
    parent = { url: d && d.branch === o.on ? d.url : null, dir: holder ? holder.dir : null };
  } else if (o.remote) {
    if (git(main, ['fetch', '--quiet', o.remote, o.base]).status !== 0) return refused(what, '`git fetch ' + o.remote + ' ' + o.base + '` failed: the base cannot be read. Nothing was made.');
    from = o.remote + '/' + o.base;
  } else {
    from = o.base;
  }
  if (gitOut(main, ['rev-parse', '--verify', '--quiet', from + '^{commit}']) === null) return refused(what, '"' + from + '" is not a commit of ' + main + '.');

  const was = hasBranch(main, o.branch) ? standing(main, o, from, all) : null;
  if (was && was.refusal) return refused(what, was.refusal);

  const dir = copies.folderFor(main, o.branch);
  if (fs.existsSync(dir)) return refused(what, 'the folder ' + dir + ' already exists and git does not know it as a copy. Look at what it holds before anything else.');
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  // `--no-track`: a branch that follows the base would push to it with a bare `git push`.
  const made = was
    ? git(main, ['worktree', 'add', '--quiet', dir, o.branch])
    : git(main, ['worktree', 'add', '--quiet', '--no-track', '-b', o.branch, dir, from]);
  if (made.status !== 0) return { code: 1, lines: made.err.split('\n').slice(-6).map((l) => '  | ' + l).concat(['Worktree: ' + what + ' - `git worktree add` was refused.']) };
  const now = o.now || new Date();
  const home = config.home(main, o.project, o.cwd || undefined);
  const linked = config.link(main, home);
  copies.write(dir, { branch: o.branch, from, remote: o.remote || null, base: o.base || null, on: o.on || null, at: now.toISOString() });

  const at = String(gitOut(dir, ['rev-parse', 'HEAD'])).slice(0, 8);
  const lines = was
    ? ['Worktree: ADDED - ' + dir + ', on "' + o.branch + '", a branch that was already there and is taken as it is (' + at + '). Its change departs from ' + from + '.', was.line]
    : ['Worktree: ADDED - ' + dir + ', on "' + o.branch + '" from ' + from + ' (' + at + ').'];
  if (o.on) {
    lines.push('Stacked: it builds on "' + o.on + '"' + (parent.url ? ' (' + parent.url + ')' : '') + (parent.dir ? ', whose copy is ' + parent.dir : '') + '. `pr.js open` opens its pull request against that branch, so its page and its checks are of this change alone, and `pr.js merge` moves it to the base once that one has landed. It cannot merge before that one.');
  }
  if (o.remote && hasBranch(main, o.base)) {
    const ahead = Number(gitOut(main, ['rev-list', '--count', from + '..' + o.base]) || 0);
    if (ahead > 0) lines.push('Note: the local "' + o.base + '" of ' + main + ' has ' + ahead + ' commit(s) that "' + from + '" does not. They are not in this copy: a pull request carries only what departs from the remote.');
  }
  // Read before the window is prepared: what that writes in the copy is not what the copy lacks.
  const missing = notHere(main, dir);
  const win = linked ? windows.prepare(dir, home, o.env) : null;
  const given = portLines(dir, home, o);
  lines.push('Prepare: this copy holds only what git tracks' + (missing.length
    ? '. In the main checkout and not here: ' + missing.slice(0, SHOWN).join(', ') + (missing.length > SHOWN ? ' and ' + (missing.length - SHOWN) + ' more' : '')
    : '') + '. The recipe `build-<app>` of the project says how a copy is made ready (the install, the files git ignores' + (given.length ? ').' : ', its own ports).'));
  lines.push.apply(lines, given);
  // Only a session of the product itself can enter the copy: the tool takes the worktrees of its
  // own repository and no other (2026-12-23).
  const here = config.repoOf(o.cwd || process.cwd());
  if (here && copies.same(here, main) && copies.same(home, main)) {
    lines.push('Optional: this session goes on from here with `--repo`. When the owner prefers a session for this change alone, they open a new tab (`Claude Code: Open in New Tab`) and ask it to enter the copy: the `EnterWorktree` tool, with `path` ' + dir + '.');
  }
  if (linked) lines.push('Optional: this session goes on from here with `--repo`. When the owner prefers a window for this change alone, they open ' + win.file + ' (`code <that file>`): a window with the copy and the project, where Claude Code has the recipes' + (win.memory ? '' : ' and the memory') + ' of the project and is told to read its `CLAUDE.md`. bstack reads there the file of ' + home + ', its specs, its handoffs and its record of the client, and speaks of this change only.' + (win.memory ? ' The memory there is not the one of the project: ' + win.memory + '.' : '') + ' It is merged and its copy is removed from ' + home + '.');
  lines.push('Next: every script and every agent of this change takes this folder as the repository (`--repo ' + dir + '`); the session stays where it is. With another change under way, each message to the owner opens with the name of the change it is about. Its review departs from "' + from + '": `review.js start` reads that from here when no --base is given.');
  return { code: 0, lines };
}

// What the records of a copy say about it: { state, text, url, branch }.
function stateOf(c) {
  if (c.gone) return { state: 'gone', text: 'its folder is no longer there: `git worktree prune` makes git forget it' };
  const d = delivers.read(c.dir);
  const run = builds.read(c.dir);
  const newer = Boolean(run && c.branch && run.branch === c.branch && !(d && d.branch === c.branch));
  if (d && d.state === 'landed' && !newer) return { state: 'landed', text: 'landed (' + d.url + ')', d };
  if (d && d.state !== 'landed' && !newer) return { state: 'delivered', text: 'pull request ' + d.url + ' ' + d.state + ', checks ' + (d.ci || 'not read') + (d.on ? ', builds on ' + d.on.url : ''), d };
  if (run && (!c.branch || run.branch === c.branch)) return { state: 'building', text: (run.state === 'closed' ? 'a closed ' : 'an open ') + (run.kind === builds.FIX ? 'fix: "' + run.asked + '"' : 'build of ' + run.specFile) };
  const gone = builds.dropped(c.dir);
  if (gone && gone.branch === c.branch) return { state: 'dropped', text: 'dropped on ' + String(gone.at).slice(0, 10) + ' at the owner\'s request ("' + gone.asked + '")', gone };
  return { state: 'none', text: 'no record of bstack says what it is' };
}
const dirty = (dir) => (gitOut(dir, ['-c', 'core.quotepath=off', 'status', '--porcelain', '--untracked-files=all']) || '').split('\n').filter(Boolean).map((l) => l.slice(3));
const real = (d) => { try { return fs.realpathSync(d); } catch (_) { return path.resolve(d); } };
const TEMPORARY = [os.tmpdir(), '/tmp', '/private/tmp'].map(real);
const temporary = (dir) => TEMPORARY.some((t) => inside(real(dir), t));

function list(root) {
  const main = copies.mainOf(root);
  const all = copies.list(main);
  const lines = [];
  const count = { landed: 0, clean: 0, dropped: 0, live: 0, none: 0 };
  for (const c of all) {
    if (c.main) { lines.push('  ' + c.dir + '  "' + (c.branch || 'detached') + '"  the main checkout'); continue; }
    const s = stateOf(c);
    const left = c.gone ? [] : dirty(c.dir);
    if (s.state === 'landed') { count.landed++; if (!left.length) count.clean++; } else if (s.state === 'dropped') count.dropped++; else if (s.state === 'none' || s.state === 'gone') count.none++; else count.live++;
    lines.push('  ' + c.dir + '  "' + (c.branch || 'detached') + '"  ' + s.text + (left.length ? ', ' + left.length + ' file(s) not committed' : '') +
      (!c.gone && temporary(c.dir) ? ' - in a temporary folder: a restart deletes it with its records' : ''));
  }
  const n = all.length - 1;
  lines.push(n <= 0 ? 'Worktree: NONE - ' + main + ' has no copy besides the main checkout.'
    : 'Worktree: ' + n + ' cop' + (n === 1 ? 'y' : 'ies') + ' of ' + main + ': ' + count.landed + ' of changes that landed' + (count.clean ? ' (`remove --landed` removes the ' + count.clean + ' with nothing uncommitted)' : '') +
      (count.dropped ? ', ' + count.dropped + ' of changes that were dropped (`remove --repo <the copy>` removes each)' : '') +
      ', ' + count.live + ' under way, ' + count.none + ' that no record explains.');
  return { code: 0, lines };
}

const { departing } = copies;

// Removes one copy, or says why it stays: { removed, line }.
function removeOne(main, c, o) {
  const stays = (why) => ({ removed: false, line: '  stays    ' + c.dir + ' - ' + why });
  if (c.main) return stays('it is the main checkout');
  const s = stateOf(c);
  if (s.state === 'gone') return stays(s.text);
  if (s.state === 'dropped') return o.landed ? stays(s.text + '. `remove --landed` takes only what landed: `worktree.js remove --repo ' + c.dir + '` removes this one') : removeDropped(main, c, s, o);
  if (s.state !== 'landed') return stays(s.text + '. Only the copy of a change that landed, or that the owner said to drop, is removed here. When they say to drop this one: `build.js drop --asked "<their words>" --repo ' + c.dir + '`, then this again');
  const left = dirty(c.dir);
  if (left.length) return stays(left.length + ' file(s) not committed (' + left.slice(0, 5).join(', ') + (left.length > 5 ? '...' : '') + '). A removed copy is recovered from its branch; what was never committed is not');
  if (inside(path.resolve(o.cwd || process.cwd()), c.dir)) return stays('this command runs from inside it. Run it from another folder');

  // The records leave with the folder git keeps for the copy: what a proof captured and what a
  // review found are kept where every copy can read them.
  const own = path.dirname(checks.stampFile(c.dir));
  const kept = path.join(checks.recordDirs(main).common, 'landed', String(s.d.branch).replace(/[^\w.-]+/g, '-') + '-' + String(s.d.landedAt || s.d.at || '').slice(0, 10));
  try { if (fs.existsSync(own) && !fs.existsSync(kept)) { fs.mkdirSync(path.dirname(kept), { recursive: true }); fs.cpSync(own, kept, { recursive: true }); } } catch (_) { return stays('its records could not be copied to ' + kept); }
  // Its name in the file of the ports is read while the folder is still there, and so is the
  // branch it was built on.
  const held = Boolean(ports.read(o.env).copies[ports.keyOf(c.dir)]);
  const made = copies.read(c.dir);
  const gone = git(main, ['worktree', 'remove', c.dir]);
  if (gone.status !== 0) return stays('`git worktree remove` was refused: ' + gone.err.split('\n').pop());
  windows.forget(c.dir);
  if (held) ports.prune(o.env);
  const freed = held ? ' Its ports are free again.' : '';

  // The branch goes only when no commit of it would be lost: it is in the base it landed in, or
  // git itself sees it merged, in the branch it follows or in the one the main checkout is on.
  // After a squash the base holds none of its commits: it goes when all of them were pushed.
  // It stays too while a copy departs from it: the change built on this one is reviewed from
  // this branch, and without it `review.js start` has nothing to read from and the review that
  // change already has covers it no more (audit of 2026-12-23).
  const baseRef = s.d.remote && s.d.base ? s.d.remote + '/' + s.d.base : null;
  const inBase = (name) => Boolean(baseRef) && git(main, ['merge-base', '--is-ancestor', name, baseRef]).status === 0;
  const free = (name) => hasBranch(main, name) && !copies.list(main).some((x) => x.branch === name);
  let branch = '';
  if (free(s.d.branch)) {
    const on = departing(main, s.d.branch);
    if (on.length) {
      branch = ' Its branch "' + s.d.branch + '" stays: ' + on.map((x) => x.dir + ' ("' + x.branch + '")').join(' and ') + ' depart' + (on.length === 1 ? 's' : '') + ' from it, and the review of ' + (on.length === 1 ? 'that change' : 'each') + ' reads what it adds from there. It goes when ' + (on.length === 1 ? 'that copy' : 'the last of them') + ' is removed.';
    } else {
      // Outside the base, git deletes a branch whose commits are all in the one it follows: the
      // one `pr.js open` pushed. After a squash that is why it goes, and the line says that, not
      // that the base holds its commits (audit of 2026-12-23).
      const whole = inBase(s.d.branch);
      const follows = whole ? null : gitOut(main, ['rev-parse', '--abbrev-ref', s.d.branch + '@{upstream}']);
      const pushed = Boolean(follows) && git(main, ['merge-base', '--is-ancestor', s.d.branch, follows]).status === 0;
      const deleted = git(main, ['branch', whole ? '-D' : '-d', s.d.branch]).status === 0;
      branch = ' Its branch "' + s.d.branch + '" ' + (!deleted ? 'stays: git does not see it merged (a squash rewrites the commits).'
        : whole ? 'is deleted: every commit of it is in the base.'
          : pushed ? 'is deleted: the base holds this change as other commits (a squash rewrites them), and "' + follows + '" holds every commit of the branch, as it was pushed.'
            : 'is deleted: git sees every commit of it in the branch the main checkout is on.');
    }
  }
  // The branch this change was built on stayed for it. With no copy on it and none that departs
  // from it any more, it goes now, and only when the base holds every commit of it.
  const below = made && made.branch === s.d.branch ? made.on : null;
  if (below && below !== s.d.base && !delivers.NEVER.includes(below) && free(below) && !departing(main, below).length) {
    branch += inBase(below) && git(main, ['branch', '-D', below]).status === 0
      ? ' The branch it was built on, "' + below + '", is deleted too: every commit of it is in the base and no copy departs from it any more.'
      : ' The branch it was built on, "' + below + '", stays: git does not see its commits in ' + (baseRef ? '"' + baseRef + '"' : 'the base') + ' (a squash rewrites them).';
  }
  return { removed: true, line: '  removed  ' + c.dir + ' - ' + s.text + '. Records kept in ' + kept + '.' + branch + freed };
}

// Removes the copy of a change the owner said to drop: { removed, line }. `build.js drop` kept
// its records and what was not committed then. What is not committed now is kept again, as the
// same patch, before the folder goes: that is the one case this script forces git, and only once
// the patch is written. The branch goes when no commit of it would be lost, and stays otherwise.
function removeDropped(main, c, s, o) {
  const stays = (why) => ({ removed: false, line: '  stays    ' + c.dir + ' - ' + why });
  if (inside(path.resolve(o.cwd || process.cwd()), c.dir)) return stays('this command runs from inside it. Run it from another folder');
  const kept = s.gone.kept;
  const left = dirty(c.dir);
  let saved = '';
  if (left.length) {
    const k = builds.keep(c.dir, kept);
    if (k.error) return stays(left.length + ' file(s) not committed, and they could not be kept as a patch in ' + kept + ' (' + k.error + '). Nothing was removed');
    // No patch: what git lists as changed would commit to the very tree of the branch.
    if (k.patch) saved = ' What was not committed (' + left.slice(0, 5).join(', ') + (left.length > 5 ? '...' : '') + ') is kept as ' + k.patch + ': `git apply` on ' + String(gitOut(c.dir, ['rev-parse', 'HEAD'])).slice(0, 8) + ' brings it back.';
  }
  // What was written in the copy after the drop leaves with it: nothing kept is written over.
  const own = path.dirname(checks.stampFile(c.dir));
  try { if (fs.existsSync(own)) fs.cpSync(own, kept, { recursive: true, force: false }); } catch (_) { return stays('its records could not be copied to ' + kept); }
  const held = Boolean(ports.read(o.env).copies[ports.keyOf(c.dir)]);
  const made = copies.read(c.dir);
  const gone = git(main, ['worktree', 'remove'].concat(left.length ? ['--force'] : [], [c.dir]));
  if (gone.status !== 0) return stays('`git worktree remove` was refused: ' + gone.err.split('\n').pop());
  windows.forget(c.dir);
  if (held) ports.prune(o.env);

  const free = (name) => hasBranch(main, name) && !copies.list(main).some((x) => x.branch === name);
  const settle = (name, whose) => {
    const on = departing(main, name);
    if (on.length) return ' ' + whose + ' stays: ' + on.map((x) => x.dir + ' ("' + x.branch + '")').join(' and ') + ' depart' + (on.length === 1 ? 's' : '') + ' from it.';
    const lost = builds.wouldLose(builds.onlyOn(main, name));
    if (lost) return ' ' + whose + ' stays: ' + lost + '. ' + builds.THEIRS(name) + '.';
    return git(main, ['branch', '-D', name]).status === 0 ? ' ' + whose + ' is deleted: every commit of it is in another branch or in a remote.' : ' ' + whose + ' stays: git refused to delete it.';
  };
  let branch = free(c.branch) ? settle(c.branch, 'Its branch "' + c.branch + '"') : '';
  // The branch this change was built on may have stayed for it alone. Nothing here says where
  // that one landed, so it is named and left: no branch of another change is deleted on a guess.
  const below = made && made.branch === c.branch ? made.on : null;
  if (below && !delivers.NEVER.includes(below) && free(below) && !departing(main, below).length) branch += ' The branch it was built on, "' + below + '", stays where it is: no copy departs from it any more, and whether it goes is the owner\'s to say.';
  return { removed: true, line: '  removed  ' + c.dir + ' - ' + s.text + '. Records kept in ' + kept + '.' + saved + branch + (held ? ' Its ports are free again.' : '') };
}

function remove(root, o) {
  const main = copies.mainOf(root);
  const all = copies.list(main);
  if (o.landed) {
    const done = all.filter((c) => !c.main).map((c) => removeOne(main, c, o));
    const n = done.filter((r) => r.removed).length;
    return { code: 0, lines: done.map((r) => r.line).concat(['Worktree: ' + (n ? 'REMOVED' : 'NOTHING REMOVED') + ' - ' + n + ' of ' + done.length + ' cop' + (done.length === 1 ? 'y' : 'ies') + ' of ' + main + '. What stays says why.']) };
  }
  const c = all.find((x) => copies.same(x.dir, root));
  if (!c || c.main) return refused('NOT REMOVED', root + ' is the main checkout. Name the copy with --repo <dir>, or use `remove --landed` for every copy of a change that landed.');
  const r = removeOne(main, c, o);
  return { code: r.removed ? 0 : 1, lines: [r.line, 'Worktree: ' + (r.removed ? 'REMOVED' : 'NOT REMOVED') + ' - ' + c.dir + '.'] };
}

function status(root, o) {
  const given = portLines(root, config.home(root, o.project, o.cwd || undefined), o);
  if (copies.isMain(root)) return { code: 1, lines: given.concat(['Worktree: MAIN - ' + root + ' is the main checkout. `list` shows its copies.']) };
  const c = copies.read(root);
  if (!c) return { code: 1, lines: given.concat(['Worktree: UNKNOWN - ' + root + ' is a copy this script did not make: no record says what it departs from.']) };
  return { code: 0, lines: given.concat(['Worktree: ' + root + ', on "' + c.branch + '" from ' + c.from + (c.on ? ', and it builds on "' + c.on + '"' : '') + '.']) };
}

// The repository the command is about: { root }, or { problem }. The one it was told (`--repo`),
// or the product of the repository it runs in.
function place(o) {
  const outside = (dir) => ({ problem: dir + ' is not inside a git repository.' });
  if (o.repo) { const root = checks.repoRoot(path.resolve(o.repo)); return root ? { root } : outside(path.resolve(o.repo)); }
  const cwd = path.resolve(o.cwd || process.cwd());
  const here = checks.repoRoot(cwd);
  if (!here) return outside(cwd);
  const named = config.product(here);
  if (!named) return { root: here };
  const root = checks.repoRoot(named);
  return root ? { root } : { problem: 'the product named in ' + path.join(here, config.FILE) + ' (' + named + ') is not a git repository. Fix the file, or name the repository with --repo <dir>.' };
}

function worktree(o) {
  const at = place(o);
  if (at.problem) return { code: 1, lines: ['Worktree: ' + at.problem] };
  const root = at.root;
  if (o.status) return status(root, o);
  if (o.command === 'add') return add(root, o);
  if (o.command === 'list') return list(root);
  if (o.command === 'remove') return remove(root, o);
  return { code: 1, lines: ['Worktree: ' + require('./lib/help.js').unknown(o.command, 'add, list, remove or --status')] };
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const result = worktree(parseArgs(process.argv.slice(2)));
  process.stdout.write(result.lines.filter(Boolean).join('\n') + '\n');
  process.exit(result.code);
}

module.exports = { worktree, parseArgs, stateOf };
