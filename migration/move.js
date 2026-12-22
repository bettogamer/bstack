#!/usr/bin/env node
'use strict';
// bstack · migration: moves the files names.json says and applies its renames to every text file.
// Safe to run again: a file already moved stays, and a rename never matches what it wrote.

const fs = require('fs');
const path = require('path');
const { ROOT, TABLE, TEXT, git, tracked, baseFiles, baseText, places, rename, own, byHand } = require('./lib.js');

let moved = 0, removed = 0, edited = 0;
const here = new Set(tracked());
for (const file of baseFiles()) {
  const gone = TABLE.removed.find((r) => r.file === file);
  if (gone) { const p = gone.at || file; if (here.has(p)) { git(['rm', '-q', '-f', '--', p]); removed++; } continue; }
  const [to, ...before] = places(file);
  if (here.has(to)) continue;
  const from = before.find((p) => here.has(p));
  if (!from) { process.stderr.write('Move: FAILED - ' + file + ' of the base is in none of the places the table gives it\n'); process.exit(1); }
  fs.mkdirSync(path.dirname(path.join(ROOT, to)), { recursive: true });
  const r = git(['mv', '--', from, to]);
  if (!r.ok) { process.stderr.write('Move: FAILED - ' + from + ' -> ' + to + ': ' + r.err); process.exit(1); }
  moved++;
}
// The text of a file is written from the base, never from what is there: running this twice, or
// after the table changed, gives the same bytes.
for (const file of baseFiles()) {
  if (TABLE.removed.some((r) => r.file === file)) continue;
  const to = places(file)[0];
  if (own(to) || byHand(to) || !TEXT.test(to)) continue;
  const full = path.join(ROOT, to);
  const after = rename(baseText(file), to);
  if (after !== fs.readFileSync(full, 'utf8')) { fs.writeFileSync(full, after); edited++; }
}
// The folders the move emptied.
const prune = (dir) => {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return;
  for (const d of fs.readdirSync(dir)) prune(path.join(dir, d));
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
};
for (const d of ['skills', 'agents', 'plugins', 'scripts', 'hooks', 'tests']) prune(path.join(ROOT, d));
process.stdout.write('Move: ' + moved + ' moved, ' + removed + ' removed, ' + edited + ' renamed inside. Run verify.js and the tests.\n');
