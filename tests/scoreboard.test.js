'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const {
  isFix, hasAiTrailer, summarizeGit, slugFor, verdictOf, summarizeSession, summarizeSessions, median, parseArgs,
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
  assert.strictEqual(slugFor('c:\\Users\\Usuario\\Documents\\Workspace\\bstack'), 'c--Users-Usuario-Documents-Workspace-bstack');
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
  ]);
  assert.deepStrictEqual(s.blocks, { 'no-push': 2, 'no-unbounded-read': 1, 'deploy-before-test': 1 });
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
  assert.deepStrictEqual(r, { sessions: 3, prompts: 6, medianPeakContext: 180000, bigSessions: 2, bigResults: 3, pass: 3, fail: 2, blocks: { 'no-push': 3 } });
});

const says = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });

test('reads the verdict line of a pull', () => {
  assert.strictEqual(verdictOf('Pull verdict: pass\n\nTodo se vio.'), 'pass');
  assert.strictEqual(verdictOf('**Pull verdict:** fail - R3 no hace ping'), 'fail');
  assert.strictEqual(verdictOf('Leí la sonda.\n\nPull verdict: FAIL - sin glow'), 'fail');
  assert.strictEqual(verdictOf('The pull verdict: pass is written by the agent'), null);
  assert.strictEqual(verdictOf('Pull verdict: pending'), null);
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
