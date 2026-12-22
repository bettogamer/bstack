#!/usr/bin/env node
'use strict';
// bstack · migration: moves the files names.json says and applies its renames to every text file.
// Safe to run again: a file already moved stays, and a rename never matches what it wrote.

const fs = require('fs');
const path = require('path');
const { ROOT, TABLE, TEXT, git, tracked, destination, rename, own, byHand } = require('./lib.js');

let moved = 0, removed = 0, edited = 0;
for (const file of tracked()) {
  if (own(file)) continue;
  if (TABLE.removed.some((r) => r.file === file)) { git(['rm', '-q', '--', file]); removed++; continue; }
  const to = destination(file);
  if (to === file) continue;
  fs.mkdirSync(path.dirname(path.join(ROOT, to)), { recursive: true });
  const r = git(['mv', '--', file, to]);
  if (!r.ok) { process.stderr.write('Move: FAILED - ' + file + ' -> ' + to + ': ' + r.err); process.exit(1); }
  moved++;
}
for (const file of tracked()) {
  if (own(file) || byHand(file) || !TEXT.test(file)) continue;
  const full = path.join(ROOT, file);
  const before = fs.readFileSync(full, 'utf8');
  const after = rename(before, file);
  if (after !== before) { fs.writeFileSync(full, after); edited++; }
}
process.stdout.write('Move: ' + moved + ' moved, ' + removed + ' removed, ' + edited + ' renamed inside. Run verify.js and the tests.\n');
