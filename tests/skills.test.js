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
  return { name, text, bytes: Buffer.byteLength(text), front: m ? m[1] : '', description: ((m ? m[1] : '').match(/^description: (.*)$/m) || [])[1] || '' };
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

// The list cut three of them again on 2027-01-01, at character 177: what `record-decision` is not
// for was lost, and half of what was left in each said again what the skill is (docs/research
// 68, H3). In those three the sentence that says when fits before the cut, with nothing after it
// but what the skill is not for.
const CUT_AT = 175;
test('a description the list of skills cut says when it is used before the cut, and then only what it is not for', () => {
  for (const name of ['plan-milestone', 'record-decision', 'run-checks']) {
    const [when, ...rest] = skills.find((s) => s.name === name).description.split(/(?<=\.) /);
    assert.ok(when.length <= CUT_AT, name + ' says when it is used in ' + when.length + ' characters, and a list cuts it near ' + CUT_AT + ': shorten that sentence, do not raise the number');
    for (const s of rest) assert.match(s, /^Not for\b/, name + ': after when it is used, a description says only what the skill is not for; what it is, its first paragraph says');
  }
  const first = skills.find((s) => s.name === 'record-decision').description.split(/(?<=\.) /).slice(0, 2).join(' ');
  assert.ok(first.length <= CUT_AT, 'record-decision says when and the first thing it is not for in ' + first.length + ' characters');
});

test('a skill only the owner opens says so, and the others can be opened by the model', () => {
  const byName = skills.filter((s) => /^disable-model-invocation: true$/m.test(s.front)).map((s) => s.name).sort();
  assert.deepStrictEqual(byName, ['learn-from-mistakes', 'setup-project']);
});

// A skill is loaded whole each time it opens, and the skills only grew: 105.9 KB on 2026-12-21,
// 124.0 KB on 2027-01-01, with four of the last five commits adding to one (docs/research 68).
// The ceiling of each is its size, in bytes as `wc -c` counts them, rounded up to the next hundred.
const CEILING = {
  'ask-client': 7700,
  'build-from-spec': 7900,
  'client-said': 11500,
  'code-review': 4900,
  'fix': 8200,
  'investigate': 3800,
  'learn-from-mistakes': 3800,
  'open-pr': 11600,
  'pause-safely': 3800,
  'plan-milestone': 4200,
  'prove-it-works': 9200,
  'record-decision': 3500,
  'run-checks': 4100,
  'screen-review': 4600,
  'setup-project': 4400,
  'whats-next': 10000,
  'write-spec': 13200,
};

test('a skill stays under its ceiling of size: to add to one, something is taken out of it', () => {
  assert.deepStrictEqual(Object.keys(CEILING).sort(), skills.map((s) => s.name).sort(), 'every skill has a ceiling, and only a skill has one');
  for (const s of skills) {
    const max = CEILING[s.name];
    const file = 'skills/' + s.name + '/SKILL.md';
    assert.ok(s.bytes <= max, file + ' is ' + s.bytes + ' bytes and its ceiling is ' + max + '. Before adding to it, take out what a script already prints, or move what applies seldom to a file beside it that the skill names. The ceiling goes up only when the owner says so.');
    assert.ok(max - s.bytes < 100, file + ' is ' + s.bytes + ' bytes, under its ceiling of ' + max + '. Lower the ceiling to ' + Math.ceil(s.bytes / 100) * 100 + ', so that what was taken out does not come back.');
  }
});

// What applies seldom is in a file beside the skill, which the skill names where it applies. Only
// `SKILL.md` gets its `${CLAUDE_...}` paths filled in: a file beside it names the others from where
// it is.
test('every file a skill names beside it exists, and such a file carries no path that only a skill gets filled in', () => {
  let named = 0;
  for (const s of skills) {
    for (const m of s.text.matchAll(/\$\{CLAUDE_SKILL_DIR\}\/([\w./-]*\w)/g)) {
      named++;
      assert.ok(fs.existsSync(path.join(DIR, s.name, m[1])), 'skills/' + s.name + '/SKILL.md names ' + m[1] + ', which is not beside it');
    }
    const beside = fs.readdirSync(path.join(DIR, s.name)).filter((x) => x !== 'SKILL.md' && x.endsWith('.md'))
      .map((f) => ({ f, text: fs.readFileSync(path.join(DIR, s.name, f), 'utf8') }));
    for (const b of beside) {
      const bySkill = s.text.includes('${CLAUDE_SKILL_DIR}/' + b.f);
      const byAnother = beside.some((o) => o !== b && o.text.includes('`' + b.f + '`, the file beside this one'));
      assert.ok(bySkill || byAnother, 'skills/' + s.name + '/' + b.f + ' is named by no line of its skill or of a file beside it');
      assert.doesNotMatch(b.text, /\$\{CLAUDE_/, 'skills/' + s.name + '/' + b.f + ' is not a skill: nothing fills in a ${CLAUDE_...} path there');
    }
  }
  assert.ok(named >= 8, 'the skills name the files beside them');
});

// Writing the recipe of a step happens once in the life of a project, and the five skills that
// have one carried how to, 4.0 KB, each time they opened (docs/research 68, H2).
test('a project with no recipe is told how to write it by a file beside the template, not by the skill', () => {
  const apart = skills.filter((s) => fs.existsSync(path.join(DIR, s.name, 'when-there-is-no-recipe.md')));
  assert.deepStrictEqual(apart.map((s) => s.name), ['build-from-spec', 'code-review', 'open-pr', 'prove-it-works', 'write-spec']);
  for (const s of apart) {
    assert.doesNotMatch(s.text, /^## When there is no recipe$/m, s.name);
    assert.match(s.text, /write it first,\s+as\s+`\$\{CLAUDE_SKILL_DIR\}\/when-there-is-no-recipe\.md` says/, s.name + ' sends there from its first step');
    const how = fs.readFileSync(path.join(DIR, s.name, 'when-there-is-no-recipe.md'), 'utf8');
    assert.match(how, /from\s+`recipe-template\.md`, the file beside this one/, s.name);
    assert.match(how, /`\.claude\/skills\/[a-z]+-<app>\/SKILL\.md`/, s.name + ' says where the recipe is written');
  }
});
