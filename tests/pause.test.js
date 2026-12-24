'use strict';
require('./lib/no-user-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const pauses = require('../scripts/pause.js');
const notes = require('../scripts/notes.js');
const reviews = require('../scripts/review.js');
const handoffs = require('../scripts/lib/handoff.js');

const ROOT = path.join(__dirname, '..');
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

function repo(prefix, pkg = { name: 'app', scripts: { 'check:full': 'x' } }) {
  const root = tmp(prefix);
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(pkg));
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  return root;
}
const go = (root, command) => pauses.pause(pauses.parseArgs([command, '--repo', root]));
const NOTE = (first, parts = {}) => [first, ''].concat(pauses.PARTS.flatMap(([title]) => ['## ' + title, parts[title] || 'nothing', ''])).join('\n');
const write = (root, branch, text) => {
  const file = handoffs.of(root, branch).file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const NOTHING = 'Next session: nothing is under way';

test('start says where the note goes, its first line, what the records say and the four parts', () => {
  const root = repo('bstack-pause-');
  sh(root, ['checkout', '-q', '-b', 'feat/export']);
  const r = go(root, 'start');
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.lines[0], 'Handoff: docs/handoff/feat-export.md in ' + root + ' - there is no note of "feat/export" yet');
  assert.strictEqual(r.lines[1], 'Its first line, as it is: ' + NOTHING);
  assert.match(r.lines[2], /The note repeats none of it:$/);
  assert.ok(r.lines.some((l) => l.startsWith('  | Next: NONE - no change is under way')), 'the lines of next.js, marked');
  assert.ok(r.lines.includes('Loose ends a script can see: none.'));
  for (const [title] of pauses.PARTS) assert.ok(r.lines.some((l) => l.startsWith('  ## ' + title + '  - ')), title);
  assert.match(r.lines[r.lines.length - 1], /at most 40 lines.*Then `pause\.js check`\.$/);
  assert.ok(!fs.existsSync(path.join(root, 'docs')), 'it writes nothing');
});

test('the first line is the sentence of the `Model:` line when the next step runs on a model', () => {
  assert.strictEqual(pauses.firstLine(['Change: x', 'Next: build-from-spec (step 4) - a slice for C2.', 'Model: the session of "build-from-spec" runs on opus (nobody named another). A session that stops before this step ends with one line for the owner: "Next session: build-from-spec, on opus".']),
    'Next session: build-from-spec, on opus');
  assert.strictEqual(pauses.firstLine(['Next: code-review - no review has been recorded.']), 'Next session: code-review');
  assert.strictEqual(pauses.firstLine(['Next: nothing until the owner asks - the pull request is green.']), 'Next session: nothing until the owner asks');
  assert.strictEqual(pauses.firstLine(['Next: NONE - no change is under way in /x.']), NOTHING);
});

test('start names the loose ends a script sees: files, commits not pushed, findings and notes by their ID', () => {
  const root = repo('bstack-pause-');
  const remote = tmp('bstack-pause-remote-');
  sh(remote, ['init', '-q', '--bare']);
  sh(root, ['remote', 'add', 'origin', remote]);
  sh(root, ['checkout', '-q', '-b', 'feat']);
  const never = go(root, 'start').lines.join('\n');
  assert.match(never, /- "feat" of .* was never pushed\. .*the push is theirs to ask\./);
  sh(root, ['push', '-q', '-u', 'origin', 'feat']);
  fs.writeFileSync(path.join(root, 'a.js'), '1\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: a']);
  fs.writeFileSync(path.join(root, 'b.js'), '2\n');
  notes.keep(root, [{ class: 'design', text: 'the title is cut' }], '/w1', '2026-12-23T10:00:00.000Z');
  const findings = path.join(root, 'findings.json');
  writeJson(findings, [{ id: 'S1', answer: 'fixed', note: 'x' }, { id: 'B1', answer: '', note: '' }]);
  writeJson(reviews.runFile(root), { findings });
  writeJson(reviews.stampFile(root), { state: 'open', branch: 'feat', open: 1, total: 2 });
  const out = go(root, 'start').lines.join('\n');
  assert.match(out, /- 2 file\(s\) not committed in .*: b\.js, findings\.json\. Commit what is finished; name in the note each one that stays/);
  assert.match(out, /- 1 commit\(s\) of "feat" in .* are not pushed\./);
  assert.match(out, /- the review has finding\(s\) without an answer: B1\. .*by its ID/);
  assert.match(out, /- 1 note\(s\) of the walks without an answer: N1\. .*by its ID/);
});

test('check refuses a note for each thing it cannot leave out, and says what to do', () => {
  const root = repo('bstack-pause-');
  const none = go(root, 'check');
  assert.strictEqual(none.code, 1);
  assert.match(none.lines[0], /^Handoff: NOT READY - there is no note in .*docs\/handoff\/main\.md\. `pause\.js start` says what goes in it\.$/);

  const bad = (text) => { write(root, 'main', text); const r = go(root, 'check'); assert.strictEqual(r.code, 1, text); return r.lines.join('\n'); };
  assert.match(bad(NOTE('Next: go on')), /its first line is not the step the next session opens\. Write it as it is: "Next session: nothing is under way"/);
  assert.match(bad(NOTE(NOTHING).replace('## Not verified\nnothing\n', '')), /the part "## Not verified" is missing\. When there is nothing to say in it, it says "nothing"/);
  assert.match(bad(NOTE(NOTHING).replace('## Not verified\nnothing\n', '## Not verified\n\n')), /the part "## Not verified" is empty\./);
  assert.match(bad(NOTE(NOTHING) + '## Done\n- everything\n'), /1 part\(s\) that are not one of the four: "Done"\. .*take the part out/);
  assert.match(bad(NOTE(NOTHING, { 'Not verified': Array(40).fill('- x').join('\n') })), /it has \d+ lines and a note is at most 40\. Point to the file, the commit or the ID/);
  fs.writeFileSync(path.join(root, 'left.js'), '1\n');
  fs.mkdirSync(path.join(root, 'src', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'lib', 'x.ts'), '1\n');
  const unnamed = bad(NOTE(NOTHING));
  assert.match(unnamed, /2 file\(s\) are not committed and the note does not name them: left\.js, src\/lib\/x\.ts\. Commit what is finished; name each one that stays under "## Before touching"/);
  assert.match(unnamed, /Handoff: NOT READY - 1 thing\(s\) to fix in docs\/handoff\/main\.md, then `check` again\.$/);
  // The file by its path, and another by the folder it is in.
  write(root, 'main', NOTE(NOTHING, { 'Before touching': '- left.js and src/lib/ are a trial of the owner: leave them.' }));
  assert.strictEqual(go(root, 'check').code, 0);
});

test('check accepts a note written as start says, asks for its commit and gives the line for the owner', () => {
  const root = repo('bstack-pause-');
  sh(root, ['checkout', '-q', '-b', 'feat']);
  const file = write(root, 'feat', NOTE(NOTHING, { 'Waiting for the owner': '- N3: recommend to fix it.' }));
  const r = go(root, 'check');
  assert.strictEqual(r.code, 0);
  assert.match(r.lines[0], /^Handoff: READY - docs\/handoff\/feat\.md, 13 lines\. Commit it, alone/);
  assert.strictEqual(r.lines[1], 'The last line of your answer, in the owner\'s language and with nothing after it: "Next session: nothing is under way. Handoff: docs/handoff/feat.md".');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'docs: handoff of feat']);
  assert.strictEqual(go(root, 'check').lines[0], 'Handoff: READY - docs/handoff/feat.md, 13 lines.');
  // The next pause sees the note before, with the day of its commit.
  const again = go(root, 'start').lines;
  assert.match(again[0], /it replaces the note of \d{4}-\d\d-\d\d \(git keeps that one\)$/);
  assert.ok(again.includes('  | - N3: recommend to fix it.'));
  fs.appendFileSync(file, '\n');
  assert.match(go(root, 'start').lines[0], /it replaces the note of \d{4}-\d\d-\d\d, changed since its commit/);
});

test('when the product is another repository the note stays where the session is, named after the branch of the product', () => {
  const product = repo('bstack-pause-product-');
  const home = repo('bstack-pause-home-', { name: 'docs' });
  writeJson(path.join(home, '.claude', 'bstack.json'), { product });
  sh(home, ['add', '-A']);
  sh(home, ['commit', '-q', '-m', 'chore: bstack']);
  sh(product, ['checkout', '-q', '-b', 'p3-export']);
  fs.writeFileSync(path.join(product, 'half.js'), '1\n');
  const r = go(home, 'start');
  assert.strictEqual(r.lines[0], 'Handoff: docs/handoff/p3-export.md in ' + home + ' - there is no note of "p3-export" yet');
  assert.ok(r.lines.some((l) => l.includes('1 file(s) not committed in ' + product + ': half.js')));
  write(home, 'p3-export', NOTE(NOTHING));
  assert.match(go(home, 'check').lines.join('\n'), /1 file\(s\) are not committed and the note does not name them: half\.js/);
});

test('outside a repository, on no branch and with a command it does not know, it refuses and says what to do', () => {
  const out = go(tmp('bstack-pause-none-'), 'start');
  assert.deepStrictEqual([out.code, /is not inside a git repository\. Run it in the repository the session is in\.$/.test(out.lines[0])], [1, true]);
  const root = repo('bstack-pause-');
  sh(root, ['checkout', '-q', '--detach']);
  assert.match(go(root, 'check').lines[0], /^Handoff: NOT READY - .* is on no branch .*Switch to the branch, then run this again\.$/);
  assert.match(go(root, 'stop').lines[0], /unknown command "stop"\. Use start or check\./);
  const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pause.js'), 'start', '--repo', root], { encoding: 'utf8' });
  assert.deepStrictEqual([cli.status, cli.stdout.startsWith('Handoff: NOT STARTED - ')], [1, true]);
});

// The owner, 2026-12-24: the note of other work was named after a fix nobody was making any more.
test('no note is started on the branch of a change the owner said to drop', () => {
  const builds = require('../scripts/build.js');
  const root = repo('bstack-pause-dropped-');
  sh(root, ['checkout', '-q', '-b', 'fix-old']);
  const build = (...args) => builds.build(builds.parseArgs(['--repo', root].concat(args)), () => ({ status: 1, output: '' }));
  assert.strictEqual(build('fix', '--asked', 'the total is wrong', '--expect', 'the total is 10', '--proof', 'unit').code, 0);
  assert.strictEqual(go(root, 'start').code, 0);
  assert.strictEqual(build('drop', '--asked', 'suéltalo').code, 0);
  const r = go(root, 'start');
  assert.strictEqual(r.code, 1);
  assert.match(r.lines[0], /^Handoff: NOT STARTED - .* is on "fix-old", the branch of a change that was dropped on \d{4}-\d\d-\d\d at the owner's request: a note named after it would be handed on as that change\. Switch it to the branch new work starts from/);
  sh(root, ['checkout', '-q', 'main']);
  assert.strictEqual(go(root, 'start').code, 0);
});

test('the project names another folder for its notes, and start and check use it', () => {
  const root = repo('bstack-pause-');
  writeJson(path.join(root, '.claude', 'bstack.json'), { handoff: 'notes/pause' });
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'chore: bstack']);
  assert.match(go(root, 'start').lines[0], /^Handoff: notes\/pause\/main\.md in /);
  assert.match(go(root, 'check').lines[0], /there is no note in .*notes\/pause\/main\.md/);
});

// The skill is written last and repeats nothing the script prints (docs/research 48, §16): it
// names the two commands, and the titles of the four parts are the ones the script checks.
test('the pause-safely skill runs both commands and names the four parts as the script does', () => {
  const text = fs.readFileSync(path.join(ROOT, 'skills', 'pause-safely', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(text, /scripts\/pause\.js" start --repo/);
  assert.match(text, /scripts\/pause\.js" check --repo/);
  for (const [title] of pauses.PARTS) assert.ok(text.includes('\n| ' + title + ' | '), title);
  assert.ok(text.split('\n').length <= 60, 'a short skill: the script says the rest');
  const notice = require('../hooks/session-size.js').notice(160000, 150000, -1);
  assert.match(notice, /`pause-safely` skill/, 'the notice of a large session sends here');
});
