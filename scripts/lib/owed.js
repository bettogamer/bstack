'use strict';
// bstack · the full check a change that landed still owes.
// A change delivered on the check of the change, or a fix delivered on the quick check, lands in
// a base where the whole product was never checked with it in. `pr.js landed` said so once, at
// the one moment the run a merge starts cannot have ended, and nothing said it again: the first
// run of DNexus was read by hand from another session (2026-12-24). So what is owed is written
// down here, in the records of the repository and not of the copy the change was built in, which
// is removed once it lands. `next.js` says it in every session until it is paid: `pr.js
// full-check` read a green run of a commit that holds the change, or `check.js` ran the full
// check green on code that holds it.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./bin.js');

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function file(root) {
  const common = git(root, ['rev-parse', '--git-common-dir']);
  return common === null ? null : path.join(path.resolve(root, common), 'bstack', 'owed.json');
}

function read(root) {
  try {
    const list = JSON.parse(fs.readFileSync(file(root), 'utf8'));
    return Array.isArray(list) ? list.filter((d) => d && typeof d.commit === 'string') : [];
  } catch (_) { return []; }
}

function write(root, list) {
  const f = file(root);
  if (f === null) return;
  if (!list.length) { try { fs.unlinkSync(f); } catch (_) { /* nothing was owed */ } return; }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(list, null, 2) + '\n');
}

// { commit, base, remote, repo, url, branch, on: 'change' | 'quick' | 'moved', at }. `remote` and
// `repo` are null for a change that landed by a local merge: no run of GitHub will pay it.
function add(root, debt) {
  write(root, read(root).filter((d) => d.commit !== debt.commit).concat([debt]));
}

const holds = (root, ref, commit) => spawnSync(bin('git'), ['merge-base', '--is-ancestor', commit, ref], { cwd: root }).status === 0;

// The full check ran green on `ref`: what `ref` holds is paid. Returns what was paid.
function paidBy(root, ref) {
  const all = read(root);
  const paid = all.filter((d) => holds(root, ref, d.commit));
  if (paid.length) write(root, all.filter((d) => !paid.includes(d)));
  return paid;
}

const named = (d) => '"' + d.branch + '" (' + String(d.commit).slice(0, 8) + ', ' + (d.on === 'quick' ? 'a fix, on the quick check' : d.on === 'moved' ? 'on the full check of its branch, before its base moved' : 'on the check of the change') + ')';

module.exports = { file, read, write, add, paidBy, holds, named };
