'use strict';
require('./lib/no-user-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const learned = require('../scripts/lib/learned.js');

const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
function repo(prefix, files) {
  const root = tmp(prefix);
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  for (const [rel, text] of Object.entries(Object.assign({ 'README.md': 'x\n' }, files))) put(path.join(root, rel), text);
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'chore: start']);
  return root;
}
// A copy of `root` on a new branch, next to it.
function copy(root, branch) {
  const dir = path.join(path.dirname(root), path.basename(root) + '-worktrees', branch.replace(/[^\w.-]+/g, '-'));
  sh(root, ['worktree', 'add', '-q', '-b', branch, dir]);
  return dir;
}
const FOUND = '## build-shop\n\n- `pnpm test -t` takes a regular expression.\n';

// Importaciones and DNexus, 2026-12-30: two sessions wrote one recipe all day.
test('with the project apart, each change keeps what it found in a file of the project, and reads the ones of the others', () => {
  const product = repo('bstack-learned-product-');
  const home = repo('bstack-learned-home-', { '.claude/bstack.json': JSON.stringify({ product }) });
  const a = copy(product, 'feat/export');
  const b = copy(product, 'fix-prices');
  const own = path.join(home, 'docs', 'learned', 'feat-export.md');
  assert.strictEqual(learned.of(a, home), own);
  assert.deepStrictEqual(learned.others(a, home), []);
  let lines = learned.lines(a, home, 'build');
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0], 'Learned: ' + own + ' (not written yet) - what this change found that the recipes lack or have wrong. Read it after the recipe. A gap of the recipe that an agent names in its report, or that the session finds, is written there at once, before the next agent reads it, by the session and never by an agent: one line under the name of its recipe (`## build-<app>`), and the file committed alone, in the repository it is in. Not in the recipe: another change may be writing there, and a recipe is edited when a change lands. The owner is told in the report.');
  // The heading is the one of the recipe the step reads.
  assert.ok(learned.lines(a, home, 'review')[0].includes('(`## review-<app>`)'));
  assert.ok(learned.lines(a, home, 'proof')[0].includes('(`## proof-<app>`)'));
  put(own, FOUND);
  put(path.join(home, 'docs', 'learned', 'fix-prices.md'), FOUND);
  put(path.join(home, 'docs', 'learned', 'gone.md'), FOUND);
  lines = learned.lines(a, home);
  assert.ok(lines[0].startsWith('Learned: ' + own + ' - what this change found'), lines[0]);
  // The file of a change that is over and reached no recipe is still read: nothing else holds it.
  assert.strictEqual(lines[1], 'Learned: ' + path.join(home, 'docs', 'learned', 'fix-prices.md') + ', ' + path.join(home, 'docs', 'learned', 'gone.md') + ' - what other changes found and the recipes do not say yet. Read them too: they may name code this copy does not have.');
  assert.deepStrictEqual(learned.others(b, home), [own, path.join(home, 'docs', 'learned', 'gone.md')]);
  // The project names another folder.
  put(path.join(home, '.claude', 'bstack.json'), JSON.stringify({ product, learned: 'notes/found' }));
  assert.strictEqual(learned.of(a, home), path.join(home, 'notes', 'found', 'feat-export.md'));
  assert.deepStrictEqual(learned.others(a, home), []);
  // No branch, no file.
  sh(a, ['checkout', '-q', '--detach']);
  assert.strictEqual(learned.of(a, home), null);
  assert.deepStrictEqual(learned.lines(a, home), []);
});

test('in one repository the file travels in the branch, and a change reads the ones of the others in their copies', () => {
  const main = repo('bstack-learned-one-', { '.claude/bstack.json': '{}', 'docs/learned/landed.md': '## build-shop\n\n- old\n' });
  const a = copy(main, 'feat-a');
  const b = copy(main, 'feat-b');
  assert.strictEqual(learned.of(a, a), path.join(a, 'docs', 'learned', 'feat-a.md'));
  // What a change that landed left in the base, each copy holds as it departed.
  assert.deepStrictEqual(learned.others(a, a), [path.join(a, 'docs', 'learned', 'landed.md')]);
  put(path.join(b, 'docs', 'learned', 'feat-b.md'), FOUND);
  put(path.join(a, 'docs', 'learned', 'feat-a.md'), FOUND);
  assert.deepStrictEqual(learned.others(a, a), [path.join(b, 'docs', 'learned', 'feat-b.md'), path.join(a, 'docs', 'learned', 'landed.md')]);
  const lines = learned.lines(a, a);
  assert.ok(lines[0].startsWith('Learned: ' + path.join(a, 'docs', 'learned', 'feat-a.md') + ' - '), lines[0]);
  // A copy that departed from the other holds its file as it was then: the one that writes it wins.
  sh(b, ['add', '-A']);
  sh(b, ['commit', '-q', '-m', 'docs: found']);
  const c = path.join(path.dirname(a), 'feat-c');
  sh(b, ['worktree', 'add', '-q', '-b', 'feat-c', c, 'feat-b']);
  put(path.join(b, 'docs', 'learned', 'feat-b.md'), FOUND + '- newer\n');
  assert.deepStrictEqual(learned.others(c, c), [path.join(a, 'docs', 'learned', 'feat-a.md'), path.join(b, 'docs', 'learned', 'feat-b.md'), path.join(c, 'docs', 'learned', 'landed.md')]);
  // From the main checkout, with one other change under way.
  assert.deepStrictEqual(learned.others(main, main).map((f) => path.relative(path.dirname(main), f)).sort(), [
    path.join(path.basename(main) + '-worktrees', 'feat-a', 'docs', 'learned', 'feat-a.md'),
    path.join(path.basename(main) + '-worktrees', 'feat-b', 'docs', 'learned', 'feat-b.md'),
    path.join(path.basename(main), 'docs', 'learned', 'landed.md'),
  ].sort());
});

test('a change that landed or was dropped says where what it found goes, and one that found nothing says nothing', () => {
  const product = repo('bstack-learned-product-');
  const home = repo('bstack-learned-home-', { '.claude/bstack.json': JSON.stringify({ product }) });
  const a = copy(product, 'feat/export');
  assert.strictEqual(learned.after(a, home, 'feat/export', 'landed'), null);
  const file = path.join(home, 'docs', 'learned', 'feat-export.md');
  put(file, FOUND);
  const fold = 'Pass it to the recipes in ' + home + ', where one change at a time does it: each line that serves any change goes into the recipe its heading names, where that recipe speaks of the matter and not at its end. What only describes the code of this change stays out (the spec and the code hold it), and so does what the recipe says already. Tell the owner, in one line each, what stayed out';
  assert.strictEqual(learned.after(a, home, 'feat/export', 'landed'), 'Learned: ' + file + ' - what "feat/export" found that the recipes lack or have wrong. The change landed. ' + fold + ', delete the file, and commit the recipes and the deletion together.');
  assert.strictEqual(learned.after(a, home, 'feat/export', 'dropped'), 'Learned: ' + file + ' - what "feat/export" found that the recipes lack or have wrong. The change was dropped, and what it found may still hold. ' + fold + ', delete the file, and commit the recipes and the deletion together.');

  // One repository: the file is in the branch until the base branch of the main checkout has it.
  const main = repo('bstack-learned-one-', { '.claude/bstack.json': '{}' });
  const b = copy(main, 'feat-b');
  const inCopy = path.join(b, 'docs', 'learned', 'feat-b.md');
  put(inCopy, FOUND);
  sh(b, ['add', '-A']);
  sh(b, ['commit', '-q', '-m', 'docs: found']);
  const there = fold.replace(home, main);
  assert.strictEqual(learned.after(b, b, 'feat-b', 'landed'), 'Learned: ' + inCopy + ' - what "feat-b" found that the recipes lack or have wrong. The change landed, and the file reaches ' + main + ' with its base branch: bring that branch up to date there first. ' + there + ', delete the file, and commit the recipes and the deletion together.');
  assert.strictEqual(learned.after(b, b, 'feat-b', 'dropped'), 'Learned: ' + inCopy + ' - what "feat-b" found that the recipes lack or have wrong. The change was dropped, and what it found may still hold. ' + there + ', and commit the recipes. The file goes with its copy.');
  sh(main, ['merge', '-q', '--no-ff', '-m', 'merge', 'feat-b']);
  assert.ok(learned.after(b, b, 'feat-b', 'landed').startsWith('Learned: ' + path.join(main, 'docs', 'learned', 'feat-b.md') + ' - what "feat-b" found that the recipes lack or have wrong. The change landed. Pass it'));
});

test('a file whose branch is gone is said in the folder that is never a copy, until somebody passes it to the recipes', () => {
  const product = repo('bstack-learned-product-');
  const home = repo('bstack-learned-home-', { '.claude/bstack.json': JSON.stringify({ product }) });
  sh(product, ['branch', 'feat-a']);
  assert.strictEqual(learned.left(home, product), null);
  put(path.join(home, 'docs', 'learned', 'feat-a.md'), FOUND);
  assert.strictEqual(learned.left(home, product), null, 'its branch is there: the change is under way');
  put(path.join(home, 'docs', 'learned', 'feat-old.md'), FOUND);
  assert.match(learned.left(home, product), /^Learned: docs\/learned\/feat-old\.md - what a change whose branch no longer exists found that the recipes lack or have wrong\. Pass it to the recipes in .*, delete the file, and commit the recipes and the deletion together\.$/);
  sh(product, ['branch', '-q', '-D', 'feat-a']);
  assert.match(learned.left(home, product), /^Learned: docs\/learned\/feat-a\.md, docs\/learned\/feat-old\.md - what changes whose branches no longer exist found/);
});

// The line of a `start` is in front of the session when it opens the step, and the session gives
// it to each agent: what the file is, when it is read, and who writes a gap in it and how is in
// the line. Four skills and five agents said it again each time they were loaded (docs/research
// 68, H1). An agent keeps the one thing the line cannot tell it: that it reads those files.
test('the skills and the agents do not say again what the `Learned:` line of a start says of itself', () => {
  const read = (...at) => fs.readFileSync(path.join(__dirname, '..', ...at), 'utf8').replace(/\r\n/g, '\n');
  const said = /do(?:es)?\s+not\s+say\s+yet|code\s+this\s+copy\s+does\s+not\s+have|under\s+the\s+name\s+of\s+its\s+recipe|`## \w+-<app>`|not\s+in\s+the\s+recipe|commit\s+(?:it|the\s+file)\s+alone|edited\s+when\s+(?:a|the)\s+change\s+lands/i;
  const names = { 'build-from-spec': 2, 'code-review': 1, 'prove-it-works': 1, fix: 0 };
  for (const [name, times] of Object.entries(names)) {
    const skill = read('skills', name, 'SKILL.md');
    assert.doesNotMatch(skill, said, name);
    assert.strictEqual(skill.split('`Learned:`').length - 1, times, name + ' names the line ' + times + ' time(s): where an agent is given it, and where the report of an agent is read');
    if (times) assert.match(skill, /What to do with (?:a|the) recipe gaps? [^.]*, the first `Learned:` line of\s+`start` says\./, name);
  }
  for (const name of ['builder', 'acceptance-tester', 'bug-hunter', 'spec-reviewer', 'standards-reviewer']) {
    const agent = read('agents', name + '.md');
    assert.doesNotMatch(agent, said, name);
    assert.match(agent, /the\s+files\s+the\s+`Learned:`\s+lines(?:\s+of\s+`start`)?\s+name,\s+when\s+they\s+are\s+there\./, name + ' is told to read the files the lines name');
    assert.match(agent, /\*\*recipe\s+gaps\*\*/, name + ' names the gaps of the recipe in its report: the session writes them');
  }
});
