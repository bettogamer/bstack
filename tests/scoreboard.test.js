'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { rows,
  isFix, hasAiTrailer, summarizeGit, slugFor, verdictOf, recordedVerdictOf, summarizeSession, summarizeSessions, median, parseArgs, targetOf, contextLines,
} = require('../scripts/scoreboard.js');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'scoreboard.js');
const day = (n) => Date.UTC(2026, 11, n);
const commit = (n, subject, body = '') => ({ date: day(n), subject, body });

test('recognises fix commits by their conventional prefix', () => {
  assert.ok(isFix('fix: nil on reload'));
  assert.ok(isFix('fix(ui): border'));
  assert.ok(isFix('fix(wow)!: change the gate'));
  assert.ok(!isFix('feat: fix the layout'));
  assert.ok(!isFix('fixture: add data'));
});

test('finds AI attribution with the same patterns the hook blocks', () => {
  assert.ok(hasAiTrailer('feat: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>'));
  assert.ok(!hasAiTrailer('feat: x\n\nCo-Authored-By: Ana <ana@example.com>'));
});

test('git figures count only the window', () => {
  const commits = [
    commit(1, 'feat: old'),
    commit(10, 'feat: a'),
    commit(10, 'fix: b'),
    commit(12, 'docs: c', 'Co-Authored-By: Claude <noreply@anthropic.com>'),
    commit(20, 'feat: later'),
  ];
  const g = summarizeGit(commits, [], day(5), day(15));
  assert.deepStrictEqual(g, { commits: 3, activeDays: 2, fixes: 1, aiTrailers: 1, tags: 0, tagsFixedSoon: 0 });
});

test('a tag counts as fixed soon only when a fix lands within 48 hours', () => {
  const commits = [commit(11, 'fix: after v1'), commit(18, 'fix: long after v2'), commit(13, 'feat: not a fix')];
  const tags = [{ name: 'v1', date: day(10) }, { name: 'v2', date: day(12) }];
  const g = summarizeGit(commits, tags, day(5), day(15));
  assert.strictEqual(g.tags, 2);
  assert.strictEqual(g.tagsFixedSoon, 1);
});

test('a fix just outside the window still counts against a tag inside it', () => {
  const g = summarizeGit([commit(16, 'fix: next day')], [{ name: 'v1', date: day(14) + 1 }], day(5), day(15));
  assert.strictEqual(g.commits, 0);
  assert.strictEqual(g.tagsFixedSoon, 1);
});

test('the transcript folder name replaces every non-alphanumeric character', () => {
  // A path that is absolute on the machine running the test: a Windows path is relative on macOS.
  const slug = slugFor(path.resolve(path.sep, 'Users', 'Some User', 'my.repo_1'));
  assert.match(slug, /^[a-zA-Z0-9-]+$/);
  assert.ok(slug.endsWith('-Users-Some-User-my-repo-1'), slug);
});

const human = (text, ts) => ({ type: 'user', timestamp: ts, origin: { kind: 'human' }, message: { content: [{ type: 'text', text }] } });
const assistant = (input, read, created) => ({ type: 'assistant', message: { usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: created } } });
const toolResult = (text, isError = false) => ({ type: 'user', timestamp: '2026-12-10T10:00:05Z', message: { content: [{ type: 'tool_result', is_error: isError, content: text }] } });

test('a session counts owner prompts, not tool results or notifications', () => {
  const s = summarizeSession([
    human('hola', '2026-12-10T10:00:00Z'),
    toolResult('ok'),
    { type: 'user', timestamp: '2026-12-10T10:01:00Z', origin: { kind: 'task-notification' }, message: { content: 'done' } },
    { type: 'user', isMeta: true, timestamp: '2026-12-10T10:02:00Z', origin: { kind: 'human' }, message: { content: 'meta' } },
    human('sigue', '2026-12-10T10:03:00Z'),
  ]);
  assert.strictEqual(s.prompts, 2);
  assert.strictEqual(s.start, Date.parse('2026-12-10T10:00:00Z'));
});

test('peak context is the largest prompt sent, cache included', () => {
  const s = summarizeSession([assistant(2, 26000, 44000), assistant(10, 150000, 5000), assistant(5, 1000, 0)]);
  assert.strictEqual(s.peakContext, 155010);
});

test('context at first call is what the session loaded before any work', () => {
  const s = summarizeSession([assistant(2, 26000, 24000), assistant(10, 150000, 5000)]);
  assert.strictEqual(s.firstContext, 50002);
  // A subagent's call is not the session's first one.
  const side = { ...assistant(1, 900000, 0), isSidechain: true };
  assert.strictEqual(summarizeSession([side, assistant(1, 100, 0)]).firstContext, 101);
});

test('the median first-call context leaves out sessions without a model call', () => {
  const mk = (first) => ({ start: day(10), prompts: 1, firstContext: first, peakContext: first, bigResults: 0, blocks: {} });
  const r = summarizeSessions([mk(40000), mk(0), mk(52000), mk(48000)], day(5), day(15), 150000);
  assert.strictEqual(r.medianFirstContext, 48000);
  const zero = { commits: 0, activeDays: 0, fixes: 0, tags: 0, tagsFixedSoon: 0, aiTrailers: 0 };
  const row = rows({ git: { now: zero, before: zero }, sessions: { now: r, before: { ...r, medianFirstContext: 0 } } }, 150000).find((x) => /^Context at first call/.test(x[0]));
  assert.deepStrictEqual(row.slice(1), ['-', '48k']);
});

test('subagent records are left out', () => {
  const side = { ...assistant(1, 900000, 0), isSidechain: true };
  assert.strictEqual(summarizeSession([side, assistant(1, 100, 0)]).peakContext, 101);
});

test('counts tool results over 20k characters', () => {
  const s = summarizeSession([toolResult('x'.repeat(20001)), toolResult('x'.repeat(20000))]);
  assert.strictEqual(s.bigResults, 1);
});

test('counts hook blocks by rule, from tool errors and from Stop', () => {
  const s = summarizeSession([
    toolResult('PreToolUse:Bash hook error: bstack [no-push]: blocked. The command contains git push.', true),
    toolResult('PreToolUse:Read hook error: bstack [no-unbounded-read]: blocked. data.json has more than 200 lines', true),
    toolResult('PreToolUse:Bash hook error: bstack [no-push]: blocked. The command contains git push.', true),
    { type: 'system', subtype: 'stop_hook_summary', hookErrors: ['bstack-wow [deploy-before-test]: you asked for an in-game test'] },
    { type: 'system', subtype: 'stop_hook_summary', hookErrors: ['bstack [deploy-before-proof]: you asked the owner for something in the game'] },
  ]);
  // The rule kept its count when it changed its name and its plugin.
  assert.deepStrictEqual(s.blocks, { 'no-push': 2, 'no-unbounded-read': 1, 'deploy-before-proof': 2 });
});

test('a file that merely mentions a rule is not a block', () => {
  const s = summarizeSession([toolResult('README: bstack [no-push] blocks git push'), toolResult('grep failed: bstack [no-push]', true)]);
  assert.deepStrictEqual(s.blocks, {});
});

test('session figures cover sessions that start in the window and have a prompt', () => {
  const mk = (n, peak, extra = {}) => ({ start: day(n), prompts: 2, peakContext: peak, bigResults: 1, pass: 1, fail: 0, blocks: {}, ...extra });
  const sessions = [
    mk(1, 999000),
    mk(10, 100000, { blocks: { 'no-push': 1 } }),
    mk(11, 200000, { fail: 2, blocks: { 'no-push': 2 } }),
    mk(12, 180000),
    mk(13, 500000, { prompts: 0 }),
    { start: null, prompts: 0, peakContext: 0, bigResults: 0, blocks: {} },
  ];
  const r = summarizeSessions(sessions, day(5), day(15), 150000);
  assert.deepStrictEqual(r, { sessions: 3, prompts: 6, medianFirstContext: 0, medianPeakContext: 180000, bigSessions: 2, bigResults: 3, pass: 3, fail: 2, incomplete: 0, blocks: { 'no-push': 3 },
    resultChars: {}, bigBy: {}, skills: {}, promptImages: 0, resultImages: 0 });
});

const says = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });

test('reads the verdict line of a pull', () => {
  assert.strictEqual(verdictOf('Pull verdict: pass\n\nTodo se vio.'), 'pass');
  assert.strictEqual(verdictOf('**Pull verdict:** fail - R3 no hace ping'), 'fail');
  assert.strictEqual(verdictOf('Leí la sonda.\n\nPull verdict: FAIL - sin glow'), 'fail');
  assert.strictEqual(verdictOf('The pull verdict: pass is written by the agent'), null);
  assert.strictEqual(verdictOf('Pull verdict: pending'), null);
});

// Spotter, 2026-12-17: the owner answered "solo pude hacer hasta el 3" and the test went down as a
// fail, so the scoreboard read "failed 100 % (2 of 2)" with one test that had not failed.
test('a test the owner could not finish is counted apart from the failed ones', () => {
  assert.strictEqual(verdictOf('Pull verdict: incomplete - solo se corrieron los pasos 1 a 3'), 'incomplete');
  const s = summarizeSession([says('Pull verdict: incomplete - pasos 4 a 10 sin correr'), says('Pull verdict: fail - la sonda rompe'), says('Pull verdict: pass')]);
  assert.deepStrictEqual([s.pass, s.fail, s.incomplete], [1, 1, 1]);
  const zero = { commits: 0, activeDays: 0, fixes: 0, tags: 0, tagsFixedSoon: 0, aiTrailers: 0 };
  const win = { sessions: 1, prompts: 3, medianPeakContext: 0, bigSessions: 0, bigResults: 0, pass: 1, fail: 1, incomplete: 1, blocks: {} };
  const row = rows({ git: { now: zero, before: zero }, sessions: { now: win, before: { ...win, incomplete: 0 } } }, 150000).find((r) => /^In-game tests failed/.test(r[0]));
  assert.deepStrictEqual(row.slice(1), ['50 % (1 of 2)', '50 % (1 of 2), 1 incomplete']);
});

// The form of now: the agent does not write the verdict, `proof.js record` prints it.
const ran = (id, command) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
const result = (id, text) => ({ type: 'user', timestamp: '2026-12-22T21:05:00Z', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
const PASS = 'Screens not read for design: the proof is in the game.\nVerdict: PASS - 2 of 2 criteria met, proven by the owner in the game on forever (answered 2026-12-22 21:03). The line of the reader: /x/reader-forever.txt';
const FAIL = '  not met  C2  step 4 on forever ("C2: ¿El botón dice 3/5?"): dice 2/5\nVerdict: FAIL - 1 of 2 criteria met, proven by the owner in the game on forever; 1 not met, 0 defect(s).';
const HALF = '  forever: 2 of 4 steps have no answer (2 pass)\nVerdict: WAITING - the script was walked halfway. Nothing was recorded.';

test('the verdict proof.js records for a proof in the game is counted like the line of before', () => {
  assert.strictEqual(recordedVerdictOf(PASS), 'pass');
  assert.strictEqual(recordedVerdictOf(FAIL), 'fail');
  assert.strictEqual(recordedVerdictOf(HALF), 'incomplete');
  // Still waiting for the owner is no round of testing, and the walk of a web change is not in the game.
  assert.strictEqual(recordedVerdictOf('Verdict: WAITING - the owner has not walked "P1" on forever yet (deployed 2026-12-22 15:30).'), null);
  assert.strictEqual(recordedVerdictOf('Verdict: PASS - 2 of 2 criteria met on phone and desktop. Evidence: /x'), null);
  const s = summarizeSession([
    says('Pull verdict: fail - el borde no sale'),
    ran('t1', 'node /p/scripts/proof.js record'), result('t1', HALF),
    ran('t2', 'node /p/scripts/proof.js record'), result('t2', FAIL),
    ran('t3', 'node /p/scripts/proof.js record'), result('t3', PASS),
    // A file that quotes the line is not a verdict.
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't4', name: 'Read', input: { file_path: '/p/notes.md' } }] } }, result('t4', PASS),
  ]);
  assert.deepStrictEqual([s.pass, s.fail, s.incomplete], [1, 2, 1]);
});

test('a session counts the verdicts the agent wrote, not those of subagents', () => {
  const s = summarizeSession([
    says('Pull verdict: fail - el borde no sale'),
    says('Arreglado y desplegado.\n\n## Pull: borde'),
    says('Pull verdict: pass'),
    { ...says('Pull verdict: pass'), isSidechain: true },
  ]);
  assert.strictEqual(s.pass, 1);
  assert.strictEqual(s.fail, 1);
});

test('median of an even count is the mean of the middle pair', () => {
  assert.strictEqual(median([4, 1, 3, 2]), 3);
  assert.strictEqual(median([]), 0);
});

test('arguments: defaults to the current directory and rejects nonsense', () => {
  assert.deepStrictEqual(parseArgs([]).repos, [process.cwd()]);
  assert.deepStrictEqual(parseArgs(['--repo', 'a', '--repo', 'b', '--days', '7']).repos, ['a', 'b']);
  assert.throws(() => parseArgs(['--days', '0']));
  assert.throws(() => parseArgs(['--until', 'yesterday-ish']));
  assert.throws(() => parseArgs(['--what']));
});

test('runs against this repository and prints the table', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--repo', path.join(__dirname, '..'), '--days', '7'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /bstack scoreboard · 7 days/);
  assert.match(r.stdout, /Fix commits, share of all/);
});

test('--json prints the raw figures', () => {
  const r = spawnSync(process.execPath, [SCRIPT, '--repo', path.join(__dirname, '..'), '--json'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.scores[0].repo, 'bstack');
  assert.ok('commits' in out.scores[0].git.now);
});

// ---- what filled the context ----

const call = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const resultOf = (id, content) => ({ type: 'user', timestamp: '2026-12-10T10:00:05Z', message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });

test('a tool call is grouped by its file, its program, its agent or its skill', () => {
  assert.strictEqual(targetOf('Read', { file_path: 'c:\\Users\\u\\Spotter\\docs\\plan-m2.md' }), 'docs/plan-m2.md');
  assert.strictEqual(targetOf('Bash', { command: '  node scripts/reduce.js --all dump.lua' }), 'node scripts/reduce.js');
  assert.strictEqual(targetOf('Agent', { subagent_type: 'scribe', prompt: 'x' }), 'scribe');
  assert.strictEqual(targetOf('Skill', { skill: 'bstack-wow:ready-check' }), 'bstack-wow:ready-check');
  assert.strictEqual(targetOf('Grep', { pattern: 'x' }), '');
  assert.strictEqual(targetOf('Read', null), '');
});

test('a session records which tools returned the text, which calls were oversized and the images', () => {
  const s = summarizeSession([
    { type: 'user', timestamp: '2026-12-10T10:00:00Z', origin: { kind: 'human' }, message: { content: [{ type: 'image' }, { type: 'text', text: 'mira este panel' }] } },
    call('a', 'Read', { file_path: 'C:/r/docs/ux-pantallas.md' }),
    resultOf('a', 'x'.repeat(30000)),
    call('b', 'Read', { file_path: 'C:/r/docs/ux-pantallas.md' }),
    resultOf('b', 'x'.repeat(25000)),
    call('c', 'Bash', { command: 'git log --oneline' }),
    resultOf('c', 'x'.repeat(500)),
    call('d', 'Read', { file_path: 'C:/r/shots/panel.png' }),
    resultOf('d', [{ type: 'image' }, { type: 'text', text: 'ok' }]),
    resultOf('zz', 'x'.repeat(100)),
  ]);
  assert.deepStrictEqual(s.resultChars, { Read: 55003, Bash: 500, unknown: 100 });
  assert.deepStrictEqual(s.bigBy, { 'Read docs/ux-pantallas.md': 2 });
  assert.strictEqual(s.promptImages, 1);
  assert.strictEqual(s.resultImages, 1);
  assert.strictEqual(s.bigResults, 2);
});

test('the breakdown is summed over the window and printed largest first', () => {
  const mk = (extra) => ({ start: day(10), prompts: 1, peakContext: 1, bigResults: 0, pass: 0, fail: 0, blocks: {}, ...extra });
  const w = summarizeSessions([
    mk({ resultChars: { Read: 600000, Bash: 100000 }, bigBy: { 'Read docs/a.md': 2 }, promptImages: 3, resultImages: 1 }),
    mk({ resultChars: { Read: 200000, Agent: 100000 }, bigBy: { 'Read docs/a.md': 1, 'Agent scribe': 1 }, promptImages: 2, resultImages: 0 }),
    mk({}),
  ], day(5), day(15), 150000);
  assert.deepStrictEqual(contextLines(w), [
    '  What filled the context in the last window',
    '    Tool result text, 1.0M chars: Read 80 %, Agent 10 %, Bash 10 %',
    '    Results over 20k chars: Read docs/a.md x3, Agent scribe x1',
    '    Images: 5 in owner prompts, 1 in tool results',
  ]);
});

test('a window with no tool results prints no breakdown', () => {
  const w = summarizeSessions([], day(5), day(15), 150000);
  assert.deepStrictEqual(contextLines(w), []);
});
