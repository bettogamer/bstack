#!/usr/bin/env node
'use strict';
// bstack · runs the check of the project and stamps the result.
// The technology of the project says what a full check is (lib/tech.js). In a web project it is
// the `check:full` script of its package.json (lint, types, unit, build, integration, end-to-end:
// whatever it has). In an addon it is the chain of tech/wow/check.js: `luac -p`, luacheck,
// taintlint and the tests. This script adds nothing to either. It runs it, shows only what
// failed, and when the run is green it records WHICH CODE was checked, so that the pull request
// gate can tell a checked tree from an unchecked one.
//
//   node check.js [--repo <dir>] [--quick] [--max-lines <n>] [--status]
//   web:    [--script <name>]
//   addon:  [--only luac,luacheck,taintlint,tests] [file.lua ...]
//   a project that says what the check of one change is:  [--base <ref>] [--full]
//
// A project that says what the check of one change is (`check.change` in its .claude/bstack.json,
// lib/config.js) gets that check and not the full one: the commands it says always run, and the
// ones it says run when the change touches a path. The paths a project names are its tests, one
// rule for each kind (`{files}` hands a command the ones the change wrote or edited): a change
// closes on the quick check and on its own tests, the way a person runs the tests they have just
// written, and the whole product runs once, when the change is delivered. What the change touches
// is every file that differs between the point it departs from and the code as it is: --base
// names that point (the base branch as the remote has it), and a copy made by worktree.js already
// knows it. A file no rule names asks for nothing more: a map from every folder of the product to
// the tests that cover it sent 29 of 53 changes of the pilot project to the full check, 8 of its
// 9 features, and missed the folders nobody added (DNexus, 2026-12-20 to 30). A file that looks
// like a test and that no rule names is said in `Tests not run:`. The full check runs all the
// same when nothing says the base, when nothing differs from it, or when a file is one the
// project calls shared. The lines `Change:`, `Ran:` and `Not run:` say what was run and why, and
// what was left out. Its stamp closes a build and opens a walk and a delivery like the one of the
// full check, and says the full check did not run. --full runs the full check whatever the
// project says: once for each change, when it is delivered (pr.js says when, and a local merge
// waits for it), on the base branch to pay what landed without it, and before anything is
// published.
// A project that names another command (`check.command` in its .claude/bstack.json) has that one
// check, whatever its technology: it is run through the shell at the root of the repository, and
// --quick runs the same.
// Web: without --script it runs `check:full`. A project that only has `check` gets that one run
// and a PARTIAL verdict: green, but not a stamp the gate accepts. --quick runs `check` on purpose:
// its stamp is enough to close a fix (scripts/build.js), and for nothing else.
// Addon: there is one check, and it takes seconds, so --quick runs the same chain and its stamp
// is a full one. With files, luac and luacheck look at those files alone; with --only, only those
// stages run. Either is a part of the check: it says so, and it leaves no stamp.
// A project that lists its ports (`ports` in .claude/bstack.json, lib/ports.js): what is run gets
// the ports of the copy it runs in, as variables. When a program already listens on one, the
// full check does not run: it would fail, or test a program that is not this code. It says which
// program, and stops none. The quick check says it and runs.
// --status runs nothing and says whether the code as it is now carries a stamp.
// Exit code: 0 for PASS (and for a part of the chain that was asked for and is green), 1 for
// anything else.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const tech = require('./lib/tech.js');
const config = require('./lib/config.js');
const ports = require('./lib/ports.js');
const { glob } = require('./lib/glob.js');
const owed = require('./lib/owed.js');

const { FULL, QUICK, scripts } = tech;
// What the stamp of an addon names: the chain of tech/wow/check.js, which is its full check.
const CHAIN = 'chain';
// What the stamp of the check of one change names, and where a command takes the files that matched.
const CHANGE = 'change';
const FILES = '{files}';
const MAX_LINES = 40;

function git(root, args, env) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8', env: env || process.env });
  return r.status === 0 ? r.stdout.trim() : null;
}

const repoRoot = (dir) => git(dir, ['rev-parse', '--show-toplevel']);

function packageManager(root) {
  try {
    const pm = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).packageManager;
    const name = typeof pm === 'string' ? pm.split('@')[0] : '';
    if (['pnpm', 'yarn', 'bun', 'npm'].includes(name)) return name;
  } catch (_) { /* fall through to the lockfile */ }
  for (const [file, name] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lockb', 'bun'], ['bun.lock', 'bun']]) {
    if (fs.existsSync(path.join(root, file))) return name;
  }
  return 'npm';
}

// The identity of the code as it is on disk: the tree git would write if everything that is not
// ignored were committed now. A check that ran before `git commit` still stands after it, and a
// single edited byte gives another tree. Uses a throwaway index: the real one is not touched.
// The copy keeps the date of the real index. git believes the size and the date of a file only
// when the file is older than the index, and reads it otherwise; a copy dated now made a file
// that was rewritten in the second of its commit, to the same size, look untouched.
function workingTree(root) {
  const tmp = path.join(os.tmpdir(), 'bstack-index-' + process.pid + '-' + Date.now());
  try {
    const index = git(root, ['rev-parse', '--git-path', 'index']);
    if (index !== null) {
      const real = path.resolve(root, index);
      if (fs.existsSync(real)) {
        const { atime, mtime } = fs.statSync(real);
        fs.copyFileSync(real, tmp);
        fs.utimesSync(tmp, atime, mtime);
      }
    }
    const env = Object.assign({}, process.env, { GIT_INDEX_FILE: tmp });
    if (git(root, ['add', '-A'], env) === null) return null;
    return git(root, ['write-tree'], env);
  } finally {
    try { fs.unlinkSync(tmp); } catch (_) { /* nothing to remove */ }
  }
}

const headTree = (root) => git(root, ['rev-parse', 'HEAD^{tree}']);

// What the application never runs: the recipes and configuration of `.claude/`, and the Markdown
// of `docs/` (specs, plans, notes). A commit that touches only these leaves a check, a walk and
// a closed build standing. An edit to the criteria of a spec is caught by the spec, not here.
const notCode = (file) => file.startsWith('.claude/') || (file.startsWith('docs/') && file.endsWith('.md'));
// The script file an addon rewrites for each proof in the game (`proof.script` of its project
// file) is not the product either: it says what the owner is asked, it is written after the
// check and it never reaches a release. null when the project names none.
function proofScript(root) {
  const named = config.proof(config.home(root)).script;
  return named ? named.replace(/\\/g, '/').replace(/^\.\//, '') : null;
}
// Are two trees the same code? Equal, or apart only in files the application never runs.
function sameCode(root, a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const names = git(root, ['diff', '--name-only', '--no-renames', a, b]);
  if (names === null || names === '') return false;
  const script = proofScript(root);
  return names.split('\n').every((n) => notCode(n.trim()) || n.trim() === script);
}

// The records of a change live inside the git directory: never committed, and found the same
// way by every script and by the hooks. A copy made with `git worktree` keeps its own; the
// notes of the walks are of the repository, whichever copy saw them. `WORK` is the folder of the
// working tree where an agent writes what it cannot write inside the git directory.
const RECORDS = 'bstack';
const WORK = '.bstack';
// Until 2027-02-20 (tests/names.test.js). A version before 0.24.0 kept the records in
// `bstack-web/`, some under the name their step had then. The first script that runs moves
// them, once: the folder, those names and the paths the records hold, so that a change that was
// open goes on where it was. A folder of today that is already there is never written over.
const BEFORE = { records: 'bstack-web', work: '.bstack-web', names: { 'walk.json': 'proof.json', 'walk-run.json': 'proof-run.json', walk: 'proof', 'deliver.json': 'pr.json', 'deliver-body.md': 'pr-body.md' } };
// A separator as JSON writes it, and what ends a folder name there.
const SEP = '(/|\\\\\\\\)';
const END = '(?=/|\\\\|")';
const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The paths a record holds are rewritten only where they name the folder that moved: the one
// called `bstack-web` inside `inside`, the folder of git it was in.
function moveBefore(root, dirs) {
  for (const to of new Set([dirs.own, dirs.common])) {
    const from = path.join(path.dirname(to), BEFORE.records);
    if (fs.existsSync(to) || !fs.existsSync(from)) continue;
    fs.renameSync(from, to);
    for (const [was, now] of Object.entries(BEFORE.names)) {
      if (fs.existsSync(path.join(to, was)) && !fs.existsSync(path.join(to, now))) fs.renameSync(path.join(to, was), path.join(to, now));
    }
    const inside = path.basename(path.dirname(to));
    const moved = SEP + literal(inside) + SEP + BEFORE.records;
    const held = [
      [new RegExp(moved + SEP + 'walk' + END, 'g'), (m, a, b, c) => a + inside + b + RECORDS + c + BEFORE.names.walk],
      [new RegExp(moved + END, 'g'), (m, a, b) => a + inside + b + RECORDS],
      [new RegExp(SEP + literal(BEFORE.work) + END, 'g'), (m, a) => a + WORK],
    ];
    for (const name of fs.readdirSync(to).filter((n) => n.endsWith('.json'))) {
      const text = fs.readFileSync(path.join(to, name), 'utf8');
      const now = held.reduce((t, [re, put]) => t.replace(re, put), text);
      if (now !== text) fs.writeFileSync(path.join(to, name), now);
    }
  }
  const work = path.join(root, BEFORE.work);
  if (fs.existsSync(work) && !fs.existsSync(path.join(root, WORK))) { fs.renameSync(work, path.join(root, WORK)); ignoreWork(root); }
}

// Tells this clone, and only this clone, to ignore the work folder. Nothing is committed.
function ignoreWork(root) {
  const rel = git(root, ['rev-parse', '--git-path', 'info/exclude']);
  if (rel === null) return;
  const file = path.resolve(root, rel);
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { text = ''; }
  if (text.split(/\r?\n/).includes(WORK + '/')) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text + (text === '' || text.endsWith('\n') ? '' : '\n') + WORK + '/\n');
}

// Where the records are: { own, common }, the folder of this copy and the one of the repository
// (the same one outside a copy made with `git worktree`). null outside a repository.
function recordDirs(root) {
  const out = git(root, ['rev-parse', '--git-path', RECORDS, '--git-common-dir']);
  if (out === null) return null;
  const [own, common] = out.split(/\r?\n/);
  const dirs = { own: path.resolve(root, own), common: path.join(path.resolve(root, common), RECORDS) };
  try { moveBefore(root, dirs); } catch (_) { /* what could not be moved stays where it was */ }
  return dirs;
}
function stampFile(root) {
  const dirs = recordDirs(root);
  return dirs === null ? null : path.join(dirs.own, 'check.json');
}
function readStamp(root) {
  try { return JSON.parse(fs.readFileSync(stampFile(root), 'utf8')); } catch (_) { return null; }
}
function writeStamp(root, stamp) {
  const file = stampFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(stamp, null, 2) + '\n');
}

// Does `tree` carry a green stamp of the full check? Returns { ok, why }. With `quick`, a stamp
// of the quick check counts too: that is what a fix is closed, read and walked on.
function stampCovers(root, tree, quick) {
  const stamp = readStamp(root);
  if (!stamp) return { ok: false, why: 'no check has been recorded for this repository' };
  const ofChange = stamp.change === true;
  if (!(stamp.full === true || stamp.script === FULL) && !ofChange && !(quick && stamp.script === QUICK)) return { ok: false, why: 'the last recorded check ran "' + stamp.script + '", not "' + FULL + '"' };
  if (!sameCode(root, stamp.tree, tree)) return { ok: false, why: 'the code changed after the last green check (' + String(stamp.at).slice(0, 16) + ')' };
  if (stamp.script === QUICK && stamp.full !== true) return { ok: true, quick: true, why: 'green ' + stamp.script + ' recorded ' + String(stamp.at).slice(0, 16) };
  if (ofChange) return { ok: true, change: true, why: 'green check of the change recorded ' + String(stamp.at).slice(0, 16) + ' (' + some((stamp.ran || []).length, 'command') + '; the full check did not run)' };
  return { ok: true, why: 'green ' + stamp.script + ' recorded ' + String(stamp.at).slice(0, 16) + without(stamp.without) };
}
const some = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
// Does `tree` carry a green stamp of the full check itself? The check of a change and the quick
// check close a change, and neither ran the whole product: a local merge waits for this one
// (pr.js). Returns { ok, why }.
function fullCovers(root, tree) {
  const cover = stampCovers(root, tree, true);
  if (!cover.ok) return cover;
  if (cover.change) return { ok: false, why: 'what is recorded for this code is the check of the change, and the full check did not run' };
  if (cover.quick) return { ok: false, why: 'what is recorded for this code is the quick check, and the full check did not run' };
  return cover;
}
// The check of a change read what the change touches from a point of a base. Does that hold for
// a change that departs from `ref`? null when it does (or the stamp is of another kind), or why
// not. A point further back holds: it reads more files as touched, never fewer.
function offBase(root, ref) {
  const stamp = readStamp(root);
  if (!stamp || stamp.change !== true) return null;
  const from = git(root, ['merge-base', ref, 'HEAD']);
  if (from !== null && (from === stamp.mergeBase || git(root, ['merge-base', '--is-ancestor', String(stamp.mergeBase), from]) !== null)) return null;
  return 'the check of this change read what it touches from "' + stamp.base + '" (' + String(stamp.mergeBase).slice(0, 8) + '), and the change departs from "' + ref + '"' + (from ? ' at ' + from.slice(0, 8) : '') + ': run `check.js --base ' + ref + '`';
}
// A green full check of this very code stands: a lesser check that runs after it is green too,
// and does not take its place. A change-check run between the full check of a delivery and its
// merge would otherwise send the whole product to run again.
const fullStands = (root, tree) => { const s = readStamp(root); return Boolean(s && tree && (s.full === true || s.script === FULL) && s.tree === tree); };
// The stages a green chain did not have, because the machine lacks a tool it can work without.
const without = (stages) => (Array.isArray(stages) && stages.length ? ', without ' + stages.join(', ') : '');

const tail = (text, n) => { const lines = text.replace(/\s+$/, '').split('\n'); return lines.slice(-n).join('\n'); };

// `maxLines` is null when nobody gave it: each technology has its own number. A word that is not
// an option is a file, for the technologies that check one file (an addon).
function parseArgs(argv) {
  const o = { repo: process.cwd(), script: null, quick: false, maxLines: null, status: false, only: null, files: [], base: null, full: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') o.repo = argv[++i];
    else if (argv[i] === '--script') o.script = argv[++i];
    else if (argv[i] === '--max-lines') o.maxLines = Math.max(1, parseInt(argv[++i], 10) || 0) || null;
    else if (argv[i] === '--only') o.only = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (argv[i] === '--quick') o.quick = true;
    else if (argv[i] === '--base') o.base = argv[++i];
    else if (argv[i] === '--full') o.full = true;
    else if (argv[i] === '--status') o.status = true;
    else if (!argv[i].startsWith('--')) o.files.push(path.resolve(argv[i]));
  }
  return o;
}

// Runs the check of the repository `opts.repo` is in. `run` is injectable so that tests need
// neither pnpm nor Lua: `run(command, args, root, env)` gives { status, output } in a web project
// and { status, missing, lines } in an addon. `env` is the environment of what is run: the one
// of this process, with the ports of the copy when the project lists them.
function check(opts, run) {
  const root = repoRoot(path.resolve(opts.repo));
  if (!root) return { code: 1, lines: ['Verdict: BLOCKED - ' + path.resolve(opts.repo) + ' is not inside a git repository.'] };
  const home = config.home(root);
  const command = config.checkCommand(home);
  // A package.json that declares no check is still asked first: what it lacks is said by name.
  const kind = scripts(root) !== null ? tech.WEB : tech.of(root);
  if (!command && kind === null) return { code: 1, lines: ['Verdict: BLOCKED - ' + root + ' has no package.json and no .toc of its own, and ' + config.project(home).named + ' names no `check.command`: nothing here says what a check is.'] };

  if (opts.status) {
    const cover = stampCovers(root, workingTree(root));
    return { code: cover.ok ? 0 : 1, lines: ['Verdict: ' + (cover.ok ? 'PASS - ' : 'NOT CHECKED - ') + cover.why + '.'] };
  }
  if (!command && kind === tech.WOW) return addonCheck(root, opts, run);
  const pre = ports.before(root, home, { listening: opts.listening, env: opts.env });
  const full = !opts.quick && (Boolean(command) || !opts.script || opts.script === FULL);
  if (pre.busy.length && full) {
    return { code: 1, lines: pre.lines.concat(pre.busy.map((b) => 'Ports: ' + ports.said(b) + '. ' + ports.advice(b)),
      ['Verdict: BLOCKED - ' + pre.busy.length + ' port(s) this check takes ' + (pre.busy.length === 1 ? 'is' : 'are') + ' in use, so nothing was run: it would fail there, or test a program that is not this code.']) };
  }
  const told = pre.lines.concat(pre.busy.map((b) => 'Ports: ' + ports.said(b) + '. This check ran all the same: if it failed on that port, that is why.'));
  const scope = full && !opts.full && !opts.script ? scopeOf(root, home, opts) : null;
  if (scope && !scope.whole) {
    const c = changeCheck(root, opts, scope, { named: config.project(home).named, full: command ? '`' + command + '`' : '"' + FULL + '"' }, run || shellRun, ports.environment(pre, opts.env));
    return { code: c.code, lines: told.concat(c.lines) };
  }
  if (scope) told.push('Change: the full check runs - ' + scope.whole + '.');
  const r = command ? commandCheck(root, opts, command, config.project(home).named, run || shellRun, ports.environment(pre, opts.env)) : webCheck(root, opts, run || spawnRun, ports.environment(pre, opts.env));
  // A green full check pays what the changes this code holds were owed (lib/owed.js).
  const paid = r.code === 0 && full ? owed.paidBy(root, 'HEAD') : [];
  if (paid.length) r.lines.splice(r.lines.length - 1, 0, 'Full check: paid for ' + some(paid.length, 'change') + ' that landed without it, since this code holds ' + (paid.length === 1 ? 'it' : 'them') + ': ' + paid.map(owed.named).join(', ') + '.');
  return { code: r.code, lines: told.concat(r.lines) };
}

// What worktree.js wrote down as the point the copy `root` departs from, or null.
function copyBase(root) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(path.dirname(stampFile(root)), 'worktree.json'), 'utf8'));
    return c && c.branch === git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) && typeof c.from === 'string' && c.from ? c.from : null;
  } catch (_) { return null; }
}

// The files of the product that differ between a commit and a tree: [{ file, gone }]. What the
// application never runs is left out, as it is when two trees are asked whether they are the
// same code. null when git cannot say.
function differing(root, from, tree) {
  const out = git(root, ['diff', '--name-status', '--no-renames', '-z', from, tree]);
  if (out === null) return null;
  const parts = out.split('\0').filter((p) => p !== '');
  const script = proofScript(root);
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) files.push({ file: parts[i + 1], gone: parts[i].trim() === 'D' });
  return files.filter((f) => !notCode(f.file) && f.file !== script);
}

const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : process.platform === 'win32' ? '"' + s + '"' : "'" + s.replace(/'/g, "'\\''") + "'");
const few = (list, n) => list.slice(0, n).join(', ') + (list.length > n ? ' and ' + (list.length - n) + ' more' : '');

// A file that is a test by its name: `sales.test.ts`, `labels.spec.tsx`, `stock_test.go`.
const TEST_NAME = /[._](test|spec)\.[^./]+$/;

// What the check of this change is, as the project wrote it: null when the project says nothing,
// { whole: <why> } when the full check runs all the same, and otherwise
// { base, mergeBase, tree, files, ran: [{ command, why }], notRun: [command], declared: <number>,
//   unnamedTests: [file] }: the tests of the change that no rule says how to run.
function scopeOf(root, home, opts) {
  const declared = config.checkOfChange(home);
  if (!declared) return null;
  const named = config.project(home).named;
  const base = opts.base || copyBase(root);
  if (!base) return { whole: 'nothing says what this change departs from. Give `--base <ref>`, the base branch as the remote has it, to run only what the change touches' };
  if (git(root, ['rev-parse', '--verify', '--quiet', base + '^{commit}']) === null) return { whole: '"' + base + '" is not a commit of this repository, so what the change touches cannot be read' };
  const mergeBase = git(root, ['merge-base', base, 'HEAD']);
  if (mergeBase === null) return { whole: '"' + base + '" and HEAD share no history' };
  const tree = workingTree(root);
  const files = tree === null ? null : differing(root, mergeBase, tree);
  if (files === null) return { whole: 'git could not say which files differ from "' + base + '"' };
  if (files.length === 0) return { whole: 'no file of the product differs from "' + base + '" (' + mergeBase.slice(0, 8) + '), so there is no change to read from' };
  const shared = declared.whole.map((g) => ({ g, re: glob(g) }));
  const rules = declared.when.map((r) => ({ run: r.run, touches: r.touches.map(glob), files: [] }));
  const hitShared = [];
  const unknown = [];
  for (const f of files) {
    const s = shared.find((w) => w.re.test(f.file));
    if (s) { hitShared.push(f.file + ' ("' + s.g + '")'); continue; }
    const hit = rules.filter((r) => r.touches.some((re) => re.test(f.file)));
    if (!hit.length && !f.gone && TEST_NAME.test(f.file)) unknown.push(f.file);
    for (const r of hit) r.files.push(f);
  }
  if (hitShared.length) return { whole: 'the change touches what ' + named + ' lists as shared under `check.change.whole`: ' + few(hitShared, 3) };
  const ran = [];
  const took = new Set();
  const add = (raw, command, why) => { took.add(raw); if (!ran.some((c) => c.command === command)) ran.push({ command, why }); };
  for (const c of declared.always) add(c, c, 'always');
  for (const r of rules) {
    if (!r.files.length) continue;
    const why = 'the change touches ' + few(r.files.map((f) => f.file), 2);
    const there = r.files.filter((f) => !f.gone).map((f) => quote(f.file));
    for (const c of r.run) {
      if (!c.includes(FILES)) add(c, c, why);
      else if (there.length) add(c, c.split(FILES).join(there.join(' ')), why);
    }
  }
  // A check that runs nothing proves nothing: a project with no command that always runs, and a
  // change none of its rules names.
  if (!ran.length) return { whole: 'nothing ' + named + ' declares under `check.change` runs for the files of this change, and it names no command that always runs' };
  const all = [...new Set(declared.always.concat(...declared.when.map((r) => r.run)))];
  return { base, mergeBase, tree, files: files.map((f) => f.file), ran, notRun: all.filter((c) => !took.has(c)), declared: all.length, unnamedTests: unknown, named };
}

// The check of one change: the commands its scope names, one after another, until one fails.
function changeCheck(root, opts, scope, said, run, env) {
  const out = ['Change: ' + some(scope.files.length, 'file') + ' of the product ' + (scope.files.length === 1 ? 'differs' : 'differ') + ' from "' + scope.base + '" (' + scope.mergeBase.slice(0, 8) + '): ' + few(scope.files, 6) + '.'];
  const started = Date.now();
  for (const c of scope.ran) {
    const at = Date.now();
    const r = run(c.command, [], root, env);
    const seconds = Math.round((Date.now() - at) / 1000);
    if (r.status !== 0) {
      out.push(tail(String(r.output || ''), opts.maxLines || MAX_LINES));
      out.push('Verdict: FAIL - `' + c.command + '` exited with ' + r.status + ' after ' + seconds + ' s. Nothing was recorded. Fix it and run the check again; do not open a pull request.');
      return { code: 1, lines: out };
    }
    out.push('Ran: `' + c.command + '` (' + seconds + ' s) - ' + c.why + '.');
  }
  if (scope.notRun.length) out.push('Not run: ' + scope.notRun.map((c) => '`' + c + '`').join(', ') + ' - nothing this change touches asks for ' + (scope.notRun.length === 1 ? 'it' : 'them') + '.');
  const lone = scope.unnamedTests || [];
  if (lone.length) out.push('Tests not run: ' + few(lone, 6) + ' - ' + (lone.length === 1 ? 'a test' : 'tests') + ' of this change that no rule of `check.change` in ' + scope.named + ' says how to run, so this check left ' + (lone.length === 1 ? 'it' : 'them') + ' out. The full check runs ' + (lone.length === 1 ? 'it' : 'them') + ' at the delivery. Tell the owner: a rule for that kind of test is theirs to write.');
  const seconds = Math.round((Date.now() - started) / 1000);
  if (!fullStands(root, scope.tree)) writeStamp(root, Object.assign({ script: CHANGE, change: true, tree: scope.tree, base: scope.base, mergeBase: scope.mergeBase, ran: scope.ran.map((c) => c.command), notRun: scope.notRun, at: new Date().toISOString(), seconds }, lone.length ? { unnamedTests: lone } : {}));
  out.push('Verdict: PASS - the check of this change is green (' + seconds + ' s) for the code as it is now: ' + scope.ran.length + ' of the ' + some(scope.declared, 'command') + ' ' + said.named + ' declares under `check.change`. The full check (' + said.full + ') did not run on this code: it runs once, when the change is delivered, and not before. When you report this check, say what was not run. Any edit after this needs a new run.');
  return { code: 0, lines: out };
}

// The command the project names. It is the one check of the project: full, and quick too.
function commandCheck(root, opts, command, named, run, env) {
  const out = [];
  const tree = workingTree(root);
  const started = Date.now();
  const r = run(command, [], root, env);
  const seconds = Math.round((Date.now() - started) / 1000);
  if (r.status !== 0) {
    out.push(tail(String(r.output || ''), opts.maxLines || MAX_LINES));
    out.push('Verdict: FAIL - `' + command + '` (the check ' + named + ' names) exited with ' + r.status + ' after ' + seconds + ' s. Nothing was recorded. Fix it and run the check again; do not open a pull request.');
    return { code: 1, lines: out };
  }
  if (tree === null) {
    out.push('Verdict: PASS, NOT RECORDED - `' + command + '` is green (' + seconds + ' s) but git could not describe the code, so no stamp was written. Commit the code and run the check again: the stamp names the commit it was green on.');
    return { code: 1, lines: out };
  }
  writeStamp(root, { script: command, full: true, tree, at: new Date().toISOString(), seconds });
  out.push('Verdict: PASS - `' + command + '` (the check ' + named + ' names) is green (' + seconds + ' s) for the code as it is now. Any edit after this needs a new run.');
  return { code: 0, lines: out };
}

// The chain of an addon. One check: whole it stamps, a part of it does not.
function addonCheck(root, opts, run) {
  const wow = require('../tech/wow/check.js');
  const tree = workingTree(root);
  const started = Date.now();
  const { results, partial } = wow.chain(root, { only: opts.only, files: opts.files }, run ? { run } : {});
  const seconds = Math.round((Date.now() - started) / 1000);
  const out = [wow.report(results, opts.maxLines || wow.MAX_LINES), ''];
  const s = wow.summary(results);
  const absent = s.absent.map((a) => a.stage);
  const some = (n) => n + ' warning' + (n === 1 ? '' : 's');
  const skipped = (s.skipped.length ? ' (skipped: ' + s.skipped.join(', ') + ')' : '') + without(absent)
    + s.warned.map((w) => ', with ' + some(w.warnings) + ' of ' + w.stage).join('');
  // Said before the verdict, on a green run and on a red one: the owner hears it either way.
  for (const a of s.absent) out.push('Missing: ' + a.stage + ' is not on this machine, so its stage did not run. Tell the owner once, with the command that adds it: `' + a.install + '`. Whether to install it is theirs to say; the work goes on without it.');
  // A stage that passed with warnings: a green verdict must not be read as nothing to look at.
  for (const w of s.warned) out.push('Warnings: ' + w.stage + ' gave ' + some(w.warnings) + ', in the lines above. The check passes with ' + (w.warnings === 1 ? 'it' : 'them') + ': a warning is a line that may break in the game when the value it reads is secret. Say ' + (w.warnings === 1 ? 'it' : 'them') + ' when you report this check.');
  if (s.failed.length) {
    out.push('Verdict: FAIL - ' + s.failed.join(', ') + ' failed. Nothing was recorded. Fix the lines above and run the check again; do not commit.');
    return { code: 1, lines: out };
  }
  if (s.blocked.length) {
    out.push('Verdict: BLOCKED - ' + s.blocked.join('; ') + '. Nothing was recorded. Tell the owner which tool is missing; this is not a pass.');
    return { code: 1, lines: out };
  }
  if (partial) {
    out.push('Verdict: PARTIAL - the part of the chain that ran is green' + skipped + '. It leaves no stamp: run it whole, with no arguments, before a commit and before a proof.');
    return { code: 0, lines: out };
  }
  if (tree === null) {
    out.push('Verdict: PASS, NOT RECORDED - the chain is green (' + seconds + ' s) but git could not describe the code, so no stamp was written. Commit the code and run the check again: the stamp names the commit it was green on.');
    return { code: 1, lines: out };
  }
  writeStamp(root, Object.assign({ script: CHAIN, full: true, tree, at: new Date().toISOString(), seconds }, absent.length ? { without: absent } : {}));
  out.push('Verdict: PASS - the chain is green (' + seconds + ' s) for the code as it is now' + skipped + '. Any edit after this needs a new run. It says the code parses, lints clean and passes its tests, not that the addon works in the game.');
  return { code: 0, lines: out };
}

// The check of a web project: a script of its package.json.
function webCheck(root, opts, run, env) {
  const out = [];
  const declared = scripts(root);
  const maxLines = opts.maxLines || MAX_LINES;
  const script = opts.quick ? QUICK : opts.script || (typeof declared[FULL] === 'string' ? FULL : QUICK);
  if (opts.quick && typeof declared[QUICK] !== 'string') {
    return { code: 1, lines: ['Verdict: BLOCKED - package.json declares no "' + QUICK + '" script, so this project has no quick check. Run the full one.'] };
  }
  if (typeof declared[script] !== 'string') {
    return { code: 1, lines: ['Verdict: BLOCKED - package.json declares no "' + script + '" script. A full check is the "' + FULL + '" script: everything the project can run without a person.'] };
  }
  const tree = workingTree(root);
  const pm = packageManager(root);
  const started = Date.now();
  const r = run(pm, ['run', script], root, env);
  const seconds = Math.round((Date.now() - started) / 1000);
  // The code that was checked is the code as it was when the run started.
  if (r.status !== 0) {
    out.push(tail(String(r.output || ''), maxLines));
    out.push('Verdict: FAIL - "' + pm + ' run ' + script + '" exited with ' + r.status + ' after ' + seconds + ' s. Nothing was recorded. Fix it and run the check again; do not open a pull request.');
    return { code: 1, lines: out };
  }
  if (tree === null) {
    out.push('Verdict: PASS, NOT RECORDED - "' + script + '" is green (' + seconds + ' s) but git could not describe the code, so no stamp was written. Commit the code and run the check again: the stamp names the commit it was green on.');
    return { code: 1, lines: out };
  }
  if (script === FULL || !fullStands(root, tree)) writeStamp(root, { script, tree, at: new Date().toISOString(), seconds });
  if (opts.quick) {
    out.push('Verdict: PASS - "' + script + '" is green (' + seconds + ' s) for the code as it is now. It is the quick check: enough to close a fix, and for nothing else. A change built from a spec needs ' + (config.checkOfChange(config.home(root)) ? 'the check of the change (`--base`, without --quick)' : '"' + FULL + '"') + '.');
    return { code: 0, lines: out };
  }
  if (script !== FULL) {
    out.push('Verdict: PARTIAL - "' + script + '" is green (' + seconds + ' s), but it is not the full check' +
      (typeof declared[FULL] === 'string' ? ': run "' + FULL + '" before a pull request.' : ': this project declares no "' + FULL + '" script, so nothing says what a full check is here. Tell the owner.'));
    return { code: 1, lines: out };
  }
  out.push('Verdict: PASS - "' + script + '" is green (' + seconds + ' s) for the code as it is now. Any edit after this needs a new run.');
  return { code: 0, lines: out };
}

function spawnRun(command, args, root, env) {
  const r = spawnSync(bin(command), args, { cwd: root, encoding: 'utf8', env: env || process.env, shell: process.platform === 'win32', maxBuffer: 256 * 1024 * 1024 });
  if (r.error) return { status: 127, output: String(r.error.message) };
  return { status: r.status === null ? 1 : r.status, output: (r.stdout || '') + (r.stderr || '') };
}

function shellRun(command, _args, root, env) {
  const r = spawnSync(command, { cwd: root, encoding: 'utf8', env: env || process.env, shell: true, maxBuffer: 256 * 1024 * 1024 });
  if (r.error) return { status: 127, output: String(r.error.message) };
  return { status: r.status === null ? 1 : r.status, output: (r.stdout || '') + (r.stderr || '') };
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const result = check(parseArgs(process.argv.slice(2)));
  process.stdout.write(result.lines.filter(Boolean).join('\n') + '\n');
  process.exit(result.code);
}

module.exports = { FULL, QUICK, CHAIN, CHANGE, check, scopeOf, offBase, parseArgs, repoRoot, packageManager, workingTree, headTree, sameCode, notCode, proofScript, readStamp, writeStamp, stampCovers, fullCovers, stampFile, recordDirs, ignoreWork, RECORDS, WORK };
