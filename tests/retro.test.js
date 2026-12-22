'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  retroDir, logFile, lastEntry, cleanPrompt, isGoAhead, digestSession, feedbackMemories, installedPieces, collect, render, parseArgs, entrySkeleton, checkLog,
} = require('../scripts/retro-evidence.js');
const { slugFor, rows, FIGURES, projectsDir } = require('../scripts/scoreboard.js');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'retro-evidence.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-retro-'));

test('the learn-from-mistakes skill is valid and can only be opened by the owner', () => {
  const text = fs.readFileSync(path.join(ROOT, 'skills', 'learn-from-mistakes', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(m, 'frontmatter block');
  assert.match(m[1], /^name: learn-from-mistakes$/m);
  assert.match(m[1], /^description: .*\bUse when\b/m);
  assert.match(m[1], /^disable-model-invocation: true$/m);
  assert.ok(m[2].split('\n').length <= 85, 'at most 85 lines');
  for (const flag of [...m[2].matchAll(/retro-evidence\.js[^\n`]*?(--[a-z-]+)(?= |`|$)/gm)].map((x) => x[1])) {
    assert.doesNotThrow(() => parseArgs(flag === '--repo' ? ['--repo', '.'] : [flag]), flag);
  }
  for (const s of [...m[2].matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)]) {
    assert.ok(fs.existsSync(path.join(ROOT, s[1])), s[1] + ' exists');
  }
});

test('the log lives outside any repository unless the owner says otherwise', () => {
  assert.strictEqual(retroDir({}), path.join(os.homedir(), '.claude', 'bstack', 'retros'));
  assert.strictEqual(retroDir({ BSTACK_RETRO_DIR: 'X' }), 'X');
  assert.strictEqual(logFile(path.join('a', 'Spotter'), 'X'), path.join('X', 'Spotter.md'));
});

test('finds the last entry of a log', () => {
  const log = '# Retros\n\n## 2026-11-01\n\nold\n\n## 2026-12-16\n\nWindow: x\n| Change |\n';
  const e = lastEntry(log);
  assert.strictEqual(e.date, '2026-12-16');
  assert.match(e.text, /^## 2026-12-16\n\nWindow: x/);
  assert.strictEqual(lastEntry('# Retros\n'), null);
});

test('a prompt is reduced to what the owner typed', () => {
  const content = [
    { type: 'text', text: '<ide_opened_file>The user opened plan.md in the IDE.</ide_opened_file>' },
    { type: 'image', source: {} },
    { type: 'text', text: 'sigue  sin\nmostrar <pasted_content id="2b8d">' + 'x'.repeat(500) + '</pasted_content>' },
  ];
  assert.strictEqual(cleanPrompt(content), '[image] sigue sin mostrar [pasted 500 chars]');
  assert.strictEqual(cleanPrompt('<command-name>/bstack-wow:pull</command-name><command-message>pull</command-message>'), '/bstack-wow:pull');
});

test('bare go-aheads are told apart from short reports', () => {
  for (const t of ['si', 'sí, dale', 'ok', 'hecho', 'sigamos con eso']) assert.ok(isGoAhead(t), t);
  for (const t of ['no funciona', 'aun no funciona', 'haz commit', 'sí, añade el veredicto a pull y commitea']) assert.ok(!isGoAhead(t), t);
});

const human = (text, ts = '2026-12-10T10:00:00Z') => ({ type: 'user', timestamp: ts, origin: { kind: 'human' }, message: { content: [{ type: 'text', text }] } });
const says = (...blocks) => ({ type: 'assistant', message: { content: blocks } });
const text = (t) => ({ type: 'text', text: t });
const use = (name, input) => ({ type: 'tool_use', name, input });

test('a session digest keeps prompts, blocks, verdicts and what was used', () => {
  const d = digestSession([
    human('no funciona el borde'),
    human('ok'),
    human('/bstack-wow:pull'),
    says(use('Skill', { skill: 'bstack-wow:ready-check' }), use('Agent', { subagent_type: 'bstack-wow:scribe' }), use('Agent', {})),
    { type: 'user', timestamp: '2026-12-10T10:01:00Z', message: { content: [{ type: 'tool_result', is_error: true, content: 'PreToolUse:Bash hook error: bstack [no-push]: blocked.' }] } },
    { type: 'system', subtype: 'stop_hook_summary', hookErrors: ['bstack-wow [deploy-before-test]: you asked'] },
    says(text('Pull verdict: fail - R3 no hace ping\n\nLo miro.')),
    says(text('Pull verdict: pass')),
    { ...says(use('Skill', { skill: 'pull' })), isSidechain: true },
    // The form of now: the verdict is what `proof.js record` printed, not a line of the agent.
    { type: 'user', timestamp: '2026-12-10T10:02:00Z', message: { content: [{ type: 'tool_result', content: '  not met  C2  step 4 on forever ("C2: ¿El botón dice 3/5?"): dice 2/5\nVerdict: FAIL - 1 of 2 criteria met, proven by the owner in the game on forever; 1 not met, 0 defect(s).' }] } },
    { type: 'user', timestamp: '2026-12-10T10:03:00Z', message: { content: [{ type: 'tool_result', content: 'Verdict: PASS - 2 of 2 criteria met, proven by the owner in the game on forever (answered 2026-12-10 10:02).' }] } },
    { type: 'user', timestamp: '2026-12-10T10:04:00Z', message: { content: [{ type: 'tool_result', content: 'Verdict: WAITING - the script was walked halfway. Nothing was recorded.' }] } },
  ]);
  assert.deepStrictEqual(d.prompts, ['no funciona el borde', '/bstack-wow:pull']);
  assert.strictEqual(d.goAheads, 1);
  assert.deepStrictEqual(d.blocks, { 'no-push': 1, 'deploy-before-proof': 1 });
  assert.deepStrictEqual(d.fails, ['Pull verdict: fail - R3 no hace ping', 'not met C2 step 4 on forever ("C2: ¿El botón dice 3/5?"): dice 2/5']);
  assert.strictEqual(d.passes, 2);
  assert.deepStrictEqual(d.incompletes, ['Verdict: WAITING - the script was walked halfway. Nothing was recorded.']);
  assert.deepStrictEqual(d.skills, { pull: 1, 'ready-check': 1 });
  assert.deepStrictEqual(d.agents, { scribe: 1, 'general-purpose': 1 });
});

test('long prompts are cut', () => {
  const d = digestSession([human('a'.repeat(500))]);
  assert.strictEqual(d.prompts[0].length, 180);
});

test('reads only the feedback memories changed in the window', () => {
  const dir = tmp();
  const mem = (name, type, modified) => fs.writeFileSync(path.join(dir, name + '.md'),
    '---\nname: ' + name + '\ndescription: "about ' + name + '"\nmetadata:\n  type: ' + type + '\n  modified: ' + modified + '\n---\n\nbody\n');
  mem('new-rule', 'feedback', '2026-12-15T10:00:00Z');
  mem('old-rule', 'feedback', '2026-10-01T10:00:00Z');
  mem('status', 'project', '2026-12-15T10:00:00Z');
  fs.writeFileSync(path.join(dir, 'MEMORY.md'), '- index\n');
  assert.deepStrictEqual(feedbackMemories(dir, Date.parse('2026-12-01')), [{ name: 'new-rule', date: '2026-12-15', description: 'about new-rule' }]);
  assert.deepStrictEqual(feedbackMemories(path.join(dir, 'missing'), 0), []);
});

test('lists the pieces this checkout ships', () => {
  const p = installedPieces(ROOT);
  for (const s of ['learn-from-mistakes', 'prove-it-works', 'run-checks', 'fix']) assert.ok(p.skills.includes(s), s);
  for (const a of ['report-writer', 'wow-api-researcher', 'screen-reviewer']) assert.ok(p.agents.includes(a), a);
  for (const r of ['no-push', 'no-ai-attribution', 'no-unbounded-read', 'deploy-before-proof']) assert.ok(p.rules.includes(r), r);
});

function fixture() {
  const base = tmp();
  const repo = path.join(base, 'MyAddon');
  const projects = path.join(base, 'projects');
  const retros = path.join(base, 'retros');
  const dir = path.join(projects, slugFor(repo));
  fs.mkdirSync(repo);
  fs.mkdirSync(dir, { recursive: true });
  const write = (name, records) => fs.writeFileSync(path.join(dir, name + '.jsonl'), records.map((r) => JSON.stringify({ parentUuid: null, ...r })).join('\n') + '\n');
  write('old', [human('antes de la ventana', '2026-11-01T10:00:00Z')]);
  write('a', [human('primero', '2026-12-10T10:00:00Z'), human('segundo', '2026-12-10T10:05:00Z')]);
  write('b', [human('tercero', '2026-12-12T10:00:00Z'), says(use('Skill', { skill: 'retro' }))]);
  return { repo, projects, retros };
}
const opts = (f, more = {}) => ({ now: Date.parse('2026-12-16'), since: null, maxPrompts: 150, projectsRoot: f.projects, retroRoot: f.retros, pluginRoot: ROOT, ...more });

test('without a log the window is the last 30 days', () => {
  const f = fixture();
  const e = collect(f.repo, opts(f));
  assert.strictEqual(e.days, 30);
  assert.strictEqual(e.sessions.length, 2);
  assert.strictEqual(e.promptCount, 3);
  const out = render(e);
  assert.match(out, /no earlier retro/);
  assert.match(out, /- primero\n\s+- segundo/);
  assert.ok(!out.includes('antes de la ventana'));
  assert.match(out, /skills: .*prove-it-works/);
  assert.ok(!/no use in the window:\n\s+skills: [^\n]*retro/.test(out), 'retro was used');
});

test('with a log the window starts at its last entry', () => {
  const f = fixture();
  fs.mkdirSync(f.retros);
  fs.writeFileSync(path.join(f.retros, 'MyAddon.md'), '## 2026-12-11\n\nWindow: x\n');
  const e = collect(f.repo, opts(f));
  assert.strictEqual(e.sessions.length, 1);
  assert.match(render(e), /Last entry:\n\s+## 2026-12-11/);
});

test('the cap keeps the newest prompts and says how many it left out', () => {
  const f = fixture();
  const e = collect(f.repo, opts(f, { maxPrompts: 2 }));
  assert.strictEqual(e.omitted, 1);
  const out = render(e);
  assert.ok(!out.includes('- primero'));
  assert.match(out, /- segundo/);
  assert.match(out, /the 1 oldest left out/);
});

test('a repository with no transcripts says so', () => {
  const f = fixture();
  const e = collect(path.join(f.repo, '..', 'Other'), opts(f));
  assert.match(render(e), /No transcripts found/);
});

test('arguments are checked', () => {
  assert.strictEqual(parseArgs(['--since', '2026-12-01']).since, Date.parse('2026-12-01'));
  assert.throws(() => parseArgs(['--since', 'ayer']));
  assert.throws(() => parseArgs(['--nope']));
});

test('runs against this repository', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--repo', ROOT, '--max-prompts', '3'], { encoding: 'utf8', env: { ...process.env, BSTACK_RETRO_DIR: tmp() } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /bstack retro evidence · bstack/);
});

// ---- the log entry ----

// Spotter, 2026-12-16, the first real retro: two of its five figures were not scoreboard figures,
// so the next retro could not look back on them.
const SPOTTER_ENTRY = `## 2026-12-16

Window: 2026-11-16 → 2026-12-16, 35 sessions.
Scoreboard: Commits (active days) 58 (4)

| Change | Level | Figure it should move | Value today |
|---|---|---|---|
| the scoreboard prints what filled the context | 3 | Sessions over 150k tokens | 29 of 35 |
| pull skill step 2, a control table | 4 | Fix commits, share of all; owner prompts of the kind "en el diseño lo veo como..." | 9 %; 3 prompts |
| push only when the owner's prompt asks | 1 | Hook blocks: no-push | 0 |
| AGENTS.md without related-addons/ | 1 | Lines of AGENTS.md (ceiling 150) | 147 |

Looked back: first retro, nothing to look back on.
`;

test('check-log marks the figures the next retro cannot measure, and accepts one that brings its command', () => {
  const out = checkLog({ date: '2026-12-16', text: SPOTTER_ENTRY });
  assert.match(out, /^Entry of 2026-12-16: 4 change\(s\), 2 figure\(s\) the next retro cannot measure\./);
  assert.match(out, /  ok  Sessions over 150k tokens/);
  assert.match(out, /  ok  Hook blocks: no-push/);
  assert.match(out, /  \?   owner prompts of the kind .*add the command that prints it/);
  assert.match(out, /  \?   Lines of AGENTS\.md/);
  const fixed = checkLog({ date: '2026-12-16', text: SPOTTER_ENTRY.replace('Lines of AGENTS.md (ceiling 150)', 'Lines of AGENTS.md, `wc -l AGENTS.md`') });
  assert.match(fixed, /1 figure\(s\)/);
  assert.match(fixed, /  ok  Lines of AGENTS\.md, `wc -l AGENTS\.md` \(measured by its own command\)/);
  assert.match(checkLog(null), /no entry yet/);
});

test('every figure the scoreboard prints is one check-log accepts', () => {
  const zero = { commits: 0, activeDays: 0, fixes: 0, tags: 0, tagsFixedSoon: 0, aiTrailers: 0 };
  const none = { sessions: 0, prompts: 0, medianPeakContext: 0, bigSessions: 0, bigResults: 0, pass: 0, fail: 0, blocks: {} };
  const labels = rows({ git: { now: zero, before: zero }, sessions: { now: none, before: none } }, 150000).map((r) => r[0]);
  assert.strictEqual(labels.length, FIGURES.length);
  for (const l of labels) assert.ok(FIGURES.some((re) => re.test(l)), l);
});

test('the entry skeleton carries the window, the sessions and the scoreboard line', () => {
  const e = { logFile: 'X/Spotter.md', now: Date.parse('2026-12-17T10:00:00Z'), since: Date.parse('2026-12-16T00:00:00Z'), sessions: [1, 2, 3], last: { date: '2026-12-16' } };
  const out = entrySkeleton(e, 'Fix commits, share of all 9 %');
  assert.match(out, /^Append this to X\/Spotter\.md/);
  assert.match(out, /\n## 2026-12-17\n\nWindow: 2026-12-16 → 2026-12-17, 3 sessions\.\nScoreboard: Fix commits, share of all 9 %\n/);
  assert.match(out, /\| Change \| Level \| Figure it should move \| Value today \|/);
  assert.match(out, /Looked back: <one line per change of the 2026-12-16 entry/);
  assert.match(entrySkeleton({ ...e, last: null, sessions: null }, 'x'), /0 sessions\.[\s\S]*Looked back: first retro/);
});

test('the transcripts folder can be pointed elsewhere', () => {
  assert.strictEqual(projectsDir({}), path.join(os.homedir(), '.claude', 'projects'));
  assert.strictEqual(projectsDir({ BSTACK_PROJECTS_DIR: 'X' }), 'X');
});
