'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const { parsePlan, contractOf, findPlan, openBlockers, renderStatus, run, UNTESTED_CAP, planProblems, MAX_PLAN_LINES } = require('../scripts/phase.js');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'phase.js');

// A plan written the way a Spanish-speaking repository would: free header text,
// bold IDs, fixed markers and states.
const PLAN = `# Plan - Quests añadidas

Signed: 2026-12-18

<!-- bstack:phases -->
| ID | Fase | Estado | Se ve en el juego |
|----|------|--------|-------------------|
| **P1** | Añadir una quest desde el menú | verified | Clic derecho, «Añadir»: sale la sección |
| **P2** | Contador por objetivo | built | El botón muestra 3/8 y sube al matar |
| **P3** | Estado Cumplido | planned | El botón se atenúa al completar |
| **P4** | Página de la ventana | planned | La página lista las quests añadidas |

<!-- bstack:verdicts -->
| Fecha | Fase | Cliente | Veredicto | Commit |
|-------|------|---------|-----------|--------|
| 2026-12-19 | P1 | Forever 1.60.1 | pass | a1b2c3d |

## P3 - Estado Cumplido

- Se ve: el botón se atenúa.
- Entra: el estado y su color.
- No entra: el sonido.
- Incierto: si el evento llega en combate.

## P4 - Página

Sin contrato todavía.
`;

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-phase-'));
function repoWith(planText, name = 'plan-quests.md') {
  const repo = tmp();
  fs.mkdirSync(path.join(repo, 'docs'));
  fs.writeFileSync(path.join(repo, 'docs', name), planText);
  return repo;
}
const read = (repo, name = 'plan-quests.md') => fs.readFileSync(path.join(repo, 'docs', name), 'utf8');
function gitRepoWith(planText) {
  const repo = repoWith(planText);
  const g = (...a) => spawnSync(GIT, a, { cwd: repo, encoding: 'utf8' });
  g('init', '-q');
  g('add', '-A');
  g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'plan');
  return repo;
}

test('a plan is read whatever language its headers are in', () => {
  const plan = parsePlan(PLAN);
  assert.deepStrictEqual(plan.errors, []);
  assert.strictEqual(plan.signed, '2026-12-18');
  assert.deepStrictEqual(plan.phases.map((p) => [p.id, p.state]), [['P1', 'verified'], ['P2', 'built'], ['P3', 'planned'], ['P4', 'planned']]);
  assert.deepStrictEqual(plan.verdicts, [{ date: '2026-12-19', phase: 'P1', client: 'Forever 1.60.1', verdict: 'pass', commit: 'a1b2c3d' }]);
});

test('free-text states, layer phases and bad IDs are plan errors', () => {
  const bad = PLAN
    .replace('| built |', '| 🟡 código listo, falta la prueba |')
    .replace('El botón se atenúa al completar', '—')
    .replace('**P4**', '**F4**');
  const { errors } = parsePlan(bad);
  assert.strictEqual(errors.length, 3);
  assert.match(errors[0], /P2 has state/);
  assert.match(errors[1], /P3 does not say what the owner will see/);
  assert.match(errors[2], /"F4" is not a phase ID/);
});

test('a plan without the marker or with a repeated ID is malformed', () => {
  assert.match(parsePlan('# Plan\n\n| ID |\n').errors[0], /no "<!-- bstack:phases -->" marker/);
  assert.ok(parsePlan(PLAN.replace('**P3**', '**P2**')).errors.some((e) => /P2 appears twice/.test(e)));
});

test('the contract of a phase is its own section and nothing else', () => {
  const plan = parsePlan(PLAN);
  const c = contractOf(plan, 'P3');
  assert.match(c, /^## P3 - Estado Cumplido/);
  assert.match(c, /Incierto: si el evento llega en combate\.$/);
  assert.doesNotMatch(c, /P4/);
  assert.strictEqual(contractOf(plan, 'P2'), '');
});

test('a phase opens when the plan is signed, the tree is clean and the cap has room', () => {
  assert.deepStrictEqual(openBlockers(parsePlan(PLAN), 'P3', []), []);
});

test('each missing condition is named when a phase cannot open', () => {
  const blockers = (text, id = 'P3', dirty = []) => openBlockers(parsePlan(text), id, dirty).join('\n');
  assert.match(blockers(PLAN.replace('Signed: 2026-12-18', '')), /not signed/);
  assert.match(blockers(PLAN, 'P3', [' M core/Quests.lua']), /1 uncommitted file/);
  assert.match(blockers(PLAN, 'P2'), /P2 is built, not planned/);
  assert.match(blockers(PLAN, 'P9'), /P9 is not in the phases table/);
  assert.match(blockers(PLAN.replace(/## P3[\s\S]*?(?=## P4)/, '')), /P3 has no contract/);
  assert.match(blockers(PLAN.replace('| built |', '| done |')), /plan: .*P2 has state "done"/);
});

test('the third phase does not open while two are built and not tested', () => {
  assert.strictEqual(UNTESTED_CAP, 2);
  const two = PLAN.replace('| Estado Cumplido | planned |', '| Estado Cumplido | built |');
  const blockers = openBlockers(parsePlan(two), 'P4', []).join('\n');
  assert.match(blockers, /2 phases are built and not tested \(P2, P3\); the cap is 2/);
});

test('status answers where the milestone stands', () => {
  const out = renderStatus(parsePlan(PLAN), 'docs/plan-quests.md');
  assert.match(out, /^Plan: docs\/plan-quests\.md \(signed 2026-12-18\)/);
  assert.match(out, /Built, not tested: 1 of 2 allowed \(P2\)/);
  assert.match(out, /Next to test: P2 - El botón muestra 3\/8/);
  assert.match(out, /Next to open: P3$/m);
  assert.match(out, /Last verdict: 2026-12-19 P1 pass \(Forever 1\.60\.1, a1b2c3d\)/);
});

test('set changes one cell and leaves the rest of the plan alone', () => {
  const repo = repoWith(PLAN);
  const r = run(['set', 'P3', 'built', '--repo', repo]);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.out, 'P3: planned -> built');
  assert.strictEqual(read(repo), PLAN.replace('| Estado Cumplido | planned |', '| Estado Cumplido | built |'));
});

test('set cannot mark a phase verified or waived', () => {
  const repo = repoWith(PLAN);
  assert.strictEqual(run(['set', 'P2', 'verified', '--repo', repo]).code, 2);
  assert.strictEqual(read(repo), PLAN);
});

test('a pass verdict verifies the phase and adds its row', () => {
  const repo = repoWith(PLAN);
  const r = run(['verdict', 'P2', 'pass', '--client', 'Forever 1.60.1', '--date', '2026-12-20', '--repo', repo]);
  assert.strictEqual(r.code, 0);
  assert.match(r.out, /Built and not tested: 0 of 2/);
  assert.match(r.out, /\nNext to open: P3 "Estado Cumplido", in a new session, not this one\. End the session with one line/);
  const plan = parsePlan(read(repo));
  assert.strictEqual(plan.phases[1].state, 'verified');
  assert.deepStrictEqual(plan.verdicts[1], { date: '2026-12-20', phase: 'P2', client: 'Forever 1.60.1', verdict: 'pass', commit: '-' });
  assert.match(read(repo), /a1b2c3d \|\n\| 2026-12-20 \| P2 /, 'the row goes at the end of the verdicts table');
});

test('a failed test leaves the phase built, so it still counts against the cap', () => {
  const repo = repoWith(PLAN);
  const r = run(['verdict', 'P2', 'fail', '--client', 'Retail 12.1.7', '--note', 'el contador no sube | en grupo', '--date', '2026-12-20', '--repo', repo]);
  const plan = parsePlan(read(repo));
  assert.strictEqual(plan.phases[1].state, 'built');
  assert.strictEqual(plan.verdicts[1].verdict, 'fail - el contador no sube \\| en grupo');
  assert.doesNotMatch(r.out, /Next to open/, 'after a fail the session fixes it, it does not end');
  assert.deepStrictEqual(plan.errors, []);
});

test('a waiver needs the reason and a test verdict needs the client', () => {
  const repo = repoWith(PLAN);
  assert.strictEqual(run(['verdict', 'P2', 'waived', '--repo', repo]).code, 2);
  assert.strictEqual(run(['verdict', 'P2', 'pass', '--repo', repo]).code, 2);
  assert.strictEqual(run(['verdict', 'P3', 'pass', '--client', 'x', '--repo', repo]).code, 1, 'P3 is not built');
  assert.strictEqual(read(repo), PLAN);
  assert.strictEqual(run(['verdict', 'P2', 'waived', '--note', 'solo se ve en mazmorra', '--repo', repo]).code, 0);
  assert.strictEqual(parsePlan(read(repo)).phases[1].state, 'waived');
});

test('the verdicts table is created when the plan has none', () => {
  const repo = repoWith(PLAN.replace(/<!-- bstack:verdicts -->[\s\S]*?a1b2c3d \|\n/, ''));
  run(['verdict', 'P2', 'pass', '--client', 'Forever', '--date', '2026-12-20', '--repo', repo]);
  const plan = parsePlan(read(repo));
  assert.deepStrictEqual(plan.errors, []);
  assert.strictEqual(plan.verdicts.length, 1);
  assert.strictEqual(plan.verdicts[0].phase, 'P2');
  assert.strictEqual(plan.phases.length, 4);
});

test('CRLF line endings survive a write', () => {
  const repo = repoWith(PLAN.replace(/\n/g, '\r\n'));
  run(['set', 'P3', 'built', '--repo', repo]);
  const text = read(repo);
  assert.ok(!/[^\r]\n/.test(text));
  assert.strictEqual(parsePlan(text).phases[2].state, 'built');
});

test('a malformed plan is not written to', () => {
  const bad = PLAN.replace('| verified |', '| ✅ |');
  const repo = repoWith(bad);
  assert.strictEqual(run(['set', 'P3', 'built', '--repo', repo]).code, 1);
  assert.strictEqual(read(repo), bad);
});

test('the plan is found without naming it; a finished plan does not compete with the open one', () => {
  const done = PLAN.replace(/\| (built|planned) \|/g, '| verified |');
  const repo = repoWith(PLAN);
  fs.writeFileSync(path.join(repo, 'docs', 'plan-m1.md'), done);
  fs.writeFileSync(path.join(repo, 'docs', 'notes.md'), '# no table here\n');
  assert.strictEqual(path.basename(findPlan(repo)), 'plan-quests.md');
  fs.writeFileSync(path.join(repo, 'docs', 'plan-other.md'), PLAN);
  assert.throws(() => findPlan(repo), /more than one plan is open \(docs\/plan-other\.md, docs\/plan-quests\.md\)/);
  assert.strictEqual(path.basename(findPlan(repo, 'docs/plan-m1.md')), 'plan-m1.md');
  assert.strictEqual(run(['status', '--repo', tmp()]).code, 1);
});

test('from the command line: open checks the real tree and prints only the contract', () => {
  const repo = gitRepoWith(PLAN);
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, '--repo', repo], { encoding: 'utf8' });

  let r = cli('open', 'P3');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /P3 is open/);
  assert.match(r.stdout, /Incierto: si el evento llega en combate/);
  assert.doesNotMatch(r.stdout, /Sin contrato todavía/);

  r = cli('set', 'P3', 'built');
  assert.strictEqual(r.status, 0, r.stderr);
  r = cli('open', 'P4');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /the cap is 2/);
  assert.match(r.stderr, /1 uncommitted file/);

  r = cli('verdict', 'P2', 'pass', '--client', 'Forever 1.60.1');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(read(repo), /\| P2 \| Forever 1\.60\.1 \| pass \| [0-9a-f]{7,} \|/);

  assert.strictEqual(cli('nonsense').status, 2);
});

// ---------------------------------------------------------------- the skill

// The procedure of a phase is in the steps that do each part: whats-next opens it, open-pr marks
// it built, prove-it-works records the verdict.
test('the steps that work a phase give only commands the script takes, and the model can open them', () => {
  const read = (s) => fs.readFileSync(path.join(__dirname, '..', 'skills', s, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const parts = ['whats-next', 'open-pr', 'prove-it-works'].map(read);
  for (const p of parts) assert.doesNotMatch(p[1], /disable-model-invocation/, 'pull hands the verdict to prove-it-works, and the owner opens a phase with a sentence');
  const m = [null, null, parts.map((p) => p[2]).join('\n')];
  for (const s of [...m[2].matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)]) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', s[1])), s[1] + ' exists');
  }
  // Every "phase.js <words>" in the body, run against a real plan: none is a usage error.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-phase-skill-'));
  fs.mkdirSync(path.join(dir, 'docs'));
  const cmds = [...m[2].matchAll(/phase\.js"? ((?:status|open|set|verdict)[^\n`]*)/g)].map((c) => c[1].trim());
  for (const name of ['status', 'open', 'set', 'verdict']) assert.ok(cmds.some((c) => c.startsWith(name)), name + ' is in the skill');
  for (const c of cmds) {
    fs.writeFileSync(path.join(dir, 'docs', 'plan.md'), PLAN);
    const argv = (c.match(/"[^"]*"|\S+/g) || []).map((w) => w.replace(/^"|"$/g, '')).map((w) => (w === 'P3' && /^verdict/.test(c) ? 'P2' : w));
    const r = run([...argv, '--repo', dir]);
    assert.notStrictEqual(r.code, 2, c + ' -> ' + r.out);
  }
});

test('open tells what to do with each blocker, and never to stash the owner\'s work', () => {
  const out = openBlockers(parsePlan(PLAN.replace('Signed: 2026-12-18', '')), 'P3', [' M core/Quests.lua', '?? notes.txt']).join('\n');
  assert.match(out, /ask the owner to sign it/);
  assert.match(out, /2 uncommitted file\(s\) \(core\/Quests\.lua, notes\.txt\)/);
  assert.match(out, /do not commit, stash or discard them/);
  assert.doesNotMatch(out, /stash first/);
});

test('from the command line: a verdict is refused while code is not committed; the plan itself may be', () => {
  const repo = gitRepoWith(PLAN);
  fs.writeFileSync(path.join(repo, 'core.lua'), 'x');
  const cli = (...a) => spawnSync(process.execPath, [SCRIPT, ...a, '--repo', repo], { encoding: 'utf8' });
  const refused = cli('verdict', 'P2', 'pass', '--client', 'Forever 1.60.1');
  assert.strictEqual(refused.status, 1);
  assert.match(refused.stderr + refused.stdout, /1 file\(s\) besides the plan are not committed \(core\.lua\)/);
  assert.doesNotMatch(read(repo), /\| P2 \| Forever/);
  spawnSync(GIT, ['add', '-A'], { cwd: repo });
  spawnSync(GIT, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'code'], { cwd: repo });
  fs.appendFileSync(path.join(repo, 'docs', 'plan-quests.md'), '\n');
  const ok = cli('verdict', 'P2', 'pass', '--client', 'Forever 1.60.1');
  assert.strictEqual(ok.status, 0, ok.stderr + ok.stdout);
});

// ---------------------------------------------------------------- check and sign

const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', 'skills', 'plan-milestone', 'template.md'), 'utf8').replace(/\r\n/g, '\n');

test('check: the template of the plan-milestone skill is fit to be signed', () => {
  assert.deepStrictEqual(planProblems(parsePlan(TEMPLATE)), []);
  const repo = repoWith(TEMPLATE);
  assert.strictEqual(run(['check', '--repo', repo]).code, 0);
  assert.strictEqual(read(repo), TEMPLATE, 'check writes nothing');
});

test('check: an open phase needs a contract of four lines; a finished one is history', () => {
  const problems = planProblems(parsePlan(PLAN));
  assert.strictEqual(problems.length, 2, problems.join('\n'));
  assert.match(problems[0], /P2 has no contract/);          // built
  assert.match(problems[1], /P4: its contract has 0 of 4/);  // planned, prose instead of lines
  const empty = TEMPLATE.replace('- Uncertain: nothing.', '- Uncertain:');
  assert.match(planProblems(parsePlan(empty))[0], /P2: its contract has 3 of 4/);
});

test('check: a decision without an answer blocks the signature, whoever decides it', () => {
  for (const blank of ['', '⬜', '—', '?']) {
    const p = planProblems(parsePlan(TEMPLATE.replace('In the context menu, 2026-12-18', blank)));
    assert.strictEqual(p.length, 1, JSON.stringify(blank));
    assert.match(p[0], /decision D1 has no answer/);
  }
  const none = TEMPLATE.replace(/<!-- bstack:decisions -->[\s\S]*?\n\n/, '\n');
  assert.deepStrictEqual(planProblems(parsePlan(none)), [], 'a plan with no decisions table is allowed');
});

test('check: the plan has a ceiling, and verdict rows do not count against it', () => {
  const pad = '\n' + 'A line of test script.\n'.repeat(MAX_PLAN_LINES);
  assert.match(planProblems(parsePlan(TEMPLATE + pad)).join('\n'), /the ceiling is 200/);
  const rows = '| 2026-12-19 | P1 | x | fail | a1b2c3d |\n'.repeat(MAX_PLAN_LINES);
  const many = TEMPLATE.replace('|------|-------|--------|---------|--------|\n', (m) => m + rows);
  assert.deepStrictEqual(planProblems(parsePlan(many)), []);
});

test('sign: refuses a plan that is not fit, writes the line once it is, and re-signs with a new date', () => {
  const repo = repoWith(TEMPLATE.replace('- Uncertain: nothing.', ''));
  const refused = run(['sign', '--repo', repo, '--date', '2026-12-18']);
  assert.strictEqual(refused.code, 1);
  assert.doesNotMatch(read(repo), /Signed:/);

  fs.writeFileSync(path.join(repo, 'docs', 'plan-quests.md'), TEMPLATE.replace(/\n/g, '\r\n'));
  assert.strictEqual(run(['sign', '--repo', repo, '--date', '2026-12-18']).code, 0);
  const signed = read(repo);
  assert.match(signed, /\r\nSigned: 2026-12-18\r\n\r\n<!-- bstack:phases -->\r\n/);
  assert.strictEqual(parsePlan(signed).signed, '2026-12-18');
  assert.strictEqual(signed.replace(/Signed: 2026-12-18\r\n\r\n/, ''), TEMPLATE.replace(/\n/g, '\r\n'), 'nothing else changed');

  const again = run(['sign', '--repo', repo, '--date', '2026-12-20']);
  assert.match(again.out, /signed 2026-12-20 \(was 2026-12-18\)/);
  assert.strictEqual(read(repo).match(/Signed:/g).length, 1);
});

test('the plan-milestone skill is valid, its files exist and every command it gives is one the script takes', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'skills', 'plan-milestone', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(m, 'frontmatter block');
  assert.match(m[1], /^name: plan-milestone$/m);
  assert.match(m[1], /^description: .*\bUse when\b/m);
  assert.ok(m[2].split('\n').length <= 90, 'at most 90 lines');
  for (const s of [...m[2].matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)]) assert.ok(fs.existsSync(path.join(__dirname, '..', s[1])), s[1]);
  for (const s of [...m[2].matchAll(/\$\{CLAUDE_SKILL_DIR\}\/([\w./-]+)/g)]) assert.ok(fs.existsSync(path.join(__dirname, '..', 'skills', 'plan-milestone', s[1])), s[1]);
  const cmds = [...m[2].matchAll(/phase\.js"? (status|check|sign|open|set|verdict)\b/g)].map((c) => c[1]);
  for (const name of ['status', 'check', 'sign']) assert.ok(cmds.includes(name), name + ' is in the skill');
  assert.ok(!cmds.includes('open'), 'planning does not open a phase');
  // The signature comes after the check and after asking, never before.
  const steps = text.split('\n').filter((l) => /^## \d+\. /.test(l)).map((l) => l.replace(/^## \d+\. /, ''));
  assert.deepStrictEqual(steps, ['Read before asking', 'Attack the premise', 'Interview in rounds', 'Sort what is left unknown',
    'Cut into phases', 'Write the plan', 'Check, and ask for the signature', 'Changing a signed plan']);
});

// Spotter, 2026-12-17: D21 was left blank and the phase built on it (P2) did not mention it.
test('check: a decision without an answer that no contract names is called out by its ID', () => {
  const blank = TEMPLATE.replace('In the context menu, 2026-12-18', '');
  assert.match(planProblems(parsePlan(blank))[0], /No phase names D1: write it in the "uncertain" line/);
  const named = blank.replace('- Uncertain: nothing.', '- Uncertain: where the entry point lives (D1).');
  const p = planProblems(parsePlan(named));
  assert.strictEqual(p.length, 1);
  assert.match(p[0], /decision D1 has no answer/);
  assert.doesNotMatch(p[0], /No phase names/);
  assert.match(planProblems(parsePlan(blank.replace('nothing.', 'see D12.')))[0], /No phase names D1/, 'D12 is not D1');
});

test('a plan kept in docs/plan is found too, and the web layer finds the same one', () => {
  const repo = tmp();
  fs.mkdirSync(path.join(repo, 'docs', 'plan'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs', 'plan', 'iteration-03.md'), PLAN);
  fs.writeFileSync(path.join(repo, 'docs', 'plan', 'iteration-02.md'), '# an older plan, with no phases table\n');
  assert.strictEqual(path.basename(findPlan(repo)), 'iteration-03.md');
  // The layer reads the plan with its own copy of these rules: they must agree.
  const layer = require('../scripts/lib/plan.js');
  const seen = layer.find(repo);
  assert.strictEqual(seen.file, findPlan(repo));
  const core = parsePlan(PLAN);
  assert.deepStrictEqual(seen.phases.map((p) => [p.id, p.state]), core.phases.map((p) => [p.id, p.state]));
  assert.strictEqual(seen.signed, core.signed);
  assert.strictEqual(layer.UNTESTED_CAP, UNTESTED_CAP);
  assert.strictEqual(layer.PHASES_MARK, require('../scripts/phase.js').PHASES_MARK);
});

test('a phases table inside a code fence is an example, not the plan of the repository', () => {
  // bstack, 2026-12-20: its README shows a plan in a fenced block, with P2 `built`, and the
  // repository has no plan. Every session opened there was told to ask for the verdict of P2.
  const fenced = '# A tool\n\nA plan looks like this:\n\n```markdown\n' + PLAN + '\n```\n\nMore text.\n';
  const repo = tmp();
  fs.writeFileSync(path.join(repo, 'README.md'), fenced);
  assert.throws(() => findPlan(repo), /no plan with a/);
  const layer = require('../scripts/lib/plan.js');
  assert.strictEqual(layer.find(repo), null);
  assert.match(parsePlan(fenced).errors.join('; '), /no "<!-- bstack:phases -->" marker/);
  // A plan that shows an example before its own table is read from its own table.
  const real = PLAN.replace('| built |', '| verified |').replace('| **P3** | Estado Cumplido | planned |', '| **P3** | Estado Cumplido | built |');
  const both = '~~~\n' + PLAN + '\n~~~\n\n' + real;
  fs.mkdirSync(path.join(repo, 'docs'));
  fs.writeFileSync(path.join(repo, 'docs', 'plan-quests.md'), both);
  assert.strictEqual(path.basename(findPlan(repo)), 'plan-quests.md');
  const states = (phases) => phases.map((p) => p.state).join(' ');
  assert.strictEqual(states(parsePlan(both).phases), 'verified verified built planned');
  assert.strictEqual(states(layer.find(repo).phases), 'verified verified built planned');
  assert.strictEqual(parsePlan(both).verdicts.length, 1, 'the verdicts of the example are not the verdicts of the plan');
});
