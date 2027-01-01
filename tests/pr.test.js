'use strict';
require('./lib/no-user-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const checks = require('../scripts/check.js');
const builds = require('../scripts/build.js');
const reviews = require('../scripts/review.js');
const walks = require('../scripts/proof.js');
const delivers = require('../scripts/pr.js');
const config = require('../scripts/lib/config.js');
const owed = require('../scripts/lib/owed.js');
const gate = require('./lib/gate.js');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'pr.js');
const SPEC = path.join(__dirname, '..', 'scripts', 'spec.js');
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

const TEXT = [
  '# Export the sales of a day', '', 'Spec: draft', '', 'The manager downloads the sales of a day.', '',
  '## Criteria', '', '<!-- bstack:criteria -->',
  '| ID | Criterion | Proven by |', '|---|---|---|',
  '| C1 | The manager taps "Export" and a file with the 3 sales of the day downloads | walk |',
  '| C2 | A day with no sales gives a file with only the header row | unit |',
  '| C3 | A day with one sale gives two rows | unit |',
  '', '## Out', '', '<!-- bstack:out -->', '- Export by month: backlog.', '',
  '## Decisions', '', '<!-- bstack:decisions -->',
  '| ID | Decision | Answer | By | Criteria |', '|---|---|---|---|---|',
  '| D1 | Which format | CSV | owner | C1 |',
  '| D2 | Name of the file | `sales-<date>.csv` | agent | C1 |',
  '',
].join('\n');
const OWN = ['## What changes', '', '```diff', ' <SalesPage>', '+  <ExportButton />', '```', '', '## Door', '', 'Door: two-way', 'Blast radius: the sales page', ''].join('\n');

// A product repository with a remote of its own on GitHub (by name only: the remote is a bare
// repository on disk), a branch `feat` built from an approved spec, and every record green.
function setup(records = true) {
  const bare = tmp('bstack-deliver-remote-');
  sh(bare, ['init', '-q', '--bare', '-b', 'main']);
  const root = tmp('bstack-deliver-');
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  sh(root, ['config', 'url.' + bare + '.insteadOf', 'https://github.com/acme/shop.git']);
  sh(root, ['remote', 'add', 'fork', 'https://github.com/acme/shop.git']);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', scripts: { 'check:full': 'x' } }));
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(1);\n');
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  sh(root, ['push', '-q', 'fork', 'main']);
  sh(root, ['checkout', '-q', '-b', 'feat']);
  const spec = path.join(tmp('bstack-deliver-spec-'), 'spec.md');
  fs.writeFileSync(spec, TEXT);
  assert.strictEqual(spawnSync(process.execPath, [SPEC, 'approve', '--spec', spec], { encoding: 'utf8' }).status, 0);
  const own = path.join(path.dirname(spec), 'own.md');
  fs.writeFileSync(own, OWN);
  const t = { root, bare, spec, own };
  if (records) green(t);
  return t;
}
const build = (root, ...args) => builds.build(builds.parseArgs(['--repo', root].concat(args)), (command, cwd) => {
  const r = spawnSync(command, { cwd, encoding: 'utf8', shell: true });
  return { status: r.status, output: (r.stdout || '') + (r.stderr || '') };
});
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

// Builds C2 red and green, C3 covered by it, then writes the stamps a check, a review that left
// one finding to the owner and a walk with one note would leave.
function green(t) {
  const { root, spec } = t;
  assert.strictEqual(build(root, 'start', '--spec', spec).code, 0);
  build(root, 'red', '--criterion', 'C2', '--', 'node app.js');
  fs.writeFileSync(path.join(root, 'app.js'), 'process.exit(0);\n');
  build(root, 'green', '--criterion', 'C2');
  build(root, 'covered', '--criterion', 'C3', '--by', 'C2', '--', 'node app.js');
  sh(root, ['commit', '-q', '-am', 'feat: export']);
  stamps(t);
  const closed = build(root, 'close');
  assert.strictEqual(closed.code, 0, closed.lines.join('\n'));
}
function stamps({ root }, walk) {
  const tree = checks.headTree(root);
  checks.writeStamp(root, { script: checks.FULL, tree, at: '2026-12-19T10:00:00.000Z' });
  const folder = path.join(path.dirname(reviews.stampFile(root)), 'review', 'r1');
  writeJson(path.join(folder, 'findings.json'), [
    { id: 'S1', axis: 'standards', weight: 'rule', where: 'app.js:1', text: 'money as a number', answer: 'fixed', note: 'now Money' },
    { id: 'B1', axis: 'bugs', weight: 'medium, read, not run', where: 'app.js:3', text: 'a day in another time zone\nexports the wrong sales', answer: 'owner', note: 'which zone counts? I would take the shop\'s' },
  ]);
  writeJson(reviews.stampFile(root), { state: 'answered', branch: 'feat', base: 'main', mergeBase: sh(root, ['merge-base', 'main', 'HEAD']), tree, at: '2026-12-19T10:10:00.000Z', name: 'r1', folder, total: 2, open: 0, fixed: 1, declined: 0, owner: 1 });
  writeJson(walks.stampFile(root), walk || { verdict: 'notes', tree, at: '2026-12-19T10:20:00.000Z', evidence: '/tmp/evidence', met: ['C1', 'C2', 'C3'], notMet: [], na: [], findings: [{ class: 'design', text: 'the button is far from the total' }] });
}

// A `gh` that keeps pull requests in memory.
function fakeGh(t, state = {}) {
  const calls = [];
  const s = Object.assign({ pr: null, checks: [{ name: 'check', bucket: 'pass', link: 'L1' }, { name: 'full', bucket: 'pass', link: 'L2' }], failedRuns: [] }, state);
  const gh = (args) => {
    calls.push(args.join(' '));
    const at = (flag) => args[args.indexOf(flag) + 1];
    if (args[0] === 'pr' && args[1] === 'view') return s.pr ? { status: 0, out: JSON.stringify(s.pr), err: '' } : { status: 1, out: '', err: 'no pull requests found' };
    if (args[0] === 'pr' && args[1] === 'create') {
      s.pr = { number: 7, state: 'OPEN', url: 'https://github.com/' + at('-R') + '/pull/7', headRefOid: sh(t.root, ['rev-parse', 'HEAD']), mergedAt: null, mergeCommit: null };
      s.body = fs.readFileSync(at('--body-file'), 'utf8');
      s.title = at('--title');
      return { status: 0, out: s.pr.url, err: '' };
    }
    if (args[0] === 'pr' && args[1] === 'edit') { s.pr.headRefOid = sh(t.root, ['rev-parse', 'HEAD']); s.body = fs.readFileSync(at('--body-file'), 'utf8'); return { status: 0, out: s.pr.url, err: '' }; }
    if (args[0] === 'pr' && args[1] === 'checks') return { status: 0, out: args.includes('--json') ? JSON.stringify(s.checks) : '', err: '' };
    if (args[0] === 'pr' && args[1] === 'merge') {
      if (s.refuseMerge) return { status: 1, out: '', err: 'not mergeable' };
      sh(t.bare, ['update-ref', 'refs/heads/main', 'refs/heads/feat']);
      Object.assign(s.pr, { state: 'MERGED', mergedAt: 'now', mergeCommit: { oid: s.pr.headRefOid } });
      return { status: 0, out: '', err: '' };
    }
    if (args[0] === 'run' && args[1] === 'list') return { status: 0, out: JSON.stringify(s.failedRuns.map((id) => ({ databaseId: id }))), err: '' };
    if (args[0] === 'run' && args[1] === 'rerun') return { status: 0, out: '', err: '' };
    return { status: 1, out: '', err: 'unexpected: ' + args.join(' ') };
  };
  return { gh, calls, s };
}
const go = (t, fake, ...args) => delivers.deliver(delivers.parseArgs(['--repo', t.root].concat(args)), fake.gh);
const openArgs = (t) => ['open', '--remote', 'fork', '--base', 'main', '--title', 'feat: export the sales of a day', '--body', t.own];
const last = (r) => r.lines[r.lines.length - 1];

test('a change is delivered only from a branch of its own, with every record green on the code it pushes', () => {
  const bare = setup(false);
  const fake = fakeGh(bare);
  let r = go(bare, fake, ...openArgs(bare));
  assert.strictEqual(r.code, 1);
  const text = r.lines.join('\n');
  assert.match(text, /no build was opened on this branch/);
  assert.match(text, /the full check: no check/);
  assert.match(text, /the review: no review/);
  assert.match(text, /the walk: no walk/);
  assert.match(last(r), /NOT DELIVERED - 4 thing\(s\).*Nothing was pushed/);
  assert.strictEqual(sh(bare.bare, ['branch', '--list', 'feat']), '');
  assert.deepStrictEqual(fake.calls, []);

  const t = setup();
  assert.match(last(go(t, fakeGh(t), 'open', '--remote', 'fork', '--base', 'main', '--title', 'x')), /NOT DELIVERED.*--body/);
  assert.match(last(go(t, fakeGh(t), 'open', '--remote', 'nowhere', '--base', 'main', '--title', 'x', '--body', t.own)), /"nowhere" is not a remote/);
  assert.match(last(go(t, fakeGh(t), 'open', '--remote', 'fork', '--base', 'feat', '--title', 'x', '--body', t.own)), /NOT DELIVERED.*deployed or merged into/);
  sh(t.root, ['checkout', '-q', 'main']);
  assert.match(last(go(t, fakeGh(t), ...openArgs(t))), /NOT DELIVERED.*this is "main"/);
  sh(t.root, ['checkout', '-q', '-b', 'production']);
  assert.match(last(go(t, fakeGh(t), ...openArgs(t))), /NOT DELIVERED.*this is "production"/);
  sh(t.root, ['checkout', '-q', 'feat']);

  // A commit after the walk: the records no longer cover what would be pushed.
  fs.writeFileSync(path.join(t.root, 'more.js'), '1;\n');
  sh(t.root, ['add', '-A']);
  sh(t.root, ['commit', '-q', '-m', 'feat: more']);
  r = go(t, fakeGh(t), ...openArgs(t));
  assert.match(r.lines.join('\n'), /the build: it is not closed on this code[\s\S]*the full check: the code changed[\s\S]*the walk: the code changed/);
  assert.strictEqual(delivers.slug('git@github.com:acme/shop.git'), 'acme/shop');
  assert.strictEqual(delivers.slug('https://gitlab.com/acme/shop.git'), null);
});

test('the page says when nobody read the screens for design, and why', () => {
  const t = setup();
  const stamp = JSON.parse(fs.readFileSync(walks.stampFile(t.root), 'utf8'));
  writeJson(walks.stampFile(t.root), Object.assign(stamp, { noDesign: 'the project turned the reading off: an internal tool' }));
  const fake = fakeGh(t);
  assert.strictEqual(go(t, fake, ...openArgs(t)).code, 0);
  assert.match(fake.s.body, /Proof: NOTES.*Its screens were not read for design: the project turned the reading off: an internal tool\./);
});

test('the page is written from the records, with what waits for the owner on top', () => {
  const t = setup();
  const fake = fakeGh(t);
  const dry = go(t, fake, ...openArgs(t), '--dry-run');
  assert.strictEqual(dry.code, 0, dry.lines.join('\n'));
  assert.match(last(dry), /DRY RUN - nothing was pushed.*acme\/shop/);
  assert.strictEqual(sh(t.bare, ['branch', '--list', 'feat']), '');

  const r = go(t, fake, ...openArgs(t));
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[0], /OPENED - https:\/\/github\.com\/acme\/shop\/pull\/7/);
  assert.strictEqual(sh(t.bare, ['rev-parse', 'feat']), sh(t.root, ['rev-parse', 'HEAD']));
  assert.ok(fake.calls.some((c) => /^pr create -R acme\/shop --base main --head feat --title/.test(c)), fake.calls.join('\n'));
  assert.strictEqual(fake.s.title, 'feat: export the sales of a day');

  const body = fake.s.body;
  const yours = body.slice(body.indexOf('## For you'), body.indexOf('## What changes'));
  assert.match(yours, /Decided by the agent, D2: Name of the file → `sales-<date>\.csv`/);
  assert.doesNotMatch(yours, /D1/);
  assert.match(yours, /Review finding left for you, B1 \[medium, read, not run\] app\.js:3: a day in another time zone exports the wrong sales → which zone counts/);
  assert.doesNotMatch(yours, /S1/);
  assert.match(yours, /Seen on the walk \(design\): the button is far from the total/);
  assert.match(yours, /C3 has a test nobody saw fail: it passed on the code of C2/);
  assert.match(body, /\+ {2}<ExportButton \/>/);
  assert.match(body, /Build: 3 criteria; 1 with a test seen failing and then passing, 1 covered by another slice\./);
  assert.match(body, /Review: 2 finding\(s\): 1 fixed, 0 declined, 1 for the owner\./);
  assert.match(body, /Proof: NOTES, 3 of 3 criteria met/);
  assert.match(body, /\| C1 \| .* \| walk \| - \| met \|/);
  assert.match(body, /\| C2 \| .* \| unit \| red → green \| met \|/);
  assert.match(body, /\| C3 \| .* \| unit \| covered by C2 \| met \|/);
  assert.match(body, /## Door\n\nDoor: two-way\nBlast radius: the sales page/);
  assert.ok(body.indexOf('## For you') < body.indexOf('## Evidence') && body.indexOf('## Evidence') < body.indexOf('## Door'));

  // Delivering again after a fix updates the same pull request.
  const again = go(t, fake, ...openArgs(t));
  assert.match(again.lines[0], /UPDATED - /);
  assert.ok(fake.calls.some((c) => /^pr edit 7 -R acme\/shop/.test(c)));
});

test('the agent writes a drawing and a door, and nothing else', () => {
  const ok = delivers.ownPart(OWN);
  assert.deepStrictEqual(ok.bad, []);
  assert.match(delivers.ownPart('It works.').bad[0], /two parts/);
  assert.match(delivers.ownPart('Summary first\n' + OWN).bad.join('\n'), /nothing goes before/);
  assert.match(delivers.ownPart(OWN.replace('Door: two-way', 'Safe to merge')).bad.join('\n'), /Door: one-way.*two-way/);
  assert.match(delivers.ownPart(OWN.replace('Blast radius: the sales page', '')).bad.join('\n'), /Blast radius/);
  assert.match(delivers.ownPart(OWN.replace('two-way', 'one-way')).bad.join('\n'), /one-way door says in one more line/);
  const oneWay = OWN.replace('two-way', 'one-way') + 'The migration drops the column `legacy_total`; it was empty in every row.\n';
  assert.match(delivers.ownPart(oneWay).bad.join('\n'), /one-way door needs a line `Way back:/);
  assert.deepStrictEqual(delivers.ownPart(oneWay + 'Way back: restore the backup of the night before; the sales of the day would be typed again.\n').bad, []);
  assert.deepStrictEqual(delivers.ownPart(OWN + 'Nothing else.\n').bad, [], 'a two-way door needs no way back');
  const long = OWN.replace('+  <ExportButton />', Array.from({ length: 30 }, (_, i) => '+  <Row' + i + ' />').join('\n'));
  assert.match(delivers.ownPart(long).bad.join('\n'), /the limit is 25/);

  const t = setup();
  fs.writeFileSync(t.own, 'It works.');
  const r = go(t, fakeGh(t), ...openArgs(t));
  assert.match(r.lines.join('\n'), /the body: it needs two parts[\s\S]*Nothing was pushed/);

  const quiet = setup();
  stamps(quiet, { verdict: 'pass', tree: checks.headTree(quiet.root), at: '2026-12-19T10:20:00.000Z', evidence: '/tmp/e', met: ['C1', 'C2', 'C3'], notMet: [], na: [], findings: [] });
  writeJson(path.join(path.dirname(reviews.stampFile(quiet.root)), 'review', 'r1', 'findings.json'), []);
  fs.writeFileSync(quiet.spec, fs.readFileSync(quiet.spec, 'utf8').replace(/^\| D2 .*\n/m, ''));
  const g = fakeGh(quiet);
  assert.strictEqual(go(quiet, g, ...openArgs(quiet)).code, 0);
  assert.match(g.s.body, /C3 has a test nobody saw fail/);
  assert.doesNotMatch(g.s.body, /Nothing waits for you/);
});

test('a base that moved is a note while it merges cleanly, and stops the delivery when it does not', () => {
  const t = setup();
  const other = tmp('bstack-deliver-other-');
  sh(other, ['clone', '-q', t.bare, '.']);
  sh(other, ['config', 'user.email', 'o@example.invalid']);
  sh(other, ['config', 'user.name', 'Other']);
  sh(other, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(other, 'README.md'), 'hello\n');
  sh(other, ['add', '-A']);
  sh(other, ['commit', '-q', '-m', 'docs: readme']);
  sh(other, ['push', '-q', 'origin', 'main']);
  const dry = go(t, fakeGh(t), ...openArgs(t), '--dry-run');
  assert.strictEqual(dry.code, 0, dry.lines.join('\n'));

  fs.writeFileSync(path.join(other, 'app.js'), 'process.exit(2);\n');
  sh(other, ['commit', '-q', '-am', 'fix: other']);
  sh(other, ['push', '-q', 'origin', 'main']);
  const r = go(t, fakeGh(t), ...openArgs(t));
  assert.match(r.lines.join('\n'), /"fork\/main" moved 2 commit\(s\) ahead and no longer merges without conflicts[\s\S]*Nothing was pushed/);
});

test('watching ends in ready, red or waiting, and a failed check gets one new run', () => {
  const t = setup();
  assert.match(last(go(t, fakeGh(t), 'watch')), /NOT WATCHED.*`open` comes first/);
  const fake = fakeGh(t);
  go(t, fake, ...openArgs(t));
  let r = go(t, fake, 'watch');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(last(r), /READY - "feat" in .*: every check is green.*The merge is theirs to ask for/);
  assert.match(go(t, fake, '--status').lines[0], /OPEN - .*checks green/);

  fake.s.checks = [{ name: 'check', bucket: 'pass', link: 'L1' }, { name: 'full', bucket: 'pending', link: 'L2' }];
  assert.match(last(go(t, fake, 'watch')), /WAITING - "feat" in .*: 1 check\(s\) still running/);

  fake.s.checks = [{ name: 'check', bucket: 'pass', link: 'L1' }, { name: 'full', bucket: 'fail', link: 'https://ci/full' }];
  r = go(t, fake, 'watch');
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /fail {4}full {2}https:\/\/ci\/full\nPR: RED - "feat" in .*: 1 check\(s\) failed/);
  assert.match(last(go(t, fake, 'watch', '--rerun')), /NOT RERUN.*no failed run/);
  fake.s.failedRuns = [41];
  assert.match(last(go(t, fake, 'watch', '--rerun')), /RERUN - "feat" in .*: 1 failed run\(s\) started again, once/);
  assert.ok(fake.calls.includes('run rerun 41 -R acme/shop --failed'));
  assert.match(last(go(t, fake, 'watch', '--rerun')), /NOT RERUN.*already had their one new run/);
  assert.match(last(go(t, fake, 'watch')), /RED.*already used for this commit/);

  fake.s.pr.headRefOid = 'f'.repeat(40);
  assert.match(last(go(t, fake, 'watch')), /NOT WATCHED.*Somebody pushed to the branch another way/);
});

test('it merges only the commit it delivered, with green checks, and lands when the base holds it', () => {
  const t = setup();
  const fake = fakeGh(t);
  go(t, fake, ...openArgs(t));
  assert.match(last(go(t, fake, 'landed')), /NOT LANDED.*is OPEN, not merged/);
  assert.match(last(go(t, fake, 'merge', '--method', 'fast')), /NOT MERGED.*merge, squash or rebase/);

  fake.s.checks = [{ name: 'check', bucket: 'pass' }, { name: 'full', bucket: 'fail' }];
  assert.match(last(go(t, fake, 'merge')), /NOT MERGED - 1 check\(s\) of the pull request are not green \(full: fail\)/);
  fake.s.checks = [];
  assert.match(last(go(t, fake, 'merge')), /NOT MERGED.*could not be read or have not run/);
  fake.s.checks = [{ name: 'check', bucket: 'pass' }];

  const sha = fake.s.pr.headRefOid;
  fake.s.pr.headRefOid = 'e'.repeat(40);
  assert.match(last(go(t, fake, 'merge')), /NOT MERGED.*Nobody verified the code that would be merged/);
  fake.s.pr.headRefOid = sha;

  fake.s.refuseMerge = true;
  assert.match(last(go(t, fake, 'merge')), /NOT MERGED - `gh pr merge` was refused/);
  fake.s.refuseMerge = false;
  const r = go(t, fake, 'merge', '--method', 'squash');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.ok(fake.calls.includes('pr merge 7 -R acme/shop --squash --match-head-commit ' + sha));
  assert.strictEqual(go(t, fake, '--status').code, 1);

  sh(t.root, ['remote', 'add', 'client', t.bare]);
  const done = go(t, fake, 'landed', '--mirror', 'client');
  assert.strictEqual(done.code, 0, done.lines.join('\n'));
  assert.match(done.lines[0], /LANDED - .*is in "fork\/main"/);
  assert.match(done.lines[1], /^Spec: .* now carries a `Landed:` line\. Commit it where the spec lives, alone and now: .*\(another machine, a new clone\) knows this change is in\. Never write it by hand\.$/);
  assert.match(done.lines[2], /Mirror: "client\/main" is up to date/);
  assert.ok(!done.lines.some((l) => l.startsWith('Learned:')), 'the change wrote down nothing it found');
  assert.strictEqual(go(t, fake, '--status').code, 0);
  assert.match(last(go(t, fake, 'merge')), /MERGED - .*was already merged/);
});

test('the agent merges only when the owner asks for it by name', () => {
  const cmd = 'node "/x/scripts/pr.js" merge --repo /tmp/p';
  const said = (text) => gate.evaluate(cmd, '/tmp', () => text);
  assert.strictEqual(said('fusiona el PR'), null);
  assert.strictEqual(said('ok, merge it'), null);
  assert.strictEqual(said('haz el merge y revisa la demo'), null);
  for (const prompt of ['sí', 'se ve bien, sigue', 'no lo fusiones todavía', 'do not merge yet', null]) {
    const hit = said(prompt);
    assert.ok(hit, String(prompt));
    assert.strictEqual(hit.rule, 'no-unasked-merge');
  }
  assert.match(said(null).reason, /no prompt typed by a person/);
  assert.strictEqual(gate.evaluate('node "/x/scripts/pr.js" watch --repo /tmp/p', '/tmp', () => 'sí'), null);
  assert.strictEqual(gate.evaluate('node "/x/scripts/pr.js" open --remote demo --base main --title "merge the totals" --body b.md', '/tmp', () => 'sí'), null);
});

test('the script runs from the command line', () => {
  const t = setup();
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, '--repo', t.root].concat(args), { encoding: 'utf8' });
  assert.strictEqual(cli('--status').status, 1);
  const r = cli(...openArgs(t), '--dry-run');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /## For you[\s\S]*PR: DRY RUN/);
  assert.strictEqual(cli('nonsense').status, 1);
});

test('the page carries the open notes of every walk of the branch, and not the answered ones nor those of another branch', () => {
  const notes = require('../scripts/notes.js');
  const t = setup();
  const at = '2026-12-19T10:20:00.000Z';
  notes.keep(t.root, [{ class: 'design', text: 'the domain breaks' }, { class: 'design', text: 'already fixed' }], '/w1', at);
  notes.keep(t.root, [{ class: 'decision', text: 'which order?' }], '/w2', at);
  const list = JSON.parse(fs.readFileSync(notes.file(t.root), 'utf8'));
  list.push(Object.assign({}, list[0], { id: 'N4', branch: 'other', text: 'from another change' }));
  writeJson(notes.file(t.root), list);
  notes.notes(notes.parseArgs(['answer', 'N2', '--fixed', 'HEAD', '--repo', t.root]));
  stamps(t, { verdict: 'notes', tree: checks.headTree(t.root), at, evidence: '/w2', met: ['C1', 'C2', 'C3'], notMet: [], na: [], findings: [{ class: 'design', text: 'already fixed', note: 'N2' }, { class: 'decision', text: 'which order?', note: 'N3' }] });
  const g = fakeGh(t);
  const r = go(t, g, ...openArgs(t));
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(g.s.body, /Seen on the walk, N3 \(decision\): which order\?/);
  assert.match(g.s.body, /Seen on an earlier walk, N1 \(design\): the domain breaks/);
  assert.doesNotMatch(g.s.body, /already fixed|from another change/);
  assert.strictEqual(g.s.body.match(/N3/g).length, 1);
});

// The `gh` above, with one more pull request: #5, of the branch `below` this change builds on.
function stackedGh(t, below) {
  const fake = fakeGh(t);
  const inner = fake.gh;
  fake.gh = (args) => {
    if (args[0] === 'pr' && args[1] === 'view' && (args[2] === 'below' || args[2] === '5')) return below.pr ? { status: 0, out: JSON.stringify(below.pr), err: '' } : { status: 1, out: '', err: 'no pull requests found' };
    if (args[0] === 'pr' && args[1] === 'edit' && args.includes('--base') && !args.includes('--body-file')) { fake.calls.push(args.join(' ')); fake.s.pr.baseRefName = args[args.indexOf('--base') + 1]; return { status: 0, out: '', err: '' }; }
    const r = inner(args);
    if (args[0] === 'pr' && args[1] === 'create') fake.s.pr.baseRefName = args[args.indexOf('--base') + 1];
    return r;
  };
  return fake;
}

test('a change on top of a pull request that has not landed is opened against its branch, and merges into the base only after it', () => {
  const t = setup();
  require('../scripts/lib/copies.js').write(t.root, { branch: 'feat', from: 'below', on: 'below' });
  const below = { pr: null };
  const fake = stackedGh(t, below);
  const run = (...args) => delivers.deliver(delivers.parseArgs(['--repo', t.root].concat(args)), fake.gh);
  assert.match(run(...openArgs(t)).lines.join('\n'), /it builds on "below", which has no pull request on acme\/shop/);
  below.pr = { number: 5, state: 'OPEN', url: 'https://github.com/acme/shop/pull/5', headRefOid: 'a'.repeat(40) };
  const opened = run(...openArgs(t));
  assert.strictEqual(opened.code, 0, opened.lines.join('\n'));
  assert.match(opened.lines.join('\n'), /"feat" into "below" of acme\/shop[\s\S]*Stacked: it is opened against the branch of https:\/\/github\.com\/acme\/shop\/pull\/5/);
  assert.strictEqual(fake.s.pr.baseRefName, 'below');
  assert.match(fake.s.body, /- It builds on https:\/\/github\.com\/acme\/shop\/pull\/5, which has not landed/);
  // With the commit that one was at: the checks of this pull request ran on top of it.
  assert.deepStrictEqual(delivers.read(t.root).on, { branch: 'below', number: 5, url: 'https://github.com/acme/shop/pull/5', sha: 'a'.repeat(40) });

  // Its checks are read once, with no waiting, alone or with those of every copy.
  assert.match(last(run('watch', '--once')), /PR: READY/);
  assert.match(run('checks').lines.join('\n'), /^PR: READY - "feat" in .*It is on top of https:\/\/github\.com\/acme\/shop\/pull\/5\.$/);
  assert.strictEqual(fake.calls.some((c) => c.includes('--watch')), false);

  assert.match(last(run('merge')), /NOT MERGED.*builds on https:\/\/github\.com\/acme\/shop\/pull\/5, which is OPEN and not merged.*That one lands first/);
  assert.strictEqual(fake.calls.some((c) => c.startsWith('pr merge')), false);
  below.pr.state = 'MERGED';
  const merged = run('merge');
  assert.strictEqual(merged.code, 0, merged.lines.join('\n'));
  assert.ok(fake.calls.includes('pr edit 7 -R acme/shop --base main'), 'it moves to the base before it merges');
  assert.ok(fake.calls.indexOf('pr edit 7 -R acme/shop --base main') < fake.calls.findIndex((c) => c.startsWith('pr merge')));
  assert.strictEqual(delivers.read(t.root).on, null);
});

test('a pull request somebody moved to another branch is not merged there', () => {
  const t = setup();
  const fake = stackedGh(t, { pr: null });
  const run = (...args) => delivers.deliver(delivers.parseArgs(['--repo', t.root].concat(args)), fake.gh);
  assert.strictEqual(run(...openArgs(t)).code, 0);
  fake.s.pr.baseRefName = 'other';
  assert.match(last(run('merge')), /NOT MERGED.*opened against "other" and this change was delivered into "main"/);
});

// The owner, 2026-12-23: "what happens when the watch of a pull request ends and the session is in
// the middle of another change?"
test('the checks of one change say which change they are of, and that the one under way is not left for them', () => {
  const t = setup();
  const fake = fakeGh(t);
  assert.strictEqual(go(t, fake, ...openArgs(t)).code, 0);
  assert.doesNotMatch(go(t, fake, 'watch').lines.join('\n'), /Apart:/, 'one change alone needs no such line');
  const dir = path.join(tmp('bstack-deliver-copy-'), 'labels');
  sh(t.root, ['worktree', 'add', '-q', dir, '-b', 'labels', 'main']);
  assert.doesNotMatch(go(t, fake, 'watch').lines.join('\n'), /Apart:/, 'nor does a copy nobody builds in');
  writeJson(builds.file(dir), { branch: 'labels', state: 'open', specFile: t.spec, criteria: [], slices: {} });

  const ready = go(t, fake, 'watch');
  assert.strictEqual(ready.code, 0);
  assert.ok(ready.lines.some((l) => l.startsWith('PR: READY - "feat" in ' + t.root + ': ')), ready.lines.join('\n'));
  assert.ok(last(ready).startsWith('Apart: this is about "feat" and nothing else. Also under way: "labels" in ' + dir + '.'), last(ready));
  fake.s.checks = [{ name: 'full', bucket: 'fail', link: 'L' }];
  assert.match(last(go(t, fake, 'watch')), /^Apart: .*A red one is told and not taken up: the owner says whether it goes now/);

  // Asked from the other copy, `checks` says the same, once.
  const all = delivers.deliver(delivers.parseArgs(['--repo', dir, 'checks']), fake.gh).lines;
  assert.strictEqual(all.length, 2, all.join('\n'));
  assert.ok(all[0].startsWith('PR: RED - "feat" in ' + t.root + ': '));
  assert.ok(all[1].startsWith('Apart: under way now: "labels" in ' + dir + '.'));

  // A change that was delivered and only waits for its checks is not one under way.
  writeJson(delivers.file(dir), { state: 'open', branch: 'labels', sha: sh(dir, ['rev-parse', 'HEAD']), repo: 'acme/shop', number: 7, url: 'U' });
  assert.doesNotMatch(go(t, fake, 'watch').lines.join('\n'), /Apart:/);
});

test('`landed` names the pull request that waited for this one, and the copy to remove', () => {
  const t = setup();
  const fake = fakeGh(t);
  // The change is in a copy, and another one is stacked on its branch.
  sh(t.root, ['checkout', '-q', 'main']);
  const dir = path.join(tmp('bstack-deliver-copy-'), 'feat');
  sh(t.root, ['worktree', 'add', '-q', dir, 'feat']);
  const up = path.join(path.dirname(dir), 'labels');
  sh(t.root, ['worktree', 'add', '-q', up, '-b', 'labels', 'feat']);
  const sha = sh(dir, ['rev-parse', 'HEAD']);
  sh(dir, ['push', '-q', 'fork', 'feat:main']);
  writeJson(delivers.file(dir), { state: 'merged', branch: 'feat', remote: 'fork', base: 'main', repo: 'acme/shop', number: 7, url: 'https://github.com/acme/shop/pull/7', sha });
  writeJson(delivers.file(up), { state: 'open', branch: 'labels', remote: 'fork', base: 'main', repo: 'acme/shop', number: 8, url: 'https://github.com/acme/shop/pull/8', sha, on: { branch: 'feat', number: 7, url: 'https://github.com/acme/shop/pull/7' } });
  fake.s.pr = { number: 7, state: 'MERGED', url: 'https://github.com/acme/shop/pull/7', headRefOid: sha, mergeCommit: { oid: sha } };
  const r = delivers.deliver(delivers.parseArgs(['--repo', dir, 'landed']), fake.gh);
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.startsWith('Stacked: https://github.com/acme/shop/pull/8 ("labels", in ' + up + ') was opened against this branch and waited for it: tell the owner it can merge now. Its `merge` moves it to "main" when they ask.')), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.startsWith('Copy: ') && l.includes('`worktree.js remove --repo ' + dir + '`, run from another folder,') && l.endsWith('When it says the copy stays, tell the owner why, and never force it.')), r.lines.join('\n'));
});

// Audit of 2026-12-23: nothing kept the commit the pull request below was at when the one on top
// was delivered. If that one received commits afterwards, `merge` moved the one on top to the
// base and merged it on checks that never saw that code.
test('a change on top of one that received commits after it was delivered does not merge until it holds them', () => {
  const t = setup();
  require('../scripts/lib/copies.js').write(t.root, { branch: 'feat', from: 'below', on: 'below' });
  const was = 'a'.repeat(40);
  const below = { pr: { number: 5, state: 'OPEN', url: 'https://github.com/acme/shop/pull/5', headRefOid: was } };
  const fake = stackedGh(t, below);
  const run = (...args) => delivers.deliver(delivers.parseArgs(['--repo', t.root].concat(args)), fake.gh);
  assert.strictEqual(run(...openArgs(t)).code, 0);
  assert.strictEqual(delivers.read(t.root).on.sha, was);

  // The one below got a fix after its review, and landed with it.
  Object.assign(below.pr, { state: 'MERGED', headRefOid: 'b'.repeat(40) });
  const refused = run('merge');
  assert.strictEqual(refused.code, 1);
  assert.match(last(refused), /NOT MERGED - it builds on https:\/\/github\.com\/acme\/shop\/pull\/5, which was at aaaaaaaa when this change was delivered and landed at bbbbbbbb: it received commits afterwards\. The checks, the review and the walk of this change never saw that code together with it\. .*merge "fork\/main" into the branch, then the check and a new walk, and deliver it again/);
  // Nothing was moved and nothing was merged.
  assert.strictEqual(fake.calls.some((c) => c.startsWith('pr merge') || c.includes('--base main')), false);
  assert.strictEqual(fake.s.pr.baseRefName, 'below');
  assert.deepStrictEqual([delivers.read(t.root).state, delivers.read(t.root).on.sha], ['open', was]);

  // A record of before this was kept, with no commit in it, is held to the same: what cannot be read is not merged.
  const d = delivers.read(t.root);
  writeJson(delivers.file(t.root), Object.assign({}, d, { on: { branch: 'below', number: 5, url: d.on.url } }));
  assert.match(last(run('merge')), /NOT MERGED - it builds on .*pull\/5, which landed with commits this branch does not hold\. The checks/);

  // A branch that already holds what landed below was checked with it, whatever was written down.
  below.pr.headRefOid = sh(t.root, ['rev-parse', 'main']);
  const merged = run('merge');
  assert.strictEqual(merged.code, 0, merged.lines.join('\n'));
  assert.ok(fake.calls.includes('pr edit 7 -R acme/shop --base main'));
});

test('the one below says so when it moves or lands with commits the one on top was not delivered on', () => {
  // The change is delivered from `t.root`, and another one is stacked on its branch, in a copy.
  const t = setup();
  const fake = fakeGh(t);
  const up = path.join(tmp('bstack-deliver-copy-'), 'labels');
  sh(t.root, ['worktree', 'add', '-q', up, '-b', 'labels', 'feat']);
  const sha = sh(t.root, ['rev-parse', 'HEAD']);
  const on = { branch: 'feat', number: 7, url: 'https://github.com/acme/shop/pull/7', sha: 'c'.repeat(40) };
  const top = (o) => writeJson(delivers.file(up), { state: 'open', branch: 'labels', remote: 'fork', base: 'main', repo: 'acme/shop', number: 8, url: 'https://github.com/acme/shop/pull/8', sha, on: o });
  top(on);
  const moved = /^Stacked: https:\/\/github\.com\/acme\/shop\/pull\/8 \("labels", in .*labels\) was delivered on this branch as it was at cccccccc, and it has commits since\. Its checks never saw them\./;

  // Delivered with commits the one on top never saw: that one is told now, not at its merge.
  const opened = go(t, fake, ...openArgs(t));
  assert.strictEqual(opened.code, 0, opened.lines.join('\n'));
  assert.ok(opened.lines.some((l) => moved.test(l) && /merge "feat" into its branch, then the check and a new walk, and it is delivered again/.test(l)), opened.lines.join('\n'));

  // And when it lands so.
  assert.strictEqual(go(t, fake, 'merge').code, 0);
  const r = go(t, fake, 'landed');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => moved.test(l) && /Its `merge` is refused until it holds them: merge "fork\/main" into its branch/.test(l)), r.lines.join('\n'));
  assert.strictEqual(r.lines.some((l) => /was opened against this branch and waited for it/.test(l)), false);

  // Delivered on the commit that landed, it is told what it always was.
  top(Object.assign({}, on, { sha }));
  assert.ok(go(t, fake, 'landed').lines.some((l) => /pull\/8 .*was opened against this branch and waited for it/.test(l)));
});

test('a change delivered on the check of the change says so on its page and when it lands, and its check must have read from the base it merges into', () => {
  const t = setup();
  const fake = fakeGh(t);
  const tree = checks.headTree(t.root);
  const from = sh(t.root, ['merge-base', 'main', 'HEAD']);
  const stamp = { script: checks.CHANGE, change: true, tree, base: 'fork/main', mergeBase: from, ran: ['pnpm check', 'pnpm e2e export'], notRun: ['pnpm integration'], at: '2026-12-24T10:00:00.000Z' };

  // Read from a later point than the one the change departs from: files of the change were left out.
  checks.writeStamp(t.root, Object.assign({}, stamp, { base: 'HEAD', mergeBase: sh(t.root, ['rev-parse', 'HEAD']) }));
  const off = go(t, fake, ...openArgs(t));
  assert.strictEqual(off.code, 1);
  assert.match(off.lines.join('\n'), /the check of this change read what it touches from "HEAD" .*run `check\.js --base fork\/main`/);

  checks.writeStamp(t.root, stamp);
  const opened = go(t, fake, ...openArgs(t));
  assert.strictEqual(opened.code, 0, opened.lines.join('\n'));
  assert.match(fake.s.body, /- Check: green check of the change recorded 2026-12-24T10:00 \(2 commands; the full check did not run\)\./);

  fake.s.checks = [{ name: 'check', bucket: 'pass' }];
  assert.strictEqual(go(t, fake, 'merge', '--method', 'squash').code, 0);
  const done = go(t, fake, 'landed');
  assert.strictEqual(done.code, 0, done.lines.join('\n'));
  assert.match(done.lines.join('\n'), /\nFull check: this change was delivered on the check of the change alone, so the full check has not run with it in "fork\/main"\. That is written down as owed, .*`pr\.js full-check` reads the runs this merge started on [0-9a-f]{8}.*`check\.js --full` on "main" pays it/);
});

// What `gh run list --commit` answers, by commit.
function runsGh(t, fake, runs) {
  return { gh: (args) => (args[0] === 'run' && args[1] === 'list' && args.includes('--commit')
    ? { status: 0, out: JSON.stringify(runs[args[args.indexOf('--commit') + 1]] || []), err: '' }
    : fake.gh(args)) };
}

test('a change that lands owing the full check is written down, and paid only by a green run that holds it', () => {
  const t = setup();
  const fake = fakeGh(t);
  const tree = checks.headTree(t.root);
  checks.writeStamp(t.root, { script: checks.CHANGE, change: true, tree, base: 'fork/main', mergeBase: sh(t.root, ['merge-base', 'main', 'HEAD']), ran: ['pnpm check'], notRun: [], at: '2026-12-24T10:00:00.000Z' });
  assert.strictEqual(go(t, fake, ...openArgs(t)).code, 0);
  assert.strictEqual(go(t, fake, 'full-check').lines[0], 'Full check: NOTHING OWED - no change that landed from this repository waits for the full check.');
  assert.strictEqual(go(t, fake, 'merge', '--method', 'squash').code, 0);
  assert.strictEqual(go(t, fake, 'landed').code, 0);
  const [debt] = owed.read(t.root);
  assert.strictEqual(debt.on, 'change');
  assert.strictEqual(debt.branch, 'feat');
  const runs = {};
  const read = () => delivers.deliver(delivers.parseArgs(['--repo', t.root, 'full-check']), runsGh(t, fake, runs).gh);

  // The run the merge started has not ended, which is how `landed` always finds it.
  runs[debt.commit] = [{ workflowName: 'e2e', status: 'in_progress', conclusion: null }, { workflowName: 'ci', status: 'completed', conclusion: 'success' }];
  assert.match(read().lines[0], /^Full check: WAITING - "feat" \([0-9a-f]{8}, on the check of the change\), landed \d{4}-\d\d-\d\d: the runs of [0-9a-f]{8} have not ended \(e2e\)/);
  assert.strictEqual(owed.read(t.root).length, 1);
  // A run that was skipped did not run: nothing was started for it.
  runs[debt.commit] = [{ workflowName: 'e2e', status: 'completed', conclusion: 'skipped' }];
  assert.match(read().lines[0], /^Full check: OWED - .*no run was started for it in acme\/shop \(skipped or cancelled: e2e\)\. `check\.js --full` on "main" pays it/);
  runs[debt.commit] = [{ workflowName: 'e2e', status: 'completed', conclusion: 'failure', url: 'U' }, { workflowName: 'ci', status: 'completed', conclusion: 'success' }];
  const red = read();
  assert.strictEqual(red.code, 1);
  assert.match(red.lines[0], /^Full check: RED - .*failed: e2e \(U\)\. Tell the owner now/);
  assert.strictEqual(owed.read(t.root).length, 1);
  runs[debt.commit] = [{ workflowName: 'e2e', status: 'completed', conclusion: 'success' }, { workflowName: 'ci', status: 'completed', conclusion: 'success' }];
  const paid = read();
  assert.strictEqual(paid.code, 0, paid.lines.join('\n'));
  assert.match(paid.lines[0], /^Full check: PAID - .*the runs of [0-9a-f]{8} are green \(e2e, ci\)/);
  assert.deepStrictEqual(owed.read(t.root), []);
});

test('a fix delivered on the quick check owes the full check too, and a green full check on code that holds it pays', () => {
  const t = setup();
  const head = sh(t.root, ['rev-parse', 'HEAD']);
  assert.deepStrictEqual(checks.stampCovers(t.root, checks.headTree(t.root), true).quick, undefined);
  checks.writeStamp(t.root, { script: checks.QUICK, tree: checks.headTree(t.root), at: '2026-12-24T10:00:00.000Z' });
  assert.strictEqual(checks.stampCovers(t.root, checks.headTree(t.root), true).quick, true);
  assert.strictEqual(checks.stampCovers(t.root, checks.headTree(t.root)).ok, false);

  owed.add(t.root, { commit: head, base: 'main', remote: 'fork', repo: 'acme/shop', url: 'U', branch: 'fix-total', on: 'quick', at: '2026-12-24T11:00:00.000Z' });
  const full = checks.check({ repo: t.root }, () => ({ status: 0, output: '' }));
  assert.strictEqual(full.code, 0, full.lines.join('\n'));
  assert.match(full.lines[full.lines.length - 2], /^Full check: paid for 1 change that landed without it, since this code holds it: "fix-total" \([0-9a-f]{8}, a fix, on the quick check\)\.$/);
  assert.match(full.lines[full.lines.length - 1], /^Verdict: PASS/);
  assert.deepStrictEqual(owed.read(t.root), []);
});

// A project that says its changes land by a local merge: the same branch and records as
// `setup`, with the file of the project committed before anything is built. Its `gh` fails the
// test when it is called: nothing of this route reaches GitHub.
function setupLocal() {
  const t = setup(false);
  // The files a test reads back are the bytes it wrote, whatever git of the machine does with line ends.
  sh(t.root, ['config', 'core.autocrlf', 'false']);
  fs.mkdirSync(path.join(t.root, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(t.root, '.claude', 'bstack.json'), JSON.stringify({ land: 'local-merge' }));
  sh(t.root, ['add', '-A']);
  sh(t.root, ['commit', '-q', '-m', 'chore: land by a local merge']);
  green(t);
  return t;
}
const noGh = { gh: (args) => { throw new Error('gh was called: ' + args.join(' ')); } };
const localArgs = (t) => ['open', '--base', 'main', '--title', 'feat: export the sales of a day', '--body', t.own];

// The case it was written for: a machine left on a bstack that does not know `land` reads the
// file without it, and pushes a change the project lands by a local merge.
test('nothing is delivered or merged from a bstack older than the one the project asks for', () => {
  const t = setupLocal();
  const on = (version, ...args) => delivers.deliver(Object.assign(delivers.parseArgs(['--repo', t.root].concat(args)), { version }), noGh.gh);
  fs.writeFileSync(path.join(t.root, '.claude', 'bstack.json'), JSON.stringify({ minimumVersion: '0.35.0', land: 'local-merge' }));
  let r = on('0.34.0', ...localArgs(t));
  assert.strictEqual(r.code, 1);
  assert.match(last(r), /^PR: NOT DELIVERED - .*bstack\.json asks for bstack 0\.35\.0 or newer and this machine has 0\.34\.0.*claude plugin update.*tell the owner\.$/);
  assert.match(last(on('0.34.0', 'merge', '--asked', 'merge it')), /^PR: NOT MERGED - .*asks for bstack 0\.35\.0 or newer/);
  assert.strictEqual(delivers.read(t.root), null);
  // What reads and writes nothing outside is answered as before.
  assert.match(last(on('0.34.0', '--status')), /^PR: NONE - nothing was delivered/);
  assert.doesNotMatch(last(on('0.34.0', 'watch')), /asks for bstack/);
  // On the bstack the project asks for, the refusal is another one or none.
  assert.doesNotMatch(last(on('0.35.0', ...localArgs(t), '--dry-run')), /asks for bstack/);
});

// Two copies took the same next id; the merge was settled by hand with both entries under it, or
// its marks were left in the file. `check` says more things of a record, and those are older.
test('nothing is delivered or merged while the record of the client has one id on two entries', () => {
  const t = setupLocal();
  const on = (...args) => delivers.deliver(delivers.parseArgs(['--repo', t.root].concat(args)), noGh.gh);
  const record = (text) => { fs.mkdirSync(path.join(t.root, 'docs', 'client'), { recursive: true }); fs.writeFileSync(path.join(t.root, 'docs', 'client', 'questions.md'), text); };
  const entry = (id, q) => '## ' + id + '\nState: open\nQuestion: ' + q + '\nMeanwhile: x\n';
  record('# What is still not known\n\n' + entry('Q-001', 'a?') + '\n' + entry('Q-002', 'b?') + '\n' + entry('Q-002', 'c?'));
  let r = on(...localArgs(t));
  assert.strictEqual(r.code, 1);
  assert.match(last(r), /^PR: NOT DELIVERED - the record of the client in .* has one id on two entries.*Q-002: defined twice.*client\.js renumber --base.*tell the owner\.$/);
  assert.match(last(on('merge', '--asked', 'merge it')), /^PR: NOT MERGED - the record of the client/);
  assert.strictEqual(delivers.read(t.root), null);
  record('# What is still not known\n\n' + entry('Q-001', 'a?') + '\n## Q-002\nState: open\n<<<<<<< HEAD\nQuestion: b?\n=======\nQuestion: c?\n>>>>>>> change\nMeanwhile: x\n');
  assert.match(last(on(...localArgs(t))), /^PR: NOT DELIVERED - .*a merge left its marks in it/);
  assert.doesNotMatch(last(on('watch')), /record of the client/);
  // What else `check` says of a record does not hold a delivery: a state that is not one, here.
  record('# What is still not known\n\n' + entry('Q-001', 'a?') + '\n## Q-002\nState: abierta\nQuestion: b?\n');
  assert.doesNotMatch(last(on(...localArgs(t), '--dry-run')), /record of the client/);
});

test('a project that lands by a local merge delivers with nothing pushed and no pull request', () => {
  const t = setupLocal();
  assert.match(last(go(t, noGh, ...openArgs(t))), /NOT DELIVERED.*lands its changes by a local merge.*--remote has no meaning/);
  assert.match(last(go(t, noGh, 'open', '--base', 'nowhere', '--title', 'x', '--body', t.own)), /NOT DELIVERED.*"nowhere" is not a branch/);
  const dry = go(t, noGh, ...localArgs(t), '--dry-run');
  assert.match(last(dry), /DRY RUN.*no push and no pull request/);
  assert.strictEqual(delivers.read(t.root), null);

  const r = go(t, noGh, ...localArgs(t));
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[0], /PR: READY - the local merge of "feat" into "main".*Nothing was pushed/);
  assert.match(last(r), /The merge is theirs to ask for; there is nothing to watch/);
  const d = delivers.read(t.root);
  assert.strictEqual(d.local, true);
  assert.strictEqual(d.checked, 'full');
  assert.match(fs.readFileSync(path.join(path.dirname(delivers.file(t.root)), 'pr-body.md'), 'utf8'), /## For you[\s\S]*B1[\s\S]*## Door/);
  assert.strictEqual(spawnSync(GIT, ['rev-parse', '--verify', '--quiet', 'refs/heads/feat'], { cwd: t.bare }).status, 1, 'the branch was pushed');
  assert.match(last(go(t, noGh, 'watch')), /PR: READY.*no checks to wait for/);
  assert.match(last(go(t, noGh, 'landed')), /NOT LANDED.*was not merged/);

  // No copy has "main" checked out: the merge commit is written with no working tree.
  const before = sh(t.root, ['rev-parse', 'main']);
  assert.match(last(go(t, noGh, 'merge', '--method', 'rebase')), /NOT MERGED.*merge or squash/);
  const m = go(t, noGh, 'merge');
  assert.strictEqual(m.code, 0, m.lines.join('\n'));
  assert.match(last(m), /PR: MERGED.*on this machine\. Nothing was pushed.*the push is the owner's/);
  assert.strictEqual(sh(t.root, ['log', '-1', '--format=%s|%P', 'main']), 'feat: export the sales of a day|' + before + ' ' + sh(t.root, ['rev-parse', 'feat']));
  assert.strictEqual(sh(t.root, ['rev-parse', 'main^{tree}']), sh(t.root, ['rev-parse', 'feat^{tree}']));
  assert.strictEqual(sh(t.root, ['rev-parse', '--abbrev-ref', 'HEAD']), 'feat');
  assert.match(last(go(t, noGh, 'merge')), /already merged/);

  // What the change found that the recipes lack goes to them when it lands, and not before.
  fs.mkdirSync(path.join(t.root, 'docs', 'learned'), { recursive: true });
  fs.writeFileSync(path.join(t.root, 'docs', 'learned', 'feat.md'), '## build-shop\n\n- the export is read with `node:fs`\n');
  const l = go(t, noGh, 'landed', '--mirror', 'fork');
  assert.strictEqual(l.code, 0, l.lines.join('\n'));
  assert.match(l.lines.join('\n'), /\nLearned: .*docs.learned.feat\.md - what "feat" found that the recipes lack or have wrong\. The change landed\. Pass it to the recipes in .*each line that serves any change.*where that recipe speaks of the matter and not at its end\..*Tell the owner, in one line each, what stayed out, delete the file, and commit the recipes and the deletion together\.\n/);
  assert.match(l.lines[0], /PR: LANDED - local merge [0-9a-f]{8} of "feat" is in "main"/);
  assert.match(l.lines.join('\n'), /Mirror: "fork\/main" is 3 commit\(s\) behind/);
  assert.match(last(l), /Nothing was pushed/);
  assert.match(fs.readFileSync(t.spec, 'utf8'), /^Landed: \d{4}-\d\d-\d\d · local merge [0-9a-f]{8} of "feat"$/m);
  // The full check ran on this very code, and the base had not moved: nothing is owed.
  assert.deepStrictEqual(owed.read(t.root), []);
  assert.strictEqual(sh(t.bare, ['rev-parse', 'main']), before);
});

test('a local merge runs in the copy that has the base checked out, and never over what is not committed there', () => {
  const t = setupLocal();
  const main = path.join(tmp('bstack-deliver-main-'), 'shop');
  sh(t.root, ['worktree', 'add', '-q', main, 'main']);
  assert.strictEqual(go(t, noGh, ...localArgs(t)).code, 0);
  fs.writeFileSync(path.join(main, 'app.js'), 'half written\n');
  const refusedMerge = go(t, noGh, 'merge');
  assert.match(last(refusedMerge), /NOT MERGED.*has "main" checked out with changes that are not committed/);
  assert.strictEqual(fs.readFileSync(path.join(main, 'app.js'), 'utf8'), 'half written\n');
  sh(main, ['checkout', '-q', '--', 'app.js']);

  const m = go(t, noGh, 'merge', '--method', 'squash');
  assert.strictEqual(m.code, 0, m.lines.join('\n'));
  assert.strictEqual(fs.readFileSync(path.join(main, 'app.js'), 'utf8'), 'process.exit(0);\n');
  assert.strictEqual(sh(main, ['status', '--porcelain']), '');
  assert.strictEqual(sh(main, ['log', '-1', '--format=%s', 'main']), 'feat: export the sales of a day');
  assert.strictEqual(sh(main, ['rev-list', '--count', '--merges', 'main']), '0');
  assert.strictEqual(go(t, noGh, 'landed').code, 0);
});

test('a change that lands by a local merge on less than the full check, or on a base that moved, owes it', () => {
  const t = setupLocal();
  // The base moves, on a file the change does not touch, after the change was delivered.
  const main = path.join(tmp('bstack-deliver-main-'), 'shop');
  sh(t.root, ['worktree', 'add', '-q', main, 'main']);
  fs.writeFileSync(path.join(main, 'other.js'), '1;\n');
  sh(main, ['add', '-A']);
  sh(main, ['commit', '-q', '-m', 'feat: another change']);
  const r = go(t, noGh, ...localArgs(t));
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /Note: "main" is 1 commit\(s\) ahead.*no check ran on the merged code/);
  assert.strictEqual(go(t, noGh, 'merge').code, 0);
  assert.ok(fs.existsSync(path.join(main, 'other.js')) && fs.readFileSync(path.join(main, 'app.js'), 'utf8') === 'process.exit(0);\n');
  const l = go(t, noGh, 'landed');
  assert.match(l.lines.join('\n'), /Full check: this change passed the full check on its branch, and "main" had commits it never ran with.*no run of GitHub will.*`check\.js --full` on "main" pays it.*before anything is published/);
  const debts = owed.read(t.root);
  assert.strictEqual(debts.length, 1);
  assert.strictEqual(debts[0].on, 'moved');
  assert.strictEqual(debts[0].repo, null);
  const f = go(t, noGh, 'full-check');
  assert.strictEqual(f.code, 1);
  assert.match(last(f), /Full check: OWED - "feat".*before its base moved.*landed by a local merge.*`check\.js --full` on "main" pays it/);
  assert.strictEqual(owed.read(t.root).length, 1);
  assert.strictEqual(owed.paidBy(main, 'HEAD').length, 1);
});

// A change closes on the quick check and its own tests, so the whole product runs once for it,
// at its delivery: where the checks of a pull request were. The owner, 2026-12-30.
const changeStamp = (t) => checks.writeStamp(t.root, { script: checks.CHANGE, change: true, tree: checks.headTree(t.root), base: 'main', mergeBase: sh(t.root, ['merge-base', 'main', 'HEAD']), ran: ['pnpm check', 'pnpm e2e e2e/sales.spec.ts'], notRun: [], at: '2026-12-30T10:00:00.000Z' });

test('a change delivered by a local merge on its own tests is merged once the full check is green on that code', () => {
  const t = setupLocal();
  changeStamp(t);
  const r = go(t, noGh, ...localArgs(t));
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[1], /^Full check: not green on this code yet: what is recorded for this code is the check of the change, and the full check did not run\. Every change gets one run of the whole product, at its delivery: start `check\.js --full --repo .*` in the background now, unless this session already started one that has not ended, and go on\. One at a time on the machine: when another copy is running its own, wait for that one to end\. `merge` is refused until it is green on this code\. When it ends green, say so to the owner in one line: the merge is theirs to ask for\. Red for something the change caused \(a test of its own, or one of another part it left wrong\): it goes back to `build-from-spec` as a slice, and it is delivered again\. Red for something it does not touch \(.*\): run it once more; a second failure is told to the owner, with the name of what failed, and only if they ask for the merge all the same does `merge --owing-the-full-check "<their words>"` land it\.$/);
  assert.strictEqual(delivers.read(t.root).checked, 'change');
  assert.match(fs.readFileSync(path.join(path.dirname(delivers.file(t.root)), 'pr-body.md'), 'utf8'), /\n- Check: green check of the change recorded .*\n- Full check: it had not run on this code when this page was written\. It runs once for each change, at its delivery, and the merge waits for it\.\n/);

  const before = sh(t.root, ['rev-parse', 'main']);
  const refusedMerge = go(t, noGh, 'merge');
  assert.strictEqual(refusedMerge.code, 1);
  assert.match(last(refusedMerge), /^PR: NOT MERGED - the full check is not green on the code of "feat": what is recorded for this code is the check of the change.*`check\.js --full --repo .*`, in the background, and `merge` again once it is green\..*`merge --owing-the-full-check "<their words>"`/);
  assert.strictEqual(sh(t.root, ['rev-parse', 'main']), before);

  // The run the delivery asked for ended green on that code.
  const full = checks.check({ repo: t.root, full: true }, () => ({ status: 0, output: '' }));
  assert.strictEqual(full.code, 0, full.lines.join('\n'));
  const m = go(t, noGh, 'merge');
  assert.strictEqual(m.code, 0, m.lines.join('\n'));
  assert.strictEqual(delivers.read(t.root).checked, 'full');
  assert.strictEqual(go(t, noGh, 'landed').code, 0);
  assert.deepStrictEqual(owed.read(t.root), []);
});

test('a change the full check is green for says so when it is delivered, and its page says nothing more', () => {
  const t = setupLocal();
  const r = go(t, noGh, ...localArgs(t));
  assert.match(r.lines[1], /^Full check: green on this code \(green check:full recorded .*\)\. `merge` asks for nothing more\.$/);
  assert.doesNotMatch(fs.readFileSync(path.join(path.dirname(delivers.file(t.root)), 'pr-body.md'), 'utf8'), /Full check:/);
});

test('the owner may ask for a local merge that owes the full check, with their words, and it is written down', () => {
  const t = setupLocal();
  changeStamp(t);
  assert.strictEqual(go(t, noGh, ...localArgs(t)).code, 0);
  assert.match(last(go(t, noGh, 'merge', '--owing-the-full-check')), /^PR: NOT MERGED - `--owing-the-full-check` needs what the owner said, in their words/);
  assert.match(last(go(t, noGh, 'merge', '--owing-the-full-check', '--method', 'squash')), /needs what the owner said/);
  assert.strictEqual(delivers.read(t.root).state, 'open');
  const m = go(t, noGh, 'merge', '--owing-the-full-check', 'fusiona, la prueba que falla no es de este cambio');
  assert.strictEqual(m.code, 0, m.lines.join('\n'));
  const l = go(t, noGh, 'landed');
  assert.match(l.lines.join('\n'), /\nFull check: this change was delivered on the check of the change alone, and the owner asked for the merge before the full check was green \("fusiona, la prueba que falla no es de este cambio"\), so the full check has not run on "main" as it is now.*That is written down as owed/);
  const [debt] = owed.read(t.root);
  assert.strictEqual(debt.on, 'change');
  assert.strictEqual(debt.asked, 'fusiona, la prueba que falla no es de este cambio');
});

test('a local merge is refused when the base no longer merges, and when the branch moved after it was delivered', () => {
  const t = setupLocal();
  assert.strictEqual(go(t, noGh, ...localArgs(t)).code, 0);
  const main = path.join(tmp('bstack-deliver-main-'), 'shop');
  sh(t.root, ['worktree', 'add', '-q', main, 'main']);
  fs.writeFileSync(path.join(main, 'app.js'), 'process.exit(2);\n');
  sh(main, ['commit', '-q', '-am', 'fix: the same line']);
  const tip = sh(main, ['rev-parse', 'HEAD']);
  assert.match(last(go(t, noGh, 'merge')), /NOT MERGED.*no longer merges with it without conflicts/);
  assert.strictEqual(sh(main, ['rev-parse', 'HEAD']), tip);
  assert.strictEqual(sh(main, ['status', '--porcelain']), '');
  const again = go(t, noGh, ...localArgs(t));
  assert.match(again.lines.join('\n'), /"main" moved 1 commit\(s\) ahead and no longer merges without conflicts/);

  const u = setupLocal();
  assert.strictEqual(go(u, noGh, ...localArgs(u)).code, 0);
  sh(u.root, ['commit', '-q', '--allow-empty', '-m', 'feat: one more']);
  assert.match(last(go(u, noGh, 'merge')), /NOT MERGED.*Nobody verified the code that would be merged/);
  assert.match(last(go(u, noGh, 'watch')), /NOT WATCHED.*commits since it was delivered/);
});

// DNexus, 2026-12-30: from the window of a copy, the delivery would have pushed the branch and
// opened a pull request in a project that lands by a local merge. The owner: delivered from the
// copy, merged from the folder that sees every change.
test('a change is delivered from inside its copy as its project says, and merged only from the project', () => {
  const t = setup(false);
  const home = tmp('bstack-deliver-home-');
  sh(home, ['init', '-q', '-b', 'main']);
  writeJson(path.join(home, '.claude', 'bstack.json'), { product: t.root, land: 'local-merge' });
  sh(t.root, ['checkout', '-q', 'main']);
  sh(t.root, ['branch', '-D', 'feat']);
  const copy = path.join(tmp('bstack-deliver-copy-'), 'feat');
  sh(t.root, ['worktree', 'add', '-q', copy, '-b', 'feat']);
  assert.strictEqual(config.link(t.root, home), true);
  const c = Object.assign({}, t, { root: copy });
  green(c);
  const on = (cwd, ...args) => delivers.deliver(Object.assign(delivers.parseArgs(['--repo', copy].concat(args)), { cwd }), noGh.gh);
  const r = on(copy, ...localArgs(c));
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines[0], /^PR: READY - the local merge.*Nothing was pushed/);
  assert.ok(last(r).includes('It is merged from ' + home + ', not from this copy'), last(r));
  const tip = sh(t.root, ['rev-parse', 'main']);
  const no = on(copy, 'merge');
  assert.strictEqual(no.code, 1);
  assert.match(last(no), /^PR: NOT MERGED - this runs from inside a copy.*tell the owner to ask for it in /);
  assert.strictEqual(sh(t.root, ['rev-parse', 'main']), tip);
  assert.match(last(on(home, 'merge')), /^PR: MERGED/);
  assert.notStrictEqual(sh(t.root, ['rev-parse', 'main']), tip);

  // The project moved: how a change lands cannot be read, and nothing is pushed on a guess.
  fs.renameSync(home, home + '-moved');
  assert.match(last(on(copy, ...openArgs(c))), /^PR: NOT DELIVERED - this product says its project is .*Do not deliver another way/);
});

// A demo of the whole route, 2026-12-30: every criterion of the approved spec named a test, and
// `open` refused the change for a walk `proof.js start` would not open.
test('a change of which no criterion is seen in the application is delivered with no walk, and the page says so', () => {
  const t = setup(false);
  fs.writeFileSync(t.spec, TEXT.replace('| walk |', '| unit |'));
  assert.strictEqual(spawnSync(process.execPath, [SPEC, 'approve', '--spec', t.spec], { encoding: 'utf8' }).status, 0);
  assert.strictEqual(build(t.root, 'start', '--spec', t.spec).code, 0);
  build(t.root, 'red', '--criterion', 'C2', '--', 'node app.js');
  fs.writeFileSync(path.join(t.root, 'app.js'), 'process.exit(0);\n');
  build(t.root, 'green', '--criterion', 'C2');
  build(t.root, 'covered', '--criterion', 'C1', '--by', 'C2', '--', 'node app.js');
  build(t.root, 'covered', '--criterion', 'C3', '--by', 'C2', '--', 'node app.js');
  sh(t.root, ['commit', '-q', '-am', 'feat: export']);
  stamps(t);
  fs.rmSync(walks.stampFile(t.root));
  const closed = build(t.root, 'close');
  assert.strictEqual(closed.code, 0, closed.lines.join('\n'));
  assert.match(last(closed), /^Next: the delivery: the review of this branch is closed, and no criterion is seen in the application, so there is nothing to walk\.$/);
  const r = go(t, fakeGh(t), ...openArgs(t), '--dry-run');
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /- Proof: none\. No criterion of this change is seen in the application: the approved spec says a test proves every one\./);
  const started = walks.walk(walks.parseArgs(['start', '--criteria', t.spec, '--repo', t.root]));
  assert.match(started.lines.join('\n'), /BLOCKED - no criterion of .* is proven by a walk: every one names a test, so there is nothing to walk and this change needs no walk/);
});

// The lines of the script are in front of the session when what they speak of happens, with the
// skill open or closed: what to do with a line and what to tell the owner is in the line. The
// skill explained eight of them again, 59 of its 215 lines, each time it opened (docs/research
// 68, H1).
test('the open-pr skill does not say again what a line of the script says of itself', () => {
  const skill = fs.readFileSync(path.join(__dirname, '..', 'skills', 'open-pr', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  for (const name of ['Copy', 'Learned', 'Apart', 'Spec', 'Landed', 'Mirror', 'Note']) assert.ok(!skill.includes('`' + name + ':`'), name);
  assert.doesNotMatch(skill, /`landed` printed a|A `Full check:` line|`Full check: |full-check|\*\*Green\*\*|\*\*Red, /);
  assert.strictEqual(skill.split('`Full check:`').length - 1, 1, 'the skill names the line once, where it says who says it');
  assert.match(skill, /the `Full check:`\s+line of `open` says when it starts and what a green one and a red one ask for\./);
  assert.match(skill, /\nEvery line it prints says what it is about, what to do with it, and what to tell the owner and when:\ndo that\.\n/);
});
