#!/usr/bin/env node
'use strict';
// bstack · migration: proves the tree is the base plus names.json and nothing else.
//   1. every file is where the table puts a file of the base, or is listed as added;
//   2. its text is the text of the base with the renames of the table, unless listed as written by hand;
//   3. no name the table calls gone is left, outside the places it accepts.
// Exit 0 when all three hold. Otherwise 1, with one line for each thing that does not.

const fs = require('fs');
const path = require('path');
const { ROOT, TABLE, TEXT, tracked, baseFiles, baseText, destination, rename, own, byHand } = require('./lib.js');

const bad = [];
const now = new Set(tracked().filter((f) => !own(f)));
const origin = new Map();
for (const file of baseFiles()) {
  if (TABLE.removed.some((r) => r.file === file)) { if (now.has(file)) bad.push('still here, listed as removed: ' + file); continue; }
  const to = destination(file);
  if (origin.has(to)) bad.push('two files of the base land on ' + to + ': ' + origin.get(to) + ' and ' + file);
  origin.set(to, file);
  if (!now.has(to)) bad.push('missing: ' + to + ' (was ' + file + ')');
}
for (const file of now) {
  if (!origin.has(file)) { if (!TABLE.added.some((a) => a.file === file)) bad.push('not in the base and not listed as added: ' + file); continue; }
  if (byHand(file) || !TEXT.test(file)) continue;
  const want = rename(baseText(origin.get(file)), file);
  const have = fs.readFileSync(path.join(ROOT, file), 'utf8');
  if (want === have) continue;
  const a = want.split('\n'), b = have.split('\n');
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  bad.push('differs from the base by more than the table: ' + file + ':' + (i + 1) + '\n      table: ' + String(a[i]).slice(0, 140) + '\n      file:  ' + String(b[i]).slice(0, 140));
}
for (const g of TABLE.gone) {
  const re = new RegExp(g.re);
  const except = g.except ? new RegExp(g.except) : null;
  for (const file of now) {
    if (!TEXT.test(file) || (except && except.test(file))) continue;
    const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) bad.push('old name left (' + g.name + '): ' + file + ':' + (i + 1) + '  ' + lines[i].trim().slice(0, 120));
  }
}
if (bad.length === 0) { process.stdout.write('Verify: OK - ' + now.size + ' files are the base plus the table.\n'); process.exit(0); }
process.stdout.write(bad.map((b) => '  - ' + b).join('\n') + '\nVerify: ' + bad.length + ' problem(s). Fix the table or the file, not this script.\n');
process.exit(1);
