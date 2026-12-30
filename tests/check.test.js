'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const checks = require('../scripts/check.js');
const gate = require('./lib/gate.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'guard.js');
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};

// A throwaway web repository with one commit. `scripts` is the scripts block of its package.json.
function makeRepo(scripts) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-test-')));
  sh(root, ['init', '-q']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(root, '.gitignore'), 'dist/\n');
  if (scripts !== null) fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', packageManager: 'pnpm@10.0.0', scripts }));
  // The project is set up for bstack: without this file the rules of a pull request say nothing.
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), '{}\n');
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 1;\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  return root;
}
const green = () => ({ status: 0, output: 'all good\n' });
const red = () => ({ status: 1, output: Array.from({ length: 100 }, (_, i) => 'line ' + (i + 1)).join('\n') + '\n' });
const run = (root, extra, runner) => checks.check(Object.assign({ repo: root, script: null, maxLines: 40, status: false }, extra), runner || green);
const verdict = (result) => result.lines[result.lines.length - 1];

test('a green full check passes and stamps the code as it is', () => {
  const root = makeRepo({ 'check:full': 'x' });
  const calls = [];
  // git names the repository with forward slashes on Windows, so the folders are compared resolved.
  const r = run(root, {}, (cmd, args, cwd) => { calls.push([cmd, args.join(' '), path.resolve(cwd)]); return green(); });
  assert.strictEqual(r.code, 0);
  assert.match(verdict(r), /^Verdict: PASS - /);
  assert.deepStrictEqual(calls, [['pnpm', 'run check:full', path.resolve(root)]]);
  assert.strictEqual(checks.readStamp(root).tree, checks.headTree(root));
});

test('a failed check records nothing and shows only the tail of the output', () => {
  const root = makeRepo({ 'check:full': 'x' });
  const r = run(root, { maxLines: 5 }, red);
  assert.strictEqual(r.code, 1);
  assert.match(verdict(r), /^Verdict: FAIL - /);
  assert.strictEqual(r.lines[0], 'line 96\nline 97\nline 98\nline 99\nline 100');
  assert.strictEqual(checks.readStamp(root), null);
});

test('a file rewritten to the same size in the second of its commit is seen as changed', () => {
  const root = makeRepo({ 'check:full': 'x' });
  const file = path.join(root, 'app.ts');
  const index = path.join(root, '.git', 'index');
  // The second the commit was made in, set by hand: the file and the index carry the same date,
  // and the rewrite keeps the size and the date. Only the content tells the two apart.
  const then = new Date(Date.now() - 60000);
  fs.utimesSync(file, then, then);
  sh(root, ['add', '-A']);
  fs.utimesSync(index, then, then);
  assert.strictEqual(checks.workingTree(root), checks.headTree(root));
  fs.writeFileSync(file, 'export const a = 2;\n');
  fs.utimesSync(file, then, then);
  assert.notStrictEqual(checks.workingTree(root), checks.headTree(root));
});

test('a failed check does not erase an older stamp, and the older stamp no longer covers edited code', () => {
  const root = makeRepo({ 'check:full': 'x' });
  run(root);
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 2;\n');
  run(root, {}, red);
  assert.strictEqual(checks.stampCovers(root, checks.workingTree(root)).ok, false);
});

test('a project with only "check" gets a partial verdict that names the missing script', () => {
  const root = makeRepo({ check: 'x' });
  const r = run(root);
  assert.strictEqual(r.code, 1);
  assert.match(verdict(r), /^Verdict: PARTIAL - .*declares no "check:full"/);
  assert.strictEqual(checks.stampCovers(root, checks.headTree(root)).ok, false);
});

test('asking for the quick check in a project that has the full one is partial too', () => {
  const root = makeRepo({ check: 'x', 'check:full': 'y' });
  const r = run(root, { script: 'check' });
  assert.match(verdict(r), /^Verdict: PARTIAL - .*run "check:full" before a pull request/);
});

test('no package.json, no script and no repository are blocked, never a pass', () => {
  assert.match(verdict(run(makeRepo(null))), /^Verdict: BLOCKED - .* has no package\.json and no \.toc of its own, and \.claude\/bstack\.json names no `check\.command`: nothing here says what a check is\.$/);
  assert.match(verdict(run(makeRepo({ build: 'x' }))), /^Verdict: BLOCKED - package\.json declares no "check"/);
  const bare = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-bare-')));
  assert.match(verdict(run(bare)), /^Verdict: BLOCKED - .*not inside a git repository/);
});

test('a check that ran before the commit still covers the commit', () => {
  const root = makeRepo({ 'check:full': 'x' });
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(root, 'new.ts'), 'export const b = 1;\n');
  run(root);
  assert.strictEqual(checks.stampCovers(root, checks.headTree(root)).ok, false, 'not committed yet');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: second']);
  assert.strictEqual(checks.stampCovers(root, checks.headTree(root)).ok, true);
});

test('ignored files do not change the identity of the code, and the real index is left alone', () => {
  const root = makeRepo({ 'check:full': 'x' });
  const before = checks.workingTree(root);
  fs.mkdirSync(path.join(root, 'dist'));
  fs.writeFileSync(path.join(root, 'dist', 'out.js'), 'x');
  assert.strictEqual(checks.workingTree(root), before);
  fs.writeFileSync(path.join(root, 'untracked.ts'), 'x');
  assert.notStrictEqual(checks.workingTree(root), before);
  assert.strictEqual(sh(root, ['diff', '--cached', '--name-only']), '', 'nothing was staged');
});

test('--status says whether the code as it is now carries a stamp, without running anything', () => {
  const root = makeRepo({ 'check:full': 'x' });
  const never = () => { throw new Error('must not run'); };
  assert.match(verdict(run(root, { status: true }, never)), /^Verdict: NOT CHECKED - no check has been recorded/);
  run(root);
  assert.match(verdict(run(root, { status: true }, never)), /^Verdict: PASS - /);
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 3;\n');
  assert.match(verdict(run(root, { status: true }, never)), /^Verdict: NOT CHECKED - the code changed/);
});

test('the package manager comes from package.json, then from the lockfile', () => {
  const root = makeRepo({ check: 'x' });
  assert.strictEqual(checks.packageManager(root), 'pnpm');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { check: 'x' } }));
  assert.strictEqual(checks.packageManager(root), 'npm');
  fs.writeFileSync(path.join(root, 'yarn.lock'), '');
  assert.strictEqual(checks.packageManager(root), 'yarn');
});

test('the gate blocks a pull request on unchecked code, and the check alone does not open it', () => {
  const root = makeRepo({ 'check:full': 'x' });
  const blocked = gate.evaluate('gh pr create --title "feat: x" --body "y"', root);
  assert.strictEqual(blocked.rule, 'check-before-pr');
  assert.match(blocked.reason, /has not passed its check: no check has been recorded/);
  assert.match(blocked.reason, /check\.js" --repo "/);
  run(root);
  assert.strictEqual(gate.evaluate('gh pr create --fill', root).rule, 'review-before-pr');
  fs.writeFileSync(path.join(root, 'app.ts'), 'export const a = 9;\n');
  sh(root, ['commit', '-q', '-am', 'fix: later']);
  assert.match(gate.evaluate('gh pr create --fill', root).reason, /the code changed after the last green check/);
});

// 2026-12-25: the gates took quoted text as text, so the same command handed to another shell opened
// the pull request with nothing checked.
test('the gate reads a pull request opened through another shell', () => {
  const root = makeRepo({ 'check:full': 'x' });
  for (const cmd of ['bash -c "gh pr create --fill"', "sh -lc 'gh pr create --fill'", "eval 'gh pr create --fill'", "bash <<'EOF'\ngh pr create --fill\nEOF",
    'echo "$(gh pr create --fill)"', 'gh pr \\\n  create --fill']) {
    assert.strictEqual((gate.evaluate(cmd, root) || {}).rule, 'check-before-pr', cmd);
  }
  for (const cmd of ['echo gh pr create', 'echo "gh pr create" > notes.md', "cat <<'EOF'\ngh pr create --fill\nEOF", 'bash -c "gh pr view 12"']) {
    assert.strictEqual(gate.evaluate(cmd, root), null, cmd);
  }
});

test('the gate does not accept the quick check', () => {
  const root = makeRepo({ check: 'x', 'check:full': 'y' });
  run(root, { script: 'check' });
  assert.match(gate.evaluate('gh pr create --fill', root).reason, /ran "check", not "check:full"/);
});

test('the gate follows a cd to another repository in the same command', () => {
  const web = makeRepo({ 'check:full': 'x' });
  const docs = makeRepo(null);
  assert.match(gate.evaluate('cd "' + web + '" && gh pr create --fill', docs).reason, /has not passed its check/);
  assert.strictEqual(gate.evaluate('cd ' + docs + ' && gh pr create --fill', web), null);
});

test('the gate leaves alone what is not a pull request, and repositories that are not web projects', () => {
  const root = makeRepo({ 'check:full': 'x' });
  assert.strictEqual(gate.evaluate('gh pr view 12', root), null);
  assert.strictEqual(gate.evaluate('git commit -m "docs: say gh pr create is gated"', root), null);
  assert.strictEqual(gate.evaluate('gh pr create --fill', makeRepo(null)), null);
  assert.strictEqual(gate.evaluate('gh pr create --fill', makeRepo({ build: 'x' })), null);
  assert.strictEqual(gate.evaluate(undefined, root), null);
});

// The owner, 2026-12-22: a project left alone for months had bstack in it without having asked.
test('a project that is not set up for bstack opens its pull requests with no gate, and one a session names as its product does not', () => {
  const root = makeRepo({ 'check:full': 'x' });
  assert.strictEqual(gate.evaluate('gh pr create --fill', root).rule, 'check-before-pr');
  sh(root, ['rm', '-q', '.claude/bstack.json']);
  sh(root, ['commit', '-q', '-m', 'chore: no bstack here']);
  assert.strictEqual(gate.evaluate('gh pr create --fill', root), null);
  // The session is in another repository, whose file names this one as the product.
  const home = makeRepo(null);
  fs.writeFileSync(path.join(home, '.claude', 'bstack.json'), JSON.stringify({ product: root }));
  assert.strictEqual(gate.evaluate('cd "' + root + '" && gh pr create --fill', home).rule, 'check-before-pr');
  const elsewhere = makeRepo(null);
  assert.strictEqual(gate.evaluate('cd "' + root + '" && gh pr create --fill', elsewhere), null);
  // The session moved into the product with an earlier `cd`: the project it was opened in still counts.
  assert.strictEqual(gate.evaluate('gh pr create --fill', root, null, home).rule, 'check-before-pr');
});

test('the hook process denies with the rule name, and stays silent when it allows', () => {
  const root = makeRepo({ 'check:full': 'x' });
  // The one guard asks first whether the owner asked for a pull request at all (no-push).
  const transcript = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-tr-')), 't.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { content: 'abre el PR' } }) + '\n');
  const call = (command) => spawnSync(process.execPath, [HOOK], { encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: root, transcript_path: transcript }) });
  const denied = call('gh pr create --fill');
  assert.strictEqual(denied.status, 0);
  const out = JSON.parse(denied.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /^bstack \[check-before-pr\]: blocked\. /);
  assert.strictEqual(call('git status').stdout, '');
  assert.strictEqual(spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: 'not json' }).status, 0);
});

test('the script run from the command line prints the verdict and exits with its code', () => {
  const root = makeRepo({ build: 'x' });
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'check.js'), '--repo', root], { encoding: 'utf8' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /^Verdict: BLOCKED - /);
});

// Briefly, 2026-12-19: a commit of the walk recipe made the walk of P1 be done again, and in P2
// the notes for the recipes had to wait for the merge.
test('a commit that touches only recipes or the Markdown of docs leaves the check standing', () => {
  const root = makeRepo({ 'check:full': 'x' });
  assert.strictEqual(run(root).code, 0);
  const checked = checks.headTree(root);
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  write('.claude/skills/walk-app/SKILL.md', '# Walk\n');
  write('docs/specs/01-export.md', '# Export\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'docs: recipe']);
  assert.notStrictEqual(checks.headTree(root), checked);
  assert.strictEqual(checks.sameCode(root, checked, checks.headTree(root)), true);
  assert.strictEqual(checks.stampCovers(root, checks.headTree(root)).ok, true);
  // Anything else under docs, or one file of the application, is code again.
  write('docs/site/data.json', '{}\n');
  assert.strictEqual(checks.sameCode(root, checked, checks.workingTree(root)), false);
  fs.rmSync(path.join(root, 'docs', 'site'), { recursive: true });
  write('README.md', '# App\n');
  assert.strictEqual(checks.stampCovers(root, checks.workingTree(root)).ok, false);
  assert.strictEqual(checks.sameCode(root, checked, null), false);
});

test('a project that names its own check command has that one check, full and quick', () => {
  const root = makeRepo({ check: 'x', 'check:full': 'y' });
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), JSON.stringify({ check: { command: 'make check' } }));
  const calls = [];
  let r = run(root, {}, (cmd, args) => { calls.push([cmd, args.join(' ')]); return green(); });
  assert.strictEqual(r.code, 0);
  assert.match(verdict(r), /^Verdict: PASS - `make check` \(the check \.claude\/bstack\.json names\) is green/);
  assert.deepStrictEqual(calls, [['make check', '']]);
  assert.strictEqual(checks.readStamp(root).script, 'make check');
  assert.strictEqual(checks.stampCovers(root, checks.workingTree(root)).ok, true);
  r = run(root, { quick: true }, red);
  assert.match(verdict(r), /^Verdict: FAIL - `make check` \(the check \.claude\/bstack\.json names\) exited with 1/);
  // In a repository of no technology the command is all that says what a check is.
  const bare = makeRepo(null);
  fs.writeFileSync(path.join(bare, '.claude', 'bstack.json'), JSON.stringify({ check: { command: 'make check' } }));
  assert.match(verdict(run(bare)), /^Verdict: PASS - `make check`/);
});

// A web repository on a branch of its own, in a project that says what the check of one change is.
const RULES = {
  always: ['pnpm check'],
  when: [
    { touches: ['api/**'], run: ['pnpm integration', 'pnpm contract'] },
    { touches: ['web/labels*', 'e2e/labels.spec.ts'], run: ['pnpm e2e labels'] },
    { touches: ['e2e/*.spec.ts'], run: ['pnpm e2e {files}'] },
    { touches: ['web/**'] },
  ],
  whole: ['pnpm-lock.yaml', 'api/shared/**'],
};
function makeChange(files, rules) {
  const root = makeRepo({ check: 'x', 'check:full': 'y' });
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), JSON.stringify({ check: { change: rules || RULES } }));
  for (const f of ['api/sales.ts', 'api/shared/db.ts', 'web/labels.tsx', 'web/sales.tsx', 'e2e/labels.spec.ts', 'e2e/sales.spec.ts', 'pnpm-lock.yaml', 'README.txt']) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), 'one\n');
  }
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: the product']);
  sh(root, ['branch', '-M', 'main']);
  sh(root, ['checkout', '-q', '-b', 'feat']);
  for (const f of files) {
    if (f.startsWith('-')) fs.rmSync(path.join(root, f.slice(1)));
    else { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'two\n'); }
  }
  return root;
}
const recorder = (fail) => { const calls = []; return { calls, run: (cmd, args) => { const c = [cmd].concat(args).join(' '); calls.push(c); return c === fail ? red() : green(); } }; };
const line = (r, start) => r.lines.find((l) => l.startsWith(start));

test('the check of a change runs what its files ask for, says what it left out, and its stamp counts as the check', () => {
  const root = makeChange(['web/labels.tsx']);
  const rec = recorder();
  const r = run(root, { base: 'main' }, rec.run);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.deepStrictEqual(rec.calls, ['pnpm check', 'pnpm e2e labels']);
  assert.match(line(r, 'Change:'), /^Change: 1 file of the product differs from "main" \([0-9a-f]{8}\): web\/labels\.tsx\.$/);
  assert.match(r.lines.filter((l) => l.startsWith('Ran:'))[1], /^Ran: `pnpm e2e labels` \(\d+ s\) - the change touches web\/labels\.tsx\.$/);
  assert.match(line(r, 'Not run:'), /^Not run: `pnpm integration`, `pnpm contract`, `pnpm e2e \{files\}` - nothing this change touches asks for them\.$/);
  assert.match(verdict(r), /^Verdict: PASS - the check of this change is green .*: 2 of the 5 commands \.claude\/bstack\.json declares under `check\.change`\. The full check \("check:full"\) did not run on this code: it runs once, when the change is delivered, and not before\./);
  const cover = checks.stampCovers(root, checks.workingTree(root));
  assert.strictEqual(cover.ok, true);
  assert.strictEqual(cover.change, true);
  assert.match(cover.why, /green check of the change recorded .* \(2 commands; the full check did not run\)/);
  assert.match(verdict(run(root, { status: true })), /^Verdict: PASS - green check of the change/);
  // One more byte of code, and the stamp no longer covers it.
  fs.writeFileSync(path.join(root, 'web/labels.tsx'), 'three\n');
  assert.strictEqual(checks.stampCovers(root, checks.workingTree(root)).ok, false);
});

test('a command takes the files that matched and still exist, and what the application never runs asks for nothing', () => {
  const root = makeChange(['e2e/sales.spec.ts', 'e2e/new one.spec.ts', '-e2e/labels.spec.ts', 'api/sales.ts', 'docs/notes.md', '.claude/skills/x.md']);
  const rec = recorder();
  const r = run(root, { base: 'main' }, rec.run);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  const quoted = process.platform === 'win32' ? '"e2e/new one.spec.ts"' : "'e2e/new one.spec.ts'";
  assert.deepStrictEqual(rec.calls, ['pnpm check', 'pnpm integration', 'pnpm contract', 'pnpm e2e labels', 'pnpm e2e ' + quoted + ' e2e/sales.spec.ts']);
  assert.match(line(r, 'Change:'), /^Change: 4 files of the product differ/);
  assert.strictEqual(line(r, 'Not run:'), undefined);
  // Only a file that is gone matched: there is nothing to hand that command.
  const gone = makeChange(['-e2e/sales.spec.ts']);
  const second = recorder();
  assert.match(line(run(gone, { base: 'main' }, second.run), 'Not run:'), /`pnpm e2e \{files\}`/);
  assert.deepStrictEqual(second.calls, ['pnpm check']);
});

test('the full check runs all the same with no base, with nothing changed and on a shared file', () => {
  const whole = (files, extra, why) => {
    const root = makeChange(files);
    const rec = recorder();
    const r = run(root, extra, rec.run);
    assert.deepStrictEqual(rec.calls, ['pnpm run check:full'], why.source);
    assert.match(line(r, 'Change:'), why);
    assert.match(verdict(r), /^Verdict: PASS - "check:full" is green/);
    assert.strictEqual(checks.readStamp(root).script, checks.FULL);
  };
  whole(['web/labels.tsx'], {}, /^Change: the full check runs - nothing says what this change departs from\. Give `--base <ref>`/);
  whole(['web/labels.tsx'], { base: 'nowhere' }, /"nowhere" is not a commit of this repository/);
  whole([], { base: 'main' }, /no file of the product differs from "main"/);
  whole(['docs/notes.md'], { base: 'main' }, /no file of the product differs from "main"/);
  whole(['web/labels.tsx', 'api/shared/db.ts'], { base: 'main' }, /lists as shared under `check\.change\.whole`: api\/shared\/db\.ts \("api\/shared\/\*\*"\)\.$/);
});

// DNexus, 2026-12-20 to 30: a map from every folder to the tests that cover it sent 29 of 53
// changes to the full check, and the check of a change ran as such once. A change closes on the
// quick check and the tests it wrote or edited; the whole product runs once, at its delivery.
test('a file no rule names asks for nothing more, and a test no rule names is said', () => {
  const root = makeChange(['web/labels.tsx', 'README.txt', 'tools/x.sh']);
  const rec = recorder();
  const r = run(root, { base: 'main' }, rec.run);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.deepStrictEqual(rec.calls, ['pnpm check', 'pnpm e2e labels']);
  assert.strictEqual(line(r, 'Tests not run:'), undefined);
  assert.strictEqual(checks.readStamp(root).change, true);
  assert.strictEqual(checks.readStamp(root).unnamedTests, undefined);

  // A test of a kind nobody wrote a rule for: left out, and said. One that is gone is not said.
  const lone = makeChange(['api/sales.ts', 'tools/x.test.js', 'tools/y_spec.rb', 'tools/latest.js']);
  const second = recorder();
  const l = run(lone, { base: 'main' }, second.run);
  assert.strictEqual(l.code, 0, l.lines.join('\n'));
  assert.deepStrictEqual(second.calls, ['pnpm check', 'pnpm integration', 'pnpm contract']);
  assert.match(line(l, 'Tests not run:'), /^Tests not run: tools\/x\.test\.js, tools\/y_spec\.rb - tests of this change that no rule of `check\.change` in \.claude\/bstack\.json says how to run, so this check left them out\. The full check runs them at the delivery\. Tell the owner: a rule for that kind of test is theirs to write\.$/);
  assert.deepStrictEqual(checks.readStamp(lone).unnamedTests, ['tools/x.test.js', 'tools/y_spec.rb']);
});

test('a check of a change that would run nothing runs the full check', () => {
  const root = makeChange(['README.txt'], { when: [{ touches: ['e2e/*.spec.ts'], run: ['pnpm e2e {files}'] }] });
  const rec = recorder();
  const r = run(root, { base: 'main' }, rec.run);
  assert.deepStrictEqual(rec.calls, ['pnpm run check:full']);
  assert.match(line(r, 'Change:'), /^Change: the full check runs - nothing \.claude\/bstack\.json declares under `check\.change` runs for the files of this change, and it names no command that always runs\.$/);
  assert.strictEqual(checks.readStamp(root).script, checks.FULL);
});

test('the full check of a code stands when a lesser check runs after it, and only the full check is the full check', () => {
  const root = makeChange(['web/labels.tsx']);
  const tree = () => checks.workingTree(root);
  run(root, { base: 'main' }, recorder().run);
  assert.strictEqual(checks.stampCovers(root, tree()).ok, true);
  assert.deepStrictEqual(checks.fullCovers(root, tree()), { ok: false, why: 'what is recorded for this code is the check of the change, and the full check did not run' });
  run(root, { quick: true }, recorder().run);
  assert.match(checks.fullCovers(root, tree()).why, /is the quick check, and the full check did not run/);
  run(root, { base: 'main', full: true }, recorder().run);
  assert.strictEqual(checks.fullCovers(root, tree()).ok, true);
  // The check of the change and the quick check, green on the same code, leave that stamp.
  assert.match(verdict(run(root, { base: 'main' }, recorder().run)), /^Verdict: PASS - the check of this change is green/);
  assert.match(verdict(run(root, { quick: true }, recorder().run)), /^Verdict: PASS - "check" is green/);
  assert.strictEqual(checks.readStamp(root).script, checks.FULL);
  assert.strictEqual(checks.fullCovers(root, tree()).ok, true);
  // On other code the lesser check is what is recorded.
  fs.writeFileSync(path.join(root, 'web/labels.tsx'), 'three\n');
  assert.strictEqual(checks.fullCovers(root, tree()).ok, false);
  run(root, { base: 'main' }, recorder().run);
  assert.strictEqual(checks.readStamp(root).change, true);
});

test('--full runs the full check where the project names the check of a change, and --quick is still the quick one', () => {
  const root = makeChange(['web/labels.tsx']);
  const rec = recorder();
  run(root, { base: 'main', full: true }, rec.run);
  run(root, { base: 'main', quick: true }, rec.run);
  run(root, { base: 'main', script: 'check:full' }, rec.run);
  assert.deepStrictEqual(rec.calls, ['pnpm run check:full', 'pnpm run check', 'pnpm run check:full']);
  assert.deepStrictEqual(checks.parseArgs(['--base', 'demo/main', '--full']).base, 'demo/main');
  assert.strictEqual(checks.parseArgs(['--full']).full, true);
});

test('the check of a change stops at the command that fails and records nothing', () => {
  const root = makeChange(['api/sales.ts']);
  const rec = recorder('pnpm integration');
  const r = run(root, { base: 'main', maxLines: 3 }, rec.run);
  assert.strictEqual(r.code, 1);
  assert.deepStrictEqual(rec.calls, ['pnpm check', 'pnpm integration']);
  assert.match(verdict(r), /^Verdict: FAIL - `pnpm integration` exited with 1 after \d+ s\. Nothing was recorded/);
  assert.strictEqual(r.lines[r.lines.length - 2], 'line 98\nline 99\nline 100');
  assert.strictEqual(checks.readStamp(root), null);
});

test('a copy made by worktree.js knows its base, and a project that names nothing to run has only the full check', () => {
  const root = makeChange(['web/sales.tsx']);
  fs.mkdirSync(path.dirname(checks.stampFile(root)), { recursive: true });
  fs.writeFileSync(path.join(path.dirname(checks.stampFile(root)), 'worktree.json'), JSON.stringify({ branch: 'feat', from: 'main' }));
  const rec = recorder();
  const r = run(root, {}, rec.run);
  assert.deepStrictEqual(rec.calls, ['pnpm check']);
  assert.match(verdict(r), /1 of the 5 commands/);
  const none = makeChange(['web/sales.tsx'], { when: [{ touches: ['web/**'] }] });
  const second = recorder();
  run(none, { base: 'main' }, second.run);
  assert.deepStrictEqual(second.calls, ['pnpm run check:full']);
});

test('the check of a change holds for the base it read from, or one further back, and for no later one', () => {
  const root = makeChange(['web/labels.tsx']);
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: labels']);
  assert.strictEqual(checks.offBase(root, 'main'), null, 'no stamp of a change says nothing');
  run(root, { base: 'main' }, recorder().run);
  assert.strictEqual(checks.offBase(root, 'main'), null);
  // The base moved on and the branch brought it in: the stamp read from further back, and holds.
  const stamp = checks.readStamp(root);
  checks.writeStamp(root, Object.assign({}, stamp, { mergeBase: sh(root, ['rev-parse', 'main~1']) }));
  assert.strictEqual(checks.offBase(root, 'main'), null);
  checks.writeStamp(root, Object.assign({}, stamp, { base: 'HEAD', mergeBase: sh(root, ['rev-parse', 'HEAD']) }));
  assert.match(checks.offBase(root, 'main'), /read what it touches from "HEAD" \([0-9a-f]{8}\), and the change departs from "main" at [0-9a-f]{8}: run `check\.js --base main`/);
});
