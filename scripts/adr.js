#!/usr/bin/env node
'use strict';
// The mechanical part of keeping architecture decision records: the next number, the mark on a
// record that was replaced, and a check that every citation of a record still holds. What a
// decision is worth recording, and what the record says, is the `record-decision` skill's.
//
//   adr.js list                              the decisions that hold, one line each
//   adr.js new "<title>" [--by owner] [--from "h1 D5"] [--date 2026-12-19]
//   adr.js supersede <old> --by <new>        marks the old one and lists who cites it
//   adr.js check                             exit 1 when something does not agree
//   every command: [--repo <dir>] [--also <dir>]...
//
// --repo <dir> chooses the repository; --also <dir> (repeatable) adds another repository whose
// files cite these records, as a product kept apart from its documents does.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const config = require('./lib/config.js');

const USAGE = 'usage: adr.js list | new "<title>" [--by <who>] [--from <where>] [--date <YYYY-MM-DD>] | supersede <old> --by <new> | check   [--repo <dir>] [--also <dir>]';
const FOLDERS = ['docs/adr', 'docs/adrs', 'docs/decisions', 'doc/adr', 'adr'];
const DEFAULT_FOLDER = 'docs/adr';
const FILE = /^(?:adr-)?(\d{3,5})-(.+)\.md$/i;
const SUPERSEDED = /^Superseded by\b.*?(\d{3,5})/i;
const CITE = /\bADR-(\d{3,5})\b/g;
const INDEXES = ['README.md', 'index.md'];

// Where the records live: what `.adr-dir` says, else the first known folder that exists.
function findDir(repo) {
  try {
    const named = fs.readFileSync(path.join(repo, '.adr-dir'), 'utf8').trim();
    if (named) return { dir: named, exists: fs.existsSync(path.join(repo, named)) };
  } catch (_) { /* no such file */ }
  for (const dir of FOLDERS) {
    try { if (fs.statSync(path.join(repo, dir)).isDirectory()) return { dir, exists: true }; } catch (_) { /* next */ }
  }
  return { dir: DEFAULT_FOLDER, exists: false };
}

function titleOf(text, number) {
  const line = text.split('\n').find((l) => /^#\s+\S/.test(l)) || '';
  const raw = line.replace(/^#\s+/, '').trim();
  const m = raw.match(/^(?:ADR[- ]?)?(\d{3,5})\s*[-:.–—]\s*(.+)$/i);
  return { raw, numberInTitle: m ? Number(m[1]) : null, title: m ? m[2].trim() : raw, own: m ? Number(m[1]) === number : true };
}

// What is written under the title, without the lines the script itself writes.
function bodyOf(text) {
  return text.split('\n')
    .filter((l) => !/^#\s/.test(l) && !SUPERSEDED.test(l) && !/^Decided:/.test(l))
    .join('\n').trim();
}

function readAll(repo) {
  const { dir, exists } = findDir(repo);
  const abs = path.join(repo, dir);
  const records = [];
  if (exists) {
    for (const name of fs.readdirSync(abs).sort()) {
      const m = name.match(FILE);
      if (!m) continue;
      const text = fs.readFileSync(path.join(abs, name), 'utf8').replace(/\r\n/g, '\n');
      const number = Number(m[1]);
      const head = text.split('\n').slice(0, 12);
      const sup = head.map((l) => l.match(SUPERSEDED)).find(Boolean);
      records.push({ name, number, width: m[1].length, text, ...titleOf(text, number), supersededBy: sup ? Number(sup[1]) : null });
    }
  }
  const index = exists ? INDEXES.find((f) => fs.existsSync(path.join(abs, f))) || null : null;
  return { dir, abs, exists, records, index };
}

const pad = (n, width) => String(n).padStart(width, '0');
const widthOf = (records) => (records.length ? records[records.length - 1].width : 4);

// The record that holds today in the place of `number`: follows the marks to the end.
function liveOf(records, number) {
  const byNumber = new Map(records.map((r) => [r.number, r]));
  let at = byNumber.get(number);
  const seen = new Set();
  while (at && at.supersededBy !== null && !seen.has(at.number)) { seen.add(at.number); at = byNumber.get(at.supersededBy); }
  return at || null;
}

function slug(title) {
  return title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;
}

// Every place under git that cites a record as ADR-NNNN, outside the folder of the records:
// there the records are history and name each other freely.
function citations(repo, skipDir) {
  const r = spawnSync(bin('git'), ['grep', '-n', '-I', '-E', 'ADR-[0-9]{3,5}', '--', '.'], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 && r.status !== 1) return null;
  const out = [];
  for (const line of (r.stdout || '').split('\n')) {
    const m = line.match(/^([^:]+):(\d+):(.*)$/);
    if (!m) continue;
    if (skipDir && (m[1] === skipDir || m[1].startsWith(skipDir + '/'))) continue;
    for (const c of m[3].matchAll(CITE)) out.push({ file: m[1], line: Number(m[2]), number: Number(c[1]) });
  }
  return out;
}

function problems(repo, also) {
  const { dir, abs, exists, records, index } = readAll(repo);
  const list = [];
  if (!exists) return { list, records, dir };
  const byNumber = new Map();
  for (const r of records) {
    if (byNumber.has(r.number)) list.push(`${r.name}: the number ${pad(r.number, r.width)} is also ${byNumber.get(r.number).name}`);
    else byNumber.set(r.number, r);
    if (!r.raw) list.push(`${r.name}: no title line`);
    if (!r.own) list.push(`${r.name}: the title says ${r.numberInTitle} and the file name says ${r.number}`);
    if (!bodyOf(r.text)) list.push(`${r.name}: nothing is written under the title`);
    if (r.supersededBy !== null && !records.some((o) => o.number === r.supersededBy)) list.push(`${r.name}: superseded by ${r.supersededBy}, which does not exist`);
    if (r.supersededBy === r.number) list.push(`${r.name}: superseded by itself`);
    for (const l of r.text.matchAll(/\]\(\.?\/?((?:adr-)?\d{3,5}-[^)#\s]+\.md)/gi)) {
      if (!fs.existsSync(path.join(abs, l[1]))) list.push(`${r.name}: links to ${l[1]}, which does not exist`);
    }
  }
  if (index) {
    const text = fs.readFileSync(path.join(abs, index), 'utf8');
    for (const r of records) if (!text.includes(r.name)) list.push(`${index}: does not name ${r.name}`);
    for (const l of text.matchAll(/\]\(\.?\/?((?:adr-)?\d{3,5}-[^)#\s]+\.md)/gi)) {
      if (!fs.existsSync(path.join(abs, l[1]))) list.push(`${index}: names ${l[1]}, which does not exist`);
    }
  }
  const width = widthOf(records);
  for (const [where, skip] of [[repo, dir], ...also.map((a) => [a, null])]) {
    const cites = citations(where, skip);
    if (cites === null) { list.push(`${where}: not a git repository, its citations were not read`); continue; }
    const label = where === repo ? '' : path.basename(where) + ': ';
    for (const c of cites) {
      const r = byNumber.get(c.number);
      if (!r) { list.push(`${label}${c.file}:${c.line} cites ADR-${pad(c.number, width)}, which does not exist`); continue; }
      if (r.supersededBy === null) continue;
      const live = liveOf(records, c.number);
      list.push(`${label}${c.file}:${c.line} cites ADR-${pad(c.number, width)}, superseded${live ? ` by ADR-${pad(live.number, width)}` : ''}`);
    }
  }
  return { list, records, dir };
}

function parseArgs(argv) {
  const opts = { words: [], also: [], repo: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--repo', '--also', '--by', '--from', '--date'].includes(a)) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      if (a === '--also') opts.also.push(path.resolve(v)); else opts[a.slice(2)] = v;
    } else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else opts.words.push(a);
  }
  opts.repo = path.resolve(opts.repo);
  // From a copy of the product, the decisions are the ones of its project, unless the product keeps its own.
  if (!findDir(opts.repo).exists) opts.repo = config.homeOf(opts.repo);
  return opts;
}

function numberArg(text) {
  const m = String(text || '').match(/^(?:ADR-)?(\d{1,5})$/i);
  return m ? Number(m[1]) : null;
}

function cmdList(opts) {
  const { dir, exists, records } = readAll(opts.repo);
  if (!exists || !records.length) return { code: 0, out: `No decision records (${dir}/ ${exists ? 'is empty' : 'does not exist'}).` };
  const live = records.filter((r) => r.supersededBy === null);
  const lines = live.map((r) => `ADR-${pad(r.number, r.width)}  ${r.title}`);
  const gone = records.length - live.length;
  lines.push(`${live.length} in ${dir}/${gone ? `, and ${gone} superseded that no longer hold` : ''}.`);
  return { code: 0, out: lines.join('\n') };
}

function cmdNew(opts) {
  const title = (opts.words[1] || '').trim();
  if (!title || opts.words.length > 2) return { code: 2, out: 'new takes one title, in quotes.\n' + USAGE };
  if (opts.date && !/^\d{4}-\d\d-\d\d$/.test(opts.date)) return { code: 2, out: '--date is the day the decision was taken, as YYYY-MM-DD.' };
  const { dir, abs, records, index } = readAll(opts.repo);
  const width = widthOf(records);
  const number = records.reduce((max, r) => Math.max(max, r.number), 0) + 1;
  const last = records[records.length - 1];
  const name = `${pad(number, width)}-${slug(title) || 'decision'}.md`;
  const file = path.join(abs, name);
  // A repository that already keeps records keeps its own shape: only the title is written,
  // the way its last record writes it, and the rest is copied from that record by hand.
  const own = last && !/^Decided:/m.test(last.text);
  let head = `# ${pad(number, width)} - ${title}`;
  if (last && last.numberInTitle !== null) head = '# ' + last.raw.replace(last.title, () => title).replace(/\d{3,5}/, () => pad(number, width));
  const decided = `Decided: ${opts.date || today()} · ${opts.by || 'owner'}${opts.from ? ` · ${opts.from}` : ''}`;
  fs.mkdirSync(abs, { recursive: true });
  fs.writeFileSync(file, own ? `${head}\n` : `${head}\n\n${decided}\n\n`);
  const rel = path.posix.join(dir, name);
  const out = [`Created ${rel}.`];
  out.push(own
    ? `This repository has its own shape for a record: copy the sections of ${path.posix.join(dir, last.name)} and fill them.`
    : 'Write one to three sentences under it: the context, what was decided, and why.');
  if (index) out.push(`Add its row to ${path.posix.join(dir, index)}.`);
  out.push(`Cite it as ADR-${pad(number, width)}. Then run check.`);
  return { code: 0, out: out.join('\n') };
}

function cmdSupersede(opts) {
  const oldN = numberArg(opts.words[1]);
  const newN = numberArg(opts.by);
  if (oldN === null || newN === null || opts.words.length > 2) return { code: 2, out: 'supersede takes the number that no longer holds and --by the number that replaces it.\n' + USAGE };
  const { dir, abs, records } = readAll(opts.repo);
  const width = widthOf(records);
  const old = records.find((r) => r.number === oldN);
  const next = records.find((r) => r.number === newN);
  if (!old) return { code: 1, out: `ADR-${pad(oldN, width)} does not exist in ${dir}/.` };
  if (!next) return { code: 1, out: `ADR-${pad(newN, width)} does not exist in ${dir}/. Write it first: new "<title>".` };
  if (oldN === newN) return { code: 1, out: 'A record does not supersede itself.' };
  if (next.supersededBy !== null) return { code: 1, out: `${next.name} is itself superseded by ${next.supersededBy}.` };
  if (old.supersededBy !== null) return { code: 1, out: `${old.name} is already superseded by ${old.supersededBy}.` };
  const lines = old.text.split('\n');
  const at = lines.findIndex((l) => /^#\s+\S/.test(l));
  const mark = `Superseded by [${pad(newN, width)}](${next.name})`;
  lines.splice(at + 1, 0, '', mark);
  if ((lines[at + 3] || '').trim() !== '') lines.splice(at + 3, 0, '');
  fs.writeFileSync(path.join(abs, old.name), lines.join('\n'));
  const out = [`${path.posix.join(dir, old.name)} now opens with "${mark}".`];
  const found = [];
  for (const [where, skip] of [[opts.repo, dir], ...opts.also.map((a) => [a, null])]) {
    const label = where === opts.repo ? '' : path.basename(where) + ': ';
    for (const c of citations(where, skip) || []) if (c.number === oldN) found.push(`  ${label}${c.file}:${c.line}`);
  }
  if (found.length) out.push(`${found.length} ${found.length === 1 ? 'place cites' : 'places cite'} ADR-${pad(oldN, width)}. Point each at ADR-${pad(newN, width)}, or remove it:`, ...found);
  else out.push(`Nothing outside ${dir}/ cites ADR-${pad(oldN, width)}.`);
  return { code: 0, out: out.join('\n') };
}

function cmdCheck(opts) {
  const { list, records, dir } = problems(opts.repo, opts.also);
  if (!list.length) return { code: 0, out: `Decision records: ${records.length} in ${dir}/, every citation holds.` };
  return { code: 1, out: [`Decision records: ${list.length} ${list.length === 1 ? 'thing does' : 'things do'} not agree.`, ...list.map((l) => '  ' + l)].join('\n') };
}

function run(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) { return { code: 2, out: e.message + '\n' + USAGE }; }
  const cmd = opts.words[0];
  if (cmd === 'list' && opts.words.length === 1) return cmdList(opts);
  if (cmd === 'new') return cmdNew(opts);
  if (cmd === 'supersede') return cmdSupersede(opts);
  if (cmd === 'check' && opts.words.length === 1) return cmdCheck(opts);
  return { code: 2, out: USAGE };
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const { code, out } = run(process.argv.slice(2));
  (code === 0 ? console.log : console.error)(out);
  process.exit(code);
}

module.exports = { run, findDir, readAll, liveOf, slug, titleOf, problems, FOLDERS, DEFAULT_FOLDER };
