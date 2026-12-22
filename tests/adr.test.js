'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const { run, findDir, readAll, liveOf, slug } = require('../scripts/adr.js');

const ROOT = path.join(__dirname, '..');

function repo(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-adr-'));
  spawnSync(GIT, ['init', '-q'], { cwd: dir });
  write(dir, files);
  return dir;
}
function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  spawnSync(GIT, ['add', '-A'], { cwd: dir });
}
const adr = (dir, ...args) => run([...args, '--repo', dir]);
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

const SHORT = (n, title, body = 'We chose it because the other one locked us in.') => `# ${n} - ${title}\n\nDecided: 2026-12-19 · owner · h1 D5\n\n${body}\n`;

test('the first record of a repository creates docs/adr and takes the short shape', () => {
  const dir = repo();
  const r = adr(dir, 'new', 'Cuentas y sesiones propias, sin Supabase Auth', '--from', 'h1 D5');
  assert.strictEqual(r.code, 0, r.out);
  const name = 'docs/adr/0001-cuentas-y-sesiones-propias-sin-supabase-auth.md';
  const text = read(dir, name);
  assert.match(text, /^# 0001 - Cuentas y sesiones propias, sin Supabase Auth\n\nDecided: \d{4}-\d\d-\d\d · owner · h1 D5\n/);
  assert.match(r.out, /Cite it as ADR-0001/);
  assert.doesNotMatch(r.out, /Add its row/);
  adr(dir, 'new', 'Sessions in the database', '--date', '2026-12-19', '--by', 'agent');
  assert.match(read(dir, 'docs/adr/0002-sessions-in-the-database.md'), /\nDecided: 2026-12-19 · agent\n/);
  assert.strictEqual(adr(dir, 'new', 'X', '--date', 'ayer').code, 2);
});

test('a record with nothing under its title does not pass the check', () => {
  const dir = repo();
  adr(dir, 'new', 'Manual SQL instead of an ORM');
  const r = adr(dir, 'check');
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /nothing is written under the title/);
});

test('the next number follows the highest one, and keeps its width', () => {
  const dir = repo({ 'docs/adr/0001-a.md': SHORT('0001', 'A'), 'docs/adr/0007-b.md': SHORT('0007', 'B') });
  adr(dir, 'new', 'C');
  assert.ok(fs.existsSync(path.join(dir, 'docs/adr/0008-c.md')));
  const three = repo({ 'docs/decisions/003-a.md': SHORT('003', 'A') });
  adr(three, 'new', 'B');
  assert.ok(fs.existsSync(path.join(three, 'docs/decisions/004-b.md')));
});

test('a repository that already keeps records keeps its folder, its title and its shape', () => {
  const dir = repo({
    'docs/adr/0041-publicar.md': '# ADR-0041: Publicar con las reglas\n\n| Campo | Valor |\n|---|---|\n| Estado | **Aceptada** |\n\n## Contexto\n\nTexto.\n',
    'docs/adr/README.md': '| [0041](0041-publicar.md) | Publicar |\n',
  });
  const r = adr(dir, 'new', 'Retirar el ambiente de demo');
  const text = read(dir, 'docs/adr/0042-retirar-el-ambiente-de-demo.md');
  assert.strictEqual(text, '# ADR-0042: Retirar el ambiente de demo\n');
  assert.match(r.out, /copy the sections of docs\/adr\/0041-publicar\.md/);
  assert.match(r.out, /Add its row to docs\/adr\/README\.md/);
  const check = adr(dir, 'check');
  assert.match(check.out, /README\.md: does not name 0042-retirar-el-ambiente-de-demo\.md/);
});

test('.adr-dir names the folder', () => {
  const dir = repo({ '.adr-dir': 'architecture/decisions\n', 'architecture/decisions/0001-a.md': SHORT('0001', 'A') });
  assert.deepStrictEqual(findDir(dir), { dir: 'architecture/decisions', exists: true });
  assert.strictEqual(readAll(dir).records.length, 1);
});

test('supersede marks the old record, which stays, and lists who cites it', () => {
  const dir = repo({
    'docs/adr/0001-raiz.md': SHORT('0001', 'Raíz como sistema de diseño'),
    'docs/adr/0002-shadcn.md': SHORT('0002', 'shadcn en lugar de Raíz'),
    'AGENTS.md': 'Un solo sistema de diseño (ADR-0001).\n',
    'src/theme.ts': '// tokens, see ADR-0001 and ADR-0002\n',
  });
  const r = adr(dir, 'supersede', '1', '--by', 'ADR-0002');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(read(dir, 'docs/adr/0001-raiz.md'), /^# 0001 - Raíz como sistema de diseño\n\nSuperseded by \[0002\]\(0002-shadcn\.md\)\n\nDecided:/);
  assert.match(r.out, /2 places cite ADR-0001/);
  assert.match(r.out, /AGENTS\.md:1/);
  assert.match(r.out, /src\/theme\.ts:1/);
  assert.doesNotMatch(r.out, /docs\/adr\/0002/);
});

test('supersede refuses a record that does not exist, itself, and a second time', () => {
  const dir = repo({ 'docs/adr/0001-a.md': SHORT('0001', 'A'), 'docs/adr/0002-b.md': SHORT('0002', 'B') });
  assert.strictEqual(adr(dir, 'supersede', '1', '--by', '9').code, 1);
  assert.strictEqual(adr(dir, 'supersede', '1', '--by', '1').code, 1);
  assert.strictEqual(adr(dir, 'supersede', '1', '--by', '2').code, 0);
  assert.match(adr(dir, 'supersede', '1', '--by', '2').out, /already superseded/);
  assert.match(adr(dir, 'supersede', '2', '--by', '1').out, /itself superseded/);
});

test('check fails a citation of a record that was superseded and names the one that holds', () => {
  const dir = repo({
    'docs/adr/0001-a.md': SHORT('0001', 'A'),
    'docs/adr/0002-b.md': SHORT('0002', 'B'),
    'docs/adr/0003-c.md': SHORT('0003', 'C', 'Replaces ADR-0002, which replaced ADR-0001.'),
    'src/a.ts': '// ADR-0001\n// ADR-0003\n',
  });
  adr(dir, 'supersede', '1', '--by', '2');
  adr(dir, 'supersede', '2', '--by', '3');
  assert.strictEqual(liveOf(readAll(dir).records, 1).number, 3);
  const r = adr(dir, 'check');
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /src\/a\.ts:1 cites ADR-0001, superseded by ADR-0003/);
  assert.doesNotMatch(r.out, /src\/a\.ts:2/);
  assert.doesNotMatch(r.out, /0003-c\.md/, 'records name each other freely');
});

test('check fails a citation of a record that does not exist, also in another repository', () => {
  const dir = repo({ 'docs/adr/0001-a.md': SHORT('0001', 'A'), 'CLAUDE.md': 'Regla: ADR-0005.\n' });
  const product = repo({ 'src/money.ts': '// ADR-0001\n// ADR-0009\n' });
  const r = run(['check', '--repo', dir, '--also', product]);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /CLAUDE\.md:1 cites ADR-0005, which does not exist/);
  assert.match(r.out, new RegExp(`${path.basename(product)}: src/money\\.ts:2 cites ADR-0009, which does not exist`));
  assert.doesNotMatch(r.out, /money\.ts:1/);
});

test('check fails a title whose number is not the one of the file, a repeated number and a dead link', () => {
  const dir = repo({
    'docs/adr/0001-a.md': SHORT('0002', 'A'),
    'docs/adr/0003-b.md': SHORT('0003', 'B', 'See [the other](0009-gone.md).'),
    'docs/adr/0003-c.md': SHORT('0003', 'C'),
  });
  const r = adr(dir, 'check');
  assert.match(r.out, /0001-a\.md: the title says 2 and the file name says 1/);
  assert.match(r.out, /0003-c\.md: the number 0003 is also 0003-b\.md/);
  assert.match(r.out, /0003-b\.md: links to 0009-gone\.md, which does not exist/);
});

test('list gives the decisions that hold, one line each, and counts the ones that do not', () => {
  const dir = repo({ 'docs/adr/0001-a.md': SHORT('0001', 'Raíz'), 'docs/adr/0002-b.md': SHORT('0002', 'shadcn en lugar de Raíz') });
  adr(dir, 'supersede', '1', '--by', '2');
  const r = adr(dir, 'list');
  assert.strictEqual(r.out, 'ADR-0002  shadcn en lugar de Raíz\n1 in docs/adr/, and 1 superseded that no longer hold.');
  assert.match(adr(repo(), 'list').out, /No decision records/);
  assert.strictEqual(adr(repo(), 'check').code, 0);
});

test('a slug has no accents, no signs and no end in a dash', () => {
  assert.strictEqual(slug('Autenticación propia, según OWASP (2026)'), 'autenticacion-propia-segun-owasp-2026');
  assert.strictEqual(run(['new']).code, 2);
  assert.strictEqual(run(['frobnicate']).code, 2);
});

test('the skill calls the script by the path of the plugin, and every command it names exists', () => {
  const text = fs.readFileSync(path.join(ROOT, 'skills', 'record-decision', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(text, /^---\nname: record-decision\ndescription: .+\n---\n/);
  assert.ok(text.includes('node "${CLAUDE_PLUGIN_ROOT}/scripts/adr.js"'));
  for (const m of text.matchAll(/`adr\.js (\w+)/g)) assert.notStrictEqual(run([m[1], '--repo', repo()]).out.startsWith('usage:'), true, m[1]);
});
