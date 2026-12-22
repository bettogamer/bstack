'use strict';
// bstack · migration to the single workflow (docs/research 48 and 54). Shared by move.js and
// verify.js: the table in names.json is the only place that says what moves and what is renamed.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TABLE = JSON.parse(fs.readFileSync(path.join(__dirname, 'names.json'), 'utf8'));
const TEXT = /\.(js|json|md)$/;

function git(args, opts) {
  const r = spawnSync('git', args, Object.assign({ cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, opts || {}));
  return { ok: r.status === 0, out: r.stdout || '', err: r.stderr || '' };
}
const tracked = () => git(['ls-files', '-z']).out.split('\0').filter(Boolean);
const baseFiles = () => git(['ls-tree', '-r', '-z', '--name-only', TABLE.base]).out.split('\0').filter(Boolean);
const baseText = (file) => { const r = git(['show', TABLE.base + ':' + file]); return r.ok ? r.out : null; };

// Where a path of the base lives now. A move is [from, to]; one that ends in "/" moves a folder.
function destination(file) {
  for (const [from, to] of TABLE.moves) {
    if (from.endsWith('/') ? file.startsWith(from) : file === from) return from.endsWith('/') ? to + file.slice(from.length) : to;
  }
  return file;
}

// The renames, in the order of the table. `in` narrows a rename to the paths it matches.
function rename(text, file) {
  for (const r of TABLE.replace) {
    if (r.in && !new RegExp(r.in).test(file)) continue;
    text = text.replace(new RegExp(r.re, r.flags || 'g'), r.to);
  }
  return text;
}

// Every place the table has ever put a file of the base, the base itself last: where to look
// for it when it is not yet where the table puts it now.
function places(file) {
  const out = [];
  for (const [from, to] of TABLE.moves) {
    if (from.endsWith('/') ? file.startsWith(from) : file === from) out.push(from.endsWith('/') ? to + file.slice(from.length) : to);
  }
  return out.concat([file]);
}

const own = (file) => file.startsWith('migration/');
const byHand = (file) => TABLE.hand.some((h) => h.file === file);

module.exports = { ROOT, TABLE, TEXT, git, tracked, baseFiles, baseText, destination, places, rename, own, byHand };
