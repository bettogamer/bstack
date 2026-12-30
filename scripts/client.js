#!/usr/bin/env node
'use strict';
// The mechanical part of keeping what a client said and what is still not known: the next id,
// the state of a question, the file that proves an answer, and a check that every citation
// holds. Nothing is counted by hand and no entry is written by hand. What a sentence of the
// client means, and what is worth asking, is the skills'.
//
//   client.js said --from <evidence file> "<literal>" ["<literal>" ...] [--note "<reading>"]
//       each literal is one entry; messages that make one request are one literal, a line each
//   client.js correct <id> "<literal>"
//       the words were copied wrong from the file: the entry gets the right ones and keeps the old
//   client.js ask "<question>" --meanwhile "<answer taken meanwhile>" [--about <id>,<id>]
//   client.js answer <id> "<what the client answered>" --source <evidence file> [--date <day they answered>]
//   client.js decide <id> ["<what the owner decided>"] [--date <day>]
//   client.js note <id> "<what happened>" [--date <day>]
//   client.js confirm <id> "<the part the client confirmed>" --source <evidence file> [--date <day>]
//       the question keeps its state; when every part is confirmed, it is answered
//   client.js asked <id> [<id> ...] --in <file sent to the client> [--date <day it was sent>]
//   client.js list [--open | --decided | --unasked | --waiting | --built | --all] [--date <today>]
//       --built: not answered by the client, and a change that took it meanwhile already landed
//   client.js show <id> [<id> ...]           with the specs whose decisions cite it
//   client.js find <word> [<word> ...]
//   client.js check                          exit 1 when something does not agree
//   client.js renumber --base <branch>
//       two copies gave one id to two entries: both stay, the ones <branch> has keep their ids,
//       the ones of this copy take the next ids, and the files this copy changed cite the new ones
//   every command: [--repo <dir>] [--also <dir>]...
//
// --repo <dir> chooses the repository; --also <dir> (repeatable) adds another repository whose
// files cite these ids, as a product kept apart from its documents does.
//
// Where the files live is the project's to say, under `client` in `.claude/bstack.json`
// (`evidence`, `said`, `questions`); the folder of its specs is `specs` in the same file, which
// lib/config.js reads. That key is also what says the project has a client: without it, and with
// no record written yet, `said` and `ask` refuse. A record that exists keeps working without the
// key, and `check` says the file does not name it.
//
// The specs of the project (the folder that file names) are read for the rows
// of their decisions table that cite a question, and for their `Landed:` line: that is how an
// answer of the client finds what was already built on what was taken meanwhile.
//
// Two copies of the repository that write to the record at once take the same next id, and git
// cannot merge the two files: it leaves its marks in them, around the lines that differ, so two
// questions look like one question with two wordings. Picking a side loses an entry, and giving
// one a new number by hand leaves the files that cited it pointing at the other. While the marks
// are there `check` says so and nothing is written; `renumber --base <branch>` settles it. It
// reads the files of this repository only, not those of `--also`, and only what is in the
// working tree: commits a rebase has not replayed yet keep the old ids.
//
// A question is `open` (nobody answered), `answered` (the client did, and a file proves it) or
// `decided` (the owner closed it without the client, who may still say otherwise).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const config = require('./lib/config.js');

const USAGE = 'usage: client.js said --from <file in the evidence folder> "<literal>"... [--note "<text>"] | correct <id> "<literal>" | ask "<question>" --meanwhile "<answer>" [--about <ids>] | answer <id> "<answer>" --source <file> [--date <day>] | decide <id> ["<answer>"] [--date <day>] | note <id> "<text>" [--date <day>] | confirm <id> "<part>" --source <file> [--date <day>] | asked <id>... --in <file> [--date <day>] | list [--open|--decided|--unasked|--waiting|--built|--all] [--date <today>] | show <id>... | find <word>... | check | renumber --base <branch>   [--repo <dir>] [--also <dir>]   (a day is YYYY-MM-DD)';
const NEW_ID = { said: { prefix: 'SAID', width: 3 }, questions: { prefix: 'Q', width: 3 } };
const TITLES = { said: '# What the client said', questions: '# What is still not known' };
const ID = '[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\\d+[a-z]?';
const HEADING = new RegExp(`^## (${ID})\\s*$`);
const FIELDS = ['From', 'State', 'About', 'Question', 'Meanwhile', 'Answer', 'Source', 'Asked'];
const FIELD = new RegExp(`^(${FIELDS.join('|')}):\\s*(.*)$`);
const HISTORY = /^- (\d{4}-\d\d-\d\d): (.*)$/;
const STATES = ['open', 'answered', 'decided'];
// The marks git leaves in a file it could not merge, and the two files they hold.
const MARK = { ours: /^<{7}( |$)/, base: /^\|{7}( |$)/, middle: /^={7}$/, theirs: /^>{7}( |$)/ };
const linesOf = (text) => text.replace(/\r\n/g, '\n').split('\n');
const marked = (text) => { const l = linesOf(text); return l.some((x) => MARK.ours.test(x)) && l.some((x) => MARK.theirs.test(x)); };
function sides(text) {
  const out = [[], []];
  let at = null;
  for (const line of linesOf(text)) {
    if (at === null && MARK.ours.test(line)) at = 'ours';
    else if (at === 'ours' && MARK.base.test(line)) at = 'base';
    else if ((at === 'ours' || at === 'base') && MARK.middle.test(line)) at = 'theirs';
    else if (at === 'theirs' && MARK.theirs.test(line)) at = null;
    else {
      if (at === null || at === 'ours') out[0].push(line);
      if (at === null || at === 'theirs') out[1].push(line);
    }
  }
  return out.map((l) => l.join('\n'));
}
const RENUMBER = 'client.js renumber --base <the branch this change lands on, whose entries keep their ids>';
const MARKS = (rel) => `${rel}: a merge left its marks in it (<<<<<<<, =======, >>>>>>>). Two copies gave one id to two entries: both stay, and the one that has not landed takes the next id. Do not pick a side, the other entry would be lost: ${RENUMBER}`;
const DAY = /^\d{4}-\d\d-\d\d$/;
const CONFIRMED = 'confirmed by the client: ';
const CITE = new RegExp(`(?<![A-Za-z0-9-])${ID}(?![A-Za-z0-9])`, 'g');

// One entry: the lines under `## <id>` sorted into fields, the literal words, what happened
// later, and whatever else was written there.
function parseBlock(id, lines) {
  const b = { id, fields: {}, twice: [], quote: [], history: [], notes: [] };
  for (const line of lines) {
    const f = line.match(FIELD);
    const h = line.match(HISTORY);
    if (f) { if (f[1] in b.fields) b.twice.push(f[1]); else b.fields[f[1]] = f[2].trim(); }
    else if (/^>/.test(line)) b.quote.push(line.replace(/^> ?/, ''));
    else if (h) b.history.push({ date: h[1], text: h[2] });
    else if (line.trim()) b.notes.push(line.replace(/\s+$/, ''));
  }
  return b;
}

function parse(text) {
  const head = [];
  const blocks = [];
  let at = null;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = line.match(HEADING);
    if (m) { at = { id: m[1], lines: [] }; blocks.push(at); } else if (at) at.lines.push(line); else head.push(line);
  }
  return { head: head.join('\n').trim(), blocks: blocks.map((b) => parseBlock(b.id, b.lines)) };
}

function render(b) {
  const out = [`## ${b.id}`];
  for (const k of FIELDS) {
    if (k in b.fields && b.fields[k] !== '') out.push(`${k}: ${b.fields[k]}`);
    if (k === 'From') for (const q of b.quote) out.push(q ? `> ${q}` : '>');
  }
  if (b.notes.length) out.push('', ...b.notes);
  if (b.history.length) out.push('', ...b.history.map((h) => `- ${h.date}: ${h.text}`));
  return out.join('\n');
}

function read(repo) {
  const cfg = config.client(repo);
  const book = { cfg, repo };
  for (const kind of ['said', 'questions']) {
    const file = path.join(repo, cfg[kind]);
    const exists = fs.existsSync(file);
    const text = exists ? fs.readFileSync(file, 'utf8') : '';
    book[kind] = { file, rel: cfg[kind], exists, text, marks: marked(text), ...parse(text) };
  }
  return book;
}

function write(book, kind) {
  const f = book[kind];
  fs.mkdirSync(path.dirname(f.file), { recursive: true });
  fs.writeFileSync(f.file, [f.head || TITLES[kind], ...f.blocks.map(render)].join('\n\n') + '\n');
}

const split = (id) => { const m = id.match(/^(.*)-(\d+)([a-z]?)$/); return { prefix: m[1], digits: m[2], number: Number(m[2]) }; };

// The next id of a file: the prefix its last entry uses, one past the highest number, padded
// as the shortest id of that prefix is. A file that keeps ids of its own keeps them.
function nextId(blocks, kind) {
  if (!blocks.length) return (n) => `${NEW_ID[kind].prefix}-${String(n + 1).padStart(NEW_ID[kind].width, '0')}`;
  const { prefix } = split(blocks[blocks.length - 1].id);
  const same = blocks.map((b) => split(b.id)).filter((s) => s.prefix === prefix);
  const max = same.reduce((m, s) => Math.max(m, s.number), 0);
  const width = same.reduce((m, s) => Math.min(m, s.digits.length), 99);
  return (n) => `${prefix}-${String(max + n + 1).padStart(width, '0')}`;
}

function today() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

const one = (text) => String(text || '').replace(/\s+/g, ' ').trim();
const short = (text, max = 150) => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text);
const idsOf = (text) => String(text || '').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
const all = (book) => [...book.said.blocks, ...book.questions.blocks];
// Where a question was sent, and the day, as `file · day, file · day`; an entry written before
// days were kept has only the file.
const asked = (b) => String(b.fields.Asked || '').split(',').map(one).filter(Boolean).map((x) => { const [file, day] = x.split(' · ').map(one); return { file, day: DAY.test(day || '') ? day : null }; });
const confirmed = (b) => b.history.filter((h) => h.text.startsWith(CONFIRMED)).length;
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

// A file of the evidence folder, named from the repository or from that folder. Null when it
// is not there: an answer nobody can open proves nothing.
function evidence(book, given) {
  const root = path.join(book.repo, book.cfg.evidence);
  for (const full of [path.resolve(book.repo, given), path.resolve(root, given)]) {
    const rel = path.relative(root, full);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(full) && fs.statSync(full).isFile()) return rel.split(path.sep).join('/');
  }
  return null;
}

function citations(repo, prefixes) {
  if (!prefixes.length) return [];
  const alt = prefixes.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const r = spawnSync(bin('git'), ['grep', '-n', '-I', '-E', `(${alt})-[0-9]+`, '--', '.'], { cwd: repo, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 && r.status !== 1) return null;
  const cite = new RegExp(`(?<![A-Za-z0-9-])(?:${alt})-\\d+[a-z]?(?![A-Za-z0-9])`, 'g');
  const out = [];
  for (const line of (r.stdout || '').split('\n')) {
    const m = line.match(/^([^:]+):(\d+):(.*)$/);
    if (!m) continue;
    for (const c of m[3].matchAll(cite)) out.push({ file: m[1], line: Number(m[2]), id: c[0] });
  }
  return out;
}

// What two copies that wrote at once leave in the record: the marks of a merge, and one id on
// two entries. While it is there an id names two things, so nothing that cites the record is
// delivered (pr.js asks this, and reads only the two files: no git, no citations).
function torn(book, defined = new Map()) {
  const list = [];
  for (const kind of ['said', 'questions']) {
    if (book[kind].marks) list.push(MARKS(book[kind].rel));
    for (const b of book[kind].blocks) {
      if (!defined.has(b.id)) defined.set(b.id, book[kind].rel);
      else if (!book[kind].marks) list.push(`${b.id}: defined twice (${defined.get(b.id)} and ${book[kind].rel})${defined.get(b.id) === book[kind].rel ? `; when two copies took it, ${RENUMBER}` : ''}`);
    }
  }
  return list;
}

function problems(book, also) {
  const defined = new Map();
  const list = torn(book, defined);
  // A file with the marks of a merge says that and nothing else: what is read between them is
  // two entries taken for one.
  const sound = (kind) => (book[kind].marks ? [] : book[kind].blocks);
  for (const kind of ['said', 'questions']) for (const b of sound(kind)) for (const k of b.twice) list.push(`${b.id}: the line "${k}:" is written twice`);
  for (const b of sound('said')) {
    if (!b.quote.some((q) => q.trim())) list.push(`${b.id}: no words of the client (a line that starts with ">")`);
    if (!b.fields.From) list.push(`${b.id}: no "From:", the file the words come from`);
    else if (!evidence(book, b.fields.From)) list.push(`${b.id}: comes from ${b.fields.From}, which is not in ${book.cfg.evidence}/`);
  }
  for (const b of sound('questions')) {
    const f = b.fields;
    if (!f.Question) list.push(`${b.id}: no "Question:"`);
    if (!STATES.includes(f.State)) { list.push(`${b.id}: the state is "${f.State || ''}", not one of ${STATES.join(', ')}`); continue; }
    if (f.State === 'open' && !f.Meanwhile) list.push(`${b.id}: open, and nothing says what is taken meanwhile`);
    if (f.State !== 'open' && !f.Answer) list.push(`${b.id}: ${f.State}, with no "Answer:"`);
    if (f.State === 'answered') {
      const file = one((f.Source || '').split(' · ')[0]);
      if (!file) list.push(`${b.id}: answered, with no "Source:"`);
      else if (!evidence(book, file)) list.push(`${b.id}: answered from ${file}, which is not in ${book.cfg.evidence}/`);
    }
    for (const id of idsOf(f.About)) if (!defined.has(id)) list.push(`${b.id}: is about ${id}, which does not exist`);
    for (const { file } of asked(b)) {
      if (!fs.existsSync(path.join(book.repo, file))) list.push(`${b.id}: asked in ${file}, which does not exist`);
    }
  }
  const prefixes = [...new Set([...defined.keys()].map((id) => split(id).prefix))];
  const own = new Set([book.said.rel, book.questions.rel]);
  for (const where of [book.repo, ...also]) {
    const cites = citations(where, prefixes);
    if (cites === null) { list.push(`${where}: not a git repository, its citations were not read`); continue; }
    const label = where === book.repo ? '' : path.basename(where) + ': ';
    const seen = new Set();
    for (const c of cites) {
      if (defined.has(c.id) || (where === book.repo && own.has(c.file))) continue;
      const key = `${c.file}|${c.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(`${label}${c.file}:${c.line} cites ${c.id}, which does not exist`);
    }
  }
  return list;
}

// The decisions of the specs that cite each id: Map id -> [{ spec, title, landed, rows: [{ id, by }] }].
function specCitations(repo) {
  const out = new Map();
  const folder = config.project(repo).values.specs;
  if (typeof folder !== 'string' || !folder.trim()) return out;
  let names = [];
  try { names = fs.readdirSync(path.join(repo, folder)).filter((n) => n.endsWith('.md')).sort(); } catch (_) { return out; }
  for (const name of names) {
    const rel = path.join(folder, name).split(path.sep).join('/');
    const lines = fs.readFileSync(path.join(repo, rel), 'utf8').split(/\r?\n/);
    const landed = (lines.map((l) => l.match(/^[ \t]*\**Landed:\**[ \t]*(\d{4}-\d\d-\d\d)/)).find(Boolean) || [])[1] || null;
    const start = lines.findIndex((l) => l.includes('<!-- bstack:decisions -->'));
    if (start < 0) continue;
    const cites = new Map();
    for (const line of lines.slice(start + 1)) {
      if (/^\s*#/.test(line) || line.includes('<!-- bstack:')) break;
      const c = line.split('|').map((x) => x.replace(/[*_`]/g, '').trim()).slice(1, -1);
      if (c.length < 4 || !/^[A-Za-z]+\d+$/.test(c[0])) continue;
      for (const id of new Set(c.join(' ').match(CITE) || [])) {
        if (!cites.has(id)) cites.set(id, []);
        cites.get(id).push({ id: c[0], by: c[3].toLowerCase() });
      }
    }
    for (const [id, rows] of cites) {
      if (!out.has(id)) out.set(id, []);
      out.get(id).push({ spec: rel, landed, rows });
    }
  }
  return out;
}

// One line per spec that cites a question: which rows, by whom, and whether it landed.
function citedBy(repo, id, cache) {
  const all = cache || specCitations(repo);
  return (all.get(id) || []).map((s) => {
    const rows = s.rows.map((r) => `${r.id} (${r.by})`).join(', ');
    return `${s.spec} ${rows}, ${s.landed ? `landed ${s.landed}` : 'not landed yet'}`;
  });
}

function parseArgs(argv) {
  const opts = { words: [], also: [], repo: process.cwd(), flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--repo', '--also', '--from', '--note', '--meanwhile', '--about', '--source', '--date', '--in', '--base'].includes(a)) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      if (a === '--also') opts.also.push(path.resolve(v)); else opts[a.slice(2)] = v;
    } else if (['--open', '--decided', '--unasked', '--waiting', '--built', '--all'].includes(a)) opts.flags.add(a.slice(2));
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else opts.words.push(a);
  }
  // From a copy of the product, the record is the one of its project.
  opts.repo = config.homeOf(path.resolve(opts.repo));
  if (opts.date !== undefined && !DAY.test(opts.date)) throw new Error('--date is a day, as YYYY-MM-DD');
  return opts;
}

const find = (book, id) => {
  for (const kind of ['said', 'questions']) { const b = book[kind].blocks.find((x) => x.id === id); if (b) return { kind, b }; }
  return null;
};
const question = (book, id) => {
  const hit = find(book, id);
  if (!hit) return { error: `${id || 'that id'} does not exist. find <word> looks for it.` };
  if (hit.kind !== 'questions') return { error: `${id} is something the client said, not a question.` };
  return { b: hit.b };
};

// The key and the record of the project: whether it has a client at all, and what to say when
// the file does not name it.
const SETUP = `node "${path.join(__dirname, 'setup.js')}"`;
const named = (book) => config.hasClient(book.repo);
const kept = (book) => book.said.exists || book.questions.exists;
const off = (book) => !named(book) && !kept(book);
const NO_CLIENT = (book) => `This project has no client: ${config.project(book.repo).named} has no \`client\` key, and there is no record in ${book.cfg.evidence}/. Nothing was written. If it does have one, the owner says so and this turns it on: ${SETUP} --client --write   (--client <folder> keeps the record in another one).`;
const NOT_NAMED = (book) => `Note: ${config.project(book.repo).named} does not say this project has a client, and the record is there: everything works the same. ${SETUP} --write writes it down.`;

function cmdSaid(opts, book) {
  const texts = opts.words.slice(1).map((t) => t.replace(/\r\n/g, '\n').trim()).filter(Boolean);
  if (!texts.length || !opts.from) return { code: 2, out: 'said takes --from, the file the words come from, and each sentence of the client in quotes, exactly as they wrote it.\n' + USAGE };
  if (off(book)) return { code: 1, out: NO_CLIENT(book) };
  const from = evidence(book, opts.from);
  if (!from) return { code: 1, out: `${opts.from} is not a file in ${book.cfg.evidence}/. Save what the client sent there first, with the day in its name, and never edit it.` };
  const id = nextId(book.said.blocks, 'said');
  const out = [];
  texts.forEach((text, n) => {
    const b = { id: id(n), fields: { From: from }, twice: [], quote: text.split('\n'), history: [], notes: opts.note ? [one(opts.note)] : [] };
    book.said.blocks.push(b);
    out.push(b.id, ...b.quote.map((l) => `> ${l}`));
  });
  write(book, 'said');
  out.push(`${texts.length} written in ${book.said.rel}, from ${from}. What they leave unsaid is a question: ask.`);
  out.push(`Open ${from} again and compare these words with it letter by letter, typos included. One that differs: correct <id> "<literal>".`);
  if (!/^\d{4}-\d\d-\d\d(?!\d)/.test(path.basename(from))) out.push(`The name of ${from} does not start with the day the client sent it (YYYY-MM-DD): nobody will know when this was said.`);
  return { code: 0, out: out.join('\n') };
}

// The words of an entry were copied wrong. What the client wrote did not change, so the file has
// to be there to compare with, and the words it had stay under it.
function cmdCorrect(opts, book) {
  const hit = find(book, opts.words[1]);
  const text = String(opts.words[2] || '').replace(/\r\n/g, '\n').trim();
  if (!hit) return { code: 1, out: `${opts.words[1] || 'that id'} does not exist.` };
  if (hit.kind !== 'said') return { code: 1, out: `${hit.b.id} is a question, not something the client said.` };
  if (!text || opts.words.length > 3) return { code: 2, out: 'correct takes the id and, in quotes, the whole literal exactly as the file has it.\n' + USAGE };
  const from = hit.b.fields.From && evidence(book, hit.b.fields.From);
  if (!from) return { code: 1, out: `${hit.b.id} has no file in ${book.cfg.evidence}/ to compare its words with.` };
  const was = hit.b.quote.join('\n').trim();
  if (was === text) return { code: 1, out: `${hit.b.id} already has those words.` };
  hit.b.quote = text.split('\n');
  hit.b.history.push({ date: today(), text: `copied wrong from the file, it was: «${was.split('\n').map(one).filter(Boolean).join(' / ')}»` });
  write(book, 'said');
  return { code: 0, out: [hit.b.id, ...hit.b.quote.map((l) => `> ${l}`), `Corrected; the words it had stay under it. Only what ${from} shows goes here: something the client said later is a new entry.`].join('\n') };
}

function cmdAsk(opts, book) {
  const text = one(opts.words[1]);
  const meanwhile = one(opts.meanwhile);
  if (!text || opts.words.length > 2) return { code: 2, out: 'ask takes one question, in quotes.\n' + USAGE };
  if (!meanwhile) return { code: 2, out: 'ask needs --meanwhile: the answer you recommend, which is taken until the client says otherwise.' };
  if (off(book)) return { code: 1, out: NO_CLIENT(book) };
  const about = idsOf(opts.about);
  const missing = about.filter((id) => !find(book, id));
  if (missing.length) return { code: 1, out: `${missing.join(', ')} ${missing.length === 1 ? 'does' : 'do'} not exist.` };
  const fields = { State: 'open', Question: text, Meanwhile: meanwhile };
  if (about.length) fields.About = about.join(', ');
  const b = { id: nextId(book.questions.blocks, 'questions')(0), fields, twice: [], quote: [], history: [], notes: [] };
  book.questions.blocks.push(b);
  write(book, 'questions');
  return { code: 0, out: `${b.id}  open  ${short(text)}\nWritten in ${book.questions.rel}. Cite it as ${b.id}.` };
}

// What a question said before it changes hands, kept as one line under it.
function keep(b, date) {
  const f = b.fields;
  if (f.State !== 'open' && f.Answer) b.history.push({ date, text: `was ${f.State}: ${f.Answer}${f.Source ? ` (${f.Source})` : ''}` });
}

function cmdAnswer(opts, book) {
  const { b, error } = question(book, opts.words[1]);
  const text = one(opts.words[2]);
  if (error) return { code: 1, out: error };
  if (!text || opts.words.length > 3) return { code: 2, out: 'answer takes the id and what the client answered, in quotes.\n' + USAGE };
  if (!opts.source) return { code: 2, out: `answer needs --source: the file in ${book.cfg.evidence}/ where the client says it. Without the client, it is the owner who closes it: decide.` };
  const source = evidence(book, opts.source);
  if (!source) return { code: 1, out: `${opts.source} is not a file in ${book.cfg.evidence}/. Save the answer of the client there first: an answer nobody can open closes nothing.` };
  const date = opts.date || today();
  const before = { ...b.fields };
  keep(b, date);
  Object.assign(b.fields, { State: 'answered', Answer: text, Source: `${source} · ${date}` });
  write(book, 'questions');
  const out = [`${b.id}  answered  ${short(text)}`];
  const built = citedBy(book.repo, b.id);
  if (built.length) out.push(...built.map((s) => `Cited by ${s}`));
  if (built.some((s) => / landed /.test(s))) out.push('Something was built on what this question had before. If the client says otherwise, that opens your message to the owner, with the spec and the row.');
  if (before.State === 'decided') out.push(`The owner had decided it: ${before.Answer}`, 'Compare the two. If the client says otherwise, what was built on the decision is a new change: tell the owner.');
  else if (before.State === 'answered') out.push(`The client had answered it before: ${before.Answer}`, 'If the two differ, what was built on the first is a new change: tell the owner.');
  else if (before.Meanwhile) out.push(`Taken meanwhile: ${before.Meanwhile}`, 'If the client says otherwise, what was built on it is a new change: tell the owner.');
  return { code: 0, out: out.join('\n') };
}

function cmdDecide(opts, book) {
  const { b, error } = question(book, opts.words[1]);
  if (error) return { code: 1, out: error };
  if (opts.words.length > 3) return { code: 2, out: 'decide takes the id and, in quotes, what the owner decided.\n' + USAGE };
  if (b.fields.State === 'answered') return { code: 1, out: `${b.id} was answered by the client: ${b.fields.Answer}\nThe owner does not decide over an answer of the client. A different question is a new one: ask.` };
  const text = one(opts.words[2]) || b.fields.Meanwhile;
  if (!text) return { code: 2, out: `${b.id} has nothing taken meanwhile: say what the owner decided, in quotes.` };
  const date = opts.date || today();
  keep(b, date);
  Object.assign(b.fields, { State: 'decided', Answer: text, Source: `owner · ${date}` });
  write(book, 'questions');
  return { code: 0, out: `${b.id}  decided  ${short(text)}\nThe client did not answer it: it stays in the list until they do.` };
}

function cmdNote(opts, book) {
  const hit = find(book, opts.words[1]);
  const text = one(opts.words[2]);
  if (!hit) return { code: 1, out: `${opts.words[1] || 'that id'} does not exist.` };
  if (!text || opts.words.length > 3) return { code: 2, out: 'note takes the id and one line, in quotes.\n' + USAGE };
  hit.b.history.push({ date: opts.date || today(), text });
  write(book, hit.kind);
  return { code: 0, out: `${hit.b.id}: noted.` };
}

function cmdConfirm(opts, book) {
  const text = one(opts.words[2]);
  if (!text || opts.words.length > 3) return { code: 2, out: 'confirm takes the id and, in quotes, the part the client confirmed.\n' + USAGE };
  const { b, error } = question(book, opts.words[1]);
  if (error) return { code: 1, out: error };
  if (b.fields.State === 'answered') return { code: 1, out: `${b.id} is already answered by the client: ${b.fields.Answer}\nWhat they say now about it is a note, or a new question.` };
  if (!opts.source) return { code: 2, out: `confirm needs --source: the file in ${book.cfg.evidence}/ where the client confirms it.` };
  const source = evidence(book, opts.source);
  if (!source) return { code: 1, out: `${opts.source} is not a file in ${book.cfg.evidence}/. Save what the client sent there first.` };
  b.history.push({ date: opts.date || today(), text: `${CONFIRMED}${text} (${source})` });
  write(book, 'questions');
  const n = confirmed(b);
  const built = citedBy(book.repo, b.id).map((s) => `Cited by ${s}`);
  return { code: 0, out: [`${b.id}  ${b.fields.State}, ${n} ${n === 1 ? 'part' : 'parts'} confirmed  ${short(text)}`, ...built, 'It keeps its state. When the client has confirmed every part, close it with answer and the same file.'].join('\n') };
}

function cmdAsked(opts, book) {
  const ids = opts.words.slice(1);
  if (!ids.length || !opts.in) return { code: 2, out: 'asked takes the ids and --in, the file that was sent to the client.\n' + USAGE };
  const file = path.relative(book.repo, path.resolve(book.repo, opts.in)).split(path.sep).join('/');
  if (file.startsWith('..') || !fs.existsSync(path.join(book.repo, file))) return { code: 1, out: `${opts.in} is not a file of this repository.` };
  const found = ids.map((id) => question(book, id));
  const bad = found.find((q) => q.error);
  if (bad) return { code: 1, out: bad.error };
  const day = opts.date || today();
  for (const { b } of found) {
    const was = asked(b);
    if (!was.some((a) => a.file === file)) was.push({ file, day });
    b.fields.Asked = was.map((a) => (a.day ? `${a.file} · ${a.day}` : a.file)).join(', ');
  }
  write(book, 'questions');
  return { code: 0, out: `${ids.length} marked as asked in ${file} on ${day}.` };
}

function cmdList(opts, book) {
  const q = book.questions.blocks;
  const by = (s) => q.filter((b) => b.fields.State === s);
  const unasked = by('open').filter((b) => !b.fields.Asked);
  let rows = [...by('open'), ...by('decided')];
  if (opts.flags.has('open')) rows = by('open');
  if (opts.flags.has('decided')) rows = by('decided');
  if (opts.flags.has('unasked')) rows = unasked;
  if (opts.flags.has('all')) rows = q;
  const cites = specCitations(book.repo);
  const landed = (b) => (cites.get(b.id) || []).filter((s) => s.landed);
  if (opts.flags.has('built')) rows = [...by('open'), ...by('decided')].filter((b) => landed(b).length);
  const now = opts.date || today();
  const last = (b) => asked(b).pop();
  const order = new Map(q.map((b, i) => [b.id, i]));
  rows.sort((a, b) => order.get(a.id) - order.get(b.id));
  if (opts.flags.has('waiting')) {
    const age = (b) => { const a = last(b); return a && a.day ? days(a.day, now) : -1; };
    rows = rows.filter((b) => last(b)).sort((a, b) => age(b) - age(a));
  }
  const lines = rows.map((b) => {
    const f = b.fields;
    const tail = f.State === 'open' ? (f.Meanwhile ? ` → meanwhile: ${short(f.Meanwhile, 90)}` : '') : ` → ${short(f.Answer || '', 90)}`;
    const a = f.State !== 'answered' && last(b);
    const n = f.State !== 'answered' && confirmed(b);
    let mark = f.State === 'open' && !f.Asked ? ', never asked' : '';
    if (a) { const d = a.day ? days(a.day, now) : null; mark += d === null ? `, asked in ${a.file}` : `, asked ${d} ${d === 1 ? 'day' : 'days'} ago in ${a.file}`; }
    if (n) mark += `, ${n} ${n === 1 ? 'part' : 'parts'} confirmed`;
    const l = f.State !== 'answered' && landed(b);
    if (l && l.length) mark += `, built in ${l.map((s) => `${path.basename(s.spec, '.md')} (${s.landed})`).join(', ')}`;
    return `${b.id}  ${f.State || '?'}${mark}  ${short(f.Question || '', 130)}${tail}`;
  });
  const odd = q.length - by('open').length - by('answered').length - by('decided').length;
  const built = [...by('open'), ...by('decided')].filter((b) => landed(b).length).length;
  lines.push(`${by('open').length} open (${unasked.length} never asked), ${by('decided').length} decided without the client, ${by('answered').length} answered${odd ? `, ${odd} with no state` : ''}${built ? `; ${built} built on without the client's word (--built)` : ''}. ${book.said.blocks.length} things said.`);
  return { code: 0, out: lines.join('\n') };
}

function cmdShow(opts, book) {
  const ids = opts.words.slice(1);
  if (!ids.length) return { code: 2, out: USAGE };
  const out = [];
  const cites = specCitations(book.repo);
  for (const id of ids) {
    const hit = find(book, id);
    if (!hit) { out.push(`${id} does not exist.`); continue; }
    const by = citedBy(book.repo, id, cites);
    out.push(render(hit.b) + (by.length ? '\n\n' + by.map((s) => `Cited by ${s}`).join('\n') : ''));
  }
  return { code: out.some((o) => / does not exist\.$/.test(o)) ? 1 : 0, out: out.join('\n\n') };
}

const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function cmdFind(opts, book) {
  const words = opts.words.slice(1).map(plain);
  if (!words.length) return { code: 2, out: USAGE };
  const hits = all(book).filter((b) => { const text = plain(render(b)); return words.every((w) => text.includes(w)); });
  const lines = hits.slice(0, 40).map((b) => `${b.id}  ${b.fields.State ? b.fields.State + '  ' : ''}${short(one(b.fields.Question || b.quote.join(' ')), 150)}`);
  lines.push(hits.length > 40 ? `${hits.length} entries have it; these are the first 40. Add a word.` : `${hits.length} ${hits.length === 1 ? 'entry has' : 'entries have'} it. show <id> gives one whole.`);
  return { code: 0, out: lines.join('\n') };
}

function cmdCheck(opts, book) {
  const list = problems(book, opts.also);
  const size = `${book.said.blocks.length} things said and ${book.questions.blocks.length} questions`;
  if (!list.length) return { code: 0, out: `Client record: ${size}, every answer has its file and every citation holds.` };
  return { code: 1, out: [`Client record: ${size}; ${list.length} ${list.length === 1 ? 'thing does' : 'things do'} not agree.`, ...list.map((l) => '  ' + l)].join('\n') };
}

// Is `b` the entry `l`, and not another one with its id? A question is its wording, and what the
// client said is its words, also the ones `correct` took out and kept under the entry.
const wording = (kind, b) => (kind === 'questions' ? one(b.fields.Question) : b.quote.map(one).filter(Boolean).join(' / '));
const was = (b) => b.history.map((h) => (h.text.match(/^copied wrong from the file, it was: «(.*)»$/) || [])[1]).filter((x) => x !== undefined);
const sameEntry = (kind, b, l) => b.id === l.id && (wording(kind, b) === wording(kind, l) || (kind === 'said' && (was(b).includes(wording(kind, l)) || was(l).includes(wording(kind, b)))));

// What becomes of one file of the record: the entries that keep their place and their id, the
// ones of this copy that go after them, and which of those take a new id.
function settle(kind, f, landed, base) {
  const has = (blocks, b) => blocks.some((x) => sameEntry(kind, x, b));
  if (f.marks) {
    const two = sides(f.text).map(parse);
    const holds = two.map((s) => landed.every((l) => has(s.blocks, l)));
    if (holds[0] && holds[1]) return { error: `${f.rel}: both sides of its marks have every entry of ${base} under its own id, so this is not one id for two entries: the two copies changed the same entry. That one is settled by hand.` };
    if (!holds[0] && !holds[1]) return { error: `${f.rel}: neither side of its marks has the entries of ${base}. --base is the branch this change lands on, the one being merged with it.` };
    const [keep, other] = holds[0] ? two : [two[1], two[0]];
    for (const b of other.blocks) {
      const twin = keep.blocks.find((x) => sameEntry(kind, x, b));
      if (twin && render(twin) !== render(b)) return { error: `${f.rel}: ${b.id} is one entry that the two copies changed. That one is settled by hand; then run this again.` };
    }
    const add = other.blocks.filter((b) => !has(keep.blocks, b));
    return { head: keep.head, keep: keep.blocks, add, moving: add.filter((b) => keep.blocks.some((x) => x.id === b.id)) };
  }
  const keep = [];
  const moving = [];
  for (const id of new Set(f.blocks.map((b) => b.id))) {
    const twins = f.blocks.filter((b) => b.id === id);
    if (twins.length < 2 || !landed.some((l) => l.id === id)) continue;
    const theirs = twins.filter((b) => has(landed, b));
    if (theirs.length !== 1) return { error: `${f.rel}: ${id} is there ${twins.length} times and ${theirs.length ? 'more than one is' : 'none is'} the entry ${base} has under that id. Nothing says which one moves.` };
    moving.push(...twins.filter((b) => b !== theirs[0]));
  }
  for (const b of f.blocks) if (!moving.includes(b)) keep.push(b);
  return { head: f.head, keep, add: moving, moving };
}

function cmdRenumber(opts, book) {
  const base = opts.base;
  if (opts.words.length > 1 || !base) return { code: 2, out: 'renumber takes --base: the branch this change lands on, whose entries keep their ids.\n' + USAGE };
  const git = (...args) => spawnSync(bin('git'), args, { cwd: book.repo, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (git('rev-parse', '--verify', '--quiet', `${base}^{commit}`).status !== 0) return { code: 1, out: `${base} is not a branch or a commit of this repository. Nothing was written.` };
  const plan = {};
  for (const kind of ['said', 'questions']) {
    const shown = git('show', `${base}:./${book[kind].rel}`);
    const landed = parse(shown.status === 0 ? shown.stdout : '').blocks;
    plan[kind] = { landed, ...settle(kind, book[kind], landed, base) };
    if (plan[kind].error) return { code: 1, out: plan[kind].error + '\nNothing was written.' };
  }
  const ids = new Map();
  const out = [];
  for (const kind of ['said', 'questions']) {
    const next = nextId([...plan[kind].keep, ...plan[kind].add], kind);
    plan[kind].moving.forEach((b, i) => ids.set(b.id, next(i)));
  }
  const changed = ['said', 'questions'].filter((kind) => book[kind].marks || plan[kind].moving.length);
  if (!changed.length) return { code: 0, out: `Nothing to renumber: no id of this record is on two entries, one of them the one ${base} has.` };
  const swap = (text) => String(text).replace(CITE, (id) => ids.get(id) || id);
  for (const kind of ['said', 'questions']) {
    const p = plan[kind];
    // What this copy wrote names its own entries: the lines that cite them follow the new ids.
    const own = [...p.add, ...p.keep.filter((b) => !p.landed.some((l) => sameEntry(kind, b, l)))];
    for (const b of own) {
      if (b.fields.About) b.fields.About = swap(b.fields.About);
      b.notes = b.notes.map(swap);
      b.history = b.history.map((h) => ({ date: h.date, text: swap(h.text) }));
    }
    for (const b of p.moving) {
      out.push(`${b.id} → ${ids.get(b.id)}  ${short(wording(kind, b), 120)}`);
      b.id = ids.get(b.id);
    }
  }
  for (const kind of changed) {
    Object.assign(book[kind], { head: plan[kind].head, blocks: [...plan[kind].keep, ...plan[kind].add.filter((b) => !plan[kind].moving.includes(b)), ...plan[kind].moving], marks: false });
    write(book, kind);
  }
  // The files this copy changed are the ones that differ from the base, and the ones git does
  // not know yet. A file of the base that cites the id means the entry of the base.
  const record = new Set([book.said.rel, book.questions.rel]);
  const names = [git('diff', '--name-only', '--relative', '-z', base, '--', '.'), git('ls-files', '--others', '--exclude-standard', '-z', '--', '.')].flatMap((r) => (r.stdout || '').split('\0')).filter(Boolean);
  const cited = [];
  for (const name of ids.size ? [...new Set(names)].sort() : []) {
    const file = path.join(book.repo, name);
    if (record.has(name) || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    const raw = fs.readFileSync(file);
    if (raw.includes(0)) continue;
    let n = 0;
    const text = raw.toString('utf8').replace(CITE, (id) => (ids.has(id) ? (n++, ids.get(id)) : id));
    if (!n) continue;
    fs.writeFileSync(file, text);
    cited.push(`${name} (${n})`);
  }
  if (!out.length) out.push(`No id was on two entries; the marks are gone and every entry of both copies is there.`);
  else out.push(`The entries ${base} has keep their ids. ${cited.length ? 'Citations changed in: ' + cited.join(', ') + '.' : 'No file this copy changed cited the old ones.'}`);
  out.push(`Written in ${changed.map((k) => book[k].rel).join(' and ')}. Run check, read the files it changed, and tell git they are settled (git add).`);
  if (ids.size) out.push('An old id that already went out in a message, a file sent to the client or another repository now names the other entry: say so to the owner.');
  return { code: 0, out: out.join('\n') };
}

const COMMANDS = { said: cmdSaid, correct: cmdCorrect, ask: cmdAsk, answer: cmdAnswer, decide: cmdDecide, note: cmdNote, confirm: cmdConfirm, asked: cmdAsked, list: cmdList, show: cmdShow, find: cmdFind, check: cmdCheck, renumber: cmdRenumber };

function run(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) { return { code: 2, out: e.message + '\n' + USAGE }; }
  const cmd = COMMANDS[opts.words[0]];
  if (!cmd) return { code: 2, out: USAGE };
  if (['list', 'check'].includes(opts.words[0]) && opts.words.length > 1) return { code: 2, out: USAGE };
  const book = read(opts.repo);
  const torn = ['said', 'questions'].filter((kind) => book[kind].marks);
  if (torn.length && !['check', 'renumber'].includes(opts.words[0])) return { code: 1, out: [...torn.map((kind) => MARKS(book[kind].rel)), 'Nothing was read or written.'].join('\n') };
  const r = cmd(opts, book);
  if (opts.words[0] === 'check' && !named(book) && kept(book)) r.out += '\n' + NOT_NAMED(book);
  return r;
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const { code, out } = run(process.argv.slice(2));
  (code === 0 ? console.log : console.error)(out);
  process.exit(code);
}

module.exports = { run, parse, render, read, nextId, problems, torn, STATES, CITE };
