'use strict';
// The two figures the scoreboard gives about the skills themselves (docs/research 48, §16): how
// much text bstack carries, and which skills were opened.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { summarizeSession, summarizeSessions, carried, skillLines } = require('../scripts/scoreboard.js');

const at = '2026-12-20T10:00:00Z';
const human = (text) => ({ type: 'user', timestamp: at, origin: { kind: 'human' }, message: { content: text } });
const uses = (skill) => ({ type: 'assistant', timestamp: at, message: { content: [{ type: 'tool_use', id: 't' + skill, name: 'Skill', input: { skill } }], usage: {} } });

test('a skill counts as opened when the model opens it and when the owner types its name', () => {
  const s = summarizeSession([human('sigamos'), uses('bstack:whats-next'), uses('bstack:write-spec'), uses('write-spec'), human('/bstack:learn-from-mistakes'), human('revisa /tmp/x')]);
  assert.deepStrictEqual(s.skills, { 'whats-next': 1, 'write-spec': 2, 'learn-from-mistakes': 1 });
  const w = summarizeSessions([s, s], Date.parse(at) - 1, Date.parse(at) + 1, 150000);
  assert.strictEqual(w.skills['write-spec'], 4);
});

test('the lines name the skills opened, most opened first, and the ones nobody opened', () => {
  assert.deepStrictEqual(skillLines({ fix: 1, 'write-spec': 3 }, ['fix', 'open-pr', 'write-spec']), [
    '  Skills opened in the last window: write-spec 3, fix 1',
    '    never opened: open-pr',
  ]);
  assert.deepStrictEqual(skillLines({}, []), ['  Skills opened in the last window: none']);
});

test('what this checkout carries is counted from its files', () => {
  const c = carried(path.join(__dirname, '..'));
  for (const n of ['whats-next', 'write-spec', 'prove-it-works']) assert.ok(c.names.includes(n), n);
  assert.ok(c.skills > c.descriptions && c.descriptions > 0 && c.agents > 0);
});
