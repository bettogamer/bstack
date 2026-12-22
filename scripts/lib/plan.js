'use strict';
// bstack · reads the milestone plan (the file `phase.js` of bstack writes), so
// `next.js` can say which phase comes next. It only reads: the state of a phase is written by
// `phase.js` and by nothing else. The rules here are the ones of that script and must stay the
// same: where a plan is looked for, what a phase row is, how many built phases may wait for the
// owner's verdict. They are written twice because this file belonged to a plugin that could not require a file of another; nobody has made them one yet.

const fs = require('fs');
const path = require('path');

const PHASES_MARK = '<!-- bstack:phases -->';
const UNTESTED_CAP = 2;
const DIRS = ['docs', path.join('docs', 'plan'), ''];

const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const plain = (cell) => String(cell || '').replace(/[*`]/g, '').trim();
const isSeparator = (line) => /^\|[\s:|-]+$/.test(line.trim());

// A marker inside a fenced code block is a plan shown as an example (a README, a template quoted
// in a note), not a plan: it is not found, and its tables are not read.
function markAt(lines, mark) {
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(`{3,}|~{3,})/);
    if (m) { if (fence === null) fence = m[1][0]; else if (m[1][0] === fence) fence = null; continue; }
    if (fence === null && lines[i].trim() === mark) return i;
  }
  return -1;
}

// { signed, phases: [{ id, name, state, shows }] }, or null when the text holds no phases table.
function parse(text) {
  const lines = text.split(/\r?\n/);
  const at = markAt(lines, PHASES_MARK);
  if (at === -1) return null;
  const signed = lines.map((l) => l.match(/^\s*\**Signed:\**\s*(\d{4}-\d{2}-\d{2})\b/)).find(Boolean);
  const phases = [];
  let i = at + 1;
  while (i < lines.length && lines[i].trim() === '') i++;
  for (; i < lines.length && lines[i].trim().startsWith('|'); i++) {
    if (isSeparator(lines[i])) continue;
    const [id, name, state, shows] = cellsOf(lines[i]).map(plain);
    if (/^P\d+$/.test(id)) phases.push({ id, name, state, shows });
  }
  return { signed: signed ? signed[1] : null, phases };
}

const isOpen = (plan) => plan.phases.some((p) => p.state === 'planned' || p.state === 'built');

// The one open plan of a repository: { file, signed, phases }. null when it has none, or only
// finished ones. { problem } when more than one is open: `phase.js` cannot choose either.
function find(repo) {
  const open = [];
  for (const dir of DIRS) {
    const folder = path.join(repo, dir);
    let names = [];
    try { names = fs.readdirSync(folder).filter((n) => n.endsWith('.md')).sort(); } catch (_) { continue; }
    for (const name of names) {
      const file = path.join(folder, name);
      let plan = null;
      try { plan = parse(fs.readFileSync(file, 'utf8')); } catch (_) { plan = null; }
      if (plan && isOpen(plan)) open.push(Object.assign({ file }, plan));
    }
  }
  if (open.length === 0) return null;
  if (open.length > 1) return { problem: 'more than one plan is open (' + open.map((p) => path.relative(repo, p.file).replace(/\\/g, '/')).join(', ') + ')' };
  return open[0];
}

module.exports = { PHASES_MARK, UNTESTED_CAP, DIRS, parse, find };
