#!/usr/bin/env node
'use strict';
// bstack · keeps the record of building a change from its approved spec, one criterion at a
// time. For every criterion the spec says a test proves, the record holds two runs of that
// test: one that failed before the code existed (red) and one that passed after it (green).
// A criterion whose test passes at once because an earlier slice already made it true has no
// honest red: `covered` records that, names the slice that did it, and leaves it for the review.
// "Write the test first" as a sentence in a skill was followed in 4 of 22 slices of the pilot
// project; a run this script made and saw fail is harder to forget. It does not build and it
// does not judge the test: it runs the command, reads the exit code and writes down what it saw.
//
//   node build.js start --spec <file.md> [--project <dir>] [--repo <dir>]
//   node build.js red   --criterion <ID> [--repo <dir>] -- <command that runs the test>
//   node build.js green --criterion <ID> [--repo <dir>] [-- <command>]
//   node build.js covered --criterion <ID> --by <ID> [--repo <dir>] -- <command>
//   node build.js close [--repo <dir>]
//   node build.js --status [--repo <dir>]
//
// A fix has no spec: what the owner reported is the request, and the reproduction is the
// contract. `fix` opens a build of that kind from the owner's words and one to three criteria
// written before the code, with no approval:
//   node build.js fix --asked "<the owner's words>" --expect "<what must happen>" --proof <level|walk|owner>
//                     [--expect ... --proof ...] [--project <dir>] [--repo <dir>]
// `walk` where an agent can walk the product and `owner` where only a person can (an addon): the
// one the project does not use is refused, as in a spec.
// Then red, green and close as above. It closes on the quick check, and only while it is still
// a fix: up to 60 lines of product code, tests apart, and no path the project says a fix never
// touches (`fix` in .claude/bstack.json of --project: { "maxLines": 60, "never": ["**/migrations/**"] }).
// 26 fixes of the pilot project: 13 lines of product code at the median, 7 minutes each.
// What a technology adds to a fix (how its errors read, how a fault is reproduced there) is a
// file under tech/: `fix` prints its path, so that reading it does not hang on memory.
//
// The project says when a change gets a copy of its own (`worktree` in .claude/bstack.json,
// worktree.js makes the copy): `always`, and `start` and `fix` open a new change only in a
// copy, the main checkout staying on its base branch; `when-needed`, only while another change
// is under way in the checkout; `never`, and the second change waits for the first to land.
// A change already under way in the main checkout goes on there until it lands.
//
// A project that lists its ports (`ports` in .claude/bstack.json, lib/ports.js): the command of
// `red`, `green` and `covered` gets the ports of the copy it runs in, as variables, so nobody
// writes them in front of it. When a program already listens on one, the run says which.
//
// A criterion proven only in the running product needs no test here: the acceptance-tester walks it
// in the application, or the owner proves it in the game. Exit code: 0 when the command did what it was asked, 1 otherwise. `--status`
// answers 0 only for a build that is closed on the code as it stands, so a build still open is 1.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const checks = require('./check.js');
const specs = require('./spec.js');

const TAIL = 20;
const DEFAULT_BRANCHES = ['main', 'master', 'HEAD'];
const FIX = 'fix';
const MAX_FIX_CRITERIA = 3;
const MAX_FIX_LINES = 60;
const RECENT_DAYS = 7;
const config = require('./lib/config.js');
const tech = require('./lib/tech.js');
const standards = require('./lib/standards.js');
const copies = require('./lib/copies.js');
const ports = require('./lib/ports.js');
// A file that is a test or belongs to one: it does not count towards the size of a fix.
// What each technology adds to a fix, read by whoever makes one.
const knowledge = (kind) => path.join(__dirname, '..', 'tech', kind, 'fix.md');
const TEST_FILE = /(?:^|\/)(?:e2e|tests?|__tests__|__mocks__|__snapshots__|fixtures)\/|\.(?:test|spec)\.[a-z]+$|\.snap$/i;

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null;
}
function file(root) {
  const d = checks.stampFile(root);
  return d === null ? null : path.join(path.dirname(d), 'build.json');
}
const read = (root) => { try { return JSON.parse(fs.readFileSync(file(root), 'utf8')); } catch (_) { return null; } };
function write(root, value) {
  fs.mkdirSync(path.dirname(file(root)), { recursive: true });
  fs.writeFileSync(file(root), JSON.stringify(value, null, 2) + '\n');
}
const branchOf = (root) => git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
const hasBranch = (root, name) => git(root, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + name]) !== null;
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const one = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// The fix being made on this branch, or null.
const fixOn = (root) => { const run = read(root); return run && run.kind === FIX && run.branch === branchOf(root) ? run : null; };

// Does the spec say a test proves this criterion? `walk` or `owner` alone, or no proof at all,
// does not: those are proven in the running product.
const levels = (c) => (c.proof ? c.proof.split(/[\s,+]+/).filter((t) => t && !specs.SEEN.includes(t)) : []);
const needsTest = (c) => levels(c).length > 0;
// What a record of red and green is about: the words of the criterion and how it is proven.
const mark = (c) => crypto.createHash('sha256').update(specs.fingerprint([c])).digest('hex').slice(0, 12);

function parseArgs(argv) {
  const o = { command: null, repo: process.cwd(), spec: null, criterion: null, by: null, status: false, run: null, now: null, asked: null, expects: [], project: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { o.run = argv.slice(i + 1); break; }
    if (a === '--repo') o.repo = argv[++i];
    else if (a === '--spec') o.spec = argv[++i];
    else if (a === '--criterion') o.criterion = argv[++i];
    else if (a === '--by') o.by = argv[++i];
    else if (a === '--asked') o.asked = argv[++i];
    else if (a === '--expect') o.expects.push({ text: argv[++i], proof: '' });
    else if (a === '--proof') { const p = argv[++i]; if (o.expects.length) o.expects[o.expects.length - 1].proof = p; }
    else if (a === '--project') o.project = argv[++i];
    else if (a === '--status') o.status = true;
    else if (!a.startsWith('--') && o.command === null) o.command = a;
  }
  return o;
}

// The words after `--` as one command line, each word kept whole.
// `cmd.exe` does not know the single quote: on Windows a word is kept whole by double quotes.
const quote = (a) => {
  if (/^[\w@%+=:,./-]+$/.test(a)) return a;
  if (process.platform === 'win32') return '"' + a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
  return "'" + a.replace(/'/g, "'\\''") + "'";
};
const commandLine = (words) => (words.length === 1 ? words[0] : words.map(quote).join(' '));

function spawnRun(command, root, env) {
  const r = spawnSync(command, { cwd: root, encoding: 'utf8', env: env || process.env, shell: true, maxBuffer: 256 * 1024 * 1024 });
  if (r.error) return { status: 127, output: String(r.error.message) };
  return { status: r.status === null ? 1 : r.status, output: (r.stdout || '') + (r.stderr || '') };
}
const tail = (text) => text.replace(/\s+$/, '').split('\n').slice(-TAIL);

// Runs the command of a criterion with the ports of this copy: { status, output, said }.
// `said` are the lines about the ports, shown before what the run printed.
function runWithPorts(run_, command, root, o) {
  const pre = ports.before(root, config.home(root, o.project), { listening: o.listening, env: o.env });
  const r = run_(command, root, ports.environment(pre, o.env));
  return Object.assign({}, r, { said: pre.lines.concat(pre.busy.map((b) => 'Ports: ' + ports.said(b) + '. If the run failed on that port, that is why, and it is not a red: ' + ports.advice(b))) });
}

const refused = (what, why) => ({ code: 1, lines: ['Build: ' + what + ' - ' + why] });

const ADD = '`worktree.js add --branch <name> --base <branch> --remote <remote>` makes the copy from the base as the remote has it now; when the change needs the code of a pull request that has not landed, `--on <its branch>` in place of the base';
const NAMED = '`worktree` in ' + config.FILE;
// Why a new change cannot be opened in `root`, or null: the project builds every change in a
// copy of its own, and `root` is its main checkout.
function needsCopy(root, o) {
  if (config.worktree(config.home(root, o.project)) !== 'always' || !copies.isMain(root)) return null;
  return 'this is the main checkout of ' + root + ', which stays on its base branch: this project builds every change in a copy of its own (' + NAMED + ' is `always`), so that a pull request waiting for its checks holds nothing else back. ' + ADD + '. Then run this again with `--repo <the copy>`.';
}
// What to do with a second change while another holds the checkout.
function elsewhere(root, o, what) {
  return config.worktree(config.home(root, o.project)) === 'never'
    ? 'This project works on one change at a time (' + NAMED + ' is `never`): that one lands first, and `pr.js landed` records it. If it was abandoned, delete its branch.'
    : what + ' in a copy of its own, which keeps its own records: ' + ADD + '. If that change already landed, `pr.js landed` records it; if it was abandoned, delete its branch.';
}

function start(root, o) {
  if (!o.spec) return refused('NOT OPENED', '`start` needs --spec <file.md>: the spec the owner approved.');
  const specFile = path.resolve(o.spec);
  let text;
  try { text = fs.readFileSync(specFile, 'utf8'); } catch (_) { return refused('NOT OPENED', 'the spec ' + specFile + ' cannot be read.'); }
  const criteria = specs.parseCriteria(text);
  if (criteria.error) return refused('NOT OPENED', 'the spec ' + specFile + ' cannot be used: ' + criteria.error + '. Fix its table through `write-spec`: a spec changed after its approval is approved again.');
  const refusal = specs.refusal(text);
  if (refusal) return refused('NOT OPENED', 'nothing is built from ' + specFile + ': ' + refusal);
  const kind = specs.state(text);
  if (kind.kind !== 'approved') {
    return refused('NOT OPENED', 'nothing is built from ' + specFile + ': ' + kind.why + '. A build starts from a spec the owner approved: that goes through `write-spec`.');
  }
  const branch = branchOf(root);
  // Coming back to the same work keeps what was already seen, for the criteria that did not change.
  const before = read(root);
  const copyFirst = before && before.branch === branch ? null : needsCopy(root, o);
  if (copyFirst) return refused('NOT OPENED', copyFirst);
  if (branch === null || DEFAULT_BRANCHES.includes(branch)) {
    return refused('NOT OPENED', 'this is "' + String(branch) + '". A change is built on a branch of its own: create it, then run `start` again.');
  }
  // The records are one per checkout: opening a build next to another change would write over
  // what was seen for it.
  if (!(before && before.branch === branch)) {
    const live = liveElsewhere(root, branch, before);
    if (live.length) {
      return refused('NOT OPENED', 'another change is under way in this checkout (' + live.join(' and ') + '), and its records live here: a build opened here would write over them. ' +
        elsewhere(root, o, 'Build this one'));
    }
  }
  const kept = {};
  if (before && before.branch === branch && before.specFile === specFile) {
    for (const c of criteria) {
      const s = before.slices && before.slices[c.id];
      if (s && s.mark === mark(c)) kept[c.id] = s;
    }
  }
  const now = o.now || new Date();
  write(root, { state: 'open', branch, specFile, spec: kind.kind, startedAt: before && Object.keys(kept).length ? before.startedAt : now.toISOString(),
    criteria: criteria.map((c) => ({ id: c.id, text: c.text, proof: c.proof || '', mark: mark(c) })), slices: kept });

  const lines = ['Build opened on "' + branch + '" from ' + specFile + ' (' + criteria.length + ' criteria).'];
  lines.push.apply(lines, ledger(read(root)));
  lines.push('For each criterion a test proves: `red --criterion <ID> -- <command that runs only its test>` before the code, `green --criterion <ID>` after it.');
  if (!criteria.some(needsTest)) lines.push('Note: no criterion of this spec names a test level, so nothing here asks for a test. The walk is the only proof.');
  // What holds in a project that wrote no rule of its own, read before the code is written.
  lines.push(standards.line());
  const conventions = standards.conventionsLine(root);
  if (conventions) lines.push(conventions);
  // Briefly, 2026-12-19: the first builder chose Spanish for the code, the others followed its
  // commits, and nobody had a rule to cite. Moving it to English took two phases.
  lines.push.apply(lines, config.forWork(config.home(root, o.project), ['builder']));
  return { code: 0, lines };
}

// `**` crosses folders, `*` stays inside one.
function glob(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    if (g[i] !== '*') { re += g[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&'); continue; }
    if (g[i + 1] !== '*') { re += '[^/]*'; continue; }
    i++;
    if (g[i + 1] === '/') { re += '(?:.*/)?'; i++; } else re += '.*';
  }
  return new RegExp('^' + re + '$');
}

// The other changes whose records live in this checkout: a build on another branch that still
// exists and did not land, and a pull request from another branch that did not land.
function liveElsewhere(root, branch, before) {
  const d = readJson(path.join(path.dirname(file(root)), 'pr.json'));
  const live = [];
  if (before && before.branch !== branch && hasBranch(root, before.branch) && !(d && d.state === 'landed' && d.branch === before.branch)) live.push('the build of "' + before.branch + '"');
  if (d && d.state !== 'landed' && d.branch !== branch) live.push('the pull request ' + d.url);
  return live;
}

// The changes that landed since a date: the specs of the project that say so (`pr.js
// landed` writes the line). `dir` holds the project's configuration, which names the specs folder.
function landedSince(dir, since) {
  const c = config.project(dir).values;
  if (typeof c.specs !== 'string' || c.specs.trim() === '') return [];
  return specs.landedIn(path.resolve(dir, c.specs)).filter((l) => l.url && new Date(l.at) >= since);
}

// What the project says a fix may be: { maxLines, never }. The numbers are the script's when
// the project names none.
function fixLimits(dir) {
  const c = config.project(dir).values;
  const f = c.fix && typeof c.fix === 'object' ? c.fix : {};
  return { maxLines: Number.isInteger(f.maxLines) && f.maxLines > 0 ? f.maxLines : MAX_FIX_LINES, never: Array.isArray(f.never) ? f.never.filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim()) : [] };
}

// How far the fix has grown since it was opened: lines of product code, and files it must not touch.
function grown(root, run) {
  const rows = (git(root, ['diff', '--numstat', '--no-renames', run.base, 'HEAD']) || '').split('\n').map((l) => l.match(/^(\d+|-)\t(\d+|-)\t(.+)$/)).filter(Boolean)
    .map((m) => ({ file: m[3], lines: (Number(m[1]) || 0) + (Number(m[2]) || 0) }));
  const never = ((run.limits && run.limits.never) || []).map(glob);
  return { lines: rows.filter((r) => !TEST_FILE.test(r.file)).reduce((n, r) => n + r.lines, 0), hits: rows.filter((r) => never.some((re) => re.test(r.file))).map((r) => r.file) };
}

function fix(root, o) {
  const what = 'NOT OPENED';
  const branch = branchOf(root);
  const under = read(root);
  const copyFirst = under && under.branch === branch ? null : needsCopy(root, o);
  if (copyFirst) return refused(what, copyFirst);
  if (branch === null || DEFAULT_BRANCHES.includes(branch)) {
    return refused(what, 'this is "' + String(branch) + '". A fix is made on a branch of its own: create it, then run `fix` again.');
  }
  const asked = one(o.asked);
  if (!asked) return refused(what, '`fix` needs --asked "<what the owner said, in their words>": it is the first thing they read on the page before they merge.');
  if (o.expects.length === 0) return refused(what, '`fix` needs --expect "<what must happen instead>" followed by --proof <the level of the test that reproduces it, or walk>.');
  if (o.expects.length > MAX_FIX_CRITERIA) return refused(what, 'a fix holds up to ' + MAX_FIX_CRITERIA + ' criteria and this names ' + o.expects.length + '. That is a change: tell the owner, it goes through `write-spec`.');
  const driver = tech.driver(root, config.home(root, o.project));
  const inGame = specs.WORD_OF[driver] === specs.OWNER;
  for (const [i, e] of o.expects.entries()) {
    if (!one(e.text)) return refused(what, 'the --expect number ' + (i + 1) + ' is empty.');
    if (!one(e.proof)) return refused(what, '"' + one(e.text) + '" does not say how it is proven: put --proof after it, with the level of the test that reproduces it (unit, integration, e2e...), or ' + (inGame ? '`owner` when only the game shows it.' : '`walk` when only the running application shows it.'));
    const wrong = specs.wrongWord({ id: '"' + one(e.text) + '"', proof: one(e.proof).toLowerCase() }, driver);
    if (wrong) return refused(what, wrong + '.');
  }

  const before = read(root);
  const same = Boolean(before && before.kind === FIX && before.branch === branch);
  if (!same) {
    if (before && before.branch === branch) {
      return refused(what, 'this branch is building ' + before.specFile + '. What is found in a change that is still being built goes back to it as a slice, through `build-from-spec`; a fix is of code that already landed.');
    }
    const live = liveElsewhere(root, branch, before);
    if (live.length) {
      return refused(what, 'another change is under way in this checkout (' + live.join(' and ') + '), and its records live here: a fix opened here would write over them. ' +
        elsewhere(root, o, 'Make the fix'));
    }
    if (checks.workingTree(root) !== checks.headTree(root)) {
      return refused(what, 'there are changes that are not committed. A fix is opened before its code: what must happen is written down first, then the reproduction is seen failing. Put the changes away and run `fix` again.');
    }
  }

  const cell = (t) => one(t).replace(/\|/g, '/');
  const note = path.join(path.dirname(file(root)), 'fix.md');
  const text = ['# Fix', '', 'Asked: ' + asked, '', specs.MARK, '| ID | Criterion | Proven by |', '|---|---|---|']
    .concat(o.expects.map((e, i) => '| F' + (i + 1) + ' | ' + cell(e.text) + ' | ' + cell(e.proof) + ' |'), ['']).join('\n');
  const criteria = specs.parseCriteria(text);
  if (criteria.error) return refused(what, 'the criteria cannot be read back: ' + criteria.error);
  fs.mkdirSync(path.dirname(note), { recursive: true });
  fs.writeFileSync(note, text);

  const kept = {};
  if (same) for (const c of criteria) { const s = before.slices && before.slices[c.id]; if (s && s.mark === mark(c)) kept[c.id] = s; }
  const now = o.now || new Date();
  const limits = fixLimits(o.project ? path.resolve(o.project) : root);
  write(root, { kind: FIX, state: 'open', branch, specFile: note, asked, base: same ? before.base : git(root, ['rev-parse', 'HEAD']), limits,
    startedAt: same ? before.startedAt : now.toISOString(), criteria: criteria.map((c) => ({ id: c.id, text: c.text, proof: c.proof || '', mark: mark(c) })), slices: kept });

  const lines = ['Fix opened on "' + branch + '" (' + criteria.length + ' criteria). The owner asked: "' + asked + '"'];
  lines.push.apply(lines, ledger(read(root)));
  lines.push('It stays a fix up to ' + limits.maxLines + ' lines of product code, tests apart' + (limits.never.length ? ', and away from: ' + limits.never.join(', ') + '.' : '. The project names no path a fix must never touch.'));
  lines.push('Criteria file, for the reader and the ' + (inGame ? 'proof' : 'walk') + ': ' + note);
  const recent = landedSince(o.project ? path.resolve(o.project) : root, new Date(now.getTime() - RECENT_DAYS * 864e5));
  if (recent.length) lines.push('Landed in the last ' + RECENT_DAYS + ' days: ' + recent.map((l) => l.url + ' (' + String(l.at).slice(0, 10) + ')').join(', ') + '. If what is broken came with one of them and users are hitting it now, ask the owner whether to revert first.');
  lines.push(criteria.some(needsTest)
    ? 'Now the reproduction, before any fix: `red --criterion <ID> -- <command that runs only it>`. It has to fail the way the owner saw it fail.'
    : 'No criterion names a test, so nothing here will be seen failing: the ' + (inGame ? 'owner in the game' : 'walk') + ' is the only proof. Say so if a test could reproduce it.');
  const kind = tech.of(root);
  if (kind && fs.existsSync(knowledge(kind))) lines.push('Knowledge: ' + knowledge(kind) + ' - what ' + tech.WORDS[kind] + ' adds to a fix. Read it before the reproduction.');
  lines.push.apply(lines, config.forWork(config.home(root, o.project), []));
  return { code: 0, lines };
}

function stateOf(run, c) {
  const s = run.slices[c.id];
  if (s && s.covered) return 'covered by ' + s.covered.by + (s.covered.byWalk ? ' (walk)' : '') + ', never seen failing';
  if (!needsTest(c)) return s && s.green ? 'green (not asked for)' : c.proof && c.proof.split(/[\s,+]+/).includes(specs.OWNER) ? specs.OWNER : specs.WALK;
  if (!s || !s.red) return 'no test seen failing';
  if (!s.green) return 'red, not yet green';
  return 'green';
}

function ledger(run) {
  return run.criteria.map((c) => {
    const s = run.slices[c.id];
    const how = s && s.covered ? '  `' + s.covered.command + '`' : s && s.red ? '  `' + (s.green ? s.green.command : s.red.command) + '`' : '';
    const other = s && s.red && s.green && s.green.command !== s.red.command ? '  (red ran another command: `' + s.red.command + '`)' : '';
    return '  ' + c.id + '  [' + (c.proof || 'no proof named') + ']  ' + stateOf(run, c) + how + other;
  });
}

function open(root, o, what) {
  const run = read(root);
  if (!run) return { error: refused(what, 'no build is open in ' + root + '. Open one with `start --spec <file.md>`.') };
  const branch = branchOf(root);
  if (run.branch !== branch) return { error: refused(what, 'the build that is open is of the branch "' + run.branch + '", and this is "' + branch + '".') };
  let text = null;
  try { text = fs.readFileSync(run.specFile, 'utf8'); } catch (_) { text = null; }
  if (text === null) return { error: refused(what, 'the spec ' + run.specFile + ' can no longer be read.') };
  const refusal = specs.refusal(text);
  if (refusal) return { error: refused(what, 'the spec changed under the build: ' + refusal) };
  const now = specs.parseCriteria(text);
  if (now.error || now.length !== run.criteria.length || now.some((c, i) => mark(c) !== run.criteria[i].mark)) {
    return { error: refused(what, 'the criteria of ' + run.specFile + ' are not the ones this build was opened with. Run `start` again: what was seen for the criteria that did not change is kept.') };
  }
  if (o.criterion === undefined) return { run };
  const c = run.criteria.find((x) => x.id === o.criterion);
  if (!c) return { error: refused(what, (o.criterion ? '"' + o.criterion + '" is not a criterion of the spec' : 'name the criterion with --criterion <ID>') + '. They are: ' + run.criteria.map((x) => x.id).join(', ') + '.') };
  return { run, c };
}

function red(root, o, run_) {
  const got = open(root, o, 'RED NOT RECORDED');
  if (got.error) return got.error;
  const { run, c } = got;
  if (!o.run || o.run.length === 0) return refused('RED NOT RECORDED', 'give the command that runs the test of ' + c.id + ' after `--`. Only that test, not the whole suite.');
  const command = commandLine(o.run);
  const r = runWithPorts(run_, command, root, o);
  const shown = r.said.concat(tail(r.output).map((l) => '  | ' + l));
  if (r.status === 0 && run.kind === FIX) {
    return { code: 1, lines: shown.concat(['Build: RED NOT RECORDED - `' + command + '` passes, so it does not reproduce what the owner reported. Make it fail the way they saw it fail, with their data and their steps. ' +
      'If it cannot be made to fail, stop: tell the owner what you tried and what you need from them (the file, the address, the account). A fix written without a reproduction is a guess.']) };
  }
  if (r.status === 0) {
    return { code: 1, lines: shown.concat(['Build: RED NOT RECORDED - `' + command + '` passes before the code of ' + c.id + ' exists. Either it does not test this criterion ' +
      '(it ran no test, or asserts nothing the criterion says), or the behaviour was already there. A test that cannot fail proves nothing: make it say what ' + c.id + ' says, with the values of the spec. ' +
      'If it does, and an earlier slice of this build already made it true: `covered --criterion ' + c.id + ' --by <that criterion> -- <command>`.']) };
  }
  const now = o.now || new Date();
  run.slices[c.id] = { mark: c.mark, red: { command, at: now.toISOString(), exit: r.status, tree: checks.workingTree(root), tail: tail(r.output) } };
  run.state = 'open';
  write(root, run);
  return { code: 0, lines: shown.concat(['Build: RED recorded for ' + c.id + ' (exit ' + r.status + ').',
    'Read the failure above. It has to be ' + c.id + ' failing: the assertion, with the value the spec gives. A missing import, a typo or a timeout is not red; fix the test and run `red` again.',
    'Then the least code that makes it pass, and `green --criterion ' + c.id + '`.']) };
}

function green(root, o, run_) {
  const got = open(root, o, 'GREEN NOT RECORDED');
  if (got.error) return got.error;
  const { run, c } = got;
  const s = run.slices[c.id];
  if (!s || !s.red) return refused('GREEN NOT RECORDED', 'nobody saw the test of ' + c.id + ' fail. `red --criterion ' + c.id + ' -- <command>` comes first, before the code.');
  const command = o.run && o.run.length ? commandLine(o.run) : s.red.command;
  const r = runWithPorts(run_, command, root, o);
  if (r.status !== 0) {
    return { code: 1, lines: r.said.concat(tail(r.output).map((l) => '  | ' + l), ['Build: GREEN NOT RECORDED - `' + command + '` still fails (exit ' + r.status + '). ' +
      'Fix the code, not the test: the test says what the spec says.']) };
  }
  const now = o.now || new Date();
  s.green = { command, at: now.toISOString(), tree: checks.workingTree(root) };
  write(root, run);
  const left = run.criteria.filter((x) => needsTest(x) && !done(run.slices[x.id])).map((x) => x.id);
  return { code: 0, lines: r.said.concat(['Build: GREEN recorded for ' + c.id + '.' + (command !== s.red.command ? ' It ran another command than red did; the record says so.' : ''),
    'Commit the slice. ' + (left.length ? 'Still without red and green: ' + left.join(', ') + '.' : 'Every criterion a test proves has its red and its green.')]) };
}

// A criterion a later one may lean on: its own test was seen red and then green.
const proven = (s) => Boolean(s && s.red && s.green);
const done = (s) => proven(s) || Boolean(s && s.covered);

function covered(root, o, run_) {
  const got = open(root, o, 'COVERED NOT RECORDED');
  if (got.error) return got.error;
  const { run, c } = got;
  const by = run.criteria.find((x) => x.id === o.by);
  if (!by || by.id === c.id) {
    return refused('COVERED NOT RECORDED', 'name with --by <ID> the other criterion whose slice already made ' + c.id + ' true. They are: ' + run.criteria.filter((x) => x.id !== c.id).map((x) => x.id).join(', ') + '.');
  }
  // A criterion proven by walking has no red and green to show: no test was asked of it. Its
  // slice can still be what made this one true, and the record says that nothing shows it.
  const byWalk = !needsTest(by);
  if (!byWalk && !proven(run.slices[by.id])) {
    return refused('COVERED NOT RECORDED', by.id + ' has no red and green of its own in this build, so it cannot stand for ' + c.id + '. Code that was there before this change is not a slice: if ' + c.id + ' was true before the build, the spec asks for nothing new and that goes back to the owner.');
  }
  if (!o.run || o.run.length === 0) return refused('COVERED NOT RECORDED', 'give the command that runs the test of ' + c.id + ' after `--`. It still gets a test of its own: the one `red` refused.');
  const command = commandLine(o.run);
  const r = runWithPorts(run_, command, root, o);
  if (r.status !== 0) {
    return { code: 1, lines: r.said.concat(tail(r.output).map((l) => '  | ' + l), ['Build: COVERED NOT RECORDED - `' + command + '` fails (exit ' + r.status + '), so ' + by.id + ' did not make ' + c.id + ' true. ' +
      'That is a red: record it with `red --criterion ' + c.id + '` and build the slice.']) };
  }
  const now = o.now || new Date();
  run.slices[c.id] = { mark: c.mark, covered: Object.assign({ by: by.id, command, at: now.toISOString(), tree: checks.workingTree(root) }, byWalk ? { byWalk: true } : {}) };
  run.state = 'open';
  write(root, run);
  return { code: 0, lines: r.said.concat(['Build: COVERED recorded for ' + c.id + ' - its test passes on the code of ' + by.id + ' and was never seen failing.' +
    (byWalk ? ' ' + by.id + ' is proven by walking, so no record shows its slice either: the walk of ' + by.id + ' answers for both.' : ''),
    'Commit the test. The review is told, and reads this test harder: nothing here shows it can fail.']) };
}

function close(root, o) {
  const got = open(root, Object.assign({}, o, { criterion: undefined }), 'NOT CLOSED');
  if (got.error) return got.error;
  const { run } = got;
  const bad = [];
  for (const c of run.criteria) {
    if (!needsTest(c)) continue;
    const s = run.slices[c.id];
    if (s && s.covered) continue;
    if (!s || !s.red) bad.push(c.id + ' [' + c.proof + ']: no test was seen failing');
    else if (!s.green) bad.push(c.id + ' [' + c.proof + ']: red, and never green');
  }
  const head = checks.headTree(root);
  if (checks.workingTree(root) !== head) bad.push('there are changes that are not committed: every slice ends in a commit');
  const isFix = run.kind === FIX;
  const cover = head === null ? { ok: false, why: 'the branch has no commit' } : checks.stampCovers(root, head, isFix);
  if (!cover.ok) bad.push((isFix ? 'the check is not green for this commit (`check.js --quick` is enough for a fix): ' : 'the full check is not green for this commit: ') + cover.why);
  const size = isFix ? grown(root, run) : null;
  if (isFix && size.lines > run.limits.maxLines) {
    bad.push('it changes ' + size.lines + ' lines of product code, tests apart, and a fix is up to ' + run.limits.maxLines + '. It outgrew the short route: stop and tell the owner how big it is and why. Whether it is split or defined as a change is theirs to say');
  }
  if (isFix && size.hits.length) {
    bad.push('it touches ' + size.hits.join(', ') + ', which the project says a fix never touches. Stop and tell the owner: that goes through `write-spec`');
  }
  const lines = ledger(run);
  if (bad.length) return { code: 1, lines: lines.concat(bad.map((b) => '  - ' + b), ['Build: NOT CLOSED - ' + bad.length + ' thing(s) missing.']) };
  const now = o.now || new Date();
  run.state = 'closed';
  run.closedAt = now.toISOString();
  run.tree = head;
  write(root, run);
  const walked = run.criteria.filter((c) => specs.isWalked({ proof: c.proof || undefined })).map((c) => c.id);
  const inGame = specs.WORD_OF[tech.driver(root, config.home(root))] === specs.OWNER;
  const leaning = run.criteria.filter((c) => run.slices[c.id] && run.slices[c.id].covered).map((c) => c.id);
  if (isFix) {
    run.lines = size.lines;
    write(root, run);
    lines.push('Build: CLOSED - the fix: ' + run.criteria.filter((c) => needsTest(c) && proven(run.slices[c.id])).length + ' reproduction(s) seen failing and then passing, ' + size.lines + ' lines of product code, ' + cover.why + '.' +
      (leaning.length ? ' Test never seen failing: ' + leaning.join(', ') + '.' : ''));
    lines.push('Next: one reader (`review.js start --axes bugs --criteria ' + run.specFile + '`), ' +
      (walked.length ? 'then the ' + (inGame ? 'proof in the game' : 'walk') + ' of ' + walked.join(', ') + ' with those same criteria, ' : 'no ' + (inGame ? 'proof in the game, because no criterion is seen there, ' : 'walk, because no criterion is seen in the application, ')) + 'then the delivery.');
    return { code: 0, lines };
  }
  lines.push('Build: CLOSED - ' + run.criteria.filter((c) => needsTest(c) && proven(run.slices[c.id])).length + ' criteria with a test seen red and then green; the full check is green.' +
    (leaning.length ? ' Covered by another slice, test never seen failing: ' + leaning.join(', ') + '.' : '') +
    (walked.length ? (inGame ? ' For the owner, in the game: ' : ' For the walk: ') + walked.join(', ') + '.' : ''));
  lines.push(inGame ? 'Next: the review, then the proof in the game. Nobody has read this code or seen the addon run yet.' : 'Next: the review, then the walk. Nobody has read this code or used the application yet.');
  return { code: 0, lines };
}

// For the review: what the build recorded for this branch, or null.
function recordFor(root) {
  const run = read(root);
  if (!run || run.branch !== branchOf(root)) return null;
  return { state: run.state, lines: ledger(run), fix: run.kind === FIX ? { asked: run.asked } : null };
}

function build(o, run_) {
  const root = checks.repoRoot(path.resolve(o.repo));
  if (!root) return { code: 1, lines: ['Build: ' + path.resolve(o.repo) + ' is not inside a git repository.'] };
  if (o.status) {
    const run = read(root);
    if (!run) return { code: 1, lines: ['Build: NONE - no build has been opened in ' + root + '.'] };
    const closed = run.state === 'closed' && run.branch === branchOf(root) && checks.sameCode(root, run.tree, checks.headTree(root));
    return { code: closed ? 0 : 1, lines: ledger(run).concat(['Build: ' + (closed ? 'CLOSED' : run.state === 'closed' ? 'CLOSED EARLIER - the code or the branch changed since' : 'OPEN') +
      ' - branch "' + run.branch + '", ' + (run.kind === FIX ? 'a fix: "' + run.asked + '"' : 'spec ' + run.specFile) + '.']) };
  }
  if (o.command === 'start') return start(root, o);
  if (o.command === FIX) return fix(root, o);
  if (o.command === 'red') return red(root, o, run_);
  if (o.command === 'green') return green(root, o, run_);
  if (o.command === 'covered') return covered(root, o, run_);
  if (o.command === 'close') return close(root, o);
  return { code: 1, lines: ['Build: unknown command "' + o.command + '". Use start, fix, red, green, covered, close or --status.'] };
}

if (require.main === module) {
  const result = build(parseArgs(process.argv.slice(2)), spawnRun);
  process.stdout.write(result.lines.filter(Boolean).join('\n') + '\n');
  process.exit(result.code);
}

module.exports = { build, parseArgs, needsTest, recordFor, read, file, commandLine, fixOn, fixLimits, glob, FIX, TEST_FILE };
