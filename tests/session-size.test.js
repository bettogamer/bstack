'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { threshold, lastContext, tailLines, stepOf, notice, forOwner, stateFile, usesBstack } = require('../hooks/session-size.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'session-size.js');
const call = (input, cacheRead, extra = {}) => JSON.stringify({ type: 'assistant', ...extra,
  message: { id: 'm' + Math.random(), usage: { input_tokens: input, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0, output_tokens: 900 } } });
const prompt = (text) => JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { content: text } });

function run(lines, env = {}, sessionId = 'test-' + process.pid + '-' + Math.random().toString(36).slice(2)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-size-'));
  const transcript = path.join(dir, 'session.jsonl');
  fs.writeFileSync(transcript, lines.join('\n') + '\n');
  const go = (more, event = {}) => {
    if (more) fs.appendFileSync(transcript, more.join('\n') + '\n');
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: sessionId, transcript_path: transcript, ...event }),
      encoding: 'utf8', env: { ...process.env, BSTACK_SESSION_BIG: '', ...env } });
    return { status: r.status, out: r.stdout, said: r.stdout ? JSON.parse(r.stdout) : null };
  };
  const done = () => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(stateFile(sessionId), { force: true }); };
  return { go, done };
}

test('the context is that of the last model call of the main thread, cache included', () => {
  assert.strictEqual(lastContext([call(10, 40000), prompt('sigue'), call(20, 160000)]), 160020);
  assert.strictEqual(lastContext([call(20, 160000), call(5, 900000, { isSidechain: true })]), 160020);
  assert.strictEqual(lastContext([prompt('hola'), '{"torn', '']), 0);
});

test('a step is counted from the threshold, every 50k', () => {
  assert.deepStrictEqual([149999, 150000, 199999, 200000, 262000].map((c) => stepOf(c, 150000)), [-1, 0, 0, 1, 2]);
  assert.strictEqual(stepOf(900000, 0), -1);
});

test('the notice is given once per step and names the size and the threshold', () => {
  assert.strictEqual(notice(120000, 150000, -1), null);
  assert.match(notice(163400, 150000, -1), /^bstack \[session-size\]: .* at 163k tokens \(threshold 150k\)/);
  assert.strictEqual(notice(170000, 150000, 0), null);
  assert.match(notice(205000, 150000, 0), /205k/);
});

// Briefly wrote 16 handoffs from the list this notice gave, and 45 % of their bytes repeated the
// records. The notice now names the skill that starts from the records.
test('the notice sends to the pause-safely skill, and no longer lists what a handoff holds', () => {
  const said = notice(163400, 150000, -1);
  assert.match(said, /open the `pause-safely` skill of bstack: it leaves the handoff the next session picks up from/);
  assert.match(said, /the last line of your answer, which names the step the new session opens and the model it runs on\.$/);
  assert.doesNotMatch(said, /what is done|what is verified|what comes next/);
});

test('in a project that is not set up for bstack the notice stays short and names no skill', () => {
  const plain = notice(163400, 150000, -1, undefined, false);
  assert.match(plain, /^bstack \[session-size\]: .* at 163k tokens .*write down what the next session will not find in the repository, and propose to continue in a new session\.$/);
  assert.doesNotMatch(plain, /pause-safely/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-size-project-'));
  fs.mkdirSync(path.join(dir, '.git'));
  fs.mkdirSync(path.join(dir, 'src'));
  assert.strictEqual(usesBstack(path.join(dir, 'src')), false);
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'bstack.json'), '{}');
  assert.strictEqual(usesBstack(path.join(dir, 'src')), true);
  assert.strictEqual(usesBstack(undefined), false);
  const s = run([call(10, 155000)]);
  assert.match(s.go(null, { cwd: path.join(dir, 'src') }).said.hookSpecificOutput.additionalContext, /open the `pause-safely` skill/);
  s.done();
  const t = run([call(10, 155000)]);
  fs.rmSync(path.join(dir, '.claude'), { recursive: true });
  assert.doesNotMatch(t.go(null, { cwd: path.join(dir, 'src') }).said.hookSpecificOutput.additionalContext, /pause-safely/);
  t.done();
  fs.rmSync(dir, { recursive: true, force: true });
});

// Briefly, 2026-12-20: the agent wrote the notice as a long sentence in its answer and the owner
// read past it. The owner gets one short line of their own, always the same.
test('the owner sees one short line, in Spanish, with the size and the threshold', () => {
  assert.strictEqual(forOwner(182400, 150000), '⚠ bstack: sesión en 182k (umbral 150k) · termina este paso y sigue en una sesión nueva');
  assert.ok(forOwner(182400, 150000).length < 90);
});

test('the threshold comes from BSTACK_SESSION_BIG, and a wrong value falls back to 150k', () => {
  assert.strictEqual(threshold({}), 150000);
  assert.strictEqual(threshold({ BSTACK_SESSION_BIG: '400000' }), 400000);
  assert.strictEqual(threshold({ BSTACK_SESSION_BIG: '0' }), 0);
  assert.strictEqual(threshold({ BSTACK_SESSION_BIG: 'mucho' }), 150000);
});

test('only the end of a large transcript is read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-size-'));
  const file = path.join(dir, 't.jsonl');
  fs.writeFileSync(file, [call(1, 999000), 'x'.repeat(5000), call(1, 170000)].join('\n') + '\n');
  assert.strictEqual(lastContext(tailLines(file, 2000)), 170001);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the hook says nothing below the threshold, once past it, and again one step later', () => {
  const s = run([prompt('arranca'), call(10, 90000)]);
  const quiet = s.go();
  assert.deepStrictEqual([quiet.status, quiet.out], [0, '']);
  const first = s.go([prompt('sigue'), call(10, 155000)]).said;
  assert.strictEqual(first.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(first.hookSpecificOutput.additionalContext, /^bstack \[session-size\]: .*155k/);
  assert.strictEqual(first.systemMessage, '⚠ bstack: sesión en 155k (umbral 150k) · termina este paso y sigue en una sesión nueva');
  assert.strictEqual(s.go([prompt('sigue'), call(10, 171000)]).out, '');
  assert.match(s.go([prompt('sigue'), call(10, 204000)]).said.systemMessage, /204k/);
  s.done();
});

// Briefly, 2026-12-20: 16 builders launched with no prompt in between, and the notice came at 210k.
test('launching an agent is a moment to look too, and both moments share the steps', () => {
  const launch = { hook_event_name: 'PostToolUse', tool_name: 'Agent' };
  const s = run([call(10, 140000)]);
  assert.strictEqual(s.go(null, launch).out, '');
  // An agent that launches another says nothing, and does not use up the notice.
  assert.strictEqual(s.go([call(10, 152000)], { ...launch, agent_id: 'a1', agent_type: 'builder' }).out, '');
  const said = s.go(null, launch).said;
  assert.match(said.systemMessage, /^⚠ bstack: sesión en 152k/);
  const out = said.hookSpecificOutput;
  assert.strictEqual(out.hookEventName, 'PostToolUse');
  assert.match(out.additionalContext, /^bstack \[session-size\]: .*152k.*Wait for it.*launch no other in this session.*continue in a new session/);
  assert.strictEqual(s.go([call(10, 163000)], launch).out, '');
  assert.strictEqual(s.go([prompt('sigue')]).out, '');
  assert.match(s.go([call(10, 201000)]).said.hookSpecificOutput.additionalContext, /^bstack \[session-size\]: .*201k.*Answer this prompt/);
  s.done();
  const hooks = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.ok(hooks.PostToolUse.some((h) => h.matcher === 'Agent' && h.hooks[0].args[0].endsWith('/session-size.js')));
});

test('after a compaction the notice comes back when the session grows again', () => {
  const s = run([call(10, 160000)]);
  assert.match(s.go().said.systemMessage, /160k/);
  assert.strictEqual(s.go([call(10, 40000)]).out, '');
  assert.match(s.go([call(10, 152000)]).said.systemMessage, /152k/);
  s.done();
});

test('the hook never fails a prompt: no transcript, bad input, or turned off', () => {
  const none = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'x', transcript_path: '/no/such/file.jsonl' }), encoding: 'utf8' });
  assert.deepStrictEqual([none.status, none.stdout], [0, '']);
  const bad = spawnSync(process.execPath, [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.deepStrictEqual([bad.status, bad.stdout], [0, '']);
  const off = run([call(10, 500000)], { BSTACK_SESSION_BIG: '0' });
  const silent = off.go();
  assert.deepStrictEqual([silent.status, silent.out], [0, '']);
  off.done();
});
