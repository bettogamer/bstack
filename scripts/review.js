#!/usr/bin/env node
'use strict';
// bstack · keeps the record of a review of a change, read on three axes that never mix:
//   standards  does the code follow the rules this project wrote down?
//   spec       does it do what the acceptance criteria ask, and does a test say so?
//   bugs       does it break, or break something that worked?
// Each axis is read by its own agent, in a clean context. This script does not review. It pins
// what is under review (the changes since a base, uncommitted ones included), hands each axis a
// report to fill in `.bstack/review/` of the working tree (a folder git is told to ignore:
// agents cannot write inside the git directory), moves it into the git directory when the
// review closes, refuses a report whose findings cannot be checked, gives every finding an ID,
// and closes the review only when each finding has an answer. There is no pass or fail here: a
// finding is a lead, and what the record says is whether every lead was answered.
//
//   node review.js start --base <ref> [--criteria <file.md>] [--axes bugs] [--project <dir>] [--repo <dir>]
//   node review.js record [--repo <dir>]
//   node review.js close [--repo <dir>]
//   node review.js --status [--repo <dir>]
//
// The criteria are read as proof.js reads them. Without --criteria the spec axis does not run,
// and the record says so. --axes names the axes that read, for a fix, which gets one reader:
// the record keeps which ones did, and the delivery of a change built from a spec refuses a
// review that left one out. Exit code: 0 when the command did what it was asked, 1 otherwise.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const checks = require('./check.js');
const walks = require('./proof.js');
const specs = require('./spec.js');
const builds = require('./build.js');
const config = require('./lib/config.js');
const standards = require('./lib/standards.js');
const copies = require('./lib/copies.js');
const learned = require('./lib/learned.js');

const KINDS = ['violation', 'judgement'];
const STATES = ['implemented', 'partial', 'wrong', 'missing'];
const SEVERITIES = ['high', 'medium', 'low'];
const PROOFS = ['run', 'read'];
const ANSWERS = ['fixed', 'declined', 'owner'];
const AXES = ['standards', 'spec', 'bugs'];

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null;
}
const list = (text) => (text ? text.split('\n').filter(Boolean) : []);
const filled = (v) => typeof v === 'string' && v.trim() !== '';
// Did this axis read in this review? A review opened without --axes reads on all of them.
const on = (run, axis) => !Array.isArray(run.axes) || run.axes.includes(axis);
// What the closing line owes the reader about what nobody read.
const notRun = (run) => (Array.isArray(run.axes) && run.axes.length < AXES.length ? ' Read only on: ' + run.axes.join(', ') + '.' : run.criteria ? '' : ' The spec axis did not run.');

function dir(root) {
  const d = checks.stampFile(root);
  return d === null ? null : path.dirname(d);
}
const runFile = (root) => path.join(dir(root), 'review-run.json');
const stampFile = (root) => path.join(dir(root), 'review.json');
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); };
const readStamp = (root) => readJson(stampFile(root));
const WORK = checks.WORK;
const ignoreWork = checks.ignoreWork;

// A closed review leaves the working tree: its folder moves into the git directory.
function archive(root, run) {
  const to = path.join(dir(root), 'review', run.name);
  try {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(run.folder, to, { recursive: true });
    fs.rmSync(path.join(root, WORK), { recursive: true, force: true });
  } catch (_) { return run.folder; }
  return to;
}

const branchOf = (root) => git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);

// Is the code on this branch covered by a closed review? Returns { ok, why }. The review does
// not have to be of this exact code: fixes come after it, and the check and the walk cover
// those. It has to be of this piece of work: same branch, same point of departure.
function stampCovers(root) {
  const stamp = readStamp(root);
  if (!stamp) return { ok: false, why: 'no review has been recorded for this repository' };
  const branch = branchOf(root);
  if (stamp.branch !== branch) return { ok: false, why: 'the last review was of the branch "' + stamp.branch + '", and this is "' + branch + '"' };
  // A base that was deleted (the branch of the change this one was built on) is not a point
  // that moved: said as what it is.
  if (git(root, ['rev-parse', '--verify', '--quiet', stamp.base + '^{commit}']) === null) return { ok: false, why: 'the last review started from "' + stamp.base + '", which is no longer a commit of this repository, so whether it was of this work cannot be read' };
  const from = git(root, ['merge-base', stamp.base, 'HEAD']);
  if (from !== stamp.mergeBase) return { ok: false, why: 'the last review started from another point of "' + stamp.base + '" (' + String(stamp.mergeBase).slice(0, 8) + '), so it was of other work' };
  if (stamp.state !== 'answered') return { ok: false, why: 'the review of ' + String(stamp.at).slice(0, 16) + ' has ' + stamp.open + ' finding(s) without an answer' };
  return { ok: true, why: 'review closed ' + String(stamp.at).slice(0, 16) + ' with ' + stamp.total + ' finding(s) answered' };
}

function parseArgs(argv) {
  const o = { command: null, repo: process.cwd(), base: null, criteria: null, axes: null, status: false, now: null, project: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = argv[++i];
    else if (a === '--base') o.base = argv[++i];
    else if (a === '--criteria') o.criteria = argv[++i];
    else if (a === '--project') o.project = argv[++i];
    else if (a === '--axes') o.axes = String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean);
    else if (a === '--status') o.status = true;
    else if (!a.startsWith('--') && o.command === null) o.command = a;
  }
  return o;
}

const refused = (why) => ({ code: 1, lines: ['Review: NOT OPENED - ' + why] });
const stampName = (d) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

function start(root, o) {
  // A copy made by worktree.js wrote down what its change departs from: read, not guessed.
  const copy = o.base ? null : copies.of(root);
  if (copy && copy.from) {
    if (git(root, ['rev-parse', '--verify', '--quiet', copy.from + '^{commit}']) === null) {
      return refused('this copy was made on "' + copy.from + '" and that is no longer a commit of ' + root + (copy.on ? ': the branch was deleted' : '') + '. Give --base <ref>: what this change departs from now' + (copy.on ? ' (once the change it was built on landed, the base its pull request merges into, as the remote has it)' : '') + '. It is not guessed.');
    }
    o = Object.assign({}, o, { base: copy.from });
  }
  if (!o.base) return refused('`start` needs --base <ref>: the commit, branch or tag the change departs from. It is not guessed.');
  if (o.axes && (o.axes.length === 0 || o.axes.some((a) => !AXES.includes(a)))) return refused('--axes names "' + o.axes.join(',') + '". The axes are ' + AXES.join(', ') + ', separated by commas.');
  const axes = o.axes ? AXES.filter((a) => o.axes.includes(a)) : AXES;
  if (git(root, ['rev-parse', '--verify', '--quiet', o.base + '^{commit}']) === null) return refused('"' + o.base + '" is not a commit of ' + root + '.');
  const mergeBase = git(root, ['merge-base', o.base, 'HEAD']);
  if (mergeBase === null) return refused('"' + o.base + '" and HEAD share no history.');
  ignoreWork(root);
  fs.rmSync(path.join(root, WORK, 'review'), { recursive: true, force: true });
  const changed = list(git(root, ['diff', '--name-only', mergeBase]));
  const untracked = list(git(root, ['ls-files', '--others', '--exclude-standard']));
  const files = Array.from(new Set(changed.concat(untracked))).sort();
  if (files.length === 0) return refused('nothing changed since "' + o.base + '" (' + mergeBase.slice(0, 8) + '). There is nothing to review. If the change is on another branch, switch to it; if it did not start from "' + o.base + '", give the base it did start from.');

  let criteria = null;
  let criteriaFile = null;
  let specKind = null;
  if (o.criteria) {
    criteriaFile = path.resolve(o.criteria);
    let text;
    try { text = fs.readFileSync(criteriaFile, 'utf8'); } catch (_) { return refused('the criteria file ' + criteriaFile + ' cannot be read.'); }
    criteria = walks.parseCriteria(text);
    if (criteria.error) return refused('the criteria file ' + criteriaFile + ' cannot be used: ' + criteria.error + '. Give the spec of the change; leaving --criteria out runs the review without its spec axis, and says so in the record.');
    const refusal = specs.refusal(text);
    if (refusal) return refused('the criteria of ' + criteriaFile + ' cannot be reviewed against: ' + refusal);
    specKind = specs.state(text);
  }

  const now = o.now || new Date();
  const tree = checks.workingTree(root);
  const name = stampName(now) + '-' + String(tree).slice(0, 8);
  const folder = path.join(root, WORK, 'review', name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'diff.patch'), (git(root, ['diff', mergeBase]) || '') + '\n');
  fs.writeFileSync(path.join(folder, 'files.txt'), files.map((f) => (untracked.includes(f) ? f + '  (new, not yet in git: read the file)' : f)).join('\n') + '\n');
  fs.writeFileSync(path.join(folder, 'commits.txt'), (git(root, ['log', '--oneline', mergeBase + '..HEAD']) || '') + '\n');

  // The criteria are shown to whoever reads; the spec axis fills a report only when it runs.
  const shown = criteria;
  if (!axes.includes('spec')) criteria = null;
  const skipped = '  NOT RUN: this review was opened with --axes ' + axes.join(',') + '.';
  const reports = {};
  if (axes.includes('standards')) { reports.standards = path.join(folder, 'standards.json'); writeJson(reports.standards, { read: [], findings: [], notReviewed: [] }); }
  if (axes.includes('bugs')) { reports.bugs = path.join(folder, 'bugs.json'); writeJson(reports.bugs, { read: [], ran: [], findings: [], notReviewed: [] }); }
  if (criteria) {
    reports.spec = path.join(folder, 'spec.json');
    writeJson(reports.spec, { criteria: criteria.map((c) => ({ id: c.id, text: c.text, state: '', code: '', test: '', note: '' })), unasked: [], notReviewed: [] });
  }
  writeJson(runFile(root), { base: o.base, mergeBase, branch: branchOf(root), tree, startedAt: now.toISOString(), criteriaFile, criteria, axes, files, name, folder, reports, findings: path.join(folder, 'findings.json') });
  try { fs.unlinkSync(stampFile(root)); } catch (_) { /* no earlier review */ }

  const lines = ['Review opened: ' + files.length + ' file(s) changed since "' + o.base + '" (' + mergeBase.slice(0, 8) + ').',
    'Folder: ' + folder + '  (ignored by git in this clone; it leaves the working tree when the review closes)',
    '  diff.patch   the change (files not yet in git are not in it: files.txt marks them)',
    '  files.txt    every file under review',
    '  commits.txt  the commits since the base',
    'Reports to fill, one per axis:',
    '  standards  ' + (reports.standards || skipped.trim()),
    reports.standards ? '             "read": the standards files read. "findings": { "file", "line", "kind": violation | judgement, "rule": the file and the rule it breaks (a default standard, by its name), "text", "fix" }.' : null,
    criteria
      ? '  spec       ' + reports.spec
      : axes.includes('spec') ? '  spec       NOT RUN: no --criteria was given. Nobody checks this change against what was asked.' : '  spec       ' + skipped.trim(),
  ].filter(Boolean);
  if (criteria) {
    lines.push('             For each criterion: "state" is implemented, partial, wrong or missing; "code" is file:line of where it is done, one file and one line (`src/cart.js:33`, never a range or a list); "test" is file:line of the test that proves it, written the same way, or empty when there is none; "note" says what is partial, wrong or missing.');
    lines.push('             "unasked": behaviour in the change that no criterion asks for: { "file", "line", "text" }.');
  }
  lines.push('  bugs       ' + (reports.bugs || skipped.trim()));
  if (reports.bugs) lines.push('             "read": the files read. "ran": { "command", "outcome" }. "findings": { "file", "line", "severity": high | medium | low, "proof": run | read, "command" when run, "text": the input and what goes wrong }.');
  lines.push('Every "file" is one of files.txt, as written there. "notReviewed" lists what an axis left unread, in any report.');
  if (shown) { lines.push('Criteria (' + shown.length + '):'); for (const c of shown) lines.push('  ' + c.id + '  ' + c.text + (c.proof ? '  [proven by: ' + c.proof + ']' : '')); }
  const built = builds.recordFor(root);
  if (built) {
    lines.push('What the build recorded, criterion by criterion (the test it saw fail and then pass; ' + (built.state === 'closed' ? 'the build is closed' : 'the build was NOT closed') + '):');
    lines.push.apply(lines, built.lines);
    if (built.fix) {
      lines.push('This change is a fix. The owner asked: "' + built.fix.asked + '"');
      lines.push('Besides what breaks, the bug hunter answers two questions, each as a finding when the answer is yes: is the change a guard, a retry, a default or a swallowed error that hides the cause where the symptom showed, instead of removing it where the system first went wrong? Does the same fault remain anywhere else in the code?');
    }
  }
  if (specKind && specKind.kind === 'none') lines.push('Note: ' + specKind.why + '.');
  const readers = [axes.includes('standards') && 'standards-reviewer', criteria && 'spec-reviewer', axes.includes('bugs') && 'bug-hunter'].filter(Boolean);
  if (axes.includes('standards')) lines.push(standards.line());
  lines.push.apply(lines, learned.lines(root, config.home(root, o.project), 'review'));
  lines.push.apply(lines, config.forWork(config.home(root, o.project), readers));
  return { code: 0, lines };
}

const exists = (root, rel) => { try { return fs.statSync(path.join(root, rel)).isFile(); } catch (_) { return false; } };
// "src/a.ts:12" -> the file, when it is a file of the repository and the line is a number.
function placed(root, where) {
  const m = String(where || '').trim().match(/^(.+?):(\d+)(?:-\d+)?$/);
  return m && Number(m[2]) > 0 && exists(root, m[1]) ? m[1] : null;
}

// What is wrong with the reports, as a list of sentences. Empty when they can be recorded.
function holes(root, run, reports) {
  const bad = [];
  const inDiff = (f, label) => {
    if (!f || !filled(f.file) || !run.files.includes(f.file.trim())) { bad.push(label + ' names no file of files.txt (' + String(f && f.file) + ')'); return false; }
    if (!Number.isInteger(f.line) || f.line < 1) { bad.push(label + ' has no line number'); return false; }
    return true;
  };

  const st = reports.standards;
  if (!on(run, 'standards')) { /* this axis did not read */ } else if (!st || typeof st !== 'object') bad.push('standards: the report is not valid JSON');
  else {
    if (!Array.isArray(st.read) || st.read.filter(filled).length === 0) bad.push('standards: "read" is empty. Name the standards files that were read, or say in it that the project documents none');
    for (const [i, f] of (Array.isArray(st.findings) ? st.findings : []).entries()) {
      const label = 'standards finding ' + (i + 1);
      if (!inDiff(f, label)) continue;
      if (!KINDS.includes(f.kind)) bad.push(label + ' has no kind (violation or judgement)');
      if (!filled(f.rule)) bad.push(label + ' cites no rule: the file and the rule it breaks');
      if (!filled(f.text)) bad.push(label + ' has no text');
    }
  }

  if (run.criteria) {
    const sp = reports.spec;
    if (!sp || typeof sp !== 'object') bad.push('spec: the report is not valid JSON');
    else {
      const byId = new Map((Array.isArray(sp.criteria) ? sp.criteria : []).map((c) => [c && c.id, c]));
      for (const want of run.criteria) {
        const c = byId.get(want.id);
        if (!c) { bad.push('spec: ' + want.id + ' is missing from the report'); continue; }
        if (!STATES.includes(c.state)) { bad.push('spec: ' + want.id + ' has no state (implemented, partial, wrong or missing)'); continue; }
        if (c.state !== 'implemented' && !filled(c.note)) bad.push('spec: ' + want.id + ' is ' + c.state + ' without a note saying what');
        if (c.state !== 'missing' && !placed(root, c.code)) bad.push('spec: ' + want.id + ' is ' + c.state + ' but "code" is not file:line of a file of this repository (' + String(c.code) + ')');
        if (filled(c.test) && !placed(root, c.test)) bad.push('spec: ' + want.id + ' names a test that is not file:line of a file of this repository (' + c.test + ')');
      }
      for (const [i, f] of (Array.isArray(sp.unasked) ? sp.unasked : []).entries()) {
        const label = 'spec unasked ' + (i + 1);
        if (inDiff(f, label) && !filled(f.text)) bad.push(label + ' has no text');
      }
    }
  }

  const bg = reports.bugs;
  if (!on(run, 'bugs')) { /* this axis did not read */ } else if (!bg || typeof bg !== 'object') bad.push('bugs: the report is not valid JSON');
  else {
    if (!Array.isArray(bg.read) || bg.read.filter(filled).length === 0) bad.push('bugs: "read" is empty. Name the files that were read: a report nobody filled is not a report without findings');
    for (const [i, f] of (Array.isArray(bg.findings) ? bg.findings : []).entries()) {
      const label = 'bugs finding ' + (i + 1);
      if (!inDiff(f, label)) continue;
      if (!SEVERITIES.includes(f.severity)) bad.push(label + ' has no severity (high, medium or low)');
      if (!PROOFS.includes(f.proof)) bad.push(label + ' does not say how it is known (proof: run or read)');
      else if (f.proof === 'run' && !filled(f.command)) bad.push(label + ' says it was run but names no command');
      if (!filled(f.text)) bad.push(label + ' has no text');
    }
  }
  return bad;
}

const at = (f) => f.file.trim() + ':' + f.line;
const walked = (c) => typeof c.proof === 'string' && c.proof.split(/[\s,+]+/).includes('walk');

// The findings of the three reports, each with an ID and an empty answer. The axes stay apart.
function collect(run, reports) {
  const out = [];
  for (const [i, f] of ((on(run, 'standards') && reports.standards.findings) || []).entries()) {
    out.push({ id: 'S' + (i + 1), axis: 'standards', weight: f.kind, where: at(f), text: String(f.text).trim(), cites: String(f.rule).trim(), fix: filled(f.fix) ? f.fix.trim() : '' });
  }
  if (run.criteria) {
    let n = 0;
    const byId = new Map(reports.spec.criteria.map((c) => [c.id, c]));
    for (const want of run.criteria) {
      const c = byId.get(want.id);
      if (c.state !== 'implemented') out.push({ id: 'P' + (++n), axis: 'spec', weight: c.state, where: filled(c.code) ? c.code.trim() : '', text: String(c.note).trim(), cites: want.id + ': ' + want.text });
      // A criterion the spec proves by walking has no test by design: the walk answers for it.
      if (c.state !== 'missing' && !filled(c.test) && !walked(want)) out.push({ id: 'P' + (++n), axis: 'spec', weight: 'untested', where: c.code.trim(), text: 'no test proves this criterion', cites: want.id + ': ' + want.text });
    }
    for (const f of reports.spec.unasked || []) out.push({ id: 'P' + (++n), axis: 'spec', weight: 'unasked', where: at(f), text: String(f.text).trim(), cites: 'no criterion asks for it' });
  }
  for (const [i, f] of ((on(run, 'bugs') && reports.bugs.findings) || []).entries()) {
    out.push({ id: 'B' + (i + 1), axis: 'bugs', weight: f.severity + ', ' + (f.proof === 'run' ? 'proven by a run' : 'read, not run'), where: at(f), text: String(f.text).trim(), cites: f.proof === 'run' ? f.command.trim() : '' });
  }
  return out.map((f) => Object.assign(f, { answer: '', note: '' }));
}

function print(findings, run, withAnswers) {
  const lines = [];
  for (const axis of AXES) {
    const own = findings.filter((f) => f.axis === axis);
    if (!on(run, axis)) { lines.push('## ' + axis, '  NOT RUN: this review read only on ' + run.axes.join(', ') + '.'); continue; }
    if (axis === 'spec' && !run.criteria) { lines.push('## spec', '  NOT RUN: no criteria were given. Nobody checked this change against what was asked.'); continue; }
    lines.push('## ' + axis + ' (' + own.length + ')');
    for (const f of own) {
      lines.push('  ' + f.id + '  [' + f.weight + ']  ' + (f.where || '(nowhere)') + '  ' + f.text + (f.cites ? '  <- ' + f.cites : ''));
      if (withAnswers) lines.push('      ' + f.answer + ': ' + String(f.note).trim());
    }
  }
  return lines;
}

function record(root, o) {
  const run = readJson(runFile(root));
  if (!run) return { code: 1, lines: ['Review: NOT RECORDED - no review is open in ' + root + '. Open one with `start --base <ref>`.'] };
  const reports = { standards: run.reports.standards ? readJson(run.reports.standards) : null, bugs: run.reports.bugs ? readJson(run.reports.bugs) : null, spec: run.reports.spec ? readJson(run.reports.spec) : null };
  const bad = holes(root, run, reports);
  if (bad.length) return { code: 1, lines: ['The reports cannot be recorded:'].concat(bad.map((b) => '  - ' + b), ['Review: NOT RECORDED - ' + bad.length + ' hole(s). Send each one back to the reviewer of its axis; do not fill them yourself.']) };

  const findings = collect(run, reports);
  writeJson(run.findings, findings);
  const now = o.now || new Date();
  const stamp = { state: findings.length ? 'open' : 'answered', branch: run.branch, base: run.base, mergeBase: run.mergeBase, tree: run.tree, at: now.toISOString(), name: run.name, folder: findings.length ? run.folder : archive(root, run), spec: run.criteria ? run.criteria.length : 'none', axes: run.axes || AXES, total: findings.length, open: findings.length };
  writeJson(stampFile(root), stamp);
  const lines = print(findings, run, false);
  if (findings.length === 0) {
    lines.push('Review: CLOSED - ' + (Array.isArray(run.axes) && run.axes.length < AXES.length ? 'no finding.' : 'the three reports hold no finding.') + notRun(run));
    return { code: 0, lines };
  }
  lines.push('Review: OPEN - ' + findings.length + ' finding(s) to answer in ' + run.findings);
  lines.push('Give each one an "answer" and a "note": fixed (what changed, and the test that now fails without it), declined (what you checked that shows it is not a problem), owner (the question for the owner, with your recommendation). Then run `close`.');
  return { code: 0, lines };
}

function close(root, o) {
  const run = readJson(runFile(root));
  const stamp = readStamp(root);
  if (run && stamp && stamp.name === run.name && stamp.state === 'answered') return { code: 0, lines: ['Review: CLOSED already - ' + (stamp.total ? 'its ' + stamp.total + ' finding(s) were answered' : '`record` closed it, because no reviewer left a finding') + '. There is nothing left to close.'] };
  if (!run || !stamp || stamp.name !== run.name || stamp.state !== 'open') return { code: 1, lines: ['Review: NOT CLOSED - no recorded review is open in ' + root + '. Run `record` first.'] };
  const findings = readJson(run.findings);
  if (!Array.isArray(findings) || findings.length !== stamp.total) return { code: 1, lines: ['Review: NOT CLOSED - ' + run.findings + ' no longer holds the ' + stamp.total + ' finding(s) that were recorded. A finding is answered, never removed. Put back the ones that are missing, each with its answer, and close again.'] };
  const bad = [];
  for (const f of findings) {
    if (!ANSWERS.includes(f.answer)) bad.push(f.id + ' has no answer (fixed, declined or owner)');
    else if (!filled(f.note)) bad.push(f.id + ' is "' + f.answer + '" without a note');
  }
  const now = o.now || new Date();
  if (bad.length) {
    writeJson(stampFile(root), Object.assign(stamp, { open: bad.length }));
    return { code: 1, lines: bad.map((b) => '  - ' + b).concat(['Review: OPEN - ' + bad.length + ' of ' + findings.length + ' finding(s) without an answer.']) };
  }
  const count = (a) => findings.filter((f) => f.answer === a).length;
  const lines = print(findings, run, true);
  writeJson(stampFile(root), Object.assign(stamp, { state: 'answered', open: 0, at: now.toISOString(), fixed: count('fixed'), declined: count('declined'), owner: count('owner'), folder: archive(root, run) }));
  lines.push('Review: CLOSED - ' + findings.length + ' finding(s): ' + count('fixed') + ' fixed, ' + count('declined') + ' declined, ' + count('owner') + ' for the owner.' +
    notRun(run) + ' What was fixed has not been reviewed again: the check and the walk cover it.');
  return { code: 0, lines };
}

function review(o) {
  const root = checks.repoRoot(path.resolve(o.repo));
  if (!root) return { code: 1, lines: ['Review: ' + path.resolve(o.repo) + ' is not inside a git repository.'] };
  if (o.status) {
    const cover = stampCovers(root);
    const lines = ['Review: ' + (cover.ok ? 'CLOSED - ' : 'NOT CLOSED - ') + cover.why + '.'];
    const stamp = readStamp(root);
    if (cover.ok && stamp.tree !== checks.workingTree(root)) lines.push('The code changed after the review. That is expected after fixes; the check and the walk cover them.');
    return { code: cover.ok ? 0 : 1, lines };
  }
  if (o.command === 'start') return start(root, o);
  if (o.command === 'record') return record(root, o);
  if (o.command === 'close') return close(root, o);
  return { code: 1, lines: ['Review: ' + require('./lib/help.js').unknown(o.command, 'start, record, close or --status')] };
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const result = review(parseArgs(process.argv.slice(2)));
  process.stdout.write(result.lines.filter(Boolean).join('\n') + '\n');
  process.exit(result.code);
}

module.exports = { review, parseArgs, holes, collect, stampCovers, readStamp, stampFile, runFile, AXES };
