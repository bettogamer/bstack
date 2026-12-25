'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const help = require('../scripts/lib/help.js');

const DIR = path.join(__dirname, '..', 'scripts');
const SCRIPTS = fs.readdirSync(DIR).filter((f) => f.endsWith('.js')).sort();
const run = (name, args, cwd) => spawnSync(process.execPath, [path.join(DIR, name)].concat(args), { cwd, encoding: 'utf8' });
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};

// A web product with one commit and nothing else: a script that ran would leave something in it.
function product() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-help-')));
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', scripts: { check: 'node -e "require(\'fs\').writeFileSync(\'ran\', \'\')"', 'check:full': 'node -e "require(\'fs\').writeFileSync(\'ran\', \'\')"' } }));
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  return root;
}
const left = (root) => sh(root, ['status', '--porcelain', '--untracked-files=all', '--ignored']) + '|' + fs.readdirSync(path.join(root, '.git')).filter((f) => f === 'bstack' || f === 'worktrees').join(',');

test('every script says how it is called when it is asked, and runs nothing', () => {
  const root = product();
  for (const name of SCRIPTS) {
    for (const ask of [['--help'], ['-h'], ['help']]) {
      const r = run(name, ask, root);
      assert.strictEqual(r.status, 0, name + ' ' + ask[0] + ': ' + r.stdout + r.stderr);
      assert.strictEqual(r.stderr, '', name);
      const lines = r.stdout.trimEnd().split('\n');
      assert.strictEqual(lines[0], 'Usage of ' + name + ' (nothing was run):');
      assert.ok(lines.slice(1, -1).some((l) => l.includes(name)), name + ' names no line of its own');
      assert.ok(lines[lines.length - 1].includes(path.join(DIR, name)), name + ' does not say where the rest is');
    }
  }
  assert.strictEqual(left(root), '|', 'a script asked for its usage wrote something');
});

test('a command that also carries --help is not run', () => {
  const root = product();
  assert.strictEqual(run('worktree.js', ['add', '--branch', 'fix-total', '--base', 'main', '--help'], root).status, 0);
  assert.strictEqual(run('build.js', ['fix', '--asked', 'the total is wrong', '--expect', 'the total is 10', '--proof', 'unit', '-h'], root).status, 0);
  assert.strictEqual(run('check.js', ['--quick', '--help'], root).status, 0);
  assert.strictEqual(sh(root, ['branch', '--list', 'fix-total']), '');
  assert.strictEqual(sh(root, ['worktree', 'list', '--porcelain']).split('\n').filter((l) => l.startsWith('worktree ')).length, 1);
  assert.strictEqual(left(root), '|');
});

test('what follows `--` is the command of another program, and its --help is not this script\'s', () => {
  assert.strictEqual(help.asked(['red', '--criterion', 'C1', '--', 'npx', 'vitest', '--help']), false);
  assert.strictEqual(help.text(path.join(DIR, 'build.js'), ['red', '--criterion', 'C1', '--', 'npx', 'vitest', '-h']), null);
  assert.strictEqual(help.asked(['red', '--help', '--', 'npx', 'vitest']), true);
  assert.strictEqual(help.asked(['find', 'help']), false, '`help` is asked only as the first word');
  assert.strictEqual(help.asked([]), false);
});

test('with a command among the arguments, only its lines are printed, with the ones under them', () => {
  const fix = help.text(path.join(DIR, 'build.js'), ['fix', '--help']);
  assert.match(fix, /^Usage of build\.js fix \(nothing was run\):\n  node build\.js fix --asked .*\n\s+\[--expect \.\.\. --proof \.\.\.\] \[--project <dir>\] \[--repo <dir>\]\n/);
  assert.doesNotMatch(fix, /build\.js (red|start|drop)/);
  assert.match(fix, /`build\.js --help` lists every command\.$/);
  const status = help.text(path.join(DIR, 'worktree.js'), ['--repo', '/somewhere', '--status', '--help']);
  assert.match(status, /node worktree\.js --status \[--repo <dir>\]/);
  assert.doesNotMatch(status, /worktree\.js (add|list|remove)/);
  // What is said of every command stays with any of them.
  assert.match(help.text(path.join(DIR, 'phase.js'), ['open', 'P3', '--help']), /phase\.js open P3.*\n  Options: --repo <path>/);
  // A word that is no command of the script filters nothing.
  assert.match(help.text(path.join(DIR, 'worktree.js'), ['prune', '--help']), /worktree\.js add .*\n[\s\S]*worktree\.js list/);
});

test('the lines a script prints name every flag it reads', () => {
  for (const name of SCRIPTS) {
    // A checkout on Windows may hold the scripts with CRLF.
    const code = fs.readFileSync(path.join(DIR, name), 'utf8').replace(/\r\n/g, '\n');
    const parse = (code.match(/\nfunction parseArgs\(argv\) \{\n[\s\S]*?\n\}\n/) || [''])[0];
    assert.notStrictEqual(parse, '', name + ' has no parseArgs to read');
    const usage = help.text(path.join(DIR, name), ['--help']);
    for (const flag of new Set(parse.match(/'--[a-z][a-z-]*'/g) || [])) {
      const f = flag.slice(1, -1);
      assert.ok(new RegExp('(^|[^\\w-])' + f + '([^\\w-]|$)', 'm').test(usage), name + ' reads ' + f + ' and its header does not say it');
    }
  }
});

test('a script called with no command says so, and never names a command "null"', () => {
  const root = product();
  assert.strictEqual(help.unknown(null, 'start or check'), 'no command was given. Use start or check. `--help` says what each one takes.');
  assert.strictEqual(help.unknown('stop', 'start or check'), 'unknown command "stop". Use start or check. `--help` says what each one takes.');
  for (const name of ['build.js', 'pause.js', 'pr.js', 'proof.js', 'review.js', 'worktree.js']) {
    const r = run(name, [], root);
    assert.strictEqual(r.status, 1, name);
    assert.match(r.stdout, /no command was given\. Use .*`--help` says what each one takes\./, name);
    assert.doesNotMatch(r.stdout, /null/, name);
  }
  assert.match(run('worktree.js', ['prune'], root).stdout, /^Worktree: unknown command "prune"\. Use add, list, remove or --status\./);
  assert.doesNotMatch(run('spec.js', ['--spec', path.join(root, 'package.json')], root).stdout, /null/);
});
