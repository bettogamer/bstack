'use strict';
// Where the note of a pause is kept, and when it was written. pause.js says what goes in it;
// next.js says it is there. One note per change, named after the branch of the product, in the
// folder the project names under `handoff` in `.claude/bstack.json` (`docs/handoff` when it names
// none), in the repository the session is in.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./bin.js');
const config = require('./config.js');

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null;
}
const unix = (p) => p.split(path.sep).join('/');
// A branch is a file name here: `feat/export` is written `feat-export.md`.
const fileName = (branch) => String(branch).replace(/[^\w.-]+/g, '-') + '.md';
// The branch a repository is on, or null on none (a detached HEAD).
const branchOf = (root) => git(root, ['symbolic-ref', '--short', '-q', 'HEAD']);

// The files with changes that are not committed, as git names them from the root of `root`.
function dirty(root) {
  const out = git(root, ['-c', 'core.quotepath=off', 'status', '--porcelain', '--untracked-files=all']);
  return (out || '').split('\n').filter(Boolean).map((l) => l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, ''));
}

// The note of `branch`: { file, shown }. `shown` is the path from the root of `here`.
function of(here, branch) {
  const file = path.join(here, config.handoff(here), fileName(branch));
  return { file, shown: unix(path.relative(here, file)) };
}

// When the note was last committed, or last written when it was not. null when there is none.
function writtenAt(here, note) {
  if (!fs.existsSync(note.file)) return null;
  const at = git(here, ['log', '-1', '--format=%cs', '--', unix(path.relative(here, note.file))]);
  const changed = dirty(here).some((f) => path.resolve(here, f) === path.resolve(note.file));
  if (at && !changed) return at;
  return fs.statSync(note.file).mtime.toISOString().slice(0, 10) + (at ? ', changed since its commit' : ', not committed');
}

// The notes kept in `here` whose branch the product no longer has, here or in a remote. `folder`
// is where they are kept, from the root of `here`: the one of the notes of a pause unless told.
function orphans(here, product, folder = config.handoff(here)) {
  let names = [];
  try { names = fs.readdirSync(path.join(here, folder)).filter((n) => n.endsWith('.md')).sort(); } catch (_) { return []; }
  if (!names.length) return [];
  const refs = (git(product, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']) || '').split('\n').filter(Boolean);
  const alive = new Set();
  for (const r of refs) {
    alive.add(fileName(r.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\/[^/]+\//, '')));
  }
  return names.filter((n) => !alive.has(n)).map((n) => unix(path.join(folder, n)));
}

module.exports = { fileName, branchOf, dirty, of, writtenAt, orphans };
