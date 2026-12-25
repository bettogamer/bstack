'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { evaluate } = require('../hooks/guard.js');

const HOOK = path.join(__dirname, '..', 'hooks', 'guard.js');
const noFile = () => { throw new Error('no file'); };
const hit = (cmd, read = noFile) => evaluate('Bash', { command: cmd }, { readFile: read });
const blocked = (cmd, read) => { const h = hit(cmd, read); return h !== null && h.rule === 'no-ai-attribution'; };
const pushBlocked = (cmd) => { const h = hit(cmd); return h !== null && h.rule === 'no-push'; };

test('blocks a Claude Co-Authored-By in -m', () => {
  assert.ok(blocked('git commit -m "feat: x\n\nCo-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"'));
});

test('blocks inside a bash heredoc', () => {
  assert.ok(blocked('git commit -m "$(cat <<\'EOF\'\nfix(ui): y\n\nCo-authored-by: Claude <x@y.z>\nEOF\n)"'));
});

test('blocks inside a PowerShell here-string', () => {
  assert.ok(blocked("git commit -m @'\nfix: z\n\nCo-Authored-By: Claude Opus <noreply@anthropic.com>\n'@"));
});

test('blocks "Generated with Claude Code"', () => {
  assert.ok(blocked('git commit -m "docs: a\n\nGenerated with [Claude Code](https://claude.com/claude-code)"'));
});

test('blocks with git -C and after a chained add', () => {
  assert.ok(blocked('git -C "C:/repo con espacios" commit -m "x\n\nCo-Authored-By: Claude <a@b.c>"'));
  assert.ok(blocked('git add -A && git commit -m "x\n\nCo-Authored-By: Claude <a@b.c>"'));
});

test('blocks other AIs and other subcommands', () => {
  assert.ok(blocked('git commit -m "x\n\nCo-authored-by: Copilot <c@github.com>"'));
  assert.ok(blocked('git tag -a v1.0.0 -m "v1\n\nGenerated with Claude Code"'));
  assert.ok(blocked('git commit --amend -m "x\n\nCo-Authored-By: Cursor Agent <a@b.c>"'));
  assert.ok(blocked('gh pr edit 12 --body "cuerpo\n\nGenerated with Claude Code"'));
});

test('blocks when the message comes from a file (-F / --file)', () => {
  const read = (f) => (f === 'msg.txt' ? 'feat: x\n\nCo-Authored-By: Claude <a@b.c>\n' : noFile());
  assert.ok(blocked('git commit -F msg.txt', read));
  assert.ok(blocked('git commit --file=msg.txt', read));
  assert.ok(blocked('git commit --file "msg.txt"', read));
});

test('allows a clean commit', () => {
  assert.ok(!blocked('git commit -m "feat(lens): zoom restaura al /reload (F2)"'));
  assert.ok(!blocked('git commit -F clean.txt', () => 'fix: nothing odd\n'));
  assert.ok(!blocked('git commit -F missing.txt'));
});

test('allows human co-authors', () => {
  assert.ok(!blocked('git commit -m "feat: x\n\nCo-Authored-By: Ana Pérez <ana@example.com>"'));
});

test('leaves read-only commands alone', () => {
  assert.ok(!blocked('git log --grep "Co-Authored-By: Claude" --oneline'));
  assert.ok(!blocked('git log --format=%B | grep -c "Co-Authored-By: Claude"'));
  assert.ok(!blocked('grep -r "Generated with Claude Code" docs/'));
  assert.ok(!blocked('git status'));
});

test('leaves odd inputs alone', () => {
  assert.strictEqual(hit(undefined), null);
  assert.strictEqual(hit(42), null);
  assert.strictEqual(hit(''), null);
});

function run(stdin) {
  return spawnSync(process.execPath, [HOOK], { input: stdin, encoding: 'utf8' });
}

test('process: denies with JSON and exits 0', () => {
  const r = run(JSON.stringify({
    hook_event_name: 'PreToolUse', tool_name: 'Bash',
    tool_input: { command: 'git commit -m "x\n\nCo-Authored-By: Claude <a@b.c>"' },
  }));
  assert.strictEqual(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /minus those lines/);
});

test('process: a clean commit prints nothing', () => {
  const r = run(JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git commit -m "fix: ok"' } }));
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
});

test('process: fails open on garbage or empty stdin', () => {
  for (const bad of ['', 'not json', '{"tool_input":null}']) {
    const r = run(bad);
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, '');
  }
});

// ---- no-push ----

test('push: blocks git push in all its forms', () => {
  assert.ok(pushBlocked('git push'));
  assert.ok(pushBlocked('git push origin main'));
  assert.ok(pushBlocked('git push --tags'));
  assert.ok(pushBlocked('git push origin v1.2.0'));
  assert.ok(pushBlocked('git push --force-with-lease'));
  assert.ok(pushBlocked('git -C "C:/repo con espacios" push'));
  assert.ok(pushBlocked('git --no-pager push origin dev'));
  assert.ok(pushBlocked('git.exe push'));
});

test('push: blocks when chained after a commit', () => {
  assert.ok(pushBlocked('git add -A && git commit -m "feat: x" && git push'));
  assert.ok(pushBlocked('git commit -m "fix: y"; git push origin main'));
  assert.ok(pushBlocked("git commit -m @'\nfix: z\n'@\ngit push"));
});

test('push: blocks gh commands that publish', () => {
  assert.ok(pushBlocked('gh pr create --title t --body b'));
  assert.ok(pushBlocked('gh release create v1.0.0 dist/x.zip'));
  assert.ok(pushBlocked('gh repo create mi-addon --private --source . --push'));
});

test('push: does not confuse other subcommands or reads', () => {
  assert.ok(!pushBlocked('git stash push -m "wip"'));
  assert.ok(!pushBlocked('git config push.default simple'));
  assert.ok(!pushBlocked('git log --oneline origin/main..HEAD'));
  assert.ok(!pushBlocked('git fetch origin && git status'));
  assert.ok(!pushBlocked('git tag -a v1.0.0 -m "v1.0.0"'));
  assert.ok(!pushBlocked('gh pr view 12'));
  assert.ok(!pushBlocked('gh release list'));
});

test('push: does not fire on text inside a message', () => {
  assert.strictEqual(hit('git commit -m "docs: el agente no hace git push"'), null);
  assert.strictEqual(hit("git commit -m 'docs: nunca git push origin main'"), null);
  assert.strictEqual(hit('git commit -m "$(cat <<\'EOF\'\ndocs: regla\n\nNo usar git push.\nEOF\n)"'), null);
  assert.strictEqual(hit("git commit -m @'\ndocs: regla\n\nNo usar git push.\n'@"), null);
});

test('process: git push is denied by its rule', () => {
  const r = run(JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git push origin main' } }));
  assert.strictEqual(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /^bstack \[no-push\]/);
});

// ---- no-unbounded-read ----

const linesOf = (n) => ({ countLines: (f, cap) => Math.min(n, cap) });
const readHit = (input, n) => evaluate('Read', input, linesOf(n));
const readBlocked = (input, n) => { const h = readHit(input, n); return h !== null && h.rule === 'no-unbounded-read'; };

test('read: blocks a large data file with no limit', () => {
  assert.ok(readBlocked({ file_path: 'C:/x/dump.json' }, 201));
  assert.ok(readBlocked({ file_path: 'C:/x/recipes.csv' }, 5000));
  assert.ok(readBlocked({ file_path: 'C:/x/combat.log' }, 900));
  assert.ok(readBlocked({ file_path: 'C:\\WoW\\WTF\\Account\\A\\SavedVariables\\MyAddon.lua' }, 300));
  assert.ok(readBlocked({ file_path: 'docs/dumps/encounter-journal.lua' }, 300));
});

test('read: allows small data files and sliced reads', () => {
  assert.strictEqual(readHit({ file_path: 'package.json' }, 40), null);
  assert.strictEqual(readHit({ file_path: 'C:/x/dump.json' }, 200), null);
  assert.strictEqual(readHit({ file_path: 'C:/x/dump.json', limit: 80 }, 90000), null);
  assert.strictEqual(readHit({ file_path: 'C:/x/dump.json', offset: 500, limit: 200 }, 90000), null);
});

test('read: code and docs get the higher ceiling', () => {
  assert.strictEqual(readHit({ file_path: 'Core/Engine.lua' }, 1800), null);
  assert.strictEqual(readHit({ file_path: 'docs/plan-m3.md' }, 800), null);
  assert.ok(readBlocked({ file_path: 'Data/Items.lua' }, 2001));
});

test('read: a huge limit is not a slice', () => {
  assert.ok(readBlocked({ file_path: 'C:/x/dump.json', limit: 100000 }, 90000));
  assert.ok(readBlocked({ file_path: 'C:/x/dump.json', limit: 0 }, 90000));
});

test('read: images, PDFs and odd inputs pass', () => {
  assert.strictEqual(readHit({ file_path: 'shot.png' }, 99999), null);
  assert.strictEqual(readHit({ file_path: 'spec.pdf' }, 99999), null);
  assert.strictEqual(readHit({}, 99999), null);
  assert.strictEqual(readHit(null, 99999), null);
});

test('read: an unreadable file does not block', () => {
  const ctx = { countLines: () => { throw new Error('ENOENT'); } };
  assert.strictEqual(evaluate('Read', { file_path: 'missing.json' }, ctx), null);
});

test('read: rules for other tools do not leak across', () => {
  assert.strictEqual(evaluate('Read', { file_path: 'a.md', command: 'git push' }, linesOf(5)), null);
  assert.strictEqual(evaluate('Edit', { file_path: 'dump.json' }, linesOf(99999)), null);
});

test('process: counts real lines and denies a real dump', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-'));
  try {
    const big = path.join(dir, 'dump.json');
    const small = path.join(dir, 'small.json');
    fs.writeFileSync(big, Array.from({ length: 500 }, (_, i) => '{"i":' + i + '}').join('\n'));
    fs.writeFileSync(small, '{\n  "a": 1\n}\n');
    const denied = run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: big } }));
    assert.match(JSON.parse(denied.stdout).hookSpecificOutput.permissionDecisionReason, /^bstack \[no-unbounded-read\]/);
    assert.strictEqual(run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: small } })).stdout, '');
    assert.strictEqual(run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: big, limit: 50 } })).stdout, '');
    assert.strictEqual(run(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: path.join(dir, 'nope.json') } })).stdout, '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- no-push: the owner asked for it ----
// Real prompts from Spotter (2026-12-13 and 2026-12-14), where the rule said "never" and the owner
// asked for the push six times.

const asked = (prompt) => ({ readFile: noFile, lastOwnerPrompt: () => prompt });
const pushHit = (cmd, prompt) => evaluate('Bash', { command: cmd }, asked(prompt));

// Briefly, 2026-12-19: the owner asked twice with the Spanish verb and was blocked both times.
test('push: "sube" asks for a push, the verb only, and a version bump does not', () => {
  for (const prompt of ['los cuatro pasos pasaron, sube los commits a main', 'sube main', 'súbelo', 'ya puedes subirlo a origin', 'Sube la rama']) {
    assert.strictEqual(pushHit('git push origin main', prompt), null, prompt);
  }
  for (const prompt of ['no lo subas todavía', 'commitea sin subir nada', 'sube la versión a 0.12.0', 'sube el número de versión',
    'lanza un subagente', 'mira el subdirectorio docs', 'revisa los subtítulos']) {
    assert.ok(pushHit('git push origin main', prompt), prompt);
  }
  // Asking for a push still does not ask for a pull request.
  assert.ok(pushHit('gh pr create --title t --body b', 'sube main'));
});

test('push: allowed when the owner asked for it in the prompt being answered', () => {
  assert.strictEqual(pushHit('git push origin main', 'pushea a main'), null);
  assert.strictEqual(pushHit('git push -u origin main', 'push a origin'), null);
  assert.strictEqual(pushHit('git add -A && git commit -m "x" && git push', 'aplázalo y cierra F2, commitea y push'), null);
  assert.strictEqual(pushHit('gh repo create Spotter --private --source . --push', 'crea el repo en GitHub privado y haz push'), null);
  assert.strictEqual(pushHit('git push origin v0.1.0', 'push the tag too'), null);
});

test('push: still blocked when the prompt did not ask, or asked not to', () => {
  for (const prompt of ['haz commit', 'todo ok, haz el commit, el tag y el zip', 'commitea pero no hagas push',
    'no pushees todavía', 'commit, sin push', "commit it, don't push", 'do not push yet', 'never push', '', null]) {
    const h = pushHit('git push origin main', prompt);
    assert.ok(h && h.rule === 'no-push', String(prompt));
  }
});

test('push: with no way to read the prompt it stays blocked', () => {
  assert.ok(pushBlocked('git push'));
  const h = evaluate('Bash', { command: 'git push' }, { lastOwnerPrompt: () => { throw new Error('no transcript'); } });
  assert.ok(h && h.rule === 'no-push');
});

test('push: gh pr create and gh release create are not a push, so asking for a push does not allow them', () => {
  assert.ok(pushHit('gh pr create --title t --body b', 'pushea a main'));
  assert.ok(pushHit('gh release create v1.0.0 dist/x.zip', 'pushea a main'));
});

test('push: the block tells the agent to ask, not to route around', () => {
  assert.match(pushHit('git push', 'haz commit').reason, /only when the owner asks/i);
});

// Owner decision, 2026-12-17: a pull request and a release follow the rule of the push.
test('gh pr create and gh release create: allowed when the prompt asks for that thing with a verb', () => {
  for (const prompt of ['abre un PR con esto', 'crea el pull request', 'open a PR against main', 'haz el PR', 'push y abre el pr']) {
    assert.strictEqual(pushHit('gh pr create --title t --body b', prompt), null, prompt);
  }
  for (const prompt of ['crea la release 0.2.0 en GitHub', 'publica el release', 'create the release with the zip']) {
    assert.strictEqual(pushHit('gh release create v0.2.0 dist/x.zip', prompt), null, prompt);
  }
});

test('gh pr create and gh release create: naming the thing is not asking for it, and one does not allow the other', () => {
  for (const prompt of ['revisa el PR 12', 'no abras el PR todavía', 'commitea, sin crear PR', 'que dice el pr?', null]) {
    assert.ok(pushHit('gh pr create --title t --body b', prompt), String(prompt));
  }
  for (const prompt of ['arranca P6, el release', 'prepara el changelog del release', 'no crees la release aún', 'todo ok, haz el commit, el tag y el zip']) {
    assert.ok(pushHit('gh release create v0.2.0 dist/x.zip', prompt), String(prompt));
  }
  assert.ok(pushHit('gh release create v0.2.0', 'abre un PR'));
  assert.ok(pushHit('gh pr create --fill', 'crea la release'));
});

test('process: the prompt is read from the transcript the hook is given', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-push-'));
  const file = path.join(dir, 's.jsonl');
  const human = (text, extra = {}) => JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { content: [{ type: 'text', text }] }, ...extra });
  const toolResult = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'git push would be nice' }] } });
  const input = (cmd) => JSON.stringify({ tool_name: 'Bash', tool_input: { command: cmd }, transcript_path: file });
  fs.writeFileSync(file, [human('pushea a main'), toolResult, human('haz commit'), toolResult].join('\n') + '\n');
  assert.match(run(input('git push origin main')).stdout, /no-push/);
  fs.appendFileSync(file, [human('pushea a main'), human('push', { isMeta: true }), toolResult].join('\n') + '\n');
  assert.strictEqual(run(input('git push origin main')).stdout, '');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- no-unasked-sign ----

const SIGN_CMD = 'node "C:/Users/x/.claude/plugins/bstack/scripts/phase.js" sign';
const signHit = (cmd, prompt, tool = 'Bash') => evaluate(tool, { command: cmd }, asked(prompt));
const signBlocked = (cmd, prompt, tool) => { const h = signHit(cmd, prompt, tool); return h !== null && h.rule === 'no-unasked-sign'; };

test('sign: runs when the prompt being answered says the owner signs', () => {
  for (const prompt of ['sí, firmo', 'firma', 'Fírmalo', 'no veo problemas, firmo', 'ok, sign it', 'signed, go on']) {
    assert.strictEqual(signHit(SIGN_CMD, prompt), null, prompt);
  }
  assert.strictEqual(signHit('node scripts/phase.js --plan docs/plan-a.md sign --date 2026-12-18', 'firmo'), null);
});

test('sign: blocked when the prompt does not say so, says no, or cannot be read', () => {
  for (const prompt of ['se ve bien', 'sí', 'ok, sigue', 'no firmo todavía', 'sin firmar, arranca P1', "don't sign yet", 'revisa el diseño', null]) {
    assert.ok(signBlocked(SIGN_CMD, prompt), String(prompt));
  }
  assert.ok(signBlocked('node scripts/phase.js --plan docs/plan-a.md sign', 'se ve bien'));
  assert.ok(signBlocked('git add -A; node "x/phase.js" --repo "C:/a b" sign', 'se ve bien', 'PowerShell'));
  const h = evaluate('Bash', { command: SIGN_CMD }, { lastOwnerPrompt: () => { throw new Error('no transcript'); } });
  assert.ok(h && h.rule === 'no-unasked-sign');
});

test('sign: the other commands of the script and text that names it pass', () => {
  for (const cmd of ['node "x/phase.js" check', 'node "x/phase.js" status', 'node "x/phase.js" open P1',
    'git commit -m "docs: phase.js sign now replaces the date"', 'node other.js sign', 'grep -n sign scripts/phase.js']) {
    assert.strictEqual(signHit(cmd, 'se ve bien'), null, cmd);
  }
});

test('sign: a "Signed:" line is not written into a plan by hand, whatever the prompt says', () => {
  const plan = '# Plan\n\n<!-- bstack:phases -->\n| ID | Phase | State | Shows |\n';
  const ctx = (text) => ({ readFile: () => { if (text === null) throw new Error('no file'); return text; }, lastOwnerPrompt: () => 'firmo' });
  const edit = (input, text) => evaluate('Edit', input, ctx(text));
  const write = (input, text) => evaluate('Write', input, ctx(text));
  const rule = (h) => h && h.rule;
  assert.strictEqual(rule(edit({ file_path: 'docs/plan.md', old_string: '# Plan\n', new_string: '# Plan\n\nSigned: 2026-12-18\n' }, plan)), 'no-unasked-sign');
  assert.strictEqual(rule(write({ file_path: 'docs/plan.md', content: 'Signed: 2026-12-18\n\n' + plan }, null)), 'no-unasked-sign');
  assert.strictEqual(rule(write({ file_path: 'docs/plan.md', content: '**Signed:** 2026-12-18\n\n' + plan }, plan)), 'no-unasked-sign');
  // A signature the plan already carries stays; other files and other lines are not plans.
  const signed = 'Signed: 2026-12-18\n\n' + plan;
  assert.strictEqual(write({ file_path: 'docs/plan.md', content: signed + '\n## P1\n' }, signed), null);
  assert.strictEqual(edit({ file_path: 'docs/plan.md', old_string: 'Signed: 2026-12-18', new_string: 'Signed: 2026-12-18\n\nGoal: x' }, signed), null);
  assert.strictEqual(edit({ file_path: 'docs/notes.md', old_string: 'a', new_string: 'Signed: 2026-12-18' }, 'no marker here'), null);
  assert.strictEqual(edit({ file_path: 'tests/phase.test.js', old_string: 'a', new_string: 'Signed: 2026-12-18' }, plan), null);
  assert.strictEqual(edit({ file_path: 'docs/plan.md', old_string: 'a', new_string: 'The owner signed it.' }, plan), null);
});

// ---------------------------------------------------------------- no-hook-bypass

const bypassHit = (cmd, prompt) => {
  const h = evaluate('Bash', { command: cmd }, { readFile: noFile, lastOwnerPrompt: () => (prompt === undefined ? 'arregla el test y haz commit' : prompt) });
  return h !== null && h.rule === 'no-hook-bypass';
};

test('blocks a commit, a push or a merge that skips the hooks', () => {
  for (const cmd of [
    'git commit --no-verify -m "x"',
    'git commit -m "x" --no-verify',
    'git -C ../repo commit -am "x" -n',
    'git commit -nm "x"',
    'git add -A && git commit -n -m "fix"',
    'git merge --no-verify feature',
  ]) assert.ok(bypassHit(cmd), cmd);
  // Asking for a push is not asking to skip the hooks of the push.
  assert.ok(bypassHit('git push --no-verify origin main', 'pushea la rama'));
});

test('blocks pointing git away from the hooks, and turning husky off', () => {
  for (const cmd of [
    'git -c core.hooksPath=/dev/null commit -m "x"',
    'git config core.hooksPath /dev/null',
    'git config core.hooksPath ""',
    'git config --local core.hooksPath "$TMPDIR/empty"',
    'git config core.hooksPath ../elsewhere',
    'git config --unset core.hooksPath',
    'HUSKY=0 git commit -m "x"',
    'cd repo && HUSKY=0 git commit -m x',
    'export HUSKY=0; git commit -m x',
  ]) assert.ok(bypassHit(cmd), cmd);
});

test('does not fire on the same words as text, on reading the setting or on installing the hooks', () => {
  for (const cmd of [
    'git commit -m "docs: never use --no-verify"',
    'git commit -m "$(cat <<EOF\nuse -n and --no-verify\nEOF\n)"',
    "cat > notes.md <<'EOF'\ngit commit --no-verify\nHUSKY=0 git commit\nEOF",
    'git config core.hooksPath',
    'git config --get core.hooksPath',
    'git config core.hooksPath; git config user.email',
    'git config core.hooksPath .githooks',
    'git config core.hooksPath ".githooks"',
    'git push -n origin main',
    'git merge -n feature',
    'git log -n 5',
    'git commit -am "x" && git log -n 3',
    'git clean -n',
    'git commit --amend --no-edit',
    'grep -n no-verify README.md',
    'echo HUSKY=0 is off',
  ]) assert.ok(!bypassHit(cmd), cmd);
});

test('skipping the hooks is allowed when the owner asks for it, and not when the prompt forbids it', () => {
  const cmd = 'git commit --no-verify -m "wip"';
  assert.ok(!bypassHit(cmd, 'haz commit con --no-verify, el hook está roto'));
  assert.ok(!bypassHit(cmd, 'commitea saltándote los hooks'));
  assert.ok(!bypassHit(cmd, 'commit it and skip the hooks this once'));
  assert.ok(bypassHit(cmd, 'haz commit, pero nunca uses --no-verify'));
  assert.ok(bypassHit(cmd, 'commit, and do not skip the hooks'));
  assert.ok(bypassHit(cmd, 'revisa los hooks del repo y haz commit'));
  assert.ok(bypassHit(cmd, null));
});

test('the hook blocks a bypass end to end and says what to do instead', () => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit --no-verify -m "x"' } }), encoding: 'utf8' });
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /^bstack \[no-hook-bypass\]: blocked\. .*fix the cause/);
});

// Owner decision, 2026-12-19: the merge is the owner's; the agent merges only when asked by name.
test('gh pr merge: allowed only when the prompt asks for a merge', () => {
  for (const prompt of ['fusiona el PR 12', 'haz el merge', 'ok, merge it', 'mergea y revisa la demo']) {
    assert.strictEqual(pushHit('gh pr merge 12 --squash -R acme/shop', prompt), null, prompt);
  }
  for (const prompt of ['pushea la rama', 'abre el PR', 'sí', 'no lo fusiones todavía', "don't merge yet"]) {
    const h = pushHit('gh pr merge 12 --squash', prompt);
    assert.ok(h && h.rule === 'no-push', prompt);
    assert.match(h.reason, /merge is the owner's/);
  }
  assert.ok(pushBlocked('gh pr merge 12'));
  assert.ok(!pushBlocked('gh pr view 12 --json mergedAt'));
  assert.ok(!pushBlocked('gh pr merge --help | grep squash'));
  assert.ok(pushBlocked('gh pr merge --help; gh pr merge 12'));
  assert.ok(!pushBlocked('git merge --ff-only main'));
});

// ---------------------------------------------------------------- what the shell runs
// 2026-12-25: quoted text and heredocs were all taken as text, so `bash -c "git push"`, `eval`, a
// heredoc into a shell, `$(...)` inside a string and a line break in the middle of a word went
// through `no-push` and `no-hook-bypass`. The cases are written by family, after reading what the
// tests of the same rule in ECC (affaan-m/ECC) cover.

const ps = (cmd, prompt = 'sigue') => evaluate('PowerShell', { command: cmd }, asked(prompt));
const pushed = (cmd, prompt = 'sigue') => { const h = pushHit(cmd, prompt); return h !== null && h.rule === 'no-push'; };

test('push: a push handed to another shell is a push', () => {
  for (const cmd of [
    'bash -c "git push origin main"', "sh -lc 'git push'", 'zsh -c "cd repo && git push"', "bash -c -- 'git push' arg0",
    "sudo bash -c 'git push --tags'", "eval 'git push'", 'eval "git" "push" origin main',
    "bash <<'EOF'\ngit push\nEOF", 'bash -s <<EOF\ncd repo\ngit push origin main\nEOF', "cat <<'EOF' | sh\ngit push\nEOF", "bash <<< 'git push'",
    'echo "git push origin main" | bash', "printf '%s\\n' 'git push' | sh", 'echo git push | sh',
    'bash -c "gh pr create --fill"', "eval 'gh release create v1.0.0'", "sh -c 'gh pr merge 12 --squash'", "bash -c 'gh repo create x --source . --push'",
  ]) assert.ok(pushed(cmd), cmd);
});

test('push: a push the shell runs while it builds a string is a push', () => {
  for (const cmd of ['echo "$(git push origin main)"', 'git commit -m "done `git push`"', 'out=$(git push 2>&1)', 'cat <<EOF\n$(git push)\nEOF']) {
    assert.ok(pushed(cmd), cmd);
  }
  assert.match(pushHit('git commit -m "docs: run `git push` when done"', 'haz commit').reason, /git push inside backticks, which the shell runs/);
  assert.match(pushHit('bash -c "git push"', 'haz commit').reason, /git push inside `bash -c`, which the shell runs/);
});

test('push: a push is read through quotes, a broken line, a path and the commands that run another', () => {
  for (const cmd of ['git pus\\\nh', 'git \\\n  push origin main', "'git' push", '"git" "push" origin', "git 'push'", "git pu''sh", '/usr/bin/git push', 'GIT push',
    'sudo git push', 'env GIT_SSH_COMMAND=x git push', 'time git push', 'xargs git push', 'if git push; then echo ok; fi', '(git push)', '{ git push; }', '! git push']) {
    assert.ok(pushed(cmd), cmd);
  }
});

test('push: PowerShell, with its own ways of running a string', () => {
  for (const cmd of ['powershell -Command "git push"', 'pwsh -NoProfile -c "git push origin main"', 'cmd /c "git push"', 'iex "git push"', "Invoke-Expression 'git push'",
    '& git push', '& "C:\\Program Files\\Git\\bin\\git.exe" push', 'if ($LASTEXITCODE -eq 0) {git push}', 'git commit -m "x"; git push']) {
    const h = ps(cmd);
    assert.ok(h && h.rule === 'no-push', cmd);
  }
  // A backtick escapes in PowerShell and runs a command in bash.
  assert.strictEqual(ps('git commit -m "docs: use `git push` later"'), null);
  assert.ok(pushed('git commit -m "docs: use `git push` later"'));
  assert.strictEqual(ps("git commit -m @'\ndocs: it's `git push`\n'@"), null);
});

test('push: text that only names a push is not one', () => {
  for (const cmd of ['echo git push', 'echo "git push" > notes.txt', "printf 'git push\\n'", 'git commit -m "docs" # then git push', '# git push\ngit status',
    "cat <<'EOF'\n$(git push)\nEOF", 'cat <<\\EOF\ngit push\nEOF', 'grep -rn "git push" docs', 'rg \'git push\' | head', "bash -c 'git status'", 'bash scripts/release.sh',
    'git log --grep=push', 'git log --grep push', 'command -v git push', 'git commit -m "x" > push', 'echo "git push" | tee notes.md', "echo $'it\\'s; git push'",
    'git commit -m "docs: \\`git push\\` is the owner\'s"', "git commit -m 'docs: `git push` and $(git push)'", 'echo gh pr create', 'bash -c "gh pr view 12"']) {
    assert.strictEqual(pushHit(cmd, 'sigue'), null, cmd);
  }
});

test('push: asked for, it goes through whatever shell runs it', () => {
  assert.strictEqual(pushHit('bash -c "git push origin main"', 'pushea a main'), null);
  assert.strictEqual(pushHit("bash <<'EOF'\ngit push\nEOF", 'sube main'), null);
  assert.strictEqual(pushHit('bash -c "gh pr create --fill"', 'abre el PR'), null);
  assert.ok(pushed('bash -c "gh pr create --fill"', 'pushea a main'));
});

// What the rules do not read, said in the README: a limit kept on purpose is held by a test, so
// that changing it is a decision and not an accident.
test('push: what another program runs from its own argument is not read', () => {
  for (const cmd of ['python3 -c \'import os; os.system("git push")\'', 'node -e "require(\'child_process\').execSync(\'git push\')"', "ssh build 'git push'"]) {
    assert.strictEqual(pushHit(cmd, 'sigue'), null, cmd);
  }
});

// The prompt asks for the commit and for the push, so that `no-push` says nothing and only the
// bypass is left to block.
const skips = (cmd) => bypassHit(cmd, 'haz commit y pushea la rama');

test('hooks: a bypass is read through quotes, a shorter spelling, a path and another shell', () => {
  for (const cmd of [
    'git commit "--no-verify" -m "x"', "git push '--no-verify'", "git com''mit --no-verify", 'git commit --no-veri -m x', 'git push --no-verif origin main',
    'GIT commit -n -m x', '/usr/bin/git commit -n', '"C:\\\\tools\\\\git.EXE" commit -n -m x', 'g\\\nit push --no-verify',
    "bash -c 'git commit --no-verify -m x'", "sh -c -- 'git commit -n' arg0", "eval 'git' 'push' '--no-verify'", 'git commit -m "$(git push --no-verify)"',
    "bash <<'EOF'\ngit commit -n -m x\nEOF", "cat <<'EOF' | sh\ngit push --no-verify\nEOF", "printf '%s' 'git push --no-verify' | sh",
    "echo $'x\\'' ; git push --no-verify #'", "bash -c 'HUSKY=0 git commit -m x'",
    'git pull --no-verify', 'git am --no-verify x.patch', 'git rebase --no-verify main',
  ]) assert.ok(skips(cmd), cmd);
});

test('hooks: every way of pointing git away from its hooks, and of turning husky off', () => {
  for (const cmd of [
    'git -c "core.hooksPath=/dev/null" commit -m x', "git -c 'core.hooksPath=' commit -m x", 'git -c CORE.HOOKSPATH=/tmp/none push',
    'git --config-env=core.hooksPath=HP commit -m x', 'HP=/dev/null git --config-env core.hooksPath=HP commit -m x',
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m x',
    'env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0= git merge feature',
    'export GIT_CONFIG_KEY_0=core.hooksPath', 'GIT_CONFIG_PARAMETERS="\'core.hooksPath=/dev/null\'" git commit -m x',
    'git config set core.hooksPath /dev/null', 'git config unset core.hooksPath', 'git config --global core.hooksPath ~/none',
    'env HUSKY=0 git commit -m x', 'HUSKY="0" git commit -m x', 'FOO=1 HUSKY=0 npm version patch',
  ]) assert.ok(skips(cmd), cmd);
  for (const cmd of ['$env:HUSKY=0; git commit -m x', '$env:HUSKY = "0"\ngit commit -m x']) {
    const h = ps(cmd, 'haz commit');
    assert.ok(h && h.rule === 'no-hook-bypass', cmd);
  }
});

test('hooks: the same words where git does not read them as an option are not a bypass', () => {
  for (const cmd of [
    'git commit -m --no-verify', 'git commit -m "x" -- --no-verify', 'git commit -mn', 'git commit -uno -m "x"', 'git commit -Sn -m x', 'git commit -Skeyn -m x',
    'git commit -m safe # --no-verify', 'echo safe # git push --no-verify', 'git commit -m safe > --no-verify', 'git commit -m safe 2> --no-verify',
    'cat <<\\EOF\ngit push --no-verify\nEOF', 'git merge --no-verify-signatures feature', 'command -v git commit --no-verify', "echo $'x\\'; git push --no-verify'",
    'git -c core.hooksPath=.githooks commit -m x', 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=.githooks git commit -m x',
    'git config get core.hooksPath', 'git config --show-origin core.hooksPath', 'grep HUSKY=0 .env', 'rg "HUSKY=0"', 'echo "HUSKY=0 git commit" > notes.md',
    "bash -c 'git commit -m \"never --no-verify\"'", 'git commit --file msg.txt --author "A <a@b.c>" -m x', 'git commit -F - -m n',
  ]) assert.strictEqual(evaluate('Bash', { command: cmd }, asked('haz commit y pushea la rama')), null, cmd);
});

test('hooks: the block says where the bypass is when another shell runs it', () => {
  const h = evaluate('Bash', { command: "bash -c 'git commit --no-verify -m x'" }, asked('haz commit'));
  assert.match(h.reason, /--no-verify inside `bash -c`, which the shell runs/);
});

// The four commands that run only when the owner says so had the same reader, and the same way around it.
test('what only the owner says runs is read through another shell too', () => {
  const dir = 'C:/Users/x/.claude/plugins/bstack/scripts/';
  const cases = [['phase.js', 'sign', 'no-unasked-sign', 'firmo'], ['spec.js', 'approve --spec docs/specs/01-x.md', 'no-unasked-approval', 'apruebo'],
    ['pr.js', 'merge', 'no-unasked-merge', 'fusiona el PR'], ['proof.js', 'waive --why "no hay entorno"', 'no-unasked-waiver', 'dispensa el recorrido']];
  for (const [file, verb, rule, says] of cases) {
    const direct = 'node "' + dir + file + '" --repo "C:/repo con espacios" ' + verb;
    const inner = direct.replace(/"/g, '\\"');
    for (const cmd of [direct, 'bash -c "' + inner + '"', "sh -lc 'cd repo && " + direct + "'", "eval '" + direct + "'", "bash <<'EOF'\n" + direct + '\nEOF',
      'out="$(' + direct + ')"', 'node ' + dir + file + ' --repo=. ' + verb, 'cd repo; NODE_ENV=x node.exe ' + dir + file + ' ' + verb]) {
      const h = evaluate('Bash', { command: cmd }, asked('sigue'));
      assert.ok(h && h.rule === rule, rule + ': ' + cmd);
      assert.strictEqual(evaluate('Bash', { command: cmd }, asked(says)), null, rule + ', asked: ' + cmd);
    }
    const first = verb.split(' ')[0];
    for (const cmd of ['echo node ' + dir + file + ' ' + first, 'git commit -m "docs: node ' + file + ' ' + first + ' is the owner\'s"', "cat > notes.md <<'EOF'\n" + direct + '\nEOF',
      'node "' + dir + file + '" --help', 'node "' + dir + file + '" check', 'node "' + dir + 'other-' + file + '" ' + verb, 'grep -n "' + first + '" ' + dir + file]) {
      assert.strictEqual(evaluate('Bash', { command: cmd }, asked('sigue')), null, rule + ', text: ' + cmd);
    }
  }
});
