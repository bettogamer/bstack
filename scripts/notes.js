#!/usr/bin/env node
'use strict';
// The notes of the walks: what an acceptance-tester or a design reader saw that does not stop the change
// (`design`, `decision`). The record of a walk is replaced by the next one, so a note that the
// second reader did not repeat was gone from the pull request, and one nobody answered was
// found again two changes later. Here each note keeps its ID until someone answers it: it was
// fixed, or the owner said it stays.
//
//   node notes.js [--all] [--repo <dir>]                      the notes without an answer (or every one)
//   node notes.js answer <ID> --fixed <commit> [--repo <dir>]
//   node notes.js answer <ID> --stays "<the owner's reason>" [--repo <dir>]
//   node notes.js answer <ID> --same <ID> [--repo <dir>]      it says what another note already says
//
// `proof.js record` adds them. They live in the git directory every worktree shares: a worktree
// that is removed after its merge does not take them with it.
// Exit code: 0 when it did what it was asked, 1 otherwise.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const checks = require('./check.js');

const KEPT = ['design', 'decision'];

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
function file(root) {
  const dirs = checks.recordDirs(root);
  return dirs === null ? null : path.join(dirs.common, 'notes.json');
}
// Every note, oldest first. A file that is there and cannot be read throws: written over, the
// notes would be lost, which is what this script is for.
function read(root) {
  const f = file(root);
  if (f === null || !fs.existsSync(f)) return [];
  let list = null;
  try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { list = null; }
  if (!Array.isArray(list)) throw new Error('the notes of the walks (' + f + ') cannot be read. Repair the file or move it away; it is not written over.');
  return list;
}
function write(root, list) {
  const f = file(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(list, null, 2) + '\n');
  fs.renameSync(f + '.tmp', f);
}
const branchOf = (root) => git(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
const open = (list, branch) => list.filter((n) => !n.answer && (branch === undefined || n.branch === branch));

// Keeps the findings of a walk that are notes. Returns the ID of each finding, null for a defect.
// The same walk recorded twice does not write its notes twice.
function keep(root, findings, walk, at) {
  if (!findings.some((f) => KEPT.includes(f.class))) return findings.map(() => null);
  const list = read(root);
  const branch = branchOf(root);
  let last = list.reduce((m, n) => Math.max(m, Number(String(n.id).slice(1)) || 0), 0);
  const ids = findings.map((f) => {
    if (!KEPT.includes(f.class)) return null;
    const text = String(f.text).trim();
    const known = list.find((n) => n.walk === walk && n.text === text);
    if (known) return known.id;
    last += 1;
    list.push({ id: 'N' + last, class: f.class, text, evidence: f.evidence ? String(f.evidence) : '', branch, walk, at, answer: null });
    return 'N' + last;
  });
  write(root, list);
  return ids;
}

const line = (n) => n.id + '  ' + n.class + '  ' + (n.branch || 'no branch') + ', ' + String(n.at).slice(0, 10) + '  ' + n.text + (n.evidence ? ' [' + n.evidence + ']' : '') +
  (n.answer ? '  → ' + n.answer.kind + ': ' + n.answer.with : '');

function parseArgs(argv) {
  const o = { command: null, id: null, repo: process.cwd(), all: false, fixed: null, stays: null, same: null, now: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--all') o.all = true;
    else if (['--repo', '--fixed', '--stays', '--same'].includes(a)) o[a.slice(2)] = argv[++i] || '';
    else if (!a.startsWith('--') && o.command === null) o.command = a;
    else if (!a.startsWith('--') && o.id === null) o.id = a;
  }
  return o;
}

function answer(root, o) {
  const no = (why) => ({ code: 1, lines: ['Notes: NOT ANSWERED - ' + why] });
  const list = read(root);
  const note = list.find((n) => n.id === o.id);
  if (!note) return no('there is no note "' + String(o.id) + '".');
  const given = ['fixed', 'stays', 'same'].filter((k) => o[k] !== null);
  if (given.length !== 1 || !String(o[given[0]]).trim()) return no('one answer: --fixed <commit>, --stays "<the owner\'s reason>" or --same <ID>.');
  const kind = given[0];
  let value = String(o[kind]).trim();
  if (kind === 'fixed') {
    const sha = git(root, ['rev-parse', '--verify', '--quiet', value + '^{commit}']);
    if (sha === null) return no('"' + value + '" is not a commit of ' + root + '. A note is fixed by a commit that is in, not by one that is planned.');
    value = sha.slice(0, 10);
  }
  if (kind === 'same') {
    const other = list.find((n) => n.id === value);
    if (!other || other === note) return no('--same names another note, and "' + value + '" is not one.');
    if (other.answer && other.answer.kind === 'same') return no(value + ' is itself the same as ' + other.answer.with + ': name that one.');
    // What pointed here points on to the one that stays.
    for (const n of list) if (n.answer && n.answer.kind === 'same' && n.answer.with === note.id) n.answer.with = value;
  }
  note.answer = { kind, with: value, at: (o.now || new Date()).toISOString() };
  write(root, list);
  return { code: 0, lines: [line(note), 'Notes: ANSWERED - ' + open(list).length + ' left without an answer.'] };
}

function notes(o) {
  const root = checks.repoRoot(path.resolve(o.repo));
  if (!root) return { code: 1, lines: ['Notes: UNKNOWN - ' + path.resolve(o.repo) + ' is not inside a git repository.'] };
  try {
    if (o.command === 'answer') return answer(root, o);
    if (o.command !== null) return { code: 1, lines: ['Notes: ' + require('./lib/help.js').unknown(o.command, 'answer, or nothing to list them')] };
    const list = read(root);
    return { code: 0, lines: (o.all ? list : open(list)).map(line).concat(['Notes: ' + open(list).length + ' without an answer, of ' + list.length + '.']) };
  } catch (e) { return { code: 1, lines: ['Notes: UNKNOWN - ' + e.message] }; }
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const r = notes(parseArgs(process.argv.slice(2)));
  process.stdout.write(r.lines.join('\n') + '\n');
  process.exit(r.code);
}

module.exports = { notes, parseArgs, read, open, keep, file, branchOf };
