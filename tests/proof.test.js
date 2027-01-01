'use strict';
require('./lib/no-user-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const checks = require('../scripts/check.js');
const walks = require('../scripts/proof.js');
const reader = require('../scripts/readers/screen-review.js');
const reviews = require('../scripts/review.js');
const gate = require('./lib/gate.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'guard.js');
const SCRIPT = path.join(__dirname, '..', 'scripts', 'proof.js');
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

// A throwaway web repository with one commit and, unless told otherwise, a green full check.
function makeRepo(checked) {
  const root = tmp('bstack-walk-');
  sh(root, ['init', '-q']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', packageManager: 'pnpm@10.0.0', scripts: { 'check:full': 'x' } }));
  // The project is set up for bstack: without this file the rules of a pull request say nothing.
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), '{}\n');
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 1;\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  if (checked !== false) checks.check({ repo: root, script: null, maxLines: 40, status: false }, () => ({ status: 0, output: '' }));
  // A closed review of this branch, so that the gate reaches the rule about the walk.
  const first = sh(root, ['rev-parse', 'HEAD']);
  const stamp = { state: 'answered', branch: sh(root, ['rev-parse', '--abbrev-ref', 'HEAD']), base: first, mergeBase: first, at: '2026-01-01T00:00:00.000Z', total: 0, open: 0 };
  fs.mkdirSync(path.dirname(reviews.stampFile(root)), { recursive: true });
  fs.writeFileSync(reviews.stampFile(root), JSON.stringify(stamp));
  return root;
}
// The criteria live outside the product repository, as a spec in another one would.
function criteriaFile(text) {
  const file = path.join(tmp('bstack-criteria-'), 'spec.md');
  fs.writeFileSync(file, text || '# Export\n\n<!-- bstack:criteria -->\n- C1: the button downloads a file\n- C2: a seller does not see the button\n\n## Notes\n- C9: not a criterion\n');
  return file;
}
const go = (root, extra) => walks.walk(Object.assign({ command: null, repo: root, criteria: null, viewports: null, note: null, status: false, now: null }, extra));
const verdict = (result) => result.lines[result.lines.length - 1];
const run = (root) => JSON.parse(fs.readFileSync(walks.runFile(root), 'utf8'));

// Fills the report of the open walk: every criterion met with a fresh file per viewport, then `change`.
function fill(root, change) {
  const r = run(root);
  const report = JSON.parse(fs.readFileSync(r.report, 'utf8'));
  report.ran.push({ command: 'playwright test zz-walk.spec.ts', outcome: '4 passed' });
  for (const c of report.criteria) {
    c.result = 'met';
    for (const v of r.viewports) {
      c.evidence[v] = c.id + '-' + v + '.png';
      fs.writeFileSync(path.join(r.evidence, c.evidence[v]), 'png');
    }
  }
  if (change) change(report, r);
  fs.writeFileSync(r.report, JSON.stringify(report));
  // The design reading of those screens, with nothing found, unless the test writes its own.
  if (r.design && !fs.existsSync(r.design)) read(root);
}
// Writes the design reading of the open walk: every image opened, one file read, then `change`.
function read(root, change) {
  const r = run(root);
  const report = JSON.parse(fs.readFileSync(r.report, 'utf8'));
  const design = { opened: report.criteria.flatMap((c) => Object.values(c.evidence)).filter(Boolean), read: ['src/export.tsx'],
    screens: [{ screen: 'export', captures: ['C1-phone.png'], answers: Object.fromEntries(reader.QUESTIONS.map((q) => [q, { at: 'src/export.tsx:10', says: 'nothing here harms the person' }])) }], findings: [] };
  if (change) change(design, r);
  fs.writeFileSync(r.design, JSON.stringify(design));
}

test('criteria are read from a list or a table under the marker, and only until the next heading', () => {
  assert.deepStrictEqual(walks.parseCriteria('x\n<!-- bstack:criteria -->\n- C1: one\n* **C2** two\n1. AC-3 - three\n- [ ] C4: four\n\n## Next\n- C5: no\n'),
    [{ id: 'C1', text: 'one' }, { id: 'C2', text: 'two' }, { id: 'AC-3', text: 'three' }, { id: 'C4', text: 'four' }]);
  assert.deepStrictEqual(walks.parseCriteria('<!-- bstack:criteria -->\n| ID | Criterio |\n|---|---|\n| C1 | se ve el total |\n| C2 | sin permiso no entra |\n'),
    [{ id: 'C1', text: 'se ve el total' }, { id: 'C2', text: 'sin permiso no entra' }]);
  assert.match(walks.parseCriteria('- C1: one\n').error, /has no `<!-- bstack:criteria -->` marker/);
  assert.match(walks.parseCriteria('<!-- bstack:criteria -->\nprose only\n').error, /no criterion follows the marker/);
  assert.match(walks.parseCriteria('<!-- bstack:criteria -->\n- C1: a\n- C1: b\n').error, /C1 appears twice/);
});

test('a walk does not open on code that has not passed the full check, or without criteria', () => {
  const root = makeRepo(false);
  assert.match(verdict(go(root, { command: 'start', criteria: criteriaFile() })), /^Verdict: BLOCKED - the code to walk has not passed the full check/);
  const ok = makeRepo();
  assert.match(verdict(go(ok, { command: 'start' })), /^Verdict: BLOCKED - `start` needs --criteria/);
  assert.match(verdict(go(ok, { command: 'start', criteria: criteriaFile('no marker\n') })), /cannot be used: it has no/);
  assert.match(verdict(go(ok, { command: 'record' })), /^Verdict: BLOCKED - no walk is open/);
});

test('start lists the criteria and leaves a report to fill, with one evidence slot per viewport', () => {
  const root = makeRepo();
  const opened = go(root, { command: 'start', criteria: criteriaFile() });
  assert.strictEqual(opened.code, 0);
  assert.match(opened.lines.join('\n'), /C1 {2}the button downloads a file\n {2}C2 {2}a seller does not see the button/);
  // Whoever walks is told where this change keeps what it found that the recipe lacks.
  assert.ok(opened.lines.some((l) => /^Learned: .*docs.learned.[\w.-]+\.md \(not written yet\) - what this change found/.test(l) && l.includes('(`## proof-<app>`)')), opened.lines.join('\n'));
  const r = run(root);
  assert.deepStrictEqual(r.viewports, ['phone', 'desktop']);
  const report = JSON.parse(fs.readFileSync(r.report, 'utf8'));
  assert.deepStrictEqual(report.criteria.map((c) => c.id), ['C1', 'C2']);
  assert.deepStrictEqual(report.criteria[0].evidence, { phone: '', desktop: '' });
  assert.strictEqual(sh(root, ['status', '--porcelain']), '', 'the evidence lives in the git directory, not in the tree');
  go(root, { command: 'start', criteria: criteriaFile(), viewports: ['desktop'] });
  assert.deepStrictEqual(run(root).viewports, ['desktop']);
});

test('every criterion met with evidence on both viewports is a pass, and the stamp covers that code', () => {
  const root = makeRepo();
  go(root, { command: 'start', criteria: criteriaFile() });
  fill(root);
  const done = go(root, { command: 'record' });
  assert.strictEqual(done.code, 0);
  assert.match(verdict(done), /^Verdict: PASS - 2 of 2 criteria met on phone and desktop/);
  assert.strictEqual(walks.readStamp(root).verdict, 'pass');
  assert.match(verdict(go(root, { status: true })), /^Verdict: VERIFIED - pass recorded/);
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 2;\n');
  assert.match(verdict(go(root, { status: true })), /^Verdict: NOT VERIFIED - the code changed after the last recorded walk/);
});

test('the verdict is derived from the report: a criterion not met or a defect is a fail, anything else noted is notes', () => {
  const root = makeRepo();
  const file = criteriaFile();
  go(root, { command: 'start', criteria: file });
  fill(root, (report) => { report.criteria[1].result = 'not-met'; report.criteria[1].note = 'the seller sees the button'; });
  const failed = go(root, { command: 'record' });
  assert.strictEqual(failed.code, 1);
  assert.match(failed.lines.join('\n'), /not met {2}C2 {2}the seller sees the button/);
  assert.match(verdict(failed), /^Verdict: FAIL - 1 of 2 criteria met.*a NEW acceptance-tester/);
  assert.strictEqual(walks.readStamp(root).verdict, 'fail');
  assert.match(verdict(go(root, { status: true })), /ended in "fail"/);

  go(root, { command: 'start', criteria: file });
  fill(root, (report) => { report.findings.push({ class: 'defect', text: 'Cancel overlaps the table on desktop' }); });
  assert.match(verdict(go(root, { command: 'record' })), /^Verdict: FAIL - 2 of 2 criteria met.*1 defect/);

  go(root, { command: 'start', criteria: file });
  fill(root, (report) => { report.findings.push({ class: 'design', text: 'the column repeats its header' }, { class: 'decision', text: 'should the phone have "choose all"?' }); });
  const notes = go(root, { command: 'record' });
  assert.strictEqual(notes.code, 0);
  assert.match(verdict(notes), /^Verdict: NOTES - 2 of 2/);
  assert.strictEqual(walks.readStamp(root).findings.length, 2);

  go(root, { command: 'start', criteria: file });
  fill(root, (report) => { report.criteria[0].result = 'n/a'; report.criteria[0].note = 'needs a real printer'; report.criteria[0].evidence = {}; });
  assert.match(verdict(go(root, { command: 'record' })), /^Verdict: NOTES - 1 of 2/);
});

test('a report with holes is not recorded: no result, no evidence, evidence missing, stale or outside the folder, nothing run', () => {
  const root = makeRepo();
  go(root, { command: 'start', criteria: criteriaFile() });
  const outside = path.join(tmp('bstack-out-'), 'shot.png');
  fs.writeFileSync(outside, 'png');
  fill(root, (report, r) => {
    report.ran = [];
    report.criteria[0].evidence.phone = '';
    report.criteria[0].evidence.desktop = 'missing.png';
    report.criteria[1].evidence.phone = outside;
    const old = path.join(r.evidence, 'old.png');
    fs.writeFileSync(old, 'png');
    fs.utimesSync(old, new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
    report.criteria[1].evidence.desktop = 'old.png';
    report.findings.push({ class: 'bug', text: 'x' });
  });
  const out = go(root, { command: 'record' });
  const text = out.lines.join('\n');
  assert.strictEqual(out.code, 1);
  assert.match(text, /"ran" is empty/);
  assert.match(text, /C1 has no evidence on phone/);
  assert.match(text, /C1 on desktop: the file missing\.png does not exist or is empty/);
  assert.match(text, /C2 on phone: .*is outside the evidence folder/);
  assert.match(text, /C2 on desktop: old\.png is older than this walk/);
  assert.match(text, /finding 1 has no class/);
  assert.match(verdict(out), /^Verdict: NOT RECORDED - 6 hole/);
  assert.strictEqual(walks.readStamp(root), null);

  go(root, { command: 'start', criteria: criteriaFile() });
  fill(root, (report) => { report.criteria.pop(); report.criteria[0].result = ''; });
  const second = go(root, { command: 'record' }).lines.join('\n');
  assert.match(second, /C1 has no result/);
  assert.match(second, /C2 is missing from the report/);
});

test('a walk that left the product code changed is not recorded, and is once the leftover is gone', () => {
  const root = makeRepo();
  go(root, { command: 'start', criteria: criteriaFile() });
  fill(root);
  fs.writeFileSync(path.join(root, 'zz-walk.spec.ts'), 'test();\n');
  const left = go(root, { command: 'record' });
  assert.match(verdict(left), /^Verdict: NOT RECORDED - the code is not the code that was walked/);
  assert.strictEqual(walks.readStamp(root), null);
  fs.unlinkSync(path.join(root, 'zz-walk.spec.ts'));
  assert.match(verdict(go(root, { command: 'record' })), /^Verdict: PASS/);
});

test('a blocked walk records nothing, whatever else the report says', () => {
  const root = makeRepo();
  go(root, { command: 'start', criteria: criteriaFile() });
  fill(root, (report) => { report.blocked = 'port 3100 is taken by another instance.'; });
  const out = go(root, { command: 'record' });
  assert.strictEqual(out.code, 1);
  assert.match(verdict(out), /^Verdict: BLOCKED - the acceptance-tester could not walk the application: port 3100 is taken.*neither a pass nor a fail\. Tell the owner what blocks and stop\.$/);
  assert.strictEqual(walks.readStamp(root), null);
});

test('the gate opens a pull request on a pass or on notes, and not on a fail or on code walked before a later commit', () => {
  const root = makeRepo();
  const file = criteriaFile();
  assert.strictEqual(gate.evaluate('gh pr create --fill', root).rule, 'proof-before-pr');
  go(root, { command: 'start', criteria: file });
  fill(root, (report) => { report.criteria[0].result = 'not-met'; });
  go(root, { command: 'record' });
  assert.match(gate.evaluate('gh pr create --fill', root).reason, /ended in "fail"/);
  go(root, { command: 'start', criteria: file });
  fill(root, (report) => { report.findings.push({ class: 'design', text: 'x' }); });
  go(root, { command: 'record' });
  assert.strictEqual(gate.evaluate('gh pr create --fill', root), null);
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 3;\n');
  sh(root, ['commit', '-q', '-am', 'fix: later']);
  checks.check({ repo: root, script: null, maxLines: 40, status: false }, () => ({ status: 0, output: '' }));
  assert.match(gate.evaluate('gh pr create --fill', root).reason, /the code changed after the last recorded walk/);
});

test('a waiver needs a note, opens the gate, and runs only when the owner asks for it by name', () => {
  const root = makeRepo();
  assert.match(verdict(go(root, { command: 'waive' })), /^Verdict: BLOCKED - a waiver needs --note/);
  const command = 'node "' + SCRIPT + '" waive --note "solo cambia un texto" --repo "' + root + '"';
  assert.strictEqual(gate.evaluate(command, root, () => 'abre el PR').rule, 'no-unasked-waiver');
  assert.strictEqual(gate.evaluate(command, root, () => null).rule, 'no-unasked-waiver');
  assert.strictEqual(gate.evaluate(command, root, () => 'no lo dispenses todavía').rule, 'no-unasked-waiver');
  assert.strictEqual(gate.evaluate(command, root, () => 'dispensa el recorrido: solo cambia un texto'), null);
  assert.strictEqual(gate.evaluate(command, root, () => 'abre el PR sin verificar, es un texto'), null);
  assert.strictEqual(gate.evaluate(command, root, () => 'waive it, copy change only'), null);
  assert.strictEqual(gate.evaluate('node "' + SCRIPT + '" record --repo "' + root + '"', root, () => null), null);
  assert.strictEqual(gate.evaluate('git commit -m "docs: proof.js waive needs the owner"', root, () => null), null);
  assert.match(verdict(go(root, { command: 'waive', note: 'solo cambia un texto' })), /^Verdict: WAIVED/);
  assert.strictEqual(gate.evaluate('gh pr create --fill', root), null);
});

test('the hook reads the owner\'s prompt from the transcript, and the script runs from the command line', () => {
  const root = makeRepo();
  const transcript = path.join(tmp('bstack-tr-'), 't.jsonl');
  const prompt = (text) => fs.writeFileSync(transcript, JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { content: text } }) + '\n');
  const call = (command) => spawnSync(process.execPath, [HOOK], { encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: root, transcript_path: transcript }) });
  const command = 'node "' + SCRIPT + '" waive --note "x" --repo "' + root + '"';
  prompt('abre el PR');
  assert.match(JSON.parse(call(command).stdout).hookSpecificOutput.permissionDecisionReason, /^bstack \[no-unasked-waiver\]: blocked\. /);
  assert.match(JSON.parse(call('gh pr create --fill').stdout).hookSpecificOutput.permissionDecisionReason, /^bstack \[proof-before-pr\]: blocked\. /);
  prompt('dispensa el recorrido, es solo un texto');
  assert.strictEqual(call(command).stdout, '');
  const r = spawnSync(process.execPath, [SCRIPT, '--status', '--repo', root], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /^Verdict: NOT VERIFIED - no walk has been recorded/);
});

test('a walk that would pass is not recorded until its screens were read for design, and what the reader found counts for the verdict', () => {
  const root = makeRepo();
  const file = criteriaFile();
  go(root, { command: 'start', criteria: file });
  fill(root);
  fs.rmSync(run(root).design);
  const asked = go(root, { command: 'record' });
  assert.strictEqual(asked.code, 1);
  assert.match(verdict(asked), /^Verdict: NOT RECORDED - the walk is whole and nobody has read its screens for design yet\. Launch the design reader.*screen-review\.md.*design\.json/);
  assert.strictEqual(walks.readStamp(root), null, 'nothing is stamped before the reading');

  read(root, (design) => { design.opened.pop(); design.read = []; design.findings.push({ class: 'defect', text: 'Enter in a quantity accepts the whole transfer' }); });
  const holed = go(root, { command: 'record' });
  assert.match(holed.lines.join('\n'), /"opened" does not name C2-desktop\.png/);
  assert.match(holed.lines.join('\n'), /"read" is empty/);
  assert.match(holed.lines.join('\n'), /finding 1 has no evidence/);
  assert.match(verdict(holed), /^Verdict: NOT RECORDED - 3 hole\(s\) in the design reading\. Send them to the same design reader/);

  read(root, (design) => { design.findings.push({ class: 'defect', text: 'Enter in a quantity accepts the whole transfer', evidence: 'src/accept.tsx:468', inferred: true }); });
  const failed = go(root, { command: 'record' });
  assert.match(failed.lines.join('\n'), /defect {3}Enter in a quantity accepts the whole transfer \(read in the code, not seen\)/);
  assert.match(verdict(failed), /^Verdict: FAIL - 2 of 2 criteria met.*1 defect/);
  assert.strictEqual(walks.readStamp(root).findings[0].from, 'screen-reviewer');

  go(root, { command: 'start', criteria: file });
  fill(root);
  read(root, (design) => { design.findings.push({ class: 'design', text: 'a shortfall is drawn in the red of an error', evidence: 'C1-phone.png' }); });
  assert.match(verdict(go(root, { command: 'record' })), /^Verdict: NOTES - 2 of 2/);
});

test('a design reading answers the eight questions for each screen, and says where it looked', () => {
  const root = makeRepo();
  go(root, { command: 'start', criteria: criteriaFile() });
  fill(root);
  read(root, (design) => { delete design.screens; });
  assert.match(go(root, { command: 'record' }).lines.join('\n'), /"screens" is empty: .*accident, answer, focus, back, signal, early, contrast, extremes/);

  read(root, (design) => {
    delete design.screens[0].answers.accident;
    design.screens[0].answers.focus = { at: 'src/export.tsx:10', says: ' ' };
    design.screens[0].answers.back = { at: 'the code', says: 'it goes to the list' };
    design.screens[0].answers.extremes = { at: 'C1-phone.png', says: 'the total stays in view' };
    design.screens[0].captures = ['C9-phone.png'];
    design.screens.push({ screen: '', answers: {} });
  });
  const holed = go(root, { command: 'record' });
  const text = holed.lines.join('\n');
  assert.match(text, /export: no answer to accident, focus\n/);
  assert.match(text, /export: the answer to back does not say where it was looked at/);
  assert.match(text, /screen 2 has no name/);
  assert.match(text, /export: the capture C9-phone\.png is not in the evidence folder/);
  assert.doesNotMatch(text, /extremes/);
  assert.match(verdict(holed), /^Verdict: NOT RECORDED - 4 hole\(s\) in the design reading/);
  assert.strictEqual(walks.readStamp(root), null);

  read(root);
  assert.match(verdict(go(root, { command: 'record' })), /^Verdict: PASS/);
});

test('a walk that fails on its own is recorded without a design reading', () => {
  const root = makeRepo();
  go(root, { command: 'start', criteria: criteriaFile() });
  fill(root, (report) => { report.criteria[0].result = 'not-met'; report.criteria[0].note = 'nothing downloads'; });
  fs.rmSync(run(root).design);
  assert.match(verdict(go(root, { command: 'record' })), /^Verdict: FAIL - 1 of 2 criteria met/);
  assert.strictEqual(walks.readStamp(root).designRead, false);
});

test('a note the next walk does not repeat is not lost: it is said until it is answered', () => {
  const root = makeRepo();
  const file = criteriaFile();
  go(root, { command: 'start', criteria: file, now: new Date(Date.now() - 5000) });
  fill(root);
  read(root, (design) => { design.findings.push({ class: 'defect', text: 'the focus is lost', evidence: 'app.ts:1' }, { class: 'design', text: 'the domain breaks', evidence: 'C1-phone.png' }); });
  const failed = go(root, { command: 'record', now: new Date('2026-12-21T10:00:00Z') });
  assert.match(verdict(failed), /^Verdict: FAIL/);
  assert.match(failed.lines.join('\n'), /design {3}N1 {2}the domain breaks/);

  go(root, { command: 'start', criteria: file });
  fill(root);
  const again = go(root, { command: 'record' });
  assert.match(again.lines.join('\n'), /earlier walks of this branch still without an answer.*\n {2}design {3}N1 {2}the domain breaks/);
  assert.match(verdict(again), /^Verdict: PASS/);

  const notes = require('../scripts/notes.js');
  assert.strictEqual(notes.notes(notes.parseArgs(['answer', 'N1', '--stays', 'the owner reads it well', '--repo', root])).code, 0);
  assert.doesNotMatch(go(root, { command: 'record' }).lines.join('\n'), /N1/);
});

test('the platform file the reader is handed exists, and core and web together ask the eight questions', () => {
  const core = fs.readFileSync(path.join(__dirname, '..', 'agents', 'screen-reviewer.md'), 'utf8');
  const web = fs.readFileSync(path.join(__dirname, '..', 'tech', 'web', 'screen-review.md'), 'utf8');
  for (const q of reader.QUESTIONS) assert.strictEqual([core, web].filter((t) => new RegExp('^\\s*- `' + q + '`, \\*\\*', 'm').test(t)).length, 1, q + ' is asked in one place');
});

test('a screen no capture shows is recorded as read only in the code, and does not hold the walk', () => {
  const root = makeRepo();
  go(root, { command: 'start', criteria: criteriaFile() });
  fill(root);
  read(root, (design) => { delete design.screens[0].captures; });
  assert.match(go(root, { command: 'record' }).lines.join('\n'), /export: "captures" does not say which images show it/);
  read(root, (design) => { design.screens.push(Object.assign({}, design.screens[0], { screen: 'export, the confirmation', captures: [] })); });
  const done = go(root, { command: 'record' });
  assert.match(done.lines.join('\n'), /Read only in the code, because no capture of the walk shows them: export, the confirmation\./);
  assert.match(verdict(done), /^Verdict: PASS/);
  assert.deepStrictEqual(walks.readStamp(root).unseen, ['export, the confirmation']);
});

// The configuration lives in the repository the session is in, which may not be the product.
const project = (design) => {
  const dir = tmp('bstack-project-');
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'bstack.json'), JSON.stringify({ design }));
  return dir;
};

test('a project turns the design reading off with a reason, and the record carries it', () => {
  const root = makeRepo();
  const file = criteriaFile();
  for (const wrong of [{ off: true }, { off: ' ' }, { screens: 'src/**' }, { screens: [] }, 'off']) {
    assert.match(verdict(go(root, { command: 'start', criteria: file, project: project(wrong) })), /^Verdict: BLOCKED - .*cannot be followed/, JSON.stringify(wrong));
  }
  const open = go(root, { command: 'start', criteria: file, project: project({ off: 'an internal tool, two users' }) });
  assert.match(open.lines.join('\n'), /will not be read for design: the project turned the reading off: an internal tool, two users\./);
  assert.strictEqual(run(root).design, null);
  fill(root);
  const done = go(root, { command: 'record' });
  assert.match(done.lines.join('\n'), /Screens not read for design: the project turned the reading off: an internal tool, two users\./);
  assert.match(verdict(done), /^Verdict: PASS/);
  assert.strictEqual(walks.readStamp(root).designRead, false);
  assert.match(walks.readStamp(root).noDesign, /an internal tool/);
});

test('a change that touches none of the listed screens is not read for design; in doubt, it is', () => {
  const root = makeRepo();
  const file = criteriaFile();
  const dir = project({ screens: ['web/**'] });
  const design = () => { assert.strictEqual(go(root, { command: 'start', criteria: file, project: dir }).code, 0); return run(root).design; };
  const commit = (name) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), 'export const b = 2;\n');
    sh(root, ['add', '-A']);
    sh(root, ['commit', '-q', '-m', 'feat: ' + name]);
    checks.check({ repo: root, script: null, maxLines: 40, status: false }, () => ({ status: 0, output: '' }));
  };
  // The review of makeRepo names a commit as its base, so the change is what came after it.
  commit('api/total.ts');
  assert.strictEqual(design(), null);
  assert.match(run(root).noDesign, /touches none of the screens the project lists \(web\/\*\*\)/);
  commit('web/con espacio y ñ.tsx');
  assert.match(design(), /design\.json$/);

  fs.rmSync(reviews.stampFile(root));
  const other = makeRepo();
  fs.rmSync(reviews.stampFile(other));
  go(other, { command: 'start', criteria: file, project: dir });
  assert.match(run(other).design, /design\.json$/, 'with no review nothing says what the change touches');
});

test('start says the model of the acceptance tester and of the screen reviewer when somebody changed it, and no language', () => {
  const root = makeRepo();
  const plain = go(root, { command: 'start', criteria: criteriaFile() }).lines;
  assert.ok(!plain.some((l) => /^(Launch|Language):/.test(l)), plain.join('\n'));
  const home = tmp('bstack-home-');
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', 'bstack.json'), JSON.stringify({ language: { code: 'en' }, models: { 'acceptance-tester': 'sonnet', 'screen-reviewer': 'sonnet' } }));
  let lines = go(root, { command: 'start', criteria: criteriaFile(), project: home }).lines.filter((l) => /^(Launch|Language):/.test(l));
  assert.deepStrictEqual(lines.map((l) => l.split(' on ')[0]), ['Launch: acceptance-tester', 'Launch: screen-reviewer']);
  // The screens are not read: the screen reviewer is not launched, so nothing is said of it.
  fs.writeFileSync(path.join(home, '.claude', 'bstack.json'), JSON.stringify({ design: { off: 'no design yet' }, models: { 'screen-reviewer': 'sonnet' } }));
  lines = go(root, { command: 'start', criteria: criteriaFile(), project: home }).lines.filter((l) => /^Launch:/.test(l));
  assert.deepStrictEqual(lines, []);
});
