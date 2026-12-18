'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'agents');
const EXPECTED = ['scribe'];
const KNOWN_TOOLS = new Set(['Read', 'Write', 'Edit', 'Grep', 'Glob', 'Bash', 'WebFetch', 'WebSearch']);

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
  assert.deepStrictEqual(found, EXPECTED);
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
    assert.ok(!/TODO\(new-addon\)|AddonTemplate|related-addons|SavedVariables|\bLua\b/.test(body));
  });
}

test('scribe writes documents and cannot run commands', () => {
  const { meta, body } = load('scribe');
  const tools = meta.tools.split(',').map((t) => t.trim());
  assert.ok(tools.includes('Write') && !tools.includes('Bash'));
  assert.match(body, /at most 20 lines/);
  assert.match(body, /MUST NOT commit or push/);
});
