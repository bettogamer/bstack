'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const notes = require('../scripts/notes.js');

const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-web-notes-')));
  sh(root, ['init', '-q', '-b', 'feat']);
  sh(root, ['-c', 'user.email=t@example.invalid', '-c', 'user.name=T', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first']);
  return root;
}
const go = (root, ...args) => notes.notes(notes.parseArgs(args.concat(['--repo', root])));
const AT = '2026-12-21T10:00:00.000Z';
const add = (root, walk, ...texts) => notes.keep(root, texts.map((t) => ({ class: 'design', text: t, evidence: 'C1-phone.png' })), walk, AT);

test('a note keeps its ID, a defect is not one, and the same walk recorded twice adds nothing', () => {
  const root = repo();
  const found = [{ class: 'defect', text: 'x' }, { class: 'design', text: 'the domain breaks' }, { class: 'decision', text: 'which order?' }];
  assert.deepStrictEqual(notes.keep(root, found, '/w1', AT), [null, 'N1', 'N2']);
  assert.deepStrictEqual(notes.keep(root, found, '/w1', AT), [null, 'N1', 'N2']);
  assert.deepStrictEqual(add(root, '/w2', 'the domain breaks'), ['N3']);
  const r = go(root);
  assert.match(r.lines[0], /^N1 {2}design {2}feat, 2026-12-21 {2}the domain breaks/);
  assert.strictEqual(r.lines[3], 'Notes: 3 without an answer, of 3.');
});

test('a note is answered by a commit that exists, by the reason it stays, or by the note it repeats', () => {
  const root = repo();
  add(root, '/w1', 'a', 'b', 'c');
  assert.match(go(root, 'answer', 'N1').lines[0], /NOT ANSWERED - one answer/);
  assert.match(go(root, 'answer', 'N1', '--stays', ' ').lines[0], /NOT ANSWERED - one answer/);
  assert.match(go(root, 'answer', 'N1', '--stays', 'x', '--same', 'N2').lines[0], /NOT ANSWERED - one answer/);
  assert.match(go(root, 'answer', 'N9', '--stays', 'x').lines[0], /there is no note "N9"/);
  assert.match(go(root, 'answer', 'N1', '--fixed', 'abc1234').lines[0], /is not a commit/);
  assert.match(go(root, 'answer', 'N1', '--same', 'N1').lines[0], /names another note/);
  assert.strictEqual(notes.open(notes.read(root)).length, 3);

  assert.strictEqual(go(root, 'answer', 'N3', '--same', 'N2').code, 0);
  assert.match(go(root, 'answer', 'N1', '--same', 'N3').lines[0], /N3 is itself the same as N2/);
  assert.strictEqual(go(root, 'answer', 'N2', '--same', 'N1').code, 0);
  assert.strictEqual(notes.read(root)[2].answer.with, 'N1', 'what repeated N2 now points to N1');
  const r = go(root, 'answer', 'N1', '--fixed', 'HEAD');
  assert.match(r.lines[1], /ANSWERED - 0 left/);
  assert.deepStrictEqual(go(root).lines, ['Notes: 0 without an answer, of 3.']);
  assert.match(go(root, '--all').lines[0], /→ fixed: [0-9a-f]{10}$/);
});

test('every worktree shares the notes, and they outlive the worktree that wrote them', () => {
  const root = repo();
  const other = root + '-copy';
  sh(root, ['worktree', 'add', '-q', '-b', 'other', other]);
  add(other, '/w1', 'seen from the worktree');
  sh(root, ['worktree', 'remove', '--force', other]);
  assert.match(go(root).lines[0], /^N1 {2}design {2}other/);
});

test('a file of notes that cannot be read is said, and never written over', () => {
  const root = repo();
  add(root, '/w1', 'a');
  fs.writeFileSync(notes.file(root), '{ broken');
  assert.match(go(root).lines[0], /UNKNOWN - the notes of the walks .* cannot be read/);
  assert.throws(() => add(root, '/w2', 'b'), /cannot be read/);
  assert.strictEqual(fs.readFileSync(notes.file(root), 'utf8'), '{ broken');
});
