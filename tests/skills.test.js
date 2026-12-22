'use strict';
// What a test can check of how a step is written (docs/research 48, §16).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'skills');
const skills = fs.readdirSync(DIR).filter((d) => fs.existsSync(path.join(DIR, d, 'SKILL.md'))).map((name) => {
  const text = fs.readFileSync(path.join(DIR, name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  return { name, front: m ? m[1] : '', description: ((m ? m[1] : '').match(/^description: (.*)$/m) || [])[1] || '' };
});

test('every skill is in a folder with its name and has a description', () => {
  assert.ok(skills.length >= 12);
  for (const s of skills) {
    assert.match(s.front, new RegExp('^name: ' + s.name + '$', 'm'), s.name);
    assert.ok(s.description.length > 0, s.name + ' has a description');
  }
});

// The list of skills a session carries cuts a long description: in a session with other plugins
// installed, two of bstack were cut near character 210, before they said when to use them.
test('a description says when the skill is used before anything else', () => {
  for (const s of skills) assert.match(s.description, /^Use when\b/, s.name + ' starts with what opens it');
});

test('a skill only the owner opens says so, and the others can be opened by the model', () => {
  const byName = skills.filter((s) => /^disable-model-invocation: true$/m.test(s.front)).map((s) => s.name).sort();
  assert.deepStrictEqual(byName, ['learn-from-mistakes', 'setup-project']);
});
