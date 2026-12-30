#!/usr/bin/env node
'use strict';
// bstack · phase.
// Reads and writes the state of the phases of a milestone plan, so "where were we?"
// has one answer and nobody writes a state by hand. The state lives in the plan:
//
//   Signed: 2026-12-18
//
//   <!-- bstack:phases -->
//   | ID | Phase | State | Shows |          (header text is free, column order is not)
//   |----|-------|-------|-------|
//   | P1 | Add a quest from the menu | built | Right click, "Add": the section appears |
//
//   <!-- bstack:verdicts -->
//   | Date | Phase | Client | Verdict | Commit |
//
//   <!-- bstack:decisions -->              (optional; the last column is the answer)
//   | # | Decision | Who decides | Answer |
//
// States: planned, built, verified, waived. A phase is a vertical slice: the fourth
// column says what the owner can watch working, and it cannot be empty.
//
//   node scripts/phase.js status                      where the milestone stands
//   node scripts/phase.js check                       is the plan fit to be signed? writes nothing
//   node scripts/phase.js sign                        writes "Signed: <today>" if check passes
//   node scripts/phase.js open P3                     may P3 start? prints its contract
//   node scripts/phase.js set P3 built                planned | built
//   node scripts/phase.js verdict P3 pass --client "Forever 1.60.1" [--note "..."]
//                                                     pass | fail | waived (waived needs --note)
//   Options: --repo <path> (default: here), --plan <file> (default: the one open plan under docs/,
//   docs/plan/ or the root), --date <YYYY-MM-DD> (default: today) for sign and verdict
//
// Exit code: 0 done, 1 a check failed or the plan is malformed, 2 bad usage.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { bin } = require('./lib/bin.js');
const config = require('./lib/config.js');

const STATES = ['planned', 'built', 'verified', 'waived'];
const VERDICTS = ['pass', 'fail', 'waived'];
const UNTESTED_CAP = 2;
const PHASES_MARK = '<!-- bstack:phases -->';
const VERDICTS_MARK = '<!-- bstack:verdicts -->';
const DECISIONS_MARK = '<!-- bstack:decisions -->';
const MAX_PLAN_LINES = 200;
const CONTRACT_LINES = 4;
const VERDICTS_HEAD = ['| Date | Phase | Client | Verdict | Commit |', '|------|-------|--------|---------|--------|'];

// ---------------------------------------------------------------- parsing

const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const plain = (cell) => cell.replace(/[*`]/g, '').trim();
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

// The table that follows a marker: { rows: [{ line, cells }], end } where `line` is a
// line index and `end` the index of the last table line. Null when there is no marker.
function tableAfter(lines, mark) {
  const at = markAt(lines, mark);
  if (at === -1) return null;
  let i = at + 1;
  while (i < lines.length && lines[i].trim() === '') i++;
  const rows = [];
  let end = at;
  let n = 0;
  for (; i < lines.length && lines[i].trim().startsWith('|'); i++, n++) {
    end = i;
    if (n === 0 || (n === 1 && isSeparator(lines[i]))) continue; // header, separator
    rows.push({ line: i, cells: cellsOf(lines[i]) });
  }
  return { rows, end, mark: at };
}

// Returns { signed, phases, verdicts, errors, lines, eol }.
function parsePlan(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const errors = [];
  const signedLine = lines.map((l) => l.match(/^\s*\**Signed:\**\s*(\d{4}-\d{2}-\d{2})\b/)).find(Boolean);
  const signed = signedLine ? signedLine[1] : null;

  const phases = [];
  const table = tableAfter(lines, PHASES_MARK);
  if (!table) errors.push(`no "${PHASES_MARK}" marker`);
  else if (table.rows.length === 0) errors.push('the phases table has no rows');
  for (const row of table ? table.rows : []) {
    const [id, name, state, shows] = row.cells.map((c) => plain(c || ''));
    const where = `line ${row.line + 1}`;
    if (row.cells.length < 4) { errors.push(`${where}: a phase row needs four columns (ID, phase, state, what the owner sees)`); continue; }
    if (!/^P\d+$/.test(id)) { errors.push(`${where}: "${id}" is not a phase ID (P1, P2, ...)`); continue; }
    if (phases.some((p) => p.id === id)) errors.push(`${where}: ${id} appears twice`);
    if (!STATES.includes(state)) errors.push(`${where}: ${id} has state "${state}"; it must be one of ${STATES.join(', ')}`);
    if (!/[\p{L}\p{N}]/u.test(shows)) errors.push(`${where}: ${id} does not say what the owner will see working; a phase with nothing to watch is a layer, not a slice`);
    phases.push({ id, name, state, shows, line: row.line });
  }

  const vt = tableAfter(lines, VERDICTS_MARK);
  const verdicts = (vt ? vt.rows : []).map((r) => {
    const [date, phase, client, verdict, commit] = r.cells.map((c) => plain(c || ''));
    return { date, phase, client, verdict, commit };
  });
  const dt = tableAfter(lines, DECISIONS_MARK);
  const decisions = (dt ? dt.rows : []).map((r) => ({
    id: plain(r.cells[0] || ''), answer: plain(r.cells[r.cells.length - 1] || ''), line: r.line,
  }));
  return { signed, phases, verdicts, decisions, errors, lines, eol, verdictsTable: vt, phasesTable: table };
}

// The contract of a phase: the text under its heading ("## P3 ..."), up to the next
// heading of the same or a higher level. Empty string when there is none.
function contractOf(plan, id) {
  const head = new RegExp(`^(#{2,4})\\s+\\**${id}\\b`);
  const start = plan.lines.findIndex((l) => head.test(l));
  if (start === -1) return '';
  const level = plan.lines[start].match(head)[1].length;
  let end = start + 1;
  while (end < plan.lines.length && !new RegExp(`^#{1,${level}}\\s`).test(plan.lines[end])) end++;
  const body = plan.lines.slice(start + 1, end).join('\n').trim();
  return body ? plan.lines[start] + '\n\n' + body : '';
}

// ---------------------------------------------------------------- finding the plan

function findPlan(repo, explicit) {
  if (explicit) {
    const file = path.resolve(repo, explicit);
    if (!fs.existsSync(file)) throw new Error(`no plan at ${explicit}`);
    return file;
  }
  const found = [];
  for (const dir of [path.join(repo, 'docs'), path.join(repo, 'docs', 'plan'), repo]) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith('.md')) continue;
      const file = path.join(dir, name);
      const text = fs.readFileSync(file, 'utf8');
      if (markAt(text.split(/\r?\n/), PHASES_MARK) === -1) continue;
      found.push({ file, open: parsePlan(text).phases.some((p) => p.state === 'planned' || p.state === 'built') });
    }
  }
  const rel = (f) => path.relative(repo, f.file).replace(/\\/g, '/');
  if (found.length === 0) throw new Error(`no plan with a "${PHASES_MARK}" table under docs/ or docs/plan/`);
  const open = found.filter((f) => f.open);
  const pick = open.length > 0 ? open : found;
  if (pick.length > 1) throw new Error(`more than one plan is open (${pick.map(rel).join(', ')}); pass --plan <file>`);
  return pick[0].file;
}

// ---------------------------------------------------------------- git

function git(repo, args) {
  const r = spawnSync(bin('git'), args, { cwd: repo, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
const dirtyFiles = (repo) => (git(repo, ['status', '--porcelain']) || '').split('\n').filter(Boolean);
// The path of a `git status --porcelain` line.
// The status letters may have lost a leading space, and a rename reads "old -> new".
const pathOf = (line) => line.replace(/^\s*\S{1,2}\s+/, '').replace(/^.* -> /, '').replace(/^"|"$/g, '');
const headCommit = (repo) => git(repo, ['rev-parse', '--short', 'HEAD']) || '-';

// ---------------------------------------------------------------- checks

const untested = (plan) => plan.phases.filter((p) => p.state === 'built');

// Everything that stops a phase from being opened. Empty list: go.
function openBlockers(plan, id, dirty) {
  const out = plan.errors.map((e) => 'plan: ' + e);
  const phase = plan.phases.find((p) => p.id === id);
  if (!phase) return out.concat(`${id} is not in the phases table`);
  if (!plan.signed) out.push('the plan is not signed: ask the owner to sign it (the plan-milestone skill checks it and records the signature); do not write the line yourself');
  if (phase.state !== 'planned') out.push(`${id} is ${phase.state}, not planned`);
  const built = untested(plan);
  if (built.length >= UNTESTED_CAP) {
    out.push(`${built.length} phases are built and not tested (${built.map((p) => p.id).join(', ')}); the cap is ${UNTESTED_CAP}. Ask the owner to test one, or to waive it`);
  }
  if (!contractOf(plan, id)) out.push(`${id} has no contract: add a "## ${id}" section saying what shows, what is in, what is out and what is uncertain`);
  if (dirty.length > 0) out.push(`the working tree has ${dirty.length} uncommitted file(s) (${dirty.slice(0, 5).map(pathOf).join(', ')}${dirty.length > 5 ? ', ...' : ''}). Changes you did not make in this session are the owner's: ask, and do not commit, stash or discard them`);
  return out;
}

const hasText = (s) => /[\p{L}\p{N}]/u.test(s);

// The items of a contract: list lines of the form "- Label: text" with text after the colon.
function contractItems(contract) {
  return contract.split('\n').filter((l) => {
    const m = l.match(/^\s*[-*]\s+([^:]+):(.*)$/);
    return m && hasText(m[1]) && hasText(m[2]);
  });
}

// Everything that stops a plan from being signed. Empty list: fit to sign.
function planProblems(plan) {
  const out = plan.errors.slice();
  for (const p of plan.phases) {
    if (p.state !== 'planned' && p.state !== 'built') continue;
    const contract = contractOf(plan, p.id);
    if (!contract) { out.push(`${p.id} has no contract: add a "## ${p.id}" section`); continue; }
    const n = contractItems(contract).length;
    if (n < CONTRACT_LINES) {
      out.push(`${p.id}: its contract has ${n} of ${CONTRACT_LINES} lines ("- Label: text" for what shows, what is in, what is out, what is uncertain)`);
    }
  }
  for (const d of plan.decisions) {
    if (hasText(d.answer)) continue;
    let problem = `line ${d.line + 1}: decision ${d.id || '?'} has no answer; the owner answers it before signing`;
    // An open decision that no contract mentions makes the phases built on it read as settled.
    const named = d.id && plan.phases.some((p) => new RegExp(`(?<![\\p{L}\\p{N}])${d.id}(?![\\p{L}\\p{N}])`, 'u').test(contractOf(plan, p.id)));
    if (d.id && !named) problem += `. No phase names ${d.id}: write it in the "uncertain" line of every phase that depends on it`;
    out.push(problem);
  }
  const size = plan.lines.length - (plan.verdictsTable ? plan.verdictsTable.rows.length : 0);
  if (size > MAX_PLAN_LINES) {
    out.push(`the plan has ${size} lines, the ceiling is ${MAX_PLAN_LINES} (verdict rows do not count): test scripts, logs and handoffs do not belong in it`);
  }
  return out;
}

function withSignature(plan, date) {
  const lines = plan.lines.slice();
  const at = lines.findIndex((l) => /^\s*\**Signed:/.test(l));
  if (at !== -1) lines[at] = 'Signed: ' + date;
  else lines.splice(plan.phasesTable.mark, 0, 'Signed: ' + date, '');
  return lines;
}

// ---------------------------------------------------------------- writing

const escapeCell = (s) => String(s).replace(/\s+/g, ' ').trim().replace(/(?<!\\)\|/g, '\\|');

function withState(plan, id, state) {
  const phase = plan.phases.find((p) => p.id === id);
  const lines = plan.lines.slice();
  const cells = cellsOf(lines[phase.line]);
  cells[2] = state;
  lines[phase.line] = '| ' + cells.join(' | ') + ' |';
  return lines;
}

function withVerdictRow(plan, lines, row) {
  const text = '| ' + [row.date, row.phase, row.client, row.verdict, row.commit].map(escapeCell).join(' | ') + ' |';
  const vt = plan.verdictsTable;
  if (vt && vt.end > vt.mark) { lines.splice(vt.end + 1, 0, text); return lines; }
  if (vt) { lines.splice(vt.mark + 1, 0, ...VERDICTS_HEAD, text); return lines; }
  lines.splice(plan.phasesTable.end + 1, 0, '', VERDICTS_MARK, ...VERDICTS_HEAD, text);
  return lines;
}

// ---------------------------------------------------------------- commands

function renderStatus(plan, planName) {
  const out = [`Plan: ${planName} (${plan.signed ? 'signed ' + plan.signed : 'NOT SIGNED'})`];
  const width = Math.max(0, ...plan.phases.map((p) => p.id.length));
  for (const p of plan.phases) out.push(`  ${p.id.padEnd(width)}  ${p.state.padEnd(8)}  ${p.name}`);
  const built = untested(plan);
  out.push(`Built, not tested: ${built.length} of ${UNTESTED_CAP} allowed${built.length ? ' (' + built.map((p) => p.id).join(', ') + ')' : ''}`);
  if (built.length) out.push(`Next to test: ${built[0].id} - ${built[0].shows}`);
  const next = plan.phases.find((p) => p.state === 'planned');
  if (next) out.push(`Next to open: ${next.id}${built.length >= UNTESTED_CAP ? ' (blocked by the cap)' : ''}`);
  else if (!built.length && plan.phases.length) out.push('Every phase is verified or waived.');
  const last = plan.verdicts[plan.verdicts.length - 1];
  if (last) out.push(`Last verdict: ${last.date} ${last.phase} ${last.verdict} (${last.client || '-'}, ${last.commit || '-'})`);
  for (const e of plan.errors) out.push('PLAN ERROR: ' + e);
  return out.join('\n');
}

function parseArgs(argv) {
  const opts = { repo: process.cwd(), plan: null, client: null, note: null, date: null, words: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--repo', '--plan', '--client', '--note', '--date'].includes(a)) {
      if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else opts.words.push(a);
  }
  return opts;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const USAGE = 'usage: phase.js status | check | sign | open <ID> | set <ID> planned|built | verdict <ID> pass|fail|waived --client <name> [--note <text>]   [--repo <path>] [--plan <file>]';

// Returns { code, out }.
function run(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) { return { code: 2, out: e.message + '\n' + USAGE }; }
  const [cmd, id, value] = opts.words;
  if (!['status', 'check', 'sign', 'open', 'set', 'verdict'].includes(cmd)) return { code: 2, out: USAGE };

  let file;
  // From a copy of the product, the plan is the one of its project, unless only the product has one.
  const asked = opts.repo;
  opts.repo = config.homeOf(path.resolve(asked));
  try { file = findPlan(opts.repo, opts.plan); } catch (e) {
    try { if (opts.repo === path.resolve(asked)) throw e; opts.repo = asked; file = findPlan(asked, opts.plan); } catch (_) { return { code: 1, out: e.message }; }
  }
  const plan = parsePlan(fs.readFileSync(file, 'utf8'));
  const planName = path.relative(opts.repo, file).replace(/\\/g, '/');
  const write = (lines) => fs.writeFileSync(file, lines.join(plan.eol));

  if (cmd === 'status') return { code: plan.errors.length ? 1 : 0, out: renderStatus(plan, planName) };
  if (cmd === 'check' || cmd === 'sign') {
    const problems = planProblems(plan);
    if (problems.length) {
      return { code: 1, out: `${planName} is not fit to be signed:\n` + problems.map((p) => '  - ' + p).join('\n') };
    }
    if (cmd === 'check') return { code: 0, out: `${planName} is fit to be signed: ${plan.phases.length} phases, ${plan.lines.length} lines.` };
    const date = opts.date || today();
    write(withSignature(plan, date));
    return { code: 0, out: `${planName} signed ${date}${plan.signed ? ' (was ' + plan.signed + ')' : ''}.` };
  }
  if (!id) return { code: 2, out: USAGE };

  if (cmd === 'open') {
    const blockers = openBlockers(plan, id, dirtyFiles(opts.repo));
    if (blockers.length) return { code: 1, out: `${id} cannot be opened:\n` + blockers.map((b) => '  - ' + b).join('\n') };
    return { code: 0, out: `${id} is open (${planName}). Work from this contract; do not load the rest of the plan.\n\n${contractOf(plan, id)}` };
  }

  // set and verdict write to the plan: refuse on a malformed one.
  if (plan.errors.length) return { code: 1, out: 'the plan is malformed:\n' + plan.errors.map((e) => '  - ' + e).join('\n') };
  const phase = plan.phases.find((p) => p.id === id);
  if (!phase) return { code: 1, out: `${id} is not in the phases table of ${planName}` };

  if (cmd === 'set') {
    if (!['planned', 'built'].includes(value)) {
      return { code: 2, out: 'set takes planned or built; verified and waived come from a verdict:\n' + USAGE };
    }
    write(withState(plan, id, value));
    return { code: 0, out: `${id}: ${phase.state} -> ${value}` };
  }

  // verdict
  if (!VERDICTS.includes(value)) return { code: 2, out: USAGE };
  if (phase.state !== 'built') return { code: 1, out: `${id} is ${phase.state}; only a built phase gets a verdict` };
  if (value === 'waived' && !opts.note) return { code: 2, out: 'a waiver needs --note with the reason the owner gave' };
  if (value !== 'waived' && !opts.client) return { code: 2, out: 'a test verdict needs --client (the client and version it was tested on)' };
  // The row records HEAD: with code that is not committed, HEAD is not what was tested.
  const loose = dirtyFiles(opts.repo).map(pathOf).filter((f) => f !== planName);
  if (loose.length) {
    return { code: 1, out: `${loose.length} file(s) besides the plan are not committed (${loose.slice(0, 5).join(', ')}${loose.length > 5 ? ', ...' : ''}): the verdict records the commit that was tested. Commit what belongs to ${id}; if the changes are the owner's, ask` };
  }
  const state = { pass: 'verified', fail: 'built', waived: 'waived' }[value];
  const row = {
    date: opts.date || today(), phase: id, client: opts.client || '-',
    verdict: opts.note ? `${value} - ${opts.note}` : value, commit: headCommit(opts.repo),
  };
  write(withVerdictRow(plan, withState(plan, id, state), row));
  const after = parsePlan(fs.readFileSync(file, 'utf8'));
  const left = untested(after).length;
  // Briefly, 2026-12-20: the session that recorded a verdict ended with "sigue con P5" and no
  // word of the model, and the owner found out at the start of the next one. Where to go on is
  // said here, at the end; the platform adds the step and the model when it has them.
  const coming = state === 'built' ? null : after.phases.find((p) => p.state === 'planned');
  const nextLine = !coming ? ''
    : left >= UNTESTED_CAP ? `\nNext to open: ${coming.id}, once one of the built phases is tested.`
      : `\nNext to open: ${coming.id} "${coming.name}", in a new session, not this one. End the session with one line that says so; the \`next\` script of bstack adds the step and the model it runs on.`;
  return { code: 0, out: `${id}: ${value} recorded, state ${state}. Built and not tested: ${left} of ${UNTESTED_CAP}.${nextLine}` };
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const { code, out } = run(process.argv.slice(2));
  (code === 0 ? console.log : console.error)(out);
  process.exit(code);
}

module.exports = {
  STATES, VERDICTS, UNTESTED_CAP, PHASES_MARK, VERDICTS_MARK, DECISIONS_MARK, MAX_PLAN_LINES,
  planProblems, contractItems, withSignature,
  parsePlan, contractOf, findPlan, openBlockers, withState, withVerdictRow, renderStatus, parseArgs, run,
};
