'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// The agents of bstack. Six do a step of the route and run on the model their step was measured
// on. Two came with World of Warcraft (docs/research 56): they read a lot and return little, so
// they run on a cheaper model, and what this file checks of a body is checked on those two.
const DIR = path.join(__dirname, '..', 'agents');
const STEP = ['acceptance-tester', 'bug-hunter', 'builder', 'screen-reviewer', 'spec-reviewer', 'standards-reviewer'];
const EXPECTED = ['report-writer', 'wow-api-researcher'];
const KNOWN_TOOLS = new Set(['Read', 'Write', 'Edit', 'Grep', 'Glob', 'Bash', 'WebFetch', 'WebSearch']);
const READ_ONLY = ['wow-api-researcher'];

function load(name) {
  const text = fs.readFileSync(path.join(DIR, name + '.md'), 'utf8').replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(m, name + ': frontmatter block');
  const meta = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    assert.ok(i > 0, name + ': frontmatter line "' + line + '"');
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: m[2] };
}

test('the agent set is exactly the expected one', () => {
  const found = fs.readdirSync(DIR).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
  assert.deepStrictEqual(found, STEP.concat(EXPECTED).sort());
});

test('every agent says its name, when it is used and the model it runs on', () => {
  for (const name of STEP.concat(EXPECTED)) {
    const { meta } = load(name);
    assert.strictEqual(meta.name, name);
    assert.ok(meta.description.length > 80, name + ': the description says when to use it');
    assert.match(meta.model, /^(fable|opus|sonnet|haiku)$/, name + ': the model is an alias, not a pinned id');
  }
});

for (const name of EXPECTED) {
  test(name + ': valid frontmatter', () => {
    const { meta, body } = load(name);
    assert.strictEqual(meta.name, name);
    assert.ok(meta.description.length > 80, 'description says when to use it');
    // An unquoted ": " inside a YAML value would cut the description short.
    assert.ok(!meta.description.includes(': '), 'description has no ": "');
    assert.ok(['haiku', 'sonnet'].includes(meta.model), 'model is an alias, not a pinned id');
    for (const tool of meta.tools.split(',').map((t) => t.trim())) assert.ok(KNOWN_TOOLS.has(tool), 'tool ' + tool);
    assert.ok(body.trim().length > 400);
    // The description says when to use the agent; a summary of its workflow would be followed instead of the body.
    assert.match(meta.description, /\bUse (when|for)\b/);
    assert.ok(body.split('\n').length <= 80, 'at most 80 lines');
  });

  test(name + ': carries no project-specific leftovers', () => {
    const { body } = load(name);
    assert.ok(!/TODO\(new-addon\)|AddonTemplate/.test(body));
  });
}

for (const name of READ_ONLY) {
  test(name + ': cannot write files', () => {
    const tools = load(name).meta.tools.split(',').map((t) => t.trim());
    assert.ok(!tools.includes('Write') && !tools.includes('Edit'));
  });
}
