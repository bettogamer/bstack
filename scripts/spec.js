#!/usr/bin/env node
'use strict';
// bstack · checks and approves the spec of a change.
// A spec is one short Markdown file the owner can read before anything is built: what the user
// gets, the acceptance criteria, what stays out, and the decisions taken. It says nothing about
// files or modules: whoever builds decides those. This script does not write the spec. It
// refuses one that the later steps could not use, and it writes the owner's approval together
// with a fingerprint of the criteria, so that the review and the walk can tell the criteria the
// owner approved from criteria edited afterwards.
//
//   node spec.js check --spec <file.md> [--max-lines 80]
//   node spec.js approve --spec <file.md> [--max-lines 80]
//   node spec.js --status --spec <file.md>
//
// What a spec holds:
//   a line `Spec: draft`                      this script turns it into `Spec: approved ...`
//   a line `Phase: P3`  (optional)            the phase of the milestone plan this change builds
//   <!-- bstack:criteria -->                  a table: ID | criterion | proven by
//   <!-- bstack:out -->                       a list of what stays out, each with where it goes
//   <!-- bstack:decisions -->  (optional)     a table: ID | decision | answer | by | criteria
// "Proven by" says who proves the criterion. Seen in the running product: `walk` where an agent
// can walk it (a web application), `owner` where only a person can (an addon, in the game); the
// project has one of the two, by how its changes are proven (lib/tech.js), and the other word is
// refused. Otherwise the level of the test that proves it (unit, integration, contract...).
// "By" is owner, agent or client.
// "Criteria" names the criteria a decision gave rise to, or `internal`.
// When the repository keeps a record of what its client said (the `bstack-client` plugin writes
// it), a decision is held against it: a `client` row cites the question it waits on, and that
// question is not answered yet; an `owner` row that cites a question finds it no longer open.
// Exit code: 0 for READY, APPROVED and a status of approved; 1 for anything else.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MARK = '<!-- bstack:criteria -->';
const OUT_MARK = '<!-- bstack:out -->';
const DECISIONS_MARK = '<!-- bstack:decisions -->';
const MAX_LINES = 80;
const WALK = 'walk';
const OWNER = 'owner';
// The two ways a criterion is proven in the running product instead of by a test.
const SEEN = [WALK, OWNER];
// Which of them a project uses, by the driver of its proofs.
const WORD_OF = { browser: WALK, pg: OWNER };
const BY = ['owner', 'agent', 'client'];

const ID = '([A-Z]{1,5}-?\\d+[a-z]?)';
const LIST_ROW = new RegExp('^\\s*(?:[-*+]|\\d+[.)])\\s+(?:\\[[ xX]\\]\\s+)?[*_`]*' + ID + '[*_`]*\\s*[:.)\\-–—]*\\s*(.*)$');
const TABLE_ROW = new RegExp('^\\s*\\|\\s*[*_`]*' + ID + '[*_`]*\\s*\\|(.*)\\|\\s*$');
const SPEC_LINE = /^[ \t]*\**Spec:\**[ \t]*(.*)$/m;
// The phase of a milestone plan this change builds, when it is one: a line `Phase: P3`.
const PHASE_LINE = /^[ \t]*\**Phase:\**[ \t]*(.*)$/m;
// What `pr.js landed` writes under the `Spec:` line when the change is in the base branch:
// `Landed: 2026-12-19 · <the pull request>`. The spec travels with its repository, so every
// copy of the project knows the change is in; a record inside one git directory did not.
const LANDED_LINE = /^[ \t]*\**Landed:\**[ \t]*(.*)$/m;
const APPROVED = /^approved\s+(\S+(?:\s+\d\d:\d\d)?)\s*·\s*criteria\s+([0-9a-f]{12})\b/i;
// A path to a source file: `apps/web/src/x.tsx`, `0024_price_source.sql`.
const FILE_NAME = /(?:[\w.@-]+\/)+[\w.@-]+\.[a-z]{1,5}\b|\b[\w-]+\.(?:tsx?|jsx|mjs|cjs|sql|py|kt|scss|vue|svelte|ya?ml)\b/;

// The record of a client, as `bstack-client` keeps it: `## <id>` and a `State:` line per question.
const config = require('./lib/config.js');
const tech = require('./lib/tech.js');
const CLIENT_ID = '[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\\d+[a-z]?';

const cells = (row) => row.split('|').map((c) => c.trim());
const bare = (s) => String(s || '').replace(/[*_`]/g, '').trim();

// The lines that follow a marker, up to the next heading or marker.
function section(text, mark) {
  const at = text.indexOf(mark);
  if (at < 0) return null;
  const out = [];
  for (const line of text.slice(at + mark.length).split(/\r?\n/)) {
    if (/^\s*#/.test(line) || line.includes('<!-- bstack:')) break;
    out.push(line);
  }
  return out;
}

// The criteria of a Markdown text: [{ id, text, proof }], or { error }. `proof` is the third
// cell of a table row, lower case, and is absent in a list.
function parseCriteria(text) {
  const lines = section(text, MARK);
  if (lines === null) return { error: 'it has no `' + MARK + '` marker. Put the marker above the list of acceptance criteria, one per line with its ID: `- C1: what the user sees`.' };
  const out = [];
  const seen = new Set();
  for (const line of lines) {
    const row = line.match(TABLE_ROW);
    const m = row || line.match(LIST_ROW);
    if (!m) continue;
    if (seen.has(m[1])) return { error: 'the criterion ' + m[1] + ' appears twice.' };
    seen.add(m[1]);
    if (!row) { out.push({ id: m[1], text: m[2].trim() }); continue; }
    const rest = cells(m[2]);
    const c = { id: m[1], text: rest[0] };
    if (rest.length > 1) c.proof = bare(rest[1]).toLowerCase();
    out.push(c);
  }
  if (out.length === 0) return { error: 'no criterion follows the marker. Each one is a line with its ID: `- C1: what the user sees`.' };
  return out;
}

const words = (c) => (c.proof ? c.proof.split(/[\s,+]+/).filter(Boolean) : []);
// Is the criterion proven in the running product, by an agent that walks it or by the owner?
const isWalked = (c) => c.proof === undefined || words(c).some((w) => SEEN.includes(w));

// How the changes of the project a file belongs to are proven: the driver of the repository that
// holds the file, or of the product that repository names. null when nothing says it.
function driverOf(file) {
  const home = config.repoOf(path.dirname(path.resolve(file)));
  if (!home) return null;
  const named = config.project(home).values.product;
  const product = typeof named === 'string' && named.trim() !== '' ? config.expand(named, home) : home;
  return tech.driver(product, home);
}

// Why a criterion names the wrong word for this project, or null. With no driver, both are taken.
function wrongWord(c, driver) {
  const right = WORD_OF[driver];
  if (!right) return null;
  if (right === OWNER && words(c).includes(WALK)) return c.id + ' says `' + WALK + '`, and no agent can walk a game: here what is seen in the product is proven by the owner, with a script of the bench. Write `' + OWNER + '`';
  if (right === WALK && words(c).includes(OWNER)) return c.id + ' says `' + OWNER + '`, and in this project what is seen in the application is proven by an agent that walks it. Write `' + WALK + '`; the owner looks at a phase after its merge';
  return null;
}

// What the approval covers: every criterion, its text and how it is proven. Spacing and
// emphasis do not count; a word does.
function fingerprint(criteria) {
  const norm = criteria.map((c) => [c.id, bare(c.text).replace(/\s+/g, ' '), c.proof || ''].join('\u241f')).join('\n');
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 12);
}

// The rows of the decisions table: [{ id, decision, answer, by, criteria }]. Empty when the
// text has no such table. The table is not frozen: it grows while the change is built.
function parseDecisions(text) {
  const lines = section(String(text), DECISIONS_MARK);
  if (lines === null) return [];
  const out = [];
  for (const line of lines) {
    if (!/^\s*\|/.test(line)) continue;
    const c = cells(line).slice(1, -1);
    if (c.length < 4 || /^:?-+:?$/.test(c[0]) || !/^[A-Za-z]+\d+$/.test(bare(c[0]))) continue;
    out.push({ id: bare(c[0]), decision: c[1], answer: c[2], by: bare(c[3]).toLowerCase(), criteria: c[4] || '' });
  }
  return out;
}

// Where a Markdown text stands as a spec: { kind, why }.
//   none      it has no `Spec:` line: a list of criteria nobody approved through this script
//   draft     a spec the owner has not approved
//   approved  the criteria are the ones the owner approved
//   changed   approved, and the criteria were edited afterwards
function state(text) {
  const line = String(text).match(SPEC_LINE);
  if (!line) return { kind: 'none', why: 'the file has no `Spec:` line, so nobody approved these criteria through spec.js' };
  const m = line[1].trim().match(APPROVED);
  if (!m) return { kind: 'draft', why: 'the spec is a draft: the owner has not approved it' };
  const criteria = parseCriteria(text);
  if (criteria.error) return { kind: 'changed', why: 'the spec was approved on ' + m[1] + ', and its criteria can no longer be read: ' + criteria.error };
  if (fingerprint(criteria) !== m[2].toLowerCase()) return { kind: 'changed', why: 'the criteria were edited after the owner approved them on ' + m[1] };
  return { kind: 'approved', why: 'approved by the owner on ' + m[1], at: m[1] };
}

// What the spec says about its landing: { at, url }, or null when it does not say it landed.
function landedOf(text) {
  const m = String(text || '').match(LANDED_LINE);
  if (!m) return null;
  const parts = m[1].split('·').map((s) => bare(s));
  return parts[0] ? { at: parts[0], url: parts[1] || '' } : null;
}

// Writes the `Landed:` line under the `Spec:` line of a file. true when it wrote it, false when
// the file already said so, null when the file cannot be read or has no `Spec:` line.
function markLanded(file, at, url) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
  if (landedOf(text)) return false;
  if (!SPEC_LINE.test(text)) return null;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(file, text.replace(SPEC_LINE, (line) => line.replace(/\r$/, '') + eol + 'Landed: ' + at + ' · ' + url + (line.endsWith('\r') ? '\r' : '')));
  return true;
}

// The specs of a folder that say they landed: [{ file, at, url }].
function landedIn(dir) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch (_) { return []; }
  const out = [];
  for (const n of names) {
    let l = null;
    try { l = landedOf(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (_) { l = null; }
    if (l) out.push(Object.assign({ file: path.join(dir, n) }, l));
  }
  return out;
}

// The questions of the client's record in the repository that holds this file: { rel, states }
// with a state per id, or null when the repository keeps no record.
function clientRecord(file) {
  let dir = path.dirname(path.resolve(file));
  while (!fs.existsSync(path.join(dir, '.git'))) {
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  const rel = config.client(dir).questions;
  let text;
  try { text = fs.readFileSync(path.join(dir, rel), 'utf8'); } catch (_) { return null; }
  const states = new Map();
  let at = null;
  for (const line of text.split(/\r?\n/)) {
    const h = line.match(new RegExp('^## (' + CLIENT_ID + ')\\s*$'));
    if (h) { at = h[1]; states.set(at, ''); continue; }
    const s = line.match(/^State:\s*(\S*)/);
    if (at && s && !states.get(at)) states.set(at, s[1].toLowerCase());
  }
  return { rel, states };
}

// What the decisions of a spec owe the client's record, as a list of sentences.
function clientProblems(text, record) {
  if (!record) return [];
  const bad = [];
  const cite = new RegExp('(?<![A-Za-z0-9-])' + CLIENT_ID + '(?![A-Za-z0-9])', 'g');
  for (const d of parseDecisions(text)) {
    const ids = [...new Set([d.decision, d.answer, d.criteria].join(' ').match(cite) || [])].filter((id) => record.states.has(id));
    if (d.by === 'client') {
      if (!ids.length) bad.push('decision ' + d.id + ' waits on the client and cites no question of ' + record.rel + ': find it there, or open it with what this spec takes meanwhile, and write its id in the row');
      for (const id of ids.filter((x) => record.states.get(x) === 'answered')) bad.push('decision ' + d.id + ' waits on ' + id + ', which the client already answered: it is a fact now, not something to wait on. Write their answer and take `client` off the row');
    }
    if (d.by === 'owner') {
      for (const id of ids.filter((x) => record.states.get(x) === 'open')) bad.push('decision ' + d.id + ' is the owner\'s answer to ' + id + ', which ' + record.rel + ' still has open: record the owner\'s answer there with `decide`');
    }
  }
  return bad;
}

// Why the criteria of this text cannot be used by a later step, or null when they can.
// The ID of the phase the spec names, or null. A `Phase:` line that names none is a problem.
function phaseOf(text) {
  const m = String(text || '').match(PHASE_LINE);
  const id = m ? bare(m[1]).split(/\s/)[0] : '';
  return /^P\d+$/.test(id) ? id : null;
}

function refusal(text) {
  const s = state(text);
  if (s.kind === 'draft') return s.why + '. Show the owner the criteria and the decisions; when they approve, `spec.js approve` records it.';
  if (s.kind === 'changed') return s.why + '. Criteria are not edited to fit what was built. Show the owner what changed and why; when they approve again, `spec.js approve` records it.';
  return null;
}

// What keeps a spec from being approved, as a list of sentences. `driver` is how the project
// proves its changes, when the caller knows it.
function problems(text, maxLines, driver) {
  const seen = WORD_OF[driver] || WALK;
  const bad = [];
  if (!SPEC_LINE.test(text)) bad.push('there is no `Spec: draft` line under the title');
  if (PHASE_LINE.test(text) && !phaseOf(text)) bad.push('the `Phase:` line names no phase: write the ID the plan gives it (`Phase: P3`), or remove the line');
  const criteria = parseCriteria(text);
  const ids = new Set();
  if (criteria.error) bad.push('criteria: ' + criteria.error);
  else {
    for (const c of criteria) {
      ids.add(c.id);
      if (c.proof === undefined || c.proof === '') bad.push(c.id + ' does not say how it is proven: the criteria are a table `ID | criterion | proven by`, and "proven by" is `' + seen + '` or the level of the test');
      const wrong = wrongWord(c, driver);
      if (wrong) bad.push(wrong);
      if (!c.text) bad.push(c.id + ' has no text');
    }
  }
  const out = section(text, OUT_MARK);
  if (out === null) bad.push('there is no `' + OUT_MARK + '` list: what stays out of this change, each with where it goes. "Nothing" is an answer; silence is not');
  else if (!out.some((l) => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(l))) bad.push('the list under `' + OUT_MARK + '` is empty');

  const decisions = section(text, DECISIONS_MARK);
  const used = new Set();
  for (const line of decisions || []) {
    const row = line.match(TABLE_ROW);
    if (!row) continue;
    const rest = cells(row[2]);
    const id = row[1];
    if (rest.length < 4) { bad.push('decision ' + id + ' is not a full row: `ID | decision | answer | by | criteria`'); continue; }
    const [, answer, by, links] = rest.map(bare);
    if (!answer) bad.push('decision ' + id + ' has no answer: it is asked, or it is not in the spec');
    if (!BY.includes(by.toLowerCase())) bad.push('decision ' + id + ' does not say who decided (' + BY.join(', ') + ')');
    if (!links) { bad.push('decision ' + id + ' names no criterion: write the criteria it gave rise to, or `internal` when no user could tell'); continue; }
    if (/^internal$/i.test(links)) continue;
    for (const ref of links.split(/[\s,;]+/).filter(Boolean)) {
      if (!ids.has(ref)) bad.push('decision ' + id + ' points to ' + ref + ', which is not a criterion');
      used.add(ref);
    }
  }
  const lines = String(text).split(/\r?\n/);
  lines.forEach((l, i) => {
    const hit = l.match(FILE_NAME);
    if (hit) bad.push('line ' + (i + 1) + ' names a file (' + hit[0] + '): a spec says what the user gets, and whoever builds decides the files');
  });
  const count = lines.length - (lines[lines.length - 1] === '' ? 1 : 0);
  if (count > maxLines) bad.push('it is ' + count + ' lines long and the ceiling is ' + maxLines + ': the owner approves what they can read. Cut the design of the solution; split the change if it is two');
  return bad;
}

function parseArgs(argv) {
  const o = { command: null, spec: null, maxLines: MAX_LINES, status: false, now: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--spec') o.spec = argv[++i];
    else if (a === '--max-lines') o.maxLines = Number(argv[++i]) || MAX_LINES;
    else if (a === '--status') o.status = true;
    else if (!a.startsWith('--') && o.command === null) o.command = a;
  }
  return o;
}

const stop = (why) => ({ code: 1, lines: ['Spec: NOT READY - ' + why] });
const pad = (n) => String(n).padStart(2, '0');
const stampOf = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());

function spec(o) {
  if (!o.spec) return stop('name the spec with --spec <file.md>.');
  const file = path.resolve(o.spec);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return stop('the spec ' + file + ' cannot be read.'); }
  const s = state(text);
  if (o.status) return { code: s.kind === 'approved' ? 0 : 1, lines: ['Spec: ' + s.kind.toUpperCase() + ' - ' + s.why + '.'] };
  if (o.command !== 'check' && o.command !== 'approve') return stop('unknown command "' + o.command + '". Use check, approve or --status.');

  const driver = driverOf(file);
  const bad = problems(text, o.maxLines, driver).concat(clientProblems(text, clientRecord(file)));
  if (bad.length) return { code: 1, lines: ['The spec cannot be approved as it is:'].concat(bad.map((b) => '  - ' + b), ['Spec: NOT READY - ' + bad.length + ' problem(s). Fix the spec, not the check.']) };
  const criteria = parseCriteria(text);
  const walked = criteria.filter(isWalked);
  const byOwner = WORD_OF[driver] === OWNER;
  const summary = criteria.length + ' criteria, ' + walked.length + ' proven by ' + (byOwner ? 'the owner in the game' : 'a walk') + ' and ' + (criteria.length - walked.length) + ' by a test';
  if (o.command === 'check') {
    const lines = [];
    if (walked.length === 0) lines.push(byOwner ? 'Note: no criterion is proven by the owner. Nobody will see this change in the game.' : 'Note: no criterion is proven by a walk. Nobody will see this change in the running application.');
    lines.push('Spec: READY - ' + summary + '. It is ' + s.kind + ': ' + s.why + '.');
    return { code: 0, lines };
  }
  if (s.kind === 'approved') return { code: 0, lines: ['Spec: APPROVED - nothing to do: ' + s.why + ' and the criteria are the same.'] };
  const line = 'Spec: approved ' + stampOf(o.now || new Date()) + ' · criteria ' + fingerprint(criteria);
  fs.writeFileSync(file, text.replace(SPEC_LINE, line));
  return { code: 0, lines: ['Spec: APPROVED - ' + summary + '. From here the criteria are frozen: the review and the walk refuse them if they are edited without a new approval.'] };
}

if (require.main === module) {
  const result = spec(parseArgs(process.argv.slice(2)));
  process.stdout.write(result.lines.filter(Boolean).join('\n') + '\n');
  process.exit(result.code);
}

module.exports = { MARK, WALK, OWNER, SEEN, WORD_OF, driverOf, wrongWord, OUT_MARK, DECISIONS_MARK, MAX_LINES, spec, parseArgs, parseCriteria, parseDecisions, isWalked, fingerprint, state, phaseOf, landedOf, markLanded, landedIn, refusal, problems, clientRecord, clientProblems };
