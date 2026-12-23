'use strict';
require('./lib/no-user-file.js');
require('./lib/no-ports-file.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const config = require('../scripts/lib/config.js');
const ports = require('../scripts/lib/ports.js');
const checks = require('../scripts/check.js');
const builds = require('../scripts/build.js');
const walks = require('../scripts/proof.js');
const worktrees = require('../scripts/worktree.js');
const setups = require('../scripts/setup.js');
const delivers = require('../scripts/pr.js');

const SPEC = path.join(__dirname, '..', 'scripts', 'spec.js');
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
const tmp = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
const nobody = () => new Map();
const text = (r) => r.lines.join('\n');
const last = (r) => r.lines[r.lines.length - 1];
const held = () => JSON.parse(fs.readFileSync(process.env.BSTACK_PORTS_FILE, 'utf8')).copies;

// A web product named `name` whose file lists `listed` as its ports, with one commit.
function product(name, listed, files = {}) {
  const root = path.join(tmp('bstack-ports-'), name);
  fs.mkdirSync(root);
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  const all = Object.assign({ 'package.json': JSON.stringify({ name, packageManager: 'pnpm@10.0.0', scripts: { check: 'x', 'check:full': 'y' } }), 'app.js': 'process.exit(1);\n' }, files);
  if (listed !== null) all['.claude/bstack.json'] = JSON.stringify(Object.assign({ worktree: 'always' }, listed ? { ports: listed } : {}));
  for (const [rel, value] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), value);
  }
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  return root;
}
// A copy of `root` on a branch of its own, made by git alone.
function copy(root, branch) {
  const dir = path.join(path.dirname(root), path.basename(root) + '-worktrees', branch);
  sh(root, ['worktree', 'add', '-q', '-b', branch, dir, 'main']);
  return dir;
}
const of = (dir, o) => ports.of(dir, dir, Object.assign({ listening: nobody }, o));

// Each test starts on a machine where no folder holds a port.
test.beforeEach(() => fs.rmSync(process.env.BSTACK_PORTS_FILE, { force: true }));

test('a project lists its ports under the variable that changes each, and the ones no variable changes apart', () => {
  const root = product('shop', { E2E_PORT: 3100, lower: 1, E2E_API_PORT: '43100', TOO_HIGH: 70000, fixed: { DB_PORT: 54329, bad: 0 } });
  assert.deepStrictEqual(config.ports(root), { env: { E2E_PORT: 3100 }, fixed: { DB_PORT: 54329 } });
  assert.strictEqual(config.ports(product('plain', undefined)), null);
  assert.strictEqual(config.ports(product('empty', { fixed: {} })), null);
});

test('the main checkout keeps the ports of the project, and each copy gets its own, 10 apart', () => {
  const root = product('shop', { E2E_API_PORT: 43100, E2E_WEB_PORT: 45174 });
  const main = of(root);
  assert.deepStrictEqual([main.slot, main.env], [0, { E2E_API_PORT: 43100, E2E_WEB_PORT: 45174 }]);
  const a = copy(root, 'fix-a');
  const b = copy(root, 'fix-b');
  assert.deepStrictEqual([of(a).slot, of(a).env], [1, { E2E_API_PORT: 43110, E2E_WEB_PORT: 45184 }]);
  assert.deepStrictEqual([of(b).slot, of(b).env], [2, { E2E_API_PORT: 43120, E2E_WEB_PORT: 45194 }]);
  // Asked again, a folder holds what it was given.
  assert.strictEqual(of(a).fresh, undefined);
  assert.deepStrictEqual(of(a).env, { E2E_API_PORT: 43110, E2E_WEB_PORT: 45184 });
  assert.strictEqual(ports.line(of(b)), 'E2E_API_PORT=43120 E2E_WEB_PORT=45194');

  // In the main checkout nothing is set: the code already uses those numbers.
  assert.strictEqual(ports.before(root, root, { listening: nobody }).env, null);
  assert.deepStrictEqual(ports.before(root, root, { listening: nobody }).lines, []);
  const pre = ports.before(a, a, { listening: nobody });
  assert.deepStrictEqual(pre.env, { E2E_API_PORT: '43110', E2E_WEB_PORT: '45184' });
  assert.match(pre.lines[0], /^Ports: E2E_API_PORT=43110 E2E_WEB_PORT=45184, the ones of this copy/);
  assert.strictEqual(ports.environment(pre, { PATH: '/bin', E2E_API_PORT: '1' }).E2E_API_PORT, '43110');
});

test('a copy that is asked first writes down the main checkout too, and a folder of another project never gets a port that one holds', () => {
  const shop = product('shop', { API_PORT: 43100 });
  const a = copy(shop, 'fix-a');
  assert.strictEqual(of(a).env.API_PORT, 43110);
  assert.strictEqual(held()[ports.keyOf(shop)].slot, 0);

  // Another project whose numbers meet the ones of the first: 43100 is the main checkout of
  // `shop` and 43110 its copy, so the first copy of this one is the third number.
  const blog = product('blog', { WEB_PORT: 43090, fixed: { DB_PORT: 43140 } });
  assert.strictEqual(of(blog).env.WEB_PORT, 43090);
  const c = copy(blog, 'fix-c');
  assert.deepStrictEqual([of(c).slot, of(c).env.WEB_PORT], [3, 43120]);
  // And `shop` never lands on the port `blog` wrote in its code.
  const b = copy(shop, 'fix-b');
  const d = copy(shop, 'fix-d');
  assert.deepStrictEqual([of(b).env.API_PORT, of(d).env.API_PORT], [43130, 43150]);

  assert.deepStrictEqual(ports.shared(blog, { env: { WEB_PORT: 43110 }, fixed: { DB_PORT: 9 } }).map((s) => [s.port, s.name, s.theirs, s.dir]), [[43110, 'WEB_PORT', 'API_PORT', ports.keyOf(a)]]);
  assert.deepStrictEqual(ports.shared(shop, config.ports(shop)), []);
});

test('a port a program listens on is not given, a folder that is gone holds nothing, and a project that moves its ports moves its copies', () => {
  const root = product('shop', { E2E_PORT: 3100 });
  const a = copy(root, 'fix-a');
  const asked = [];
  const got = ports.of(a, a, { listening: (list) => { asked.push(list); return list.includes(3110) ? new Map([[3110, { pid: 7, command: 'node' }]]) : new Map(); } });
  assert.deepStrictEqual([got.slot, got.env.E2E_PORT, asked], [2, 3120, [[3110], [3120]]]);

  const b = copy(root, 'fix-b');
  assert.strictEqual(of(b).slot, 1);
  sh(root, ['worktree', 'remove', '--force', b]);
  assert.deepStrictEqual(Object.keys(ports.read().copies).sort(), [root, a].map(ports.keyOf).sort());
  const c = copy(root, 'fix-c');
  assert.strictEqual(of(c).slot, 1);

  // The file of the copy now lists another number: what it held is given back and it gets its own.
  fs.writeFileSync(path.join(a, '.claude', 'bstack.json'), JSON.stringify({ ports: { E2E_PORT: 4100 } }));
  assert.deepStrictEqual([of(a).slot, of(a).env.E2E_PORT], [2, 4120]);
  // A copy whose file lists none takes the list of the main checkout.
  fs.writeFileSync(path.join(a, '.claude', 'bstack.json'), '{}');
  assert.deepStrictEqual([of(a).slot, of(a).env.E2E_PORT, of(a).lent], [2, 3120, true]);
  // A project that lists none any more, in the main checkout either, holds none.
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), '{}');
  assert.strictEqual(of(a), null);
  assert.strictEqual(ports.keyOf(a) in ports.read().copies, false);
  // And one that never listed any writes nothing.
  const plain = product('plain', undefined);
  assert.strictEqual(of(plain), null);
  assert.strictEqual(ports.keyOf(plain) in ports.read().copies, false);
});

test('the system is asked who listens on a port, and it is never told to stop it', async () => {
  const server = net.createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  try {
    const found = ports.listening([port, 1]);
    assert.deepStrictEqual([...found.keys()], [port]);
    // The name of the program is whatever the system gives: this process, where it can be read.
    const h = found.get(port);
    if (h.pid) assert.strictEqual(h.pid, process.pid);
    assert.match(ports.who(h), h.pid ? /\(pid \d+\)/ : /could not name/);
    assert.strictEqual(ports.listening([]).size, 0);
  } finally { await new Promise((done) => server.close(done)); }
  assert.strictEqual(ports.listening([port]).size, 0);
  // The one `kill` in it carries signal 0, which sends nothing: it asks whether the script that left a lock is still there.
  assert.strictEqual(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'lib', 'ports.js'), 'utf8').match(/\bkill\b(?! of a program|\(pid, 0\))/), null);
});

test('worktree.js add says the ports of the copy, --status says them again, and removing the copy frees them', () => {
  const root = product('shop', { E2E_PORT: 3100, fixed: { DB_PORT: 54329 } });
  const go = (dir, ...args) => worktrees.worktree(Object.assign(worktrees.parseArgs(['--repo', dir].concat(args)), { cwd: root, listening: nobody }));
  const r = go(root, 'add', '--branch', 'fix-total', '--base', 'main');
  assert.strictEqual(r.code, 0, text(r));
  const dir = path.join(path.dirname(root), 'shop-worktrees', 'fix-total');
  assert.match(text(r), /Ports: E2E_PORT=3110, of this copy alone \(copy 1 of .*shop\).*`env E2E_PORT=3110 <command>`/);
  assert.match(text(r), /Ports: 54329 \(DB_PORT\) is written in the code and no variable changes it: two copies cannot run what takes it at the same time/);
  assert.match(text(r), /Prepare:.*the files git ignores\)\./);
  assert.strictEqual(held()[ports.keyOf(dir)].env.E2E_PORT, 3110);

  assert.match(text(go(dir, '--status')), /Ports: E2E_PORT=3110, of this copy alone/);
  assert.match(text(go(root, '--status')), /Ports: E2E_PORT=3100, the ones of the project: the main checkout keeps them[\s\S]*Worktree: MAIN/);

  // A copy of a change that landed is removed, and what it held is free for the next one.
  fs.mkdirSync(path.dirname(delivers.file(dir)), { recursive: true });
  fs.writeFileSync(delivers.file(dir), JSON.stringify({ state: 'landed', branch: 'fix-total', url: 'https://example.invalid/pull/1', base: 'main', at: '2026-12-23T00:00:00.000Z' }));
  const gone = go(dir, 'remove');
  assert.strictEqual(gone.code, 0, text(gone));
  assert.match(text(gone), /removed.*Its ports are free again\./);
  assert.strictEqual(ports.keyOf(dir) in held(), false);
  assert.match(text(go(root, 'add', '--branch', 'fix-next', '--base', 'main')), /Ports: E2E_PORT=3110, of this copy alone/);

  // A project that lists no port is told nothing about them.
  const plain = product('plain', undefined);
  const quiet = worktrees.worktree(Object.assign(worktrees.parseArgs(['--repo', plain, 'add', '--branch', 'fix-x', '--base', 'main']), { cwd: plain, listening: nobody }));
  assert.strictEqual(quiet.code, 0, text(quiet));
  assert.doesNotMatch(text(quiet), /Ports:/);
  assert.match(text(quiet), /Prepare:.*its own ports\)\./);
});

test('the check of a copy runs with its ports, and the full check does not run while a program holds one', () => {
  const root = product('shop', { E2E_PORT: 3100, fixed: { DB_PORT: 54329 } });
  const dir = copy(root, 'fix-a');
  const seen = [];
  const runner = (cmd, args, cwd, env) => { seen.push([args.join(' '), env.E2E_PORT]); return { status: 0, output: '' }; };
  const run = (repo, extra) => checks.check(Object.assign({ repo, script: null, maxLines: 40, status: false, listening: nobody, env: { PATH: process.env.PATH, BSTACK_PORTS_FILE: process.env.BSTACK_PORTS_FILE } }, extra), runner);

  const r = run(dir);
  assert.strictEqual(r.code, 0, text(r));
  assert.match(r.lines[0], /^Ports: E2E_PORT=3110, the ones of this copy/);
  assert.match(last(r), /^Verdict: PASS/);
  // The main checkout is run as it always was: nothing is set and nothing is said.
  const m = run(root);
  assert.deepStrictEqual([m.lines.length, seen], [1, [['run check:full', '3110'], ['run check:full', undefined]]]);

  // Somebody listens on the port of the copy, from another folder: nothing runs, and it is named.
  const other = (list) => (list.includes(3110) ? new Map([[3110, { pid: 4242, command: 'node', cwd: root }]]) : new Map());
  const blocked = run(dir, { listening: other });
  assert.strictEqual(blocked.code, 1);
  assert.match(text(blocked), /Ports: 3110 \(E2E_PORT\) is in use by node \(pid 4242\), started in .*shop\. Nothing here stops a program it did not start: wait for it to end, or tell the owner/);
  assert.match(last(blocked), /^Verdict: BLOCKED - 1 port\(s\) this check takes is in use, so nothing was run/);
  assert.strictEqual(seen.length, 2);
  // The one written in the code, held from this same copy: the session that started it stops it.
  const own = run(dir, { listening: (list) => (list.includes(54329) ? new Map([[54329, { pid: 9, command: 'postgres', cwd: path.join(dir, 'tests') }]]) : new Map()) });
  assert.match(text(own), /54329 \(DB_PORT, written in the code\) is in use by postgres \(pid 9\).*It was started from this copy: if this session started it, stop it by its pid/);
  // The quick check takes no port: it says it and runs.
  const quick = run(dir, { quick: true, listening: other });
  assert.strictEqual(quick.code, 0, text(quick));
  assert.match(text(quick), /Ports: 3110 \(E2E_PORT\) is in use by node \(pid 4242\).*This check ran all the same/);
  assert.strictEqual(seen.length, 3);
});

test('red and green run the command with the ports of the copy, and name the program that holds one', () => {
  const root = product('shop', { E2E_PORT: 3100 });
  const dir = copy(root, 'fix-a');
  const spec = path.join(tmp('bstack-ports-spec-'), 'spec.md');
  fs.writeFileSync(spec, ['# Export', '', 'Spec: draft', '', 'The manager exports.', '', '## Criteria', '', '<!-- bstack:criteria -->', '| ID | Criterion | Proven by |', '|---|---|---|', '| C1 | A day with no sales gives a file with only the header row | browser |', '', '## Out', '', '<!-- bstack:out -->', '- Nothing.', ''].join('\n'));
  assert.strictEqual(spawnSync(process.execPath, [SPEC, 'approve', '--spec', spec], { encoding: 'utf8' }).status, 0);
  const seen = [];
  let status = 1;
  const go = (listening, ...args) => builds.build(Object.assign(builds.parseArgs(['--repo', dir].concat(args)), { listening }), (command, cwd, env) => { seen.push(env.E2E_PORT); return { status, output: 'ran\n' }; });
  assert.strictEqual(go(nobody, 'start', '--spec', spec).code, 0);
  // The copy was given its ports while nobody listened; somebody does by the time the test runs.
  assert.strictEqual(of(dir).env.E2E_PORT, 3110);

  const red = go((list) => new Map(list.map((p) => [p, { pid: 5, command: 'next-server', cwd: root }])), 'red', '--criterion', 'C1', '--', 'pnpm test:e2e');
  assert.strictEqual(red.code, 0, text(red));
  assert.match(red.lines[0], /^Ports: E2E_PORT=3110, the ones of this copy/);
  assert.match(red.lines[1], /^Ports: 3110 \(E2E_PORT\) is in use by next-server \(pid 5\).*If the run failed on that port, that is why, and it is not a red/);
  status = 0;
  const green = go(nobody, 'green', '--criterion', 'C1');
  assert.strictEqual(green.code, 0, text(green));
  assert.match(text(green), /^Ports: E2E_PORT=3110[\s\S]*GREEN recorded for C1/);
  assert.deepStrictEqual(seen, ['3110', '3110']);
});

test('the walk of a copy is told its ports, and not to walk what another folder answers there', () => {
  const root = product('shop', { E2E_PORT: 3100 });
  const dir = copy(root, 'fix-a');
  checks.check({ repo: dir, script: null, maxLines: 40, status: false, listening: nobody }, () => ({ status: 0, output: '' }));
  const criteria = path.join(tmp('bstack-ports-criteria-'), 'spec.md');
  fs.writeFileSync(criteria, '# Export\n\n<!-- bstack:criteria -->\n- C1: the button downloads a file\n');
  const start = (repo, listening) => walks.walk({ command: 'start', repo, criteria, viewports: null, note: null, status: false, now: null, listening });
  const r = start(dir, (list) => new Map(list.map((p) => [p, { pid: 5, command: 'next-server', cwd: root }])));
  assert.strictEqual(r.code, 0, text(r));
  assert.match(text(r), /Ports: E2E_PORT=3110, the ones of this copy\. Start the application with them \(`env E2E_PORT=3110 <command>`\)/);
  assert.match(text(r), /Ports: 3110 \(E2E_PORT\) is in use by next-server \(pid 5\).*what answers there is not the code of this change\. Do not walk it, and do not stop it/);
  const mine = start(dir, (list) => new Map(list.map((p) => [p, { pid: 6, command: 'next-server', cwd: dir }])));
  assert.match(text(mine), /It was started from this copy: make sure it runs the code as it is now/);
});

test('setup finds the ports in the tests, leaves the ones of development out, and writes them down for the machine', () => {
  const files = {
    'playwright.config.ts': 'const APP_PORT = Number(process.env.E2E_PORT) || 3100;\nconst DB_PORT = 54329;\nconst SAME = 3100;\n',
    'apps/api/test/e2e/server.ts': "export const env = { PORT: process.env.E2E_API_PORT ?? '43100' };\n",
    'apps/api/test/contract/run.sh': 'PORT="${CONTRACT_API_PORT:-3200}"\n',
    'apps/web/e2e/ports.ts': 'export const API = Number(process.env.E2E_API_PORT ?? 43100);\nexport const TWICE = process.env.TWICE_PORT ?? 1;\n',
    'apps/web/e2e/other.ts': "export const A = process.env.TWO_PORT ?? 5001;\nexport const B = process.env['TWO_PORT'] || 5002;\n",
    'infra/compose.yaml': "ports: ['127.0.0.1:${POSTGRES_HOST_PORT:-5432}:5432']\n",
    'src/server.ts': 'const DEV_PORT = 3000;\n',
  };
  const root = product('shop', null, files);
  const seen = setups.seenPorts(root, Object.keys(files));
  assert.deepStrictEqual(seen.variable.filter((p) => p.test).map((p) => p.name + '=' + p.port).sort(), ['CONTRACT_API_PORT=3200', 'E2E_API_PORT=43100', 'E2E_PORT=3100', 'TWO_PORT=5001', 'TWO_PORT=5002']);

  const go = (dir, ...args) => setups.run(setups.parseArgs(['--repo', dir].concat(args)), process.env);
  const r = go(root);
  assert.deepStrictEqual(r.file.ports, { E2E_PORT: 3100, E2E_API_PORT: 43100, CONTRACT_API_PORT: 3200, fixed: { DB_PORT: 54329 } });
  assert.match(text(r), /E2E_PORT=3100 \(seen in playwright\.config\.ts\)/);
  assert.match(text(r), /DB_PORT 54329 \(seen in playwright\.config\.ts\) - FIXED: no variable changes it/);
  assert.match(text(r), /Note: 54329 \(DB_PORT\) is in the range the system hands out to any program \(49152 and up\)/);
  assert.match(text(r), /NOT WRITTEN - seen with two numbers: TWO_PORT=5001 \(apps\/web\/e2e\/other\.ts\), TWO_PORT=5002/);
  assert.match(text(r), /Also in the code, outside the tests, and not written: POSTGRES_HOST_PORT 5432 \(infra\/compose\.yaml\), DEV_PORT 3000 \(src\/server\.ts\)/);
  assert.strictEqual(fs.existsSync(process.env.BSTACK_PORTS_FILE) && ports.keyOf(root) in held(), false);

  // Told, a number wins over what was seen; written, the main checkout holds them on this machine.
  const w = go(root, '--write', '--ports', 'TWO_PORT=5001,E2E_PORT=3300', '--fixed-ports', 'STORE_PORT=54330');
  assert.strictEqual(w.code, 0, text(w));
  assert.deepStrictEqual(config.ports(root), { env: { CONTRACT_API_PORT: 3200, E2E_API_PORT: 43100, E2E_PORT: 3300, TWO_PORT: 5001 }, fixed: { DB_PORT: 54329, STORE_PORT: 54330 } });
  assert.match(text(w), /Ports: written down for .*shop in .*bstack-ports\.json/);
  assert.deepStrictEqual([held()[ports.keyOf(root)].slot, held()[ports.keyOf(root)].env.E2E_PORT], [0, 3300]);
  assert.match(last(go(root, '--ports', 'e2e=3100')), /NOT WRITTEN - --ports takes <NAME>=<port>/);
  assert.match(last(go(root, '--fixed-ports', 'DB=0')), /NOT WRITTEN - --fixed-ports takes/);
  // Run again, the file is what it says: a port the owner took out of it is named, not put back.
  assert.match(last(go(root)), /nothing to write/);
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), JSON.stringify({ ports: { E2E_PORT: 3300 } }));
  const again = go(root);
  assert.deepStrictEqual(again.file.ports, { E2E_PORT: 3300 });
  assert.match(text(again), /Seen in the tests and not in the file: CONTRACT_API_PORT 3200 \(apps\/api\/test\/contract\/run\.sh\), E2E_API_PORT 43100 .*TWO_PORT 5002 \(apps\/web\/e2e\/other\.ts\), DB_PORT 54329/);
  assert.strictEqual(go(root, '--write', '--ports', 'CONTRACT_API_PORT=3200').code, 0);

  // Another project whose test takes a port the first one holds is told so.
  const blog = product('blog', null, { 'tests/e2e/ports.ts': 'export const P = process.env.CONTRACT_PORT ?? 3200;\n' });
  assert.match(text(go(blog)), /Note: 3200 \(CONTRACT_PORT\) is also CONTRACT_API_PORT of .*shop: the two cannot run at the same time/);
  // And one with no port at all is told which flag says them.
  assert.match(text(go(product('plain', null))), /Ports: none seen in a test or in the configuration of a test runner.*--ports/);
});

// Audit of 2026-12-23: a product that keeps its own file in git (Briefly). `setup.js --write`
// leaves `ports` in the main checkout, and a copy made from the base does not have them until
// that line lands: `add` gave the copy its ports, the first check of the copy took them out of
// the file of the machine and ran on the ports of the main checkout, and said nothing.
test('a copy whose own file lists no port yet takes the list of the main checkout, and keeps what it was given', () => {
  const root = product('shop', undefined);
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), JSON.stringify({ worktree: 'always', ports: { E2E_PORT: 3100, fixed: { DB_PORT: 54329 } } }));
  const go = (dir, ...args) => worktrees.worktree(Object.assign(worktrees.parseArgs(['--repo', dir].concat(args)), { cwd: root, listening: nobody }));
  const added = go(root, 'add', '--branch', 'fix-a', '--base', 'main');
  assert.match(text(added), /Ports: E2E_PORT=3110, of this copy alone/);
  const dir = path.join(path.dirname(root), 'shop-worktrees', 'fix-a');
  assert.strictEqual(config.ports(config.home(dir, null, root)), null, 'the file of the copy is the one of the base, with no port');

  const seen = [];
  const runner = (cmd, args, cwd, env) => { seen.push(env.E2E_PORT); return { status: 0, output: '' }; };
  const r = checks.check({ repo: dir, script: null, maxLines: 40, status: false, listening: nobody, env: { PATH: process.env.PATH, BSTACK_PORTS_FILE: process.env.BSTACK_PORTS_FILE } }, runner);
  assert.strictEqual(r.code, 0, text(r));
  assert.deepStrictEqual(seen, ['3110']);
  assert.match(r.lines[0], /^Ports: E2E_PORT=3110, the ones of this copy\..*lists no port.*main checkout/);
  assert.strictEqual(held()[ports.keyOf(dir)].env.E2E_PORT, 3110);
  assert.match(text(go(dir, '--status')), /Ports: E2E_PORT=3110, of this copy alone[\s\S]*lists no port/);
  // The fixed ones of the main checkout hold for the copy too: a program on one stops its full check.
  const busy = () => new Map([[54329, { pid: 7, command: 'postgres', cwd: root }]]);
  const b = checks.check({ repo: dir, script: null, maxLines: 40, status: false, listening: busy, env: { PATH: process.env.PATH, BSTACK_PORTS_FILE: process.env.BSTACK_PORTS_FILE } }, runner);
  assert.match(last(b), /^Verdict: BLOCKED/);

  // A project that took its ports out of the file of the main checkout too holds none.
  fs.writeFileSync(path.join(root, '.claude', 'bstack.json'), JSON.stringify({ worktree: 'always' }));
  assert.strictEqual(ports.of(dir, dir, { listening: nobody }), null);
  assert.strictEqual(ports.keyOf(dir) in held(), false);
});

// Audit of 2026-12-23: two `worktree.js add` at the same time both said 3110. Each read the file
// of the machine before the other wrote it, and the one that wrote last took the line of the
// other out, so that copy moved to another number at its next run and nothing said so.
const PORTS = path.join(__dirname, '..', 'scripts', 'lib', 'ports.js');
// A script of its own that asks the ports of `dir`, and takes `ms` to ask the system who listens.
const ASK = [
  'const ports = require(process.argv[1]);',
  'const wait = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };',
  'const got = ports.of(process.argv[2], process.argv[2], { listening: () => { wait(Number(process.argv[3])); return new Map(); } });',
  'process.stdout.write(JSON.stringify(got));',
].join('\n');
const asks = (dir, ms) => new Promise((done, failed) => {
  const child = spawn(process.execPath, ['-e', ASK, PORTS, dir, String(ms)], { stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  child.stdout.on('data', (d) => { said += d; });
  child.on('error', failed);
  child.on('close', (code) => (code === 0 ? done(JSON.parse(said)) : failed(new Error('the script that asks ended with ' + code))));
});

test('scripts that give ports at the same time give each copy its own, and no line of the file is lost', async () => {
  const root = product('shop', { E2E_PORT: 3100 });
  const dirs = ['fix-a', 'fix-b', 'fix-c', 'fix-d'].map((b) => copy(root, b));
  // Each takes a quarter of a second between reading the file and writing it: without the lock
  // all four read it empty.
  const got = await Promise.all(dirs.map((d) => asks(d, 250)));
  assert.deepStrictEqual(got.map((g) => g.env.E2E_PORT).sort(), [3110, 3120, 3130, 3140]);
  assert.deepStrictEqual(Object.keys(held()).sort(), [root].concat(dirs).map(ports.keyOf).sort());
  // What each was told is what the file holds for it, and what it is told at its next run.
  for (const [i, d] of dirs.entries()) {
    assert.strictEqual(held()[ports.keyOf(d)].env.E2E_PORT, got[i].env.E2E_PORT);
    assert.deepStrictEqual([of(d).fresh, of(d).env.E2E_PORT], [undefined, got[i].env.E2E_PORT]);
  }
  assert.strictEqual(fs.existsSync(ports.lockOf()), false);
});

test('a lock a script still holds is waited for, and one left behind is taken away', () => {
  const root = product('shop', { E2E_PORT: 3100 });
  const lock = ports.lockOf();
  const never = () => assert.fail('it waited for a lock nobody holds');
  // The program above this one is there for as long as the test runs.
  const other = String(process.ppid);

  // Held by a script that is still there: it waits, and runs once that one lets go.
  fs.writeFileSync(lock, other);
  let waited = 0;
  assert.strictEqual(ports.changing(process.env, () => 'ran', { sleep: () => { if (++waited === 3) fs.unlinkSync(lock); } }), 'ran');
  assert.strictEqual(waited, 3);
  assert.strictEqual(fs.existsSync(lock), false);

  // Left by a script that ended without taking it away.
  fs.writeFileSync(lock, String(spawnSync(process.execPath, ['-e', '']).pid));
  assert.strictEqual(ports.changing(process.env, () => 'ran', { sleep: never }), 'ran');
  // Older than any run takes, whatever its pid says now: the system gives a pid again.
  fs.writeFileSync(lock, other);
  assert.strictEqual(ports.changing(process.env, () => 'ran', { sleep: never, now: () => Date.now() + ports.LEFT_BEHIND + 1000 }), 'ran');
  // Under the pid of this very script, which holds none while it asks for one.
  fs.writeFileSync(lock, String(process.pid));
  const a = copy(root, 'fix-a');
  assert.strictEqual(of(a).env.E2E_PORT, 3110);
  assert.strictEqual(fs.existsSync(lock), false);

  // A change that fails lets go of the lock all the same.
  assert.throws(() => ports.changing(process.env, () => { throw new Error('no'); }), /no/);
  assert.strictEqual(fs.existsSync(lock), false);
  // A run that outlived its lock finds the one of another script, and leaves it.
  ports.changing(process.env, () => fs.writeFileSync(lock, other));
  assert.strictEqual(fs.readFileSync(lock, 'utf8'), other);
  fs.unlinkSync(lock);

  // Nothing is locked to answer a folder that already holds what it should.
  fs.writeFileSync(lock, other);
  assert.strictEqual(of(a).env.E2E_PORT, 3110);
  assert.strictEqual(of(root).slot, 0);
  fs.unlinkSync(lock);
});
