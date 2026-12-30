'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const checks = require('../scripts/check.js');
const specs = require('../scripts/spec.js');
const walks = require('../scripts/proof.js');
const reviews = require('../scripts/review.js');
const gate = require('./lib/gate.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'guard.js');
const SCRIPT = path.join(__dirname, '..', 'scripts', 'spec.js');
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};

const GOOD = [
  '# Export the stock list',
  '',
  'Spec: draft',
  '',
  'The manager copies the stock by hand into a sheet every Monday. With this they download it.',
  '',
  '## Criteria',
  '',
  '<!-- bstack:criteria -->',
  '| ID | Criterion | Proven by |',
  '|---|---|---|',
  '| C1 | A manager taps "Export" on the stock list and a file with the 3 seeded products downloads | walk |',
  '| C2 | A seller does not see "Export"; the address answers "No permission" | walk |',
  '| C3 | A list of 5,000 products exports in one file, none missing | integration |',
  '',
  '## Out',
  '',
  '<!-- bstack:out -->',
  '- Choosing columns: backlog.',
  '',
  '## Decisions',
  '',
  '<!-- bstack:decisions -->',
  '| ID | Decision | Answer | By | Criteria |',
  '|---|---|---|---|---|',
  '| D1 | Who may export | Managers only | owner | C2 |',
  '| D2 | Whether the file is built in one piece | In one piece up to 5,000 | agent | C3 |',
  '| D3 | Name of the downloaded file | The date first | agent | internal |',
  '',
].join('\n');

function specFile(text) {
  const file = path.join(tmp('bstack-spec-'), 'export.md');
  fs.writeFileSync(file, text === undefined ? GOOD : text);
  return file;
}
const go = (file, command, extra) => specs.spec(Object.assign({ command, spec: file, maxLines: specs.MAX_LINES, status: false, now: new Date(2026, 11, 18, 9, 5) }, extra));
const last = (result) => result.lines[result.lines.length - 1];
const read = (file) => fs.readFileSync(file, 'utf8');

function makeRepo() {
  const root = tmp('bstack-spec-repo-');
  sh(root, ['init', '-q']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', packageManager: 'pnpm@10.0.0', scripts: { 'check:full': 'x' } }));
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 1;\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  checks.check({ repo: root, script: null, maxLines: 40, status: false }, () => ({ status: 0, output: '' }));
  return root;
}
const walk = (root, file) => walks.walk({ command: 'start', repo: root, criteria: file, viewports: null, note: null, status: false, now: null });

test('a complete spec is ready, and the check says how each criterion is proven', () => {
  const r = go(specFile(), 'check');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(last(r), /^Spec: READY - 3 criteria, 2 proven by a walk and 1 by a test/);
  assert.match(last(r), /draft/);
});

test('the check names what keeps a spec from being approved', () => {
  const cases = [
    [GOOD.replace('Spec: draft\n', ''), /no `Spec: draft` line/],
    [GOOD.replace('| C2 | A seller does not see "Export"; the address answers "No permission" | walk |', '| C2 | A seller does not see "Export" | |'), /C2 does not say how it is proven/],
    [GOOD.replace('| ID | Criterion | Proven by |\n|---|---|---|', '').replace(/\| (C\d) \| (.*?) \| \w+ \|/g, '- $1: $2'), /C1 does not say how it is proven/],
    [GOOD.replace('<!-- bstack:out -->\n- Choosing columns: backlog.', ''), /no `<!-- bstack:out -->` list/],
    [GOOD.replace('- Choosing columns: backlog.', ''), /list under `<!-- bstack:out -->` is empty/],
    [GOOD.replace('| Managers only | owner | C2 |', '|  | owner | C2 |'), /decision D1 has no answer/],
    [GOOD.replace('| Managers only | owner | C2 |', '| Managers only | me | C2 |'), /decision D1 does not say who decided/],
    [GOOD.replace('| Managers only | owner | C2 |', '| Managers only | owner | |'), /decision D1 names no criterion/],
    [GOOD.replace('| Managers only | owner | C2 |', '| Managers only | owner | C7 |'), /decision D1 points to C7, which is not a criterion/],
    [GOOD.replace('they download it.', 'they download it. The button goes in `apps/web/src/routes/stock.tsx`.'), /line 5 names a file \(apps\/web\/src\/routes\/stock\.tsx\)/],
    [GOOD.replace('- Choosing columns: backlog.', '- The migration 0024_export_log.sql: later.'), /names a file \(0024_export_log\.sql\)/],
  ];
  for (const [text, want] of cases) {
    const r = go(specFile(text), 'check');
    assert.strictEqual(r.code, 1, 'should not be ready: ' + want);
    assert.match(r.lines.join('\n'), want);
    assert.match(last(r), /^Spec: NOT READY/);
  }
});

test('a route, a number and a product name are not files', () => {
  const text = GOOD.replace('they download it.', 'they download it from /stock/export, 12/12.5 of the way. Built with Next.js.');
  assert.strictEqual(go(specFile(text), 'check').code, 0);
});

test('a spec longer than the ceiling is not ready, and the ceiling can be moved', () => {
  const long = GOOD + '\n' + Array.from({ length: 60 }, (_, i) => 'Line ' + i + '.').join('\n') + '\n';
  const r = go(specFile(long), 'check');
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /lines long and the ceiling is 80/);
  assert.strictEqual(go(specFile(long), 'check', { maxLines: 120 }).code, 0);
});

test('a spec without decisions is still a spec', () => {
  const text = GOOD.slice(0, GOOD.indexOf('## Decisions'));
  assert.strictEqual(go(specFile(text), 'check').code, 0);
});

test('approve writes the approval and the fingerprint, and leaves the rest alone', () => {
  const file = specFile();
  const r = go(file, 'approve');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(last(r), /^Spec: APPROVED/);
  const text = read(file);
  assert.match(text, /^Spec: approved 2026-12-18 09:05 · criteria [0-9a-f]{12}$/m);
  assert.strictEqual(text.replace(/^Spec: approved.*$/m, 'Spec: draft'), GOOD);
  assert.strictEqual(specs.state(text).kind, 'approved');
  assert.strictEqual(go(file, null, { status: true }).code, 0);
  assert.match(last(go(file, 'approve')), /nothing to do/);
});

test('approve refuses a spec that is not ready and writes nothing', () => {
  const text = GOOD.replace('| Managers only | owner | C2 |', '|  | owner | C2 |');
  const file = specFile(text);
  assert.strictEqual(go(file, 'approve').code, 1);
  assert.strictEqual(read(file), text);
});

test('after the approval, a word changed in a criterion is seen; a change elsewhere is not', () => {
  const file = specFile();
  go(file, 'approve');
  const approved = read(file);

  fs.writeFileSync(file, approved.replace('Choosing columns: backlog.', 'Choosing columns: next iteration.').replace('| C1 | A manager', '| C1 | A  **manager**'));
  assert.strictEqual(specs.state(read(file)).kind, 'approved', 'spacing, emphasis and the rest of the file are not the criteria');

  for (const edit of [
    (t) => t.replace('the 3 seeded products', 'the seeded products'),
    (t) => t.replace('none missing | integration |', 'none missing | unit |'),
    (t) => t.replace(/\| C3 \|.*\n/, ''),
    (t) => t.replace('| C3 |', '| C3 | x | walk |\n| C4 |'),
  ]) {
    fs.writeFileSync(file, edit(approved));
    const s = specs.state(read(file));
    assert.strictEqual(s.kind, 'changed');
    assert.match(s.why, /edited after the owner approved them on 2026-12-18 09:05/);
    assert.strictEqual(go(file, null, { status: true }).code, 1);
  }

  fs.writeFileSync(file, approved.replace('the 3 seeded products', 'the seeded products'));
  assert.strictEqual(go(file, 'approve', { now: new Date(2026, 11, 19, 10, 0) }).code, 0);
  assert.match(read(file), /^Spec: approved 2026-12-19 10:00/m);
  assert.strictEqual(specs.state(read(file)).kind, 'approved');
});

test('a file with criteria and no Spec line is not a spec: nothing refuses it', () => {
  const text = '# Export\n\n<!-- bstack:criteria -->\n- C1: the button downloads a file\n';
  assert.strictEqual(specs.state(text).kind, 'none');
  assert.strictEqual(specs.refusal(text), null);
});

test('the walk refuses a draft and an edited spec, and walks only what the spec says a walk proves', () => {
  const root = makeRepo();
  const file = specFile();

  let r = walk(root, file);
  assert.strictEqual(r.code, 1);
  assert.match(last(r), /^Verdict: BLOCKED - the criteria of .* cannot be walked: the spec is a draft/);

  go(file, 'approve');
  r = walk(root, file);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  const out = r.lines.join('\n');
  assert.match(out, /Criteria \(2\)/);
  assert.match(out, /Not walked, because the spec says a test proves them .*: C3 \(integration\)/);
  assert.doesNotMatch(out, /Note: the file has no `Spec:` line/);
  const run = JSON.parse(fs.readFileSync(walks.runFile(root), 'utf8'));
  assert.deepStrictEqual(run.criteria.map((c) => c.id), ['C1', 'C2']);
  assert.strictEqual(run.spec, 'approved');

  fs.writeFileSync(file, read(file).replace('answers "No permission"', 'is hidden'));
  r = walk(root, file);
  assert.strictEqual(r.code, 1);
  assert.match(last(r), /edited after the owner approved them/);
  assert.match(last(r), /not edited to fit what was built/);
});

test('the walk refuses a spec in which no criterion is proven by a walk', () => {
  const root = makeRepo();
  const file = specFile(GOOD.replace(/\| walk \|/g, '| integration |'));
  assert.strictEqual(go(file, 'approve').code, 0);
  const r = walk(root, file);
  assert.strictEqual(r.code, 1);
  assert.match(last(r), /no criterion of .* is proven by a walk/);
});

test('the walk still takes a plain list of criteria, and says nobody approved it', () => {
  const root = makeRepo();
  const file = specFile('# Export\n\n<!-- bstack:criteria -->\n- C1: the button downloads a file\n');
  const r = walk(root, file);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /Note: the file has no `Spec:` line/);
});

test('the review refuses a draft and an edited spec, and reads every criterion of an approved one', () => {
  const root = makeRepo();
  const base = sh(root, ['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 2;\n');
  const file = specFile();
  const open = () => reviews.review({ command: 'start', repo: root, base, criteria: file, status: false, now: null });

  let r = open();
  assert.strictEqual(r.code, 1);
  assert.match(last(r), /^Review: NOT OPENED - the criteria of .* cannot be reviewed against: the spec is a draft/);

  go(file, 'approve');
  r = open();
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /Criteria \(3\)/);
  assert.match(r.lines.join('\n'), /C3 .*\[proven by: integration\]/);

  fs.writeFileSync(file, read(file).replace('none missing', 'most of them'));
  r = open();
  assert.strictEqual(r.code, 1);
  assert.match(last(r), /edited after the owner approved them/);
});

// ---------------------------------------------------------------- the approval is the owner's

const approveCmd = 'node "/x/scripts/spec.js" approve --spec docs/specs/export.md';

test('spec.js approve runs only when the prompt being answered approves', () => {
  for (const said of ['apruebo', 'aprobado, sigue con construir', 'Apruebo el spec con las recomendadas', 'approved', 'I approve it', 'sí, aprueba']) {
    assert.strictEqual(gate.evaluate(approveCmd, '/tmp', () => said), null, said);
  }
  for (const said of ['sí', 'ok a todo', 'sigue', 'no lo apruebo todavía', 'sin aprobar aún, cambia C2', "don't approve yet", 'not approved', null]) {
    const hit = gate.evaluate(approveCmd, '/tmp', () => said);
    assert.ok(hit, String(said));
    assert.strictEqual(hit.rule, 'no-unasked-approval');
  }
  assert.strictEqual(gate.evaluate(approveCmd, '/tmp', () => { throw new Error('no transcript'); }).rule, 'no-unasked-approval');
});

test('checking a spec, or naming approve in text, is not approving', () => {
  for (const cmd of [
    'node "/x/scripts/spec.js" check --spec docs/specs/export.md',
    'node "/x/scripts/spec.js" --status --spec docs/specs/export.md',
    'git commit -m "docs: the owner has to approve the spec.js output"',
    'echo "run spec.js approve when the owner says so"',
  ]) assert.strictEqual(gate.evaluate(cmd, '/tmp', () => null), null, cmd);
});

test('an approval line is not written by hand, and an approved spec can still be edited', () => {
  const file = specFile();
  const forged = GOOD.replace('Spec: draft', 'Spec: approved 2026-12-18 09:05 · criteria 0123456789ab');
  assert.strictEqual(gate.evaluateFile({ file_path: file, content: forged }).rule, 'no-unasked-approval');
  assert.strictEqual(gate.evaluateFile({ file_path: file, old_string: 'Spec: draft', new_string: 'Spec: approved 2026-12-18 09:05 · criteria 0123456789ab' }).rule, 'no-unasked-approval');
  assert.strictEqual(gate.evaluateFile({ file_path: file, content: GOOD }), null);
  assert.strictEqual(gate.evaluateFile({ file_path: file.replace(/\.md$/, '.txt'), content: forged }), null);

  go(file, 'approve');
  const approved = read(file);
  assert.strictEqual(gate.evaluateFile({ file_path: file, content: approved.replace('backlog', 'later') }), null);
});

test('the hook blocks an unasked approval end to end and stays quiet otherwise', () => {
  const dir = tmp('bstack-spec-hook-');
  const transcript = path.join(dir, 't.jsonl');
  const prompt = (text) => fs.writeFileSync(transcript, JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { content: text } }) + '\n');
  const fire = (tool_name, tool_input) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: dir, transcript_path: transcript }), encoding: 'utf8' });

  prompt('sigue');
  let r = fire('Bash', { command: approveCmd });
  assert.strictEqual(r.status, 0);
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /bstack \[no-unasked-approval\]/);

  prompt('apruebo');
  assert.strictEqual(fire('Bash', { command: approveCmd }).stdout, '');

  // A session started by a program: the prompt says the word, but no person typed it.
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', promptSource: 'sdk', message: { content: 'apruebo' } }) + '\n');
  r = fire('Bash', { command: approveCmd });
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /no prompt typed by a person/);
  prompt('apruebo');

  r = fire('Write', { file_path: path.join(dir, 'spec.md'), content: 'Spec: approved 2026-12-18 09:05 · criteria 0123456789ab\n' });
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /by hand/);
  assert.strictEqual(fire('Write', { file_path: path.join(dir, 'notes.md'), content: 'The spec is approved.\n' }).stdout, '');
  assert.strictEqual(fire('Edit', { file_path: path.join(dir, 'a.ts'), old_string: 'a', new_string: 'b' }).stdout, '');
});

test('the script runs from the command line and its exit code says whether the spec is ready', () => {
  const file = specFile();
  let r = spawnSync(process.execPath, [SCRIPT, 'check', '--spec', file], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Spec: READY/);
  r = spawnSync(process.execPath, [SCRIPT, '--status', '--spec', file], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /Spec: DRAFT/);
  r = spawnSync(process.execPath, [SCRIPT, 'check'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /name the spec with --spec/);
});

test('a spec may name the phase of the plan it builds, and a Phase line that names none is refused', () => {
  const specs = require('../scripts/spec.js');
  const base = '# Export\n\nSpec: draft\n';
  assert.strictEqual(specs.phaseOf(base), null);
  assert.strictEqual(specs.phaseOf(base + 'Phase: P3\n'), 'P3');
  assert.strictEqual(specs.phaseOf(base + '**Phase:** `P12` of the prices plan\n'), 'P12');
  assert.strictEqual(specs.phaseOf(base + 'Phase: the third\n'), null);
  assert.ok(specs.problems(base + 'Phase: the third\n').some((b) => /`Phase:` line names no phase/.test(b)));
  assert.ok(!specs.problems(base + 'Phase: P3\n').some((b) => /Phase/.test(b)));
});

// A repository that keeps the client's record, with a spec in it.
function clientRepo(questions, config) {
  const root = tmp('bstack-spec-client-');
  fs.mkdirSync(path.join(root, '.git'));
  const rel = config && config.questions ? config.questions : 'docs/client/questions.md';
  if (config) { fs.mkdirSync(path.join(root, '.claude')); fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), JSON.stringify({ client: config })); }
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), '# What is still not known\n\n' + questions.map(([id, s]) => '## ' + id + '\nState: ' + s + '\nQuestion: q\n').join('\n'));
  fs.mkdirSync(path.join(root, 'docs', 'specs'), { recursive: true });
  return root;
}
const withRows = (rows) => GOOD.replace('| D3 | Name of the downloaded file | The date first | agent | internal |', rows.join('\n'));

test('with a client record, a client row cites a question that is still waiting', () => {
  const root = clientRepo([['Q-001', 'open'], ['Q-002', 'answered'], ['Q-003', 'decided']]);
  const file = path.join(root, 'docs', 'specs', 'export.md');
  const check = (rows) => { fs.writeFileSync(file, withRows(rows)); return go(file, 'check'); };

  assert.strictEqual(check(['| D3 | Whole or per product | Whole (Q-001, taken meanwhile) | client | C1 |', '| D4 | Who rejects | Who receives, Q-003 | client | C2 |']).code, 0);
  const none = check(['| D3 | Whole or per product | Whole, the star of the record | client | C1 |']);
  assert.strictEqual(none.code, 1);
  assert.match(none.lines.join('\n'), /D3 waits on the client and cites no question of docs\/client\/questions\.md/);
  assert.match(check(['| D3 | Whole or per product | Whole, see Q-999 | client | C1 |']).lines.join('\n'), /D3 waits on the client and cites no question/);
  const answered = check(['| D3 | Whole or per product | Whole (Q-002) | client | C1 |']);
  assert.match(answered.lines.join('\n'), /D3 waits on Q-002, which the client already answered/);
});

test('with a client record, an owner row that answers a question finds it no longer open', () => {
  const root = clientRepo([['AMB-256', 'open'], ['AMB-257', 'decided']], { questions: 'discovery/questions.md' });
  const file = path.join(root, 'docs', 'specs', 'export.md');
  fs.writeFileSync(file, withRows(['| D3 | What the reason is | Free text, not the list of AMB-256 | owner | C1 |']));
  const r = go(file, 'approve');
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /D3 is the owner's answer to AMB-256, which discovery\/questions\.md still has open/);
  assert.match(read(file), /^Spec: draft$/m);
  fs.writeFileSync(file, withRows(['| D3 | What happens to the order | It stays served, not as AMB-257 said | owner | C1 |']));
  assert.strictEqual(go(file, 'approve').code, 0);
});

test('without a client record nothing about the client is asked of a spec', () => {
  const root = tmp('bstack-spec-noclient-');
  fs.mkdirSync(path.join(root, '.git'));
  const file = path.join(root, 'export.md');
  fs.writeFileSync(file, withRows(['| D3 | Whole or per product | Whole, the star | client | C1 |']));
  assert.strictEqual(go(file, 'check').code, 0);
});

test('a project that names its client asks for a question from the first day, before there is a record', () => {
  const root = tmp('bstack-spec-newclient-');
  fs.mkdirSync(path.join(root, '.git'));
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), '{ "client": {} }');
  const file = path.join(root, 'export.md');
  fs.writeFileSync(file, withRows(['| D3 | Whole or per product | Whole, the star | client | C1 |']));
  assert.match(go(file, 'check').lines.join('\n'), /D3 waits on the client and cites no question of docs\/client\/questions\.md/);
  fs.writeFileSync(file, withRows(['| D3 | Whole or per product | Whole, the star | owner | C1 |']));
  assert.strictEqual(go(file, 'check').code, 0);
});

// A demo of the whole route, 2026-12-30: a spec whose three criteria were proven by tests could
// not be delivered until the owner waived a walk of nothing, while a fix like it asked for none.
test('a change of which no criterion is seen in the product has nothing to walk', () => {
  const { nothingToWalk } = require('../scripts/spec.js');
  assert.strictEqual(nothingToWalk([{ id: 'C1', proof: 'unit' }, { id: 'C2', proof: 'integration' }]), true);
  assert.strictEqual(nothingToWalk([{ id: 'C1', proof: 'unit' }, { id: 'C2', proof: 'walk' }]), false);
  assert.strictEqual(nothingToWalk([{ id: 'C1', proof: 'unit' }, { id: 'C2', proof: 'owner + unit' }]), false);
  // A criterion that does not say how it is proven is one somebody has to see.
  assert.strictEqual(nothingToWalk([{ id: 'C1', proof: null }]), false);
  assert.strictEqual(nothingToWalk([]), false);
  assert.strictEqual(nothingToWalk(undefined), false);
});
