'use strict';
require('./lib/no-user-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const { run, parse, render } = require('../scripts/client.js');

function repo(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-client-'));
  spawnSync(GIT, ['init', '-q'], { cwd: dir });
  // The project says it has a client, unless the test writes its own files of the project.
  const own = Object.keys(files).some((f) => f.startsWith('.claude/'));
  write(dir, { 'docs/client/2026-12-20-whatsapp.png': 'x', ...(own ? {} : { '.claude/bstack.json': '{ "client": {} }' }), ...files });
  return dir;
}
function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  spawnSync(GIT, ['add', '-A'], { cwd: dir });
}
const client = (dir, ...args) => run([...args, '--repo', dir]);
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');
const SHOT = '2026-12-20-whatsapp.png';

test('what the client said is written word for word, with its file and the next id', () => {
  const dir = repo();
  const r = client(dir, 'said', '--from', SHOT, 'Podria.haber. La.opcion de rechazar el traspaso?', 'Por favor\nagregar el codigo', '--note', 'Traspasos');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /^SAID-001\n> Podria\.haber\. La\.opcion de rechazar el traspaso\?\n/);
  assert.match(r.out, /SAID-002\n> Por favor\n> agregar el codigo\n/);
  assert.doesNotMatch(r.out, /does not start with the day/);
  assert.strictEqual(read(dir, 'docs/client/said.md'),
    '# What the client said\n\n## SAID-001\nFrom: 2026-12-20-whatsapp.png\n> Podria.haber. La.opcion de rechazar el traspaso?\n\nTraspasos\n\n'
    + '## SAID-002\nFrom: 2026-12-20-whatsapp.png\n> Por favor\n> agregar el codigo\n\nTraspasos\n');
});

test('the words are shown back as they were written, and a file with no day in its name is told', () => {
  const dir = repo({ 'docs/client/capture.png': 'x', 'docs/client/2026-12-18a20-chat.png': 'x' });
  const r = client(dir, 'said', '--from', 'capture.png', 'hay los precios  se pdoria');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /^SAID-001\n> hay los precios {2}se pdoria\n/);
  assert.match(r.out, /capture\.png does not start with the day/);
  assert.match(client(dir, 'said', '--from', '2026-12-18a20-chat.png', 'ok').out, /SAID-002/);
});

test('said gives the words back whole, however long, and says to compare them with the file', () => {
  const dir = repo();
  const long = 'solo porias aumentarle un mensjae '.repeat(12).trim();
  const r = client(dir, 'said', '--from', SHOT, long);
  assert.ok(r.out.includes(`> ${long}\n`), r.out);
  assert.match(r.out, /Open 2026-12-20-whatsapp\.png again and compare/);
});

test('words copied wrong are put right, and the ones it had stay under the entry', () => {
  const dir = repo();
  client(dir, 'said', '--from', SHOT, 'hola\nun mensaje de confirmacion', '--note', 'Jhon, 10:08');
  const r = client(dir, 'correct', 'SAID-001', 'un mensjae de confirmacion');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /^SAID-001\n> un mensjae de confirmacion\n/);
  assert.match(read(dir, 'docs/client/said.md'),
    /## SAID-001\nFrom: 2026-12-20-whatsapp\.png\n> un mensjae de confirmacion\n\nJhon, 10:08\n\n- \d{4}-\d\d-\d\d: copied wrong from the file, it was: «hola \/ un mensaje de confirmacion»\n$/);
  assert.strictEqual(client(dir, 'check').code, 0);
});

test('correct refuses a question, the same words, no words, an unknown id and an entry whose file is gone', () => {
  const dir = repo();
  client(dir, 'said', '--from', SHOT, 'un mensaje');
  client(dir, 'ask', 'Which screen?', '--meanwhile', 'The new one');
  const before = read(dir, 'docs/client/said.md');
  assert.match(client(dir, 'correct', 'Q-001', 'x').out, /is a question/);
  assert.match(client(dir, 'correct', 'SAID-001', 'un mensaje').out, /already has those words/);
  assert.strictEqual(client(dir, 'correct', 'SAID-001').code, 2);
  assert.match(client(dir, 'correct', 'SAID-009', 'x').out, /does not exist/);
  fs.unlinkSync(path.join(dir, 'docs/client', SHOT));
  assert.match(client(dir, 'correct', 'SAID-001', 'un mensjae').out, /has no file/);
  assert.strictEqual(read(dir, 'docs/client/said.md'), before);
});

test('nothing is said without a file of the evidence folder', () => {
  const dir = repo({ 'notes/outside.txt': 'x' });
  assert.strictEqual(client(dir, 'said', 'I want it blue').code, 2);
  for (const from of ['nope.png', 'notes/outside.txt', '../elsewhere.png']) {
    const r = client(dir, 'said', '--from', from, 'I want it blue');
    assert.strictEqual(r.code, 1, from);
    assert.match(r.out, /is not a file in docs\/client\//);
  }
  assert.strictEqual(fs.existsSync(path.join(dir, 'docs/client/said.md')), false);
  assert.strictEqual(client(dir, 'said', '--from', 'docs/client/' + SHOT, 'I want it blue').code, 0);
});

test('a question needs what is taken meanwhile, and what it is about must exist', () => {
  const dir = repo();
  client(dir, 'said', '--from', SHOT, 'reject a transfer');
  assert.match(client(dir, 'ask', 'Whole or by product?').out, /needs --meanwhile/);
  assert.match(client(dir, 'ask', 'Whole or by product?', '--meanwhile', 'Whole', '--about', 'SAID-009').out, /SAID-009 does not exist/);
  const r = client(dir, 'ask', 'Whole or\nby product?', '--meanwhile', 'Whole', '--about', 'SAID-001');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /^Q-001 {2}open {2}Whole or by product\?/);
  assert.strictEqual(read(dir, 'docs/client/questions.md'),
    '# What is still not known\n\n## Q-001\nState: open\nAbout: SAID-001\nQuestion: Whole or by product?\nMeanwhile: Whole\n');
});

test('an answer of the client closes a question only with the file that proves it', () => {
  const dir = repo();
  client(dir, 'ask', 'Whole or by product?', '--meanwhile', 'Whole');
  assert.match(client(dir, 'answer', 'Q-001', 'By product').out, /needs --source/);
  const no = client(dir, 'answer', 'Q-001', 'By product', '--source', 'call-nobody-recorded.txt');
  assert.strictEqual(no.code, 1);
  assert.match(read(dir, 'docs/client/questions.md'), /State: open/);
  const r = client(dir, 'answer', 'Q-001', 'By product', '--source', SHOT, '--date', '2026-12-21');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /Taken meanwhile: Whole/);
  assert.match(read(dir, 'docs/client/questions.md'), /State: answered\nQuestion: Whole or by product\?\nMeanwhile: Whole\nAnswer: By product\nSource: 2026-12-20-whatsapp\.png · 2026-12-21\n/);
  assert.match(client(dir, 'answer', 'Q-007', 'x', '--source', SHOT).out, /Q-007 does not exist/);
});

test('the owner decides without the client, and the answer of the client still comes on top', () => {
  const dir = repo();
  client(dir, 'ask', 'Who can reject?', '--meanwhile', 'Whoever can accept');
  const d = client(dir, 'decide', 'Q-001', '--date', '2026-12-20');
  assert.strictEqual(d.code, 0, d.out);
  assert.match(read(dir, 'docs/client/questions.md'), /State: decided\n.*\n.*\nAnswer: Whoever can accept\nSource: owner · 2026-12-20\n/);
  assert.match(client(dir, 'list').out, /Q-001 {2}decided {2}Who can reject\? → Whoever can accept\n0 open \(0 never asked\), 1 decided without the client, 0 answered\. 0 things said\./);
  const a = client(dir, 'answer', 'Q-001', 'Only the administrator', '--source', SHOT, '--date', '2026-12-22');
  assert.match(a.out, /The owner had decided it: Whoever can accept\nCompare the two/);
  const text = read(dir, 'docs/client/questions.md');
  assert.match(text, /State: answered/);
  assert.match(text, /\n\n- 2026-12-22: was decided: Whoever can accept \(owner · 2026-12-20\)\n$/);
  const again = client(dir, 'decide', 'Q-001', 'Everyone');
  assert.strictEqual(again.code, 1);
  assert.match(again.out, /does not decide over an answer of the client/);
});

test('the list counts from the entries and says which open question nobody asked', () => {
  const dir = repo({ 'docs/client/questionnaire-1.md': '# Q' });
  for (const q of ['One?', 'Two?', 'Three?', 'Four?']) client(dir, 'ask', q, '--meanwhile', 'yes');
  client(dir, 'decide', 'Q-002');
  client(dir, 'answer', 'Q-003', 'no', '--source', SHOT);
  assert.match(client(dir, 'asked', 'Q-001', '--in', 'nope.md').out, /not a file of this repository/);
  assert.strictEqual(client(dir, 'asked', 'Q-001', 'Q-002', '--in', 'docs/client/questionnaire-1.md', '--date', '2026-12-11').code, 0);
  client(dir, 'asked', 'Q-001', '--in', 'docs/client/questionnaire-1.md', '--date', '2026-12-12');
  assert.match(read(dir, 'docs/client/questions.md'), /Asked: docs\/client\/questionnaire-1\.md · 2026-12-11\n/);
  const all = client(dir, 'list').out.split('\n');
  assert.deepStrictEqual(all.map((l) => l.split('  ').slice(0, 2).join('|').replace(/, asked \d+ days? ago in \S+/, '')), ['Q-001|open', 'Q-002|decided', 'Q-004|open, never asked', '2 open (1 never asked), 1 decided without the client, 1 answered. 0 things said.']);
  assert.deepStrictEqual(client(dir, 'list', '--unasked').out.split('\n').slice(0, -1).map((l) => l.slice(0, 5)), ['Q-004']);
  assert.strictEqual(client(dir, 'list', '--all').out.split('\n').length, 5);
  assert.strictEqual(client(dir, 'list', 'extra').code, 2);
});

test('what was sent says the day, and the list says how long it has waited', () => {
  const dir = repo({ 'docs/questionnaires/2026-12-11-jhon.md': '# 1', 'docs/questionnaires/2026-12-18-danitza.md': '# 2' });
  for (const q of ['One?', 'Two?', 'Three?']) client(dir, 'ask', q, '--meanwhile', 'yes');
  client(dir, 'decide', 'Q-003');
  client(dir, 'asked', 'Q-001', 'Q-003', '--in', 'docs/questionnaires/2026-12-11-jhon.md', '--date', '2026-12-11');
  client(dir, 'asked', 'Q-001', '--in', 'docs/questionnaires/2026-12-18-danitza.md', '--date', '2026-12-18');
  assert.match(read(dir, 'docs/client/questions.md'), /Asked: docs\/questionnaires\/2026-12-11-jhon\.md · 2026-12-11, docs\/questionnaires\/2026-12-18-danitza\.md · 2026-12-18\n/);
  const l = client(dir, 'list', '--date', '2026-12-21').out.split('\n');
  assert.match(l[0], /^Q-001 {2}open, asked 3 days ago in docs\/questionnaires\/2026-12-18-danitza\.md {2}One\?/);
  assert.match(l[1], /^Q-002 {2}open, never asked {2}Two\?/);
  assert.match(l[2], /^Q-003 {2}decided, asked 10 days ago in docs\/questionnaires\/2026-12-11-jhon\.md {2}Three\?/);
  const w = client(dir, 'list', '--waiting', '--date', '2026-12-21').out.split('\n');
  assert.deepStrictEqual(w.slice(0, -1).map((x) => x.slice(0, 5)), ['Q-003', 'Q-001']);
  assert.strictEqual(client(dir, 'check').code, 0);
  write(dir, { 'docs/client/questions.md': read(dir, 'docs/client/questions.md').replace('2026-12-18-danitza.md', 'gone.md') });
  assert.match(client(dir, 'check').out, /Q-001: asked in docs\/questionnaires\/gone\.md, which does not exist/);
});

test('an entry asked before days were kept still reads, with no days', () => {
  const dir = repo({ 'docs/client/questions.md': '# Q\n\n## Q-001\nState: open\nQuestion: a?\nMeanwhile: b\nAsked: docs/client/2026-12-20-whatsapp.png\n\n## Q-002\nState: open\nQuestion: c?\nMeanwhile: d\nAsked: docs/client/2026-12-20-whatsapp.png · 2026-12-20\n' });
  assert.match(client(dir, 'list').out, /^Q-001 {2}open, asked in docs\/client\/2026-12-20-whatsapp\.png {2}a\?/);
  assert.deepStrictEqual(client(dir, 'list', '--waiting').out.split('\n').slice(0, 2).map((l) => l.slice(0, 5)), ['Q-002', 'Q-001']);
  assert.strictEqual(client(dir, 'check').code, 0);
});

test('the client confirms a part of a question with its file, and the question stays as it was', () => {
  const dir = repo();
  client(dir, 'ask', 'How is an order rejected?', '--meanwhile', 'With a reason; the branch sees it');
  client(dir, 'decide', 'Q-001', '--date', '2026-12-10');
  assert.match(client(dir, 'confirm', 'Q-001', 'With a reason').out, /needs --source/);
  assert.strictEqual(client(dir, 'confirm', 'Q-001', 'With a reason', '--source', 'nope.png').code, 1);
  const r = client(dir, 'confirm', 'Q-001', 'With a reason', '--source', SHOT, '--date', '2026-12-20');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /^Q-001  decided, 1 part confirmed/);
  assert.match(r.out, /answer/);
  client(dir, 'confirm', 'Q-001', 'The branch sees it', '--source', SHOT, '--date', '2026-12-20');
  const text = read(dir, 'docs/client/questions.md');
  assert.match(text, /State: decided\n/);
  assert.match(text, /\n- 2026-12-20: confirmed by the client: With a reason \(2026-12-20-whatsapp\.png\)\n- 2026-12-20: confirmed by the client: The branch sees it \(2026-12-20-whatsapp\.png\)\n$/);
  assert.match(client(dir, 'list').out, /^Q-001 {2}decided, 2 parts confirmed {2}/);
  client(dir, 'answer', 'Q-001', 'With a reason; the branch sees it', '--source', SHOT);
  const no = client(dir, 'confirm', 'Q-001', 'x', '--source', SHOT);
  assert.strictEqual(no.code, 1);
  assert.match(no.out, /already answered/);
  assert.strictEqual(client(dir, 'check').code, 0);
});

test('a question says which spec built on it, and the list names what landed without the client\'s word', () => {
  const spec = (landed) => ['# Reject a transfer', '', 'Spec: approved 2026-12-20 22:09 · criteria 2546169e0c09', ...(landed ? ['Landed: 2026-12-21 · https://example.invalid/pr/7'] : []), '',
    '<!-- bstack:decisions -->', '| ID | Decision | Answer | By | Criteria |', '|---|---|---|---|---|',
    '| D2 | How the reason is written | Free text, not the list of Q-001 | owner | C1 |',
    '| D5 | Whole or per product | Whole (star of **Q-001**) | client | C1 |',
    '| D6 | Who rejects | Who can accept, Q-002 | client | C7 |', '', '## Notes', '', 'Q-003 is cited here and not in a row.', ''].join('\n');
  const dir = repo({ '.claude/bstack.json': JSON.stringify({ specs: 'docs/specs', client: {} }), 'docs/specs/23-reject.md': spec(false) });
  for (const q of ['Whole or per product?', 'Who rejects?', 'Does the sender hear of it?']) client(dir, 'ask', q, '--meanwhile', 'yes');
  client(dir, 'decide', 'Q-001', 'Whole, with a free text reason', '--date', '2026-12-20');
  const shown = client(dir, 'show', 'Q-001', 'Q-003').out;
  assert.match(shown, /\n\nCited by docs\/specs\/23-reject\.md D2 \(owner\), D5 \(client\), not landed yet\n/);
  assert.doesNotMatch(shown.split('## Q-003')[1], /Cited by/);
  assert.strictEqual(client(dir, 'list', '--built').out.split('\n').length, 1);

  write(dir, { 'docs/specs/23-reject.md': spec(true) });
  const built = client(dir, 'list', '--built', '--date', '2026-12-22').out.split('\n');
  assert.deepStrictEqual(built.slice(0, -1).map((l) => l.split('  ').slice(0, 2).join('|')), ['Q-001|decided, built in 23-reject (2026-12-21)', 'Q-002|open, never asked, built in 23-reject (2026-12-21)']);
  assert.match(built[built.length - 1], /; 2 built on without the client's word \(--built\)\./);
  const conf = client(dir, 'confirm', 'Q-002', 'who receives', '--source', SHOT).out;
  assert.match(conf, /\nCited by docs\/specs\/23-reject\.md D6 \(client\), landed 2026-12-21\n/);
  const a = client(dir, 'answer', 'Q-001', 'Per product', '--source', SHOT).out;
  assert.match(a, /Cited by docs\/specs\/23-reject\.md D2 \(owner\), D5 \(client\), landed 2026-12-21\nSomething was built on what this question had before/);
  assert.doesNotMatch(client(dir, 'list', '--built').out, /Q-001/);
});

test('without the folder of specs, nothing is cited', () => {
  const dir = repo({ 'docs/specs/23-reject.md': '<!-- bstack:decisions -->\n| D5 | x | Q-001 | client | C1 |\n' });
  client(dir, 'ask', 'Whole?', '--meanwhile', 'yes');
  assert.doesNotMatch(client(dir, 'show', 'Q-001').out, /Cited by/);
});

test('a file that keeps ids of its own keeps them', () => {
  const dir = repo({
    'docs/client/said.md': '# Inventario\n\n## REQ-CLI-01\nFrom: 2026-12-20-whatsapp.png\n> uno\n\n## REQ-CLI-01c\nFrom: 2026-12-20-whatsapp.png\n> uno c\n\n## REQ-CLI-275\nFrom: 2026-12-20-whatsapp.png\n> ultimo\n',
    'docs/client/questions.md': '# Dudas\n\n## AMB-001\nState: open\nQuestion: ¿Qué es pilotaje?\nMeanwhile: Un gasto\n',
  });
  assert.match(client(dir, 'said', '--from', SHOT, 'otro').out, /^REQ-CLI-276\n/);
  assert.match(client(dir, 'ask', '¿Y esto?', '--meanwhile', 'sí', '--about', 'REQ-CLI-01c, AMB-001').out, /^AMB-002 /);
  assert.match(read(dir, 'docs/client/said.md'), /^# Inventario\n\n## REQ-CLI-01\n/);
  assert.strictEqual(client(dir, 'check').code, 0);
});

test('where the files live is the project\'s to say', () => {
  const dir = repo({ '.claude/bstack.json': '{ "client": { "evidence": "material", "said": "docs/discovery/said.md", "questions": "docs/discovery/questions.md" } }', 'material/call.txt': 'x' });
  assert.strictEqual(client(dir, 'said', '--from', SHOT, 'x').code, 1);
  assert.strictEqual(client(dir, 'said', '--from', 'call.txt', 'I want it blue').code, 0);
  assert.strictEqual(fs.existsSync(path.join(dir, 'docs/discovery/said.md')), true);
});

test('the one file of the project says where the record and the specs are', () => {
  const spec = ['# Reject a transfer', '', 'Spec: approved 2026-12-20 22:09 · criteria 2546169e0c09', '',
    '<!-- bstack:decisions -->', '| ID | Decision | Answer | By | Criteria |', '|---|---|---|---|---|',
    '| D5 | Whole or per product | Whole (Q-001) | client | C1 |', ''].join('\n');
  const dir = repo({
    '.claude/bstack.json': JSON.stringify({ specs: 'specs', client: { evidence: 'material', said: 'record/said.md', questions: 'record/questions.md' } }),
    'material/call.txt': 'x', 'specs/23-reject.md': spec,
  });
  assert.strictEqual(client(dir, 'said', '--from', 'call.txt', 'I want it blue').code, 0);
  assert.strictEqual(client(dir, 'ask', 'Whole or per product?', '--meanwhile', 'whole').code, 0);
  assert.strictEqual(fs.existsSync(path.join(dir, 'record/said.md')), true);
  assert.strictEqual(fs.existsSync(path.join(dir, 'record/questions.md')), true);
  assert.match(client(dir, 'show', 'Q-001').out, /Cited by specs\/23-reject\.md D5 \(client\)/);
  // A `client` key that names no place: the default ones.
  const plain = repo({ '.claude/bstack.json': '{ "client": {} }', 'docs/client/call.txt': 'x' });
  assert.strictEqual(client(plain, 'said', '--from', 'call.txt', 'x').code, 0);
  assert.strictEqual(fs.existsSync(path.join(plain, 'docs/client/said.md')), true);
});

test('show gives an entry whole, find looks in both files without accents, note adds a dated line', () => {
  const dir = repo();
  client(dir, 'said', '--from', SHOT, 'Agregar el código de ítem del proveedor');
  client(dir, 'ask', '¿En qué vistas sale el ítem?', '--meanwhile', 'En todas');
  const f = client(dir, 'find', 'ITEM', 'codigo');
  assert.match(f.out, /^SAID-001 {2}Agregar el código de ítem del proveedor\n1 entry has it/);
  assert.strictEqual(client(dir, 'find', 'item').out.split('\n').length, 3);
  assert.strictEqual(client(dir, 'note', 'Q-001', 'Jhon said he would answer on Monday', '--date', '2026-12-20').code, 0);
  const s = client(dir, 'show', 'Q-001', 'SAID-001');
  assert.strictEqual(s.code, 0);
  assert.match(s.out, /^## Q-001\nState: open\n.*\n.*\n\n- 2026-12-20: Jhon said he would answer on Monday\n\n## SAID-001\n/);
  assert.strictEqual(client(dir, 'show', 'Q-404').code, 1);
  assert.strictEqual(client(dir, 'note', 'Q-001', 'x', '--date', 'yesterday').code, 2);
});

test('check names what does not agree: ids, states, missing files and citations', () => {
  const dir = repo({
    'docs/client/said.md': '# Said\n\n## SAID-001\nFrom: 2026-12-20-whatsapp.png\n> one\n\n## SAID-001\nFrom: gone.png\n> two\n\n## SAID-003\nFrom: 2026-12-20-whatsapp.png\n',
    'docs/client/questions.md': '# Q\n\n## Q-001\nState: Abierta\nQuestion: a?\n\n## Q-002\nState: open\nQuestion: b?\nAbout: SAID-009\n\n## Q-003\nState: answered\nQuestion: c?\nAnswer: yes\nSource: a call · 2026-12-01\n\n## Q-004\nState: decided\nQuestion: d?\nState: open\n',
    'docs/specs/01-reject.md': 'D5 comes from Q-002 and from Q-077. SAID-001 holds, XQ-099 and Q-0021xy are not ids of ours.\n',
  });
  const r = client(dir, 'check');
  assert.strictEqual(r.code, 1);
  const lines = r.out.split('\n').slice(1).map((l) => l.trim());
  assert.deepStrictEqual(lines, [
    'SAID-001: defined twice (docs/client/said.md and docs/client/said.md); when two copies took it, client.js renumber --base <the branch this change lands on, whose entries keep their ids>',
    'Q-004: the line "State:" is written twice',
    'SAID-001: comes from gone.png, which is not in docs/client/',
    'SAID-003: no words of the client (a line that starts with ">")',
    'Q-001: the state is "Abierta", not one of open, answered, decided',
    'Q-002: open, and nothing says what is taken meanwhile',
    'Q-002: is about SAID-009, which does not exist',
    'Q-003: answered from a call, which is not in docs/client/',
    'Q-004: decided, with no "Answer:"',
    'docs/specs/01-reject.md:1 cites Q-077, which does not exist',
  ]);
  assert.match(r.out, /^Client record: 3 things said and 4 questions; 10 things do not agree\./);
});

test('check reads the citations of another repository too', () => {
  const dir = repo();
  client(dir, 'ask', 'One?', '--meanwhile', 'yes');
  spawnSync(GIT, ['add', '-A'], { cwd: dir });
  const product = repo({ 'src/reject.ts': '// Q-001 decided who can reject; Q-002 the rest\n' });
  const r = client(dir, 'check', '--also', product);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, new RegExp(`${path.basename(product)}: src/reject\\.ts:1 cites Q-002, which does not exist`));
  assert.strictEqual(client(dir, 'check').code, 0);
  assert.match(client(dir, 'check').out, /^Client record: 0 things said and 1 questions, every answer has its file and every citation holds\./);
});

test('reading an entry and writing it back changes nothing', () => {
  const text = '# Dudas\n\n## AMB-005\nState: answered\nAbout: REQ-CLI-01b\nQuestion: ¿En qué moneda?\nMeanwhile: Cada gasto con su moneda\nAnswer: Mezclado\nSource: 2026-11-17-respuestas.pdf · 2026-11-17\nAsked: docs/discovery/cuestionario-cliente-v1.md\n\nBloquea: FSD\n\n- 2026-11-18: **Hipótesis confirmada**: marcó «x Sí»\n';
  const p = parse(text);
  assert.strictEqual([p.head, ...p.blocks.map(render)].join('\n\n') + '\n', text);
  assert.deepStrictEqual(p.blocks[0].history, [{ date: '2026-11-18', text: '**Hipótesis confirmada**: marcó «x Sí»' }]);
});

test('anything else is the usage', () => {
  for (const args of [[], ['open'], ['said'], ['ask'], ['confirm'], ['list', '--everything'], ['show'], ['find']]) assert.strictEqual(run(args).code, 2, args.join(' '));
});

test('without the key and without a record, nothing is written and the refusal says how it is turned on', () => {
  const dir = repo({ '.claude/bstack.json': '{ "specs": "docs/specs" }' });
  for (const args of [['said', '--from', SHOT, 'x'], ['ask', 'q?', '--meanwhile', 'm']]) {
    const r = client(dir, ...args);
    assert.strictEqual(r.code, 1);
    assert.match(r.out, /^This project has no client: \.claude\/bstack\.json has no `client` key, and there is no record in docs\/client\/\..*setup\.js" --client --write/);
  }
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'docs/client')), [SHOT]);
  // A repository that is not set up at all is told the same.
  const bare = repo({ '.claude/other.json': '{}' });
  assert.match(client(bare, 'said', '--from', SHOT, 'x').out, /^This project has no client: \.claude\/bstack\.json has no `client` key/);
  // Turned on with the script it names, it works.
  const setups = require('../scripts/setup.js');
  assert.strictEqual(setups.run(setups.parseArgs(['--client', '--write', '--repo', dir])).code, 0);
  assert.strictEqual(client(dir, 'said', '--from', SHOT, 'x').code, 0);
  assert.doesNotMatch(client(dir, 'check').out, /Note:/);
});

test('a record whose project does not name it works as before, and check says so', () => {
  const dir = repo({ '.claude/bstack.json': '{}', 'docs/client/questions.md': '# What is still not known\n\n## Q-001\nState: open\nQuestion: q\nMeanwhile: m\n' });
  assert.strictEqual(client(dir, 'ask', 'another?', '--meanwhile', 'm').code, 0);
  assert.strictEqual(client(dir, 'said', '--from', SHOT, 'x').code, 0);
  const r = client(dir, 'check');
  assert.strictEqual(r.code, 0);
  assert.match(r.out, /every citation holds\.\nNote: \.claude\/bstack\.json does not say this project has a client, and the record is there: everything works the same\. .*setup\.js" --write writes it down\.$/);
  assert.doesNotMatch(client(dir, 'list').out, /Note:/);
});

// Two copies of one repository, each with a question and a sentence of the client the other
// does not know: `main` landed its own, and `change` wrote its own and a spec that cites them.
function twoCopies() {
  const dir = repo();
  const git = (...args) => { const r = spawnSync(GIT, args, { cwd: dir, encoding: 'utf8' }); assert.strictEqual(r.status === 0 || args[0] === 'merge', true, args.join(' ') + '\n' + r.stderr); return r; };
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git('config', k, v);
  const commit = (m) => { git('add', '-A'); git('commit', '-q', '-m', m); };
  client(dir, 'ask', 'Moneda de las facturas?', '--meanwhile', 'soles');
  client(dir, 'said', '--from', SHOT, 'quiero ver las facturas');
  write(dir, { 'docs/specs/old.md': 'Cites Q-001.\n' });
  commit('base');
  git('branch', '-M', 'main');
  git('checkout', '-q', '-b', 'change');
  client(dir, 'said', '--from', SHOT, 'las notas las ve Rosa');
  client(dir, 'ask', 'Quien aprueba una nota de credito?', '--meanwhile', 'el contador', '--about', 'SAID-002');
  client(dir, 'note', 'Q-002', 'sale de SAID-002, y Q-001 sigue igual', '--date', '2026-12-29');
  write(dir, { 'docs/specs/b.md': 'Takes Q-002 meanwhile, from SAID-002; Q-001 too. Not XQ-002.\n' });
  commit('change');
  git('checkout', '-q', 'main');
  client(dir, 'said', '--from', SHOT, 'el IGV va aparte');
  client(dir, 'ask', 'Se factura con IGV incluido?', '--meanwhile', 'incluido');
  write(dir, { 'docs/specs/a.md': 'Takes Q-002 meanwhile, from SAID-002.\n' });
  commit('main');
  return { dir, git };
}
const Q = 'docs/client/questions.md';
const S = 'docs/client/said.md';

test('with the marks of a merge in the record, check says what happened and nothing is written', () => {
  const { dir, git } = twoCopies();
  git('checkout', '-q', 'change');
  assert.notStrictEqual(git('merge', 'main').status, 0);
  const before = read(dir, Q);
  assert.match(before, /^<<<<<<< /m);
  const r = client(dir, 'check');
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /docs\/client\/questions\.md: a merge left its marks in it/);
  assert.match(r.out, /docs\/client\/said\.md: a merge left its marks in it/);
  assert.match(r.out, /Do not pick a side.*client\.js renumber --base/);
  assert.doesNotMatch(r.out, /written twice|defined twice/);
  for (const args of [['ask', 'otra?', '--meanwhile', 'x'], ['note', 'Q-001', 'x'], ['list'], ['show', 'Q-002']]) {
    const w = client(dir, ...args);
    assert.strictEqual(w.code, 1, args.join(' '));
    assert.match(w.out, /a merge left its marks in it/);
  }
  assert.strictEqual(read(dir, Q), before);
});

test('renumber keeps both entries, moves the ones of this copy to the next ids, and its files cite the new ones', () => {
  const { dir, git } = twoCopies();
  git('checkout', '-q', 'change');
  git('merge', 'main');
  const r = client(dir, 'renumber', '--base', 'main');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /SAID-002 → SAID-003 {2}las notas las ve Rosa/);
  assert.match(r.out, /Q-002 → Q-003 {2}Quien aprueba una nota de credito\?/);
  assert.match(r.out, /Citations changed in: docs\/specs\/b\.md \(2\)\./);
  assert.strictEqual(read(dir, Q),
    '# What is still not known\n\n## Q-001\nState: open\nQuestion: Moneda de las facturas?\nMeanwhile: soles\n\n'
    + '## Q-002\nState: open\nQuestion: Se factura con IGV incluido?\nMeanwhile: incluido\n\n'
    + '## Q-003\nState: open\nAbout: SAID-003\nQuestion: Quien aprueba una nota de credito?\nMeanwhile: el contador\n\n- 2026-12-29: sale de SAID-003, y Q-001 sigue igual\n');
  assert.match(read(dir, S), /## SAID-002\nFrom: .*\n> el IGV va aparte\n\n## SAID-003\nFrom: .*\n> las notas las ve Rosa\n$/);
  assert.strictEqual(read(dir, 'docs/specs/b.md'), 'Takes Q-003 meanwhile, from SAID-003; Q-001 too. Not XQ-002.\n');
  assert.strictEqual(read(dir, 'docs/specs/a.md'), 'Takes Q-002 meanwhile, from SAID-002.\n');
  assert.strictEqual(read(dir, 'docs/specs/old.md'), 'Cites Q-001.\n');
  git('add', '-A');
  const c = client(dir, 'check');
  assert.strictEqual(c.code, 0, c.out);
  assert.match(client(dir, 'renumber', '--base', 'main').out, /^Nothing to renumber/);
});

test('renumber tells the copies apart by the base, whichever side of the merge it is on', () => {
  const { dir, git } = twoCopies();
  git('merge', 'change');
  const r = client(dir, 'renumber', '--base', 'HEAD');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(read(dir, Q), /## Q-002\nState: open\nQuestion: Se factura con IGV incluido\?[^]*## Q-003\nState: open\nAbout: SAID-003\nQuestion: Quien aprueba/);
  assert.strictEqual(read(dir, 'docs/specs/b.md'), 'Takes Q-003 meanwhile, from SAID-003; Q-001 too. Not XQ-002.\n');
  assert.strictEqual(read(dir, 'docs/specs/a.md'), 'Takes Q-002 meanwhile, from SAID-002.\n');
});

test('renumber also settles two entries left by hand under one id', () => {
  const { dir, git } = twoCopies();
  git('checkout', '-q', 'change');
  const mine = read(dir, Q).split('\n\n## Q-002\n')[1];
  git('merge', 'main');
  git('checkout', '--theirs', Q, S);
  fs.writeFileSync(path.join(dir, Q), read(dir, Q) + '\n## Q-002\n' + mine);
  assert.match(client(dir, 'check').out, /Q-002: defined twice .*renumber --base/);
  const r = client(dir, 'renumber', '--base', 'main');
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /Q-002 → Q-003/);
  assert.match(read(dir, Q), /## Q-002\nState: open\nQuestion: Se factura[^]*## Q-003\nState: open\nAbout: SAID-002\nQuestion: Quien aprueba/);
  assert.match(read(dir, 'docs/specs/b.md'), /^Takes Q-003 meanwhile, from SAID-002;/);
});

test('renumber refuses one entry the two copies changed, a base that is not one, and a call without it', () => {
  const { dir, git } = twoCopies();
  git('checkout', '-q', '-b', 'other', 'main');
  client(dir, 'decide', 'Q-001', 'dolares', '--date', '2026-12-29');
  git('commit', '-q', '-am', 'other');
  git('checkout', '-q', 'main');
  client(dir, 'decide', 'Q-001', 'soles', '--date', '2026-12-29');
  git('commit', '-q', '-am', 'main decides');
  git('checkout', '-q', 'other');
  git('merge', 'main');
  const before = read(dir, Q);
  const r = client(dir, 'renumber', '--base', 'main');
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /settled by hand[^]*Nothing was written\.$/);
  assert.strictEqual(read(dir, Q), before);
  assert.match(client(dir, 'renumber', '--base', 'nope').out, /nope is not a branch or a commit/);
  assert.strictEqual(client(dir, 'renumber').code, 2);
  assert.strictEqual(client(dir, 'renumber', 'Q-002', '--base', 'main').code, 2);
});
