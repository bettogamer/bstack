'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { commands, gitCalls, ghCalls } = require('../hooks/lib/shell.js');

const argvs = (cmd, powershell) => commands(cmd, powershell).map((c) => c.argv);
const runs = (cmd, words, powershell) => argvs(cmd, powershell).some((a) => a.join(' ') === words);

test('commands: one list of words per simple command, with the quotes taken off', () => {
  assert.deepStrictEqual(argvs('git add -A && git commit -m "feat: x y"; git status | head -3'),
    [['git', 'add', '-A'], ['git', 'commit', '-m', 'feat: x y'], ['git', 'status'], ['head', '-3']]);
  assert.deepStrictEqual(argvs(`'git' "push" or''igin ma\\in`), [['git', 'push', 'origin', 'main']]);
  assert.deepStrictEqual(argvs('git config core.hooksPath ""'), [['git', 'config', 'core.hooksPath', '']]);
  assert.deepStrictEqual(argvs("echo $'it\\'s; git push'"), [['echo', "it's; git push"]]);
});

test('commands: a line break after a backslash joins the two lines, and a comment is not read', () => {
  assert.deepStrictEqual(argvs('git pus\\\nh origin \\\n  main'), [['git', 'push', 'origin', 'main']]);
  assert.deepStrictEqual(argvs('git status # git push\n# git push\ngit log'), [['git', 'status'], ['git', 'log']]);
  assert.deepStrictEqual(argvs('git log origin/main#tip'), [['git', 'log', 'origin/main#tip']]);
});

test('commands: where a redirection writes is not a word of the command', () => {
  assert.deepStrictEqual(argvs('git commit -m safe > --no-verify 2>&1'), [['git', 'commit', '-m', 'safe']]);
  assert.deepStrictEqual(argvs('npm test 2> err.log &> all.log < in.txt'), [['npm', 'test']]);
});

test('commands: what $(...) and backticks hold runs, also inside double quotes', () => {
  assert.ok(runs('echo "$(git push origin main)"', 'git push origin main'));
  assert.ok(runs('git commit -m "done `git push`"', 'git push'));
  assert.ok(runs('x=$(cd repo && git push 2>&1)', 'git push'));
  assert.ok(runs('diff <(git push) file', 'git push'));
  assert.ok(!runs("echo '$(git push)'", 'git push'));
  assert.ok(!runs('git commit -m "done \\`git push\\`"', 'git push'));
});

test('commands: a heredoc is text, unless it goes to a shell or it holds $(...) and its word is bare', () => {
  assert.deepStrictEqual(argvs("cat > notes.md <<'EOF'\ngit push\n$(git push)\nEOF\ngit status"), [['cat'], ['git', 'status']]);
  assert.ok(!runs('cat <<\\EOF\ngit push\nEOF', 'git push'));
  assert.ok(runs('cat <<EOF\ntext $(git push) text\nEOF', 'git push'));
  assert.ok(runs("bash <<'EOF'\ncd repo\ngit push\nEOF", 'git push'));
  assert.ok(runs('bash -s <<EOF\ngit push\nEOF', 'git push'));
  assert.ok(runs("cat <<'EOF' | sh\ngit push\nEOF", 'git push'));
  assert.ok(runs("cat <<-'EOF' | tee log | bash\n\tgit push\n\tEOF", 'git push'));
  assert.ok(runs("bash <<< 'git push'", 'git push'));
  // The message of a commit, written the way the agent writes it.
  assert.deepStrictEqual(argvs('git commit -m "$(cat <<\'EOF\'\nfix: x\n\ngit push is not used.\nEOF\n)"'), [['git', 'commit', '-m', '$'], ['cat']]);
});

test('commands: the script handed to another shell runs', () => {
  for (const cmd of ['bash -c "git push"', "sh -lc 'git push'", 'zsh -c "cd repo && git push"', "bash -c -- 'git push' arg0",
    "sudo -u root bash -c 'git push'", "eval 'git push'", 'eval "git" "push"', "bash -c 'bash -c \"git push\"'",
    "find . -name x -exec sh -c 'git push' \\;", 'powershell -NoProfile -Command "git push"', 'pwsh -c "git push"', 'cmd /c "git push"',
    'iex "git push"', "Invoke-Expression 'git push'"]) {
    assert.ok(runs(cmd, 'git push'), cmd);
  }
  assert.ok(!runs('bash scripts/release.sh "git push"', 'git push'));
});

test('commands: what is piped into a shell runs', () => {
  for (const cmd of ['echo "git push" | bash', "printf '%s\\n' 'git push' | sh", 'echo git push | sh', 'echo "git push" | sudo bash -s', 'echo "git push" | bash -e -o pipefail',
    '(echo "git push") | bash']) {
    assert.ok(runs(cmd, 'git push'), cmd);
  }
  for (const cmd of ['echo "git push" | tee notes.md', 'echo "git push" | grep push', 'echo "git push" > x.txt']) {
    assert.ok(!runs(cmd, 'git push'), cmd);
  }
});

test('commands: groups, and a command that says how it got to run', () => {
  assert.ok(runs('(git push)', 'git push'));
  assert.ok(runs('{ git push; }', 'git push'));
  assert.ok(runs('if ($ok) {git push}', 'git push', true));
  assert.ok(runs('xargs -I{} git push {}', 'xargs -I{} git push'));
  const via = (cmd) => commands(cmd).find((c) => c.argv.join(' ') === 'git push').via;
  assert.strictEqual(via('git push'), null);
  assert.match(via('echo "`git push`"'), /backticks/);
  assert.match(via('bash -c "git push"'), /bash -c/);
  assert.match(via('echo "git push" | sh'), /piped into a shell/);
});

test('commands: PowerShell reads a backtick as its escape and a backslash as itself', () => {
  assert.ok(!runs('git commit -m "use `git push` later"', 'git push', true));
  assert.ok(runs('git commit -m "use `git push` later"', 'git push', false));
  assert.deepStrictEqual(argvs('& "C:\\Program Files\\Git\\bin\\git.exe" push', true), [['C:\\Program Files\\Git\\bin\\git.exe', 'push']]);
  assert.deepStrictEqual(argvs("git commit -m @'\nit's: git push\n'@\ngit status", true), [['git', 'commit', '-m', "\nit's: git push"], ['git', 'status']]);
  assert.ok(runs('git commit -m @"\n$(git push)\n"@', 'git push', true));
});

test('gitCalls: the subcommand is the first word that is not an option, wherever git stands in the command', () => {
  const sub = (cmd) => commands(cmd).flatMap((c) => gitCalls(c.argv)).map((g) => g.sub);
  assert.deepStrictEqual(sub('git -C "a b" --no-pager -c user.name=x push origin'), ['push']);
  assert.deepStrictEqual(sub('git stash push -m wip'), ['stash']);
  assert.deepStrictEqual(sub('sudo /usr/bin/GIT push'), ['push']);
  assert.deepStrictEqual(sub('time git.exe push && xargs git fetch'), ['push', 'fetch']);
  assert.deepStrictEqual(sub('echo git push; printf "git push"; command -v git push; which git'), []);
  assert.deepStrictEqual(sub('command git push'), ['push']);
  assert.deepStrictEqual(sub('cd ~/git && ls'), ['']);
  const [g] = gitCalls(['git', '-c', 'core.hooksPath=/dev/null', '--config-env=a.b=X', 'commit', '-m', 'x']);
  assert.deepStrictEqual(g, { sub: 'commit', args: ['-m', 'x'], config: ['core.hooksPath=/dev/null'], fromEnv: ['a.b=X'] });
});

test('ghCalls: the group and the action, after the options that come first', () => {
  const calls = (cmd) => commands(cmd).flatMap((c) => ghCalls(c.argv)).map((g) => g.group + ' ' + g.action);
  assert.deepStrictEqual(calls('gh pr create --fill'), ['pr create']);
  assert.deepStrictEqual(calls('gh -R acme/shop pr merge 12 --squash'), ['pr merge']);
  assert.deepStrictEqual(calls('gh.exe release create v1 && gh pr view 3 --json title --jq create'), ['release create', 'pr view']);
  assert.deepStrictEqual(calls('echo gh pr create'), []);
});

// A reader that throws lets the command through (the hook fails open), so it must not throw.
test('commands: any text is read to the end, without an error and without hanging', () => {
  const pieces = ['git', 'push', ' ', ' ', '\n', '"', "'", '`', '$(', ')', '(', '{', '}', '\\', '<<EOF', "<<'EOF'", '<<-', '<<<', 'EOF', '|', '&', ';',
    '>', '<', '2>&1', '#', "$'", '${', '@"', "@'", '"@', "'@", 'bash', '-c', 'eval', 'pwsh', '-Command', '\r\n', '\t', '--no-verify', '=', 'é'];
  let seed = 20261225;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
  for (let n = 0; n < 4000; n++) {
    let text = '';
    for (let k = 1 + (next() % 24); k > 0; k--) text += pieces[next() % pieces.length];
    for (const powershell of [false, true]) {
      const out = commands(text, powershell);
      assert.ok(Array.isArray(out) && out.every((c) => Array.isArray(c.argv) && c.argv.every((w) => typeof w === 'string')), JSON.stringify(text));
    }
  }
  assert.ok(Array.isArray(commands('('.repeat(5000) + 'git push')));
  assert.ok(Array.isArray(commands('"$('.repeat(3000))));
  assert.deepStrictEqual(commands(''), []);
});
