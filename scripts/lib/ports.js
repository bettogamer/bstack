'use strict';
// bstack · which ports each copy of each project takes on this machine.
//
// Two copies of a product that run their tests at the same time ask for the same ports, and so
// do two projects whose numbers happen to meet. A sentence in a recipe ("the second copy uses
// 43101") does not hold: a third copy picks the same, and a project knows nothing of another.
// DNexus and Briefly, 2026-12-23: 13 and 2 copies on one machine, and the recipe of one told its
// agents to move to the port the other tests its contract on.
//
// A project lists its ports in `.claude/bstack.json` (`ports`, lib/config.js). Its main checkout
// keeps those numbers. Every other copy gets a number, the lowest one free, and its ports are
// the ones of the project plus 10 times that number: 10 apart, because a project often takes
// two neighbours (45173 and 45174). What each folder was given is written in one file of the
// machine, next to the file of the person, so that a copy of one project is never given a port
// another project holds. A folder that is no longer there holds nothing.
//
// A product that keeps its own file in git has one in every copy, as the branch of that copy
// has it. A copy whose file lists no port yet (the line that lists them has not reached its
// branch) takes the list of the main checkout: without it the copy ran on the ports of the main
// checkout and nothing said so (audit of 2026-12-23). A copy whose file lists them is run with
// its own list: that is what its code reads.
//
// Two scripts that give ports at the same time would read the same file and give the same number
// twice, and the one that wrote last would take the line of the other out (audit of 2026-12-23:
// two `worktree.js add` at once both said 3110). So the file is changed by one script at a time:
// whoever writes it holds a lock next to it from the reading to the writing, and the others wait.
//
// A file only knows the programs bstack starts. So before a run the ports are also asked of the
// system: who listens there now. This script names that program and never stops it.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./bin.js');
const config = require('./config.js');

const STEP = 10;
const SLOTS = 400;
const LAST = 65535;
// From here up the system hands a port to any program that asks for none in particular.
const HANDED_OUT = 49152;
const NAME = 'bstack-ports.json';

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const real = (d) => { try { return fs.realpathSync(d); } catch (_) { return path.resolve(d); } };
// One spelling for one folder: the name a folder is written down under.
const keyOf = (dir) => (process.platform === 'win32' ? real(dir).toLowerCase() : real(dir));
const inside = (dir, parent) => { const rel = path.relative(keyOf(parent), keyOf(dir)); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
const same = (a, b) => JSON.stringify(Object.entries(a || {}).sort()) === JSON.stringify(Object.entries(b || {}).sort());

const file = (env = process.env) => env.BSTACK_PORTS_FILE || path.join(path.dirname(config.userFile(env)), NAME);

// What the file of the machine holds, without the folders that are no longer there:
// { copies: { <folder>: { main, slot, env: { NAME: port }, fixed: { name: port }, at } } }.
function read(env = process.env) {
  const held = config.readJson(file(env));
  const copies = {};
  if (isObject(held.value) && isObject(held.value.copies)) {
    for (const [dir, e] of Object.entries(held.value.copies)) {
      if (isObject(e) && isObject(e.env) && Number.isInteger(e.slot) && fs.existsSync(dir)) copies[dir] = Object.assign({}, e, { fixed: isObject(e.fixed) ? e.fixed : {} });
    }
  }
  return { copies };
}
// Written whole and then renamed: whoever reads while another writes sees one file or the
// other, never half of each. Called with the lock held (`changing`).
function write(reg, env = process.env) {
  const target = file(env);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2) + '\n');
  fs.renameSync(tmp, target);
}

// ------------------------------------------------------------- one writer at a time

// No script holds the file this long: giving a copy its ports takes a tenth of a second, and a
// few seconds when programs listen on the first numbers it tries.
const LEFT_BEHIND = 30000;
const PAUSE = 25;
const lockOf = (env = process.env) => file(env) + '.lock';
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
// Signal 0 sends nothing: it only asks the system whether that program is there.
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const holderOf = (lock) => { try { return fs.readFileSync(lock, 'utf8').trim(); } catch (_) { return null; } };
// A lock nobody will take away: the script that made it ended without doing so (its pid is of
// no program, or of this one, which holds none while it asks), or it is older than any run.
function leftBehind(lock, now) {
  let age;
  try { age = now - fs.statSync(lock).mtimeMs; } catch (_) { return false; }
  const pid = Number(holderOf(lock));
  return age > LEFT_BEHIND || (Number.isInteger(pid) && pid > 0 && (pid === process.pid || !alive(pid)));
}
// Runs `change` as the only script that changes the file of the machine, and returns what it
// returns. `change` reads the file again: what it read before it held the lock may be old.
// A lock left behind is moved away under a name of its own, so of two scripts that see it only
// one takes it away. `o`: { now, sleep } for a test.
function changing(env, change, o = {}) {
  const lock = lockOf(env);
  const now = o.now || Date.now;
  const mine = String(process.pid);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const since = Date.now();
  for (;;) {
    try { fs.writeFileSync(lock, mine, { flag: 'wx' }); break; } catch (e) {
      // EPERM: Windows says it of a file that is being deleted while another script still reads
      // it, which passes; of a folder nothing can be written in, it does not.
      if (e.code !== 'EEXIST' && !(process.platform === 'win32' && e.code === 'EPERM' && Date.now() - since < LEFT_BEHIND)) throw e;
    }
    if (leftBehind(lock, now())) {
      const aside = lock + '.' + mine + '.left';
      try { fs.renameSync(lock, aside); fs.rmSync(aside, { force: true }); } catch (_) { /* another script took it away first */ }
      continue;
    }
    (o.sleep || sleep)(PAUSE);
  }
  try { return change(); } finally {
    // Only its own: a run that outlived its lock finds the one of another script here.
    if (holderOf(lock) === mine) { try { fs.unlinkSync(lock); } catch (_) { /* already gone */ } }
  }
}
// Takes out of the file the folders that are no longer there.
const prune = (env = process.env) => changing(env, () => write(read(env), env));

// ------------------------------------------------------------- who listens

// Run apart, because asking a port takes a callback and every script here is one straight line.
const PROBE = [
  "const net = require('net');",
  'const ports = process.argv.slice(1).map(Number);',
  'const busy = new Set();',
  'let left = ports.length * 2;',
  "const done = () => { if (--left <= 0) { process.stdout.write(JSON.stringify([...busy])); process.exit(0); } };",
  "if (!ports.length) { process.stdout.write('[]'); process.exit(0); }",
  "for (const port of ports) for (const host of ['127.0.0.1', '::1']) {",
  '  const s = net.connect({ port, host });',
  '  let ended = false;',
  '  const end = (hit) => { if (ended) return; ended = true; if (hit) busy.add(port); s.destroy(); done(); };',
  "  s.setTimeout(400, () => end(false)); s.once('connect', () => end(true)); s.once('error', () => end(false));",
  '}',
].join('\n');

const out = (command, args) => { const r = spawnSync(bin(command), args, { encoding: 'utf8' }); return r.error || r.status !== 0 ? '' : r.stdout || ''; };

// The program that listens on a port: { pid, command, cwd }, with what could be read.
function holder(port) {
  if (process.platform === 'win32') {
    const row = out('netstat', ['-ano', '-p', 'TCP']).split(/\r?\n/).map((l) => l.trim().split(/\s+/)).find((w) => w[3] === 'LISTENING' && new RegExp('[:.]' + port + '$').test(w[1] || ''));
    if (!row) return {};
    const named = out('tasklist', ['/FI', 'PID eq ' + row[4], '/FO', 'CSV', '/NH']).match(/^"([^"]+)"/);
    return { pid: Number(row[4]), command: named ? named[1] : null, cwd: null };
  }
  const fields = out('lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-Fpc']).split('\n');
  const pid = (fields.find((l) => l.startsWith('p')) || '').slice(1);
  if (!pid) return {};
  const command = (fields.find((l) => l.startsWith('c')) || '').slice(1) || null;
  const cwd = (out('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn']).split('\n').find((l) => l.startsWith('n')) || '').slice(1) || null;
  return { pid: Number(pid), command, cwd };
}

// The ports of `list` somebody listens on now: Map of port to its program. Asked by connecting,
// which every system answers the same; the name of the program is whatever the system gives.
function listening(list) {
  const asked = [...new Set(list)];
  if (!asked.length) return new Map();
  const r = spawnSync(process.execPath, ['-e', PROBE].concat(asked.map(String)), { encoding: 'utf8' });
  let busy = [];
  try { busy = JSON.parse(r.stdout || '[]'); } catch (_) { busy = []; }
  return new Map(busy.map((p) => [p, holder(p)]));
}

const who = (h) => (h && h.pid
  ? (h.command || 'a program') + ' (pid ' + h.pid + ')' + (h.cwd ? ', started in ' + h.cwd : '')
  : 'a program this script could not name');

// ------------------------------------------------------------- what a folder holds

const shift = (env, n) => Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v + STEP * n]));
const numbers = (e) => Object.values(e.env).concat(Object.values(e.fixed || {}));
// `E2E_API_PORT=43110 E2E_WEB_PORT=45184`: as a person writes them in front of a command.
const line = (entry) => Object.entries(entry.env).map(([k, v]) => k + '=' + v).join(' ');

// The lowest number whose ports nobody holds: no folder of any project in the file, the main
// checkout of this one, nor a program that listens now. { slot, env } or null.
function allocate(reg, key, mainKey, declared, ask) {
  const taken = new Set(Object.values(declared.env).concat(Object.values(declared.fixed)));
  const slots = new Set([0]);
  for (const [dir, e] of Object.entries(reg.copies)) {
    if (dir === key) continue;
    for (const p of numbers(e)) taken.add(p);
    if (e.main === mainKey) slots.add(e.slot);
  }
  for (let n = 1; n <= SLOTS; n++) {
    if (slots.has(n)) continue;
    const env = shift(declared.env, n);
    const asked = Object.values(env);
    if (asked.some((p) => p > LAST || taken.has(p))) continue;
    if (ask(asked).size) continue;
    return { slot: n, env };
  }
  return null;
}

// What the folder `root` holds: { dir, main, slot, env, fixed, fresh }, written down the first
// time it is asked. `home` is the repository whose file lists the ports of the project. null
// when the project lists none; `problem` says why a copy could be given none.
// A folder that already holds what it should is answered from one reading of the file. Anything
// that changes the file is done with the lock held, from a reading made then: the number a copy
// is given is the lowest one free at that moment, whoever else asked a moment before.
// `o`: { env, listening, now } for a test.
function of(root, home, o = {}) {
  const env = o.env || process.env;
  const key = keyOf(root);
  const mainKey = keyOf(config.mainOf(root));
  // `lent`: the copy took the list of the main checkout, because its own file lists none.
  const own = config.ports(home);
  const lent = !own && key !== mainKey ? config.ports(config.mainOf(root)) : null;
  const declared = own || lent;
  const borrowed = lent ? { lent: true } : {};
  const at = (o.now || new Date()).toISOString();
  // What `reg` says of this folder, and whether `reg` was changed to say it: { value, write }.
  // `held` says the lock is held: without it nothing is given, and `write` alone comes back.
  const settle = (reg, held) => {
    const had = reg.copies[key] || null;
    if (!declared) {
      // A project that is set up and lists no port holds none. One whose file cannot be found
      // from here keeps what was written down.
      if (had && config.setUp(home)) { delete reg.copies[key]; return { value: null, write: true }; }
      return { value: had ? Object.assign({ dir: key }, had) : null, write: false };
    }
    const base = { main: mainKey, slot: 0, env: declared.env, fixed: declared.fixed };
    const known = (e, as) => Boolean(e) && e.main === as.main && e.slot === as.slot && same(e.env, as.env) && same(e.fixed, as.fixed);
    if (key === mainKey) {
      if (known(had, base)) return { value: Object.assign({ dir: key }, had), write: false };
      reg.copies[key] = Object.assign({}, base, { at });
      return { value: Object.assign({ dir: key, fresh: true }, reg.copies[key]), write: true };
    }
    // The main checkout holds its ports whether or not anything ran there yet.
    let write = false;
    if (!reg.copies[mainKey] && fs.existsSync(mainKey)) { reg.copies[mainKey] = Object.assign({}, base, { at }); write = true; }
    if (had && had.slot > 0 && known(had, { main: mainKey, slot: had.slot, env: shift(declared.env, had.slot), fixed: declared.fixed })) {
      return { value: Object.assign({ dir: key }, had, borrowed), write };
    }
    if (!held) return { write: true };
    const got = allocate(reg, key, mainKey, declared, o.listening || listening);
    if (!got) {
      return { value: { dir: key, main: mainKey, slot: null, env: {}, fixed: declared.fixed, problem: 'NOT GIVEN - no number up to ' + SLOTS + ' leaves every port of this project free and under ' + LAST + '. ' + file(env) + ' says which folder holds what.' }, write };
    }
    reg.copies[key] = { main: mainKey, slot: got.slot, env: got.env, fixed: declared.fixed, at };
    return { value: Object.assign({ dir: key, fresh: true }, reg.copies[key], borrowed), write: true };
  };
  const seen = settle(read(env), false);
  if (!seen.write) return seen.value;
  return changing(env, () => {
    const reg = read(env);
    const now = settle(reg, true);
    if (now.write) write(reg, env);
    return now.value;
  });
}

// Said with the ports of a copy that took the list of the main checkout.
const LENT = ' The file of the project in this copy lists no port yet (`ports` in ' + config.FILE + ' has not reached its branch): these come from the list of the main checkout.';

// One sentence for a port somebody listens on.
const said = (b) => b.port + ' (' + b.name + (b.fixed ? ', written in the code' : '') + ') is in use by ' + who(b.holder);
// What to do about it before a run that needs the port free. Never a kill of a program of another.
const advice = (b) => (b.inside
  ? 'It was started from this copy: if this session started it, stop it by its pid and run this again.'
  : 'Nothing here stops a program it did not start: wait for it to end, or tell the owner which program it is.');

// Before a script runs something of the folder `root`: the ports it holds, as variables for
// what is run, and who listens on them now.
//   { entry, env, lines, busy }
// `env` is null in the main checkout, where the code already uses those numbers and nothing is
// set. `busy` lists { port, name, fixed, holder, inside }; `inside` says the program was started
// from this same folder.
function before(root, home, o = {}) {
  const entry = of(root, home, o);
  if (!entry) return { entry: null, env: null, lines: [], busy: [] };
  if (entry.problem) return { entry, env: null, lines: ['Ports: ' + entry.problem], busy: [] };
  const all = Object.entries(entry.env).map(([name, port]) => ({ name, port, fixed: false }))
    .concat(Object.entries(entry.fixed).map(([name, port]) => ({ name, port, fixed: true })));
  const held = (o.listening || listening)(all.map((p) => p.port));
  const busy = all.filter((p) => held.has(p.port)).map((p) => {
    const h = held.get(p.port) || {};
    return Object.assign({}, p, { holder: h, inside: Boolean(h.cwd) && inside(h.cwd, root) });
  });
  const copy = entry.slot > 0 && Object.keys(entry.env).length > 0;
  const lines = copy ? ['Ports: ' + line(entry) + ', the ones of this copy. This script sets them for what it runs.' + (entry.lent ? LENT : '')] : [];
  return { entry, env: copy ? Object.fromEntries(Object.entries(entry.env).map(([k, v]) => [k, String(v)])) : null, lines, busy };
}
// The environment of what a script runs: the one of this process, with the ports of the copy.
const environment = (pre, env = process.env) => (pre && pre.env ? Object.assign({}, env, pre.env) : env);

// The ports of the project of `main` that a folder of another project also holds:
// [{ port, name, dir, theirs }].
function shared(main, declared, env = process.env) {
  const mainKey = keyOf(main);
  const mine = Object.entries(declared.env).concat(Object.entries(declared.fixed));
  const found = [];
  for (const [dir, e] of Object.entries(read(env).copies)) {
    if (e.main === mainKey) continue;
    for (const [theirs, port] of Object.entries(e.env).concat(Object.entries(e.fixed))) {
      for (const [name, p] of mine) if (p === port) found.push({ port, name, dir, theirs });
    }
  }
  return found;
}

module.exports = { STEP, HANDED_OUT, LENT, LEFT_BEHIND, file, lockOf, changing, read, prune, listening, who, line, of, before, environment, said, advice, shared, keyOf };
