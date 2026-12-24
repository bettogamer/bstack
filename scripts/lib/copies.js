'use strict';
// bstack · the copies of a product: its main checkout and the ones git made with `git worktree`.
// Each copy keeps its own records (check.js), so two changes never write over each other and a
// pull request that waits for its checks holds nothing else back. worktree.js makes and removes
// them; build.js, pr.js, review.js and next.js ask here where they are and what they start from.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./bin.js');
const config = require('./config.js');
const checks = require('../check.js');

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null;
}

const real = (d) => { try { return fs.realpathSync(d); } catch (_) { return path.resolve(d); } };
// Git writes a Windows path with `/` and the session with `\`: two spellings of one folder.
const same = (a, b) => (process.platform === 'win32' ? real(a).toLowerCase() === real(b).toLowerCase() : real(a) === real(b));

// The main checkout of the repository `root` is a copy of.
const mainOf = (root) => config.mainOf(root);
const isMain = (root) => same(mainOf(root), root);

// Every copy git knows of the repository `root` is in, the main checkout first:
// [{ dir, branch, main, gone }]. `branch` is null on a detached HEAD; `gone` says the folder is
// no longer there and git has not been told (`git worktree prune`).
function list(root) {
  const found = [];
  let now = null;
  for (const line of (git(root, ['worktree', 'list', '--porcelain']) || '').split(/\r?\n/)) {
    if (line.startsWith('worktree ')) { now = { dir: path.resolve(line.slice('worktree '.length)), branch: null, main: found.length === 0, gone: false }; found.push(now); }
    else if (now && line.startsWith('branch refs/heads/')) now.branch = line.slice('branch refs/heads/'.length);
    else if (now && line.startsWith('prunable')) now.gone = true;
  }
  for (const c of found) if (!fs.existsSync(c.dir)) c.gone = true;
  return found;
}

// Where the copy of a branch goes: one folder next to the main checkout holds them all, so they
// are seen together and never land in a temporary folder that a restart deletes.
const folderFor = (main, branch) => path.join(path.dirname(main), path.basename(main) + '-worktrees', String(branch).replace(/[^\w.-]+/g, '-'));

// What worktree.js wrote down when it made the copy `root`: { branch, from, remote, base, on, at }.
// `from` is what the change departs from, and `on` the branch of the pull request it builds on.
function file(root) {
  const d = checks.stampFile(root);
  return d === null ? null : path.join(path.dirname(d), 'worktree.json');
}
const read = (root) => { try { return JSON.parse(fs.readFileSync(file(root), 'utf8')); } catch (_) { return null; } };
function write(root, value) {
  fs.mkdirSync(path.dirname(file(root)), { recursive: true });
  fs.writeFileSync(file(root), JSON.stringify(value, null, 2) + '\n');
}
// The record of the copy `root`, when it is of the branch the copy is on.
function of(root) {
  const c = read(root);
  return c && c.branch === git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) ? c : null;
}

// The copies whose change departs from the branch `name`: built on it (`add --on`), so their
// review reads what they add from there, and the review they have is of that departure.
function departing(main, name) {
  return list(main).filter((c) => {
    if (c.main || c.gone) return false;
    const made = read(c.dir);
    return Boolean(made) && made.branch === c.branch && (made.on === name || made.from === name);
  });
}

module.exports = { list, mainOf, isMain, folderFor, file, read, write, of, same, departing };
