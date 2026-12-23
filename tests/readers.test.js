'use strict';
require('./lib/no-user-file.js');
// The contract of a reader of a proof (scripts/readers/), and that proof.js follows it without
// knowing any reader by name.
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const checks = require('../scripts/check.js');
const walks = require('../scripts/proof.js');
const tech = require('../scripts/lib/tech.js');
const screens = require('../scripts/readers/screen-review.js');
const other = require('./lib/other-reader.js');

const ROOT = path.join(__dirname, '..');
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const project = (value) => {
  const dir = tmp('bstack-reader-');
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'bstack.json'), JSON.stringify(value));
  return dir;
};

test('every reader a technology names is a module that holds the contract, and its agent exists', () => {
  const names = [...new Set(Object.values(tech.READERS).flat())];
  assert.deepStrictEqual(names, ['screen-review']);
  assert.deepStrictEqual(fs.readdirSync(path.join(ROOT, 'scripts', 'readers')).sort(), names.map((n) => n + '.js'));
  for (const n of names) {
    const r = require('../scripts/readers/' + n + '.js');
    assert.strictEqual(r.name, n);
    assert.ok(fs.existsSync(path.join(ROOT, 'agents', r.agent + '.md')), r.agent);
    for (const f of ['skip', 'ask', 'holes', 'findings', 'unseen']) assert.strictEqual(typeof r[f], 'function', n + '.' + f);
    for (const k of ['file', 'at', 'skipped', 'done']) assert.strictEqual(typeof r.keys[k], 'string', n + '.keys.' + k);
    for (const k of Object.keys(other.says)) assert.strictEqual(typeof r.says[k], 'string', n + '.says.' + k);
  }
});

test('proof.js names no reader, no question of one and no file it reads', () => {
  const text = fs.readFileSync(path.join(ROOT, 'scripts', 'proof.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(text, /design\.json|noDesign|designRead|screen-reviewer|design reader|tech\/web/);
  for (const q of ['accident', 'signal', 'extremes']) assert.ok(!text.includes("'" + q + "'"), q);
});

// What the agent is handed does not move with the code: these are the words of before the reader
// had a file of its own.
test('the sentence that launches the screen reviewer is the one it always had', () => {
  assert.strictEqual(screens.ask({ root: '/app', evidence: '/e', report: '/e/report.json', file: '/e/design.json' }),
    'Launch the design reader with the product repository (/app), the evidence folder (/e), the report of the walk (/e/report.json), what the platform adds (' + path.join(ROOT, 'tech', 'web', 'screen-review.md') + ') and the file to write (/e/design.json).');
});

test('the screen review says why it does not read: the game, a fix, the project, or no screen touched', () => {
  const ask = (value, more) => screens.skip(Object.assign({ driver: 'browser', fix: false, home: project(value), files: () => ['api/total.ts'] }, more));
  assert.strictEqual(ask({}), null);
  assert.match(ask({ design: { off: true } }, { driver: 'pg' }).why, /^the proof is in the game/);
  assert.match(ask({ design: { off: true } }, { fix: true }).why, /^this is a fix/);
  assert.match(ask({ design: { off: 'two users' } }).why, /turned the reading off: two users$/);
  assert.match(ask({ design: { off: true } }).error, /cannot be followed, in \.claude\/bstack\.json: `design\.off`/);
  assert.match(ask({ design: { screens: ['web/**'] } }).why, /touches none of the screens/);
  assert.strictEqual(ask({ design: { screens: ['web/**'] } }, { files: () => ['web/a.tsx'] }), null);
  assert.strictEqual(ask({ design: { screens: ['web/**'] } }, { files: () => null }), null, 'in doubt, it is read');
});

test('a technology gives its readers, and a repository of none has those of the web', () => {
  assert.deepStrictEqual(tech.readers(tmp('bstack-none-')), ['screen-review']);
  assert.deepStrictEqual(Object.keys(tech.READERS).sort(), Object.keys(tech.DRIVERS).sort());
});

test('a proof waits for every reader it has, and what each one found counts for the verdict', (t) => {
  const was = tech.READERS[tech.WEB];
  tech.READERS[tech.WEB] = ['screen-review', '../../tests/lib/other-reader'];
  t.after(() => { tech.READERS[tech.WEB] = was; });
  const root = tmp('bstack-two-readers-');
  const sh = (...args) => assert.strictEqual(spawnSync(GIT, args, { cwd: root }).status, 0, args.join(' '));
  sh('init', '-q');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', scripts: { 'check:full': 'x' } }));
  sh('add', '-A');
  sh('-c', 'user.email=t@example.invalid', '-c', 'user.name=T', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'feat: first');
  checks.check({ repo: root, script: null, maxLines: 40, status: false }, () => ({ status: 0, output: '' }));
  const spec = path.join(tmp('bstack-two-spec-'), 'spec.md');
  fs.writeFileSync(spec, '<!-- bstack:criteria -->\n- C1: a button\n');
  const go = (command) => walks.walk({ command, repo: root, criteria: spec, project: project({ design: { off: 'no screens' } }) });

  const opened = go('start');
  assert.strictEqual(opened.code, 0, opened.lines.join('\n'));
  assert.ok(opened.lines.includes('Its screens will not be read for design: the project turned the reading off: no screens.'));
  const run = JSON.parse(fs.readFileSync(walks.runFile(root), 'utf8'));
  assert.deepStrictEqual([run.design, run.other, run.noOther], [null, path.join(run.evidence, 'other.json'), null]);
  const report = JSON.parse(fs.readFileSync(run.report, 'utf8'));
  report.ran.push({ command: 'x', outcome: 'y' });
  report.criteria[0].result = 'met';
  for (const v of run.viewports) { report.criteria[0].evidence[v] = v + '.png'; fs.writeFileSync(path.join(run.evidence, v + '.png'), 'png'); }
  fs.writeFileSync(run.report, JSON.stringify(report));

  assert.match(go('record').lines.join('\n'), /the walk is whole and nobody did the other thing yet\. Launch the other reader and have it write .*other\.json\. Then record again\.$/);
  other.write(run.other, {});
  assert.match(go('record').lines.join('\n'), /^The other reading cannot be counted:\n {2}- it is not ok\n.*1 hole\(s\) in the other reading\. Send them to the same other reader/);
  other.write(run.other, { ok: true, findings: [{ class: 'defect', text: 'it breaks', evidence: 'phone.png' }] });
  assert.match(go('record').lines.join('\n'), /  defect   it breaks[\s\S]*Verdict: FAIL/);
  const stamp = walks.readStamp(root);
  assert.deepStrictEqual([stamp.designRead, stamp.otherRead, stamp.noOther, stamp.findings[0].from], [false, true, null, 'other-agent']);
  assert.match(stamp.noDesign, /no screens/);
});
