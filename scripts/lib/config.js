'use strict';
// bstack · the one reader of what a project and its owner wrote down for bstack.
//
// A project says it uses bstack with `.claude/bstack.json` (setup.js writes it). A project that
// has none is not set up: the rules of the owner still run there, and the rules of a pull request
// and the notice of a session say nothing.
//
//   { "minimumVersion": "0.35.0",
//     "product": "../shop", "specs": "docs/specs", "handoff": "docs/handoff", "learned": "docs/learned",
//     "language": { "code": "en", "screens": ["es"] },
//     "client": { "evidence": "docs/client", "said": "docs/client/said.md", "questions": "docs/client/questions.md" },
//     "check": { "command": "make check",
//                "change": { "always": ["pnpm check"],
//                            "when": [{ "touches": ["apps/web/e2e/*.spec.ts"], "run": ["pnpm e2e {files}"] },
//                                     { "touches": ["apps/api/test/integration/**"], "run": ["pnpm test:integration {files}"] },
//                                     { "touches": ["apps/**/*.test.ts"] }],
//                            "whole": ["pnpm-lock.yaml"] } },
//     "proof": { "driver": "pg", "script": "Addon/dev/PGPull.lua", "clients": ["forever", "retail"],
//                "deploy": "<command with {client}>", "reader": "<command with {client} and {script}>" },
//     "fix": { "maxLines": 60, "never": ["**/migrations/**"] },
//     "design": { "screens": ["apps/web/src/**"] },
//     "worktree": "always",
//     "land": "local-merge",
//     "ports": { "E2E_API_PORT": 43100, "E2E_WEB_PORT": 45174, "fixed": { "DB_PORT": 54329 } },
//     "models": { "spec": "opus", "builder": "sonnet" } }
//
// `check` and `proof` are the two things a technology gives a step (lib/tech.js), said by the
// project: another command for its full check, and how its changes are proven. A web project
// needs neither. An addon names under `proof` the script file ProvingGrounds loads, the clients
// of the game it is proven on (the first is the one a proof runs on unless told otherwise), the
// command that deploys to one and the command that reads the verdict of a script from one.
//
// `check.change` says what the check of one change is, so that a change does not pay for the
// whole check each time its code moves (check.js): the commands that `always` run, the ones that
// run `when` the change `touches` a path (`{files}` in a command is replaced by the files that
// matched and still exist), and the paths that are shared, where a change runs the `whole` check.
// What a project names there is its tests, one rule for each kind, so that a change runs the ones
// it wrote or edited: the quick check and its own tests close it, and the whole check runs once,
// when it is delivered. A file of the change that no rule names asks for nothing more. A rule
// with no `run` says its paths need nothing but `always`: the tests the quick check already runs.
//
// `minimumVersion` is the oldest bstack the project works with. The file travels with the
// repository and the plugin does not: a machine left on an older bstack reads the file without
// the keys it does not know, and a project that lands by a local merge is pushed and opened as a
// pull request there. `setup.js --write` raises it to the bstack that writes the file, a session
// that opens on an older one is told (next.js), and nothing is delivered or merged from it
// (pr.js). A bstack from before 0.35.0 does not read the key.
//
// `handoff` is the folder where the note of a pause is kept (pause.js), from the root of the
// repository the session is in: `docs/handoff` when the project names none.
//
// `learned` is the folder where each change keeps what it found that the recipes of the project
// lack or have wrong, in a file of its own, until it lands (lib/learned.js): `docs/learned` when
// the project names none. It is kept where the note of a pause is.
//
// `worktree` says when a change is built in a copy of the product made with `git worktree`
// (worktree.js): `never`, one change at a time in the main checkout; `when-needed`, only while
// another change is under way there (what a project that names nothing gets); `always`, every
// change in a copy of its own, and the main checkout stays on its base branch.
//
// `land` says how a change of the project reaches its base branch (pr.js): `pull-request`, pushed
// and opened on GitHub, where its checks run and the owner merges it (what a project that names
// nothing gets); `local-merge`, merged into the base branch on this machine when the owner asks,
// with nothing pushed and no pull request. One person who works alone has no one to read a pull
// request, and each one spends minutes of the checks of GitHub: 42 of them used a month of those
// minutes in twelve days (DNexus, 2026-12).
//
// `ports` lists the ports the check and the proof of the project take on the machine: each under
// the name of the environment variable that changes it, with the number the code uses when
// nobody sets that variable. Under `fixed`, the ports written in the code that no variable
// changes. The main checkout keeps those numbers; every copy gets its own, 10 apart, and no two
// copies of any project on the machine get the same (lib/ports.js).
//
// `client` says the project has a client, and where the record of what they said is kept
// (client.js). Without it nothing is asked about a client, unless there is a record already.
//
// The file names the product, and the product says nothing of the project: the client reads that
// repository. What a session opened in a copy of the product needs to find the project is kept in
// the git directory all the copies share (`.git/bstack/project.json`: `link`, `linked`), written by
// worktree.js and setup.js when they run from the project, on each machine, and never committed.
// DNexus, 2026-12-30: a session opened in the window of a copy read no rule of the project, wrote
// its handoff inside the product, and would have pushed a change that lands by a local merge.
//
// Models come in three layers and the last one that names a model wins: the default (of a
// session, here; of an agent, the `model:` of its own file), the file of the person
// (`~/.claude/bstack.json`, for all their projects) and the file of the project.

const fs = require('fs');
const os = require('os');
const path = require('path');

// Written with `/` on every system: these names are printed, and `path.join(dir, FILE)` takes them as they are.
const FILE = '.claude/bstack.json';
const HANDOFF = 'docs/handoff';
const SPECS = 'docs/specs';
const LEARNED = 'docs/learned';
const CLIENT = { evidence: 'docs/client', said: 'docs/client/said.md', questions: 'docs/client/questions.md' };
// From the most capable to the least. The second model of a session is the next one down.
const LADDER = ['fable', 'opus', 'sonnet', 'haiku'];
const INHERIT = 'inherit';
const SESSIONS = { spec: 'fable', build: 'opus' };
const AGENTS_DIR = path.join(__dirname, '..', '..', 'agents');

// The bstack these scripts are part of, as its plugin says it.
const VERSION = (() => { try { return String(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '.claude-plugin', 'plugin.json'), 'utf8')).version || ''); } catch (_) { return ''; } })();
const VERSION_SHAPE = /^\d+\.\d+\.\d+$/;

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const filled = (v) => typeof v === 'string' && v.trim() !== '';

// { value } | { missing: true } | { error }
function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return { missing: true }; }
  try { return { value: JSON.parse(text) }; } catch (e) { return { error: e.message }; }
}

// What the project in `dir` wrote down: { dir, setUp, named, values, error }.
// `named` is the file a message tells the person to look at.
function project(dir) {
  const own = readJson(path.join(dir, FILE));
  if (own.missing) return { dir, setUp: false, named: FILE, values: {}, error: null };
  return { dir, setUp: true, named: FILE, values: isObject(own.value) ? own.value : {}, error: own.error || (isObject(own.value) ? null : 'it is not an object') };
}

const setUp = (dir) => project(dir).setUp;

// Does the file of the project say it has a client? The key `client` is the switch; an empty
// object is enough.
const hasClient = (dir) => isObject(project(dir).values.client);

// Where the record of the client is kept. The paths are the default ones when the project names none.
function client(dir) {
  const c = project(dir).values.client;
  const own = isObject(c) ? c : {};
  const out = {};
  for (const k of Object.keys(CLIENT)) out[k] = filled(own[k]) ? own[k].trim().replace(/\/+$/, '') : CLIENT[k];
  return out;
}

// The folder where the note of a pause is kept, from the root of the repository the session is in.
function handoff(dir) {
  const h = project(dir).values.handoff;
  return filled(h) ? h.trim().replace(/\\/g, '/').replace(/\/+$/, '') : HANDOFF;
}

// The folder of the specs of the project, from its root: the one its file names, or `docs/specs`
// when that folder holds a spec. A project is often set up before its first spec is written, and
// its file then names no folder: `next.js` answered that nothing was under way with two approved
// specs waiting there (a demo of the whole route, 2026-12-30). null when there is neither.
const holdsSpec = (folder) => { try { return fs.readdirSync(folder).some((n) => n.endsWith('.md') && /^Spec:\s/m.test(fs.readFileSync(path.join(folder, n), 'utf8'))); } catch (_) { return false; } };
function specs(dir) {
  const s = project(dir).values.specs;
  if (filled(s)) return s.trim();
  return holdsSpec(path.join(dir, SPECS)) ? SPECS : null;
}

// The folder where a change keeps what it found that the recipes lack, from the root of the
// repository that keeps the note of a pause.
function learned(dir) {
  const l = project(dir).values.learned;
  return filled(l) ? l.trim().replace(/\\/g, '/').replace(/\/+$/, '') : LEARNED;
}

// { code, screens } as the project wrote them, or null when it says nothing about languages.
function language(dir) {
  const l = project(dir).values.language;
  if (!isObject(l)) return null;
  const code = filled(l.code) ? l.code.trim() : null;
  const screens = Array.isArray(l.screens) ? l.screens.filter(filled).map((s) => s.trim()) : [];
  return code || screens.length ? { code, screens } : null;
}

// One line for whoever writes or reads code of this project, or null.
function languageLine(dir) {
  const l = language(dir);
  if (!l) return null;
  const parts = [];
  if (l.code) parts.push('the code is written in ' + l.code + ' (files, folders, functions, types, commands, routes, tables and columns)');
  if (l.screens.length) parts.push('what a person reads on a screen is in ' + l.screens.join(', '));
  return 'Language: ' + parts.join('; ') + '. The project says so in ' + project(dir).named + '.';
}

// When a change of the project is built in a copy of its own: one of WORKTREE.
const WORKTREE = ['never', 'when-needed', 'always'];
function worktree(dir) {
  const w = project(dir).values.worktree;
  return WORKTREE.includes(w) ? w : 'when-needed';
}

// How a change of the project reaches its base branch: one of LAND.
const LAND = ['pull-request', 'local-merge'];
const LOCAL_MERGE = 'local-merge';
function land(dir) {
  const l = project(dir).values.land;
  return LAND.includes(l) ? l : 'pull-request';
}

// Three numbers with dots between them, and nothing else: what a version of bstack looks like.
const isVersion = (v) => typeof v === 'string' && VERSION_SHAPE.test(v.trim());
// Less than 0, 0 or more than 0, as `a` is older than, the same as or newer than `b`.
function compareVersions(a, b) {
  const x = a.trim().split('.').map(Number);
  const y = b.trim().split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}
// The oldest bstack the project says it works with, or null when it names none.
function minimumVersion(dir) {
  const v = project(dir).values.minimumVersion;
  return isVersion(v) ? v.trim() : null;
}
// { needs, has } when this bstack (`has`) is older than the one the project asks for, or null.
function behind(dir, has = VERSION) {
  const needs = minimumVersion(dir);
  return needs && isVersion(has) && compareVersions(has, needs) < 0 ? { needs, has: has.trim() } : null;
}
// What a person does about it, in every message that says so.
const UPDATE = 'Update it where its marketplace is cloned (`git pull`), then `claude plugin marketplace update bstack-local` and `claude plugin update bstack@bstack-local`, and open a new session.';

// The ports the project says it takes: { env: { NAME: port }, fixed: { name: port } }, or null
// when it names none. `env` are the ones a variable changes, under the name of that variable.
const PORT_NAME = /^[A-Z_][A-Z0-9_]*$/;
const isPort = (n) => Number.isInteger(n) && n > 0 && n <= 65535;
function ports(dir) {
  const p = project(dir).values.ports;
  if (!isObject(p)) return null;
  const env = Object.fromEntries(Object.entries(p).filter(([k, v]) => PORT_NAME.test(k) && isPort(v)));
  const fixed = isObject(p.fixed) ? Object.fromEntries(Object.entries(p.fixed).filter(([k, v]) => filled(k) && isPort(v))) : {};
  return Object.keys(env).length || Object.keys(fixed).length ? { env, fixed } : null;
}

// The command the project names as its full check, or null: its technology says it then.
function checkCommand(dir) {
  const c = project(dir).values.check;
  return isObject(c) && filled(c.command) ? c.command.trim() : null;
}

// What the project says the check of one change is: { always, when: [{ touches, run }], whole },
// or null when it names none, or names nothing to run: every check is then the full one.
function checkOfChange(dir) {
  const c = project(dir).values.check;
  const s = isObject(c) && isObject(c.change) ? c.change : null;
  if (!s) return null;
  const words = (v) => (Array.isArray(v) ? v.filter(filled).map((w) => w.trim()) : []);
  const always = words(s.always);
  const when = (Array.isArray(s.when) ? s.when : []).filter(isObject).map((r) => ({ touches: words(r.touches), run: words(r.run) })).filter((r) => r.touches.length);
  return always.length || when.some((r) => r.run.length) ? { always, when, whole: words(s.whole) } : null;
}

// How the project says its changes are proven: { driver, script, clients, deploy, reader }.
// A key the project does not name is null, and `clients` is an empty list.
function proof(dir) {
  const p = project(dir).values.proof;
  const own = isObject(p) ? p : {};
  const word = (k) => (filled(own[k]) ? own[k].trim() : null);
  return { driver: word('driver'), script: word('script'), clients: Array.isArray(own.clients) ? own.clients.filter(filled).map((c) => c.trim()) : [], deploy: word('deploy'), reader: word('reader') };
}

function userFile(env = process.env) {
  return env.BSTACK_USER_CONFIG || path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'bstack.json');
}
// The file of the person as a message names it.
function userFileNamed(env = process.env) {
  const f = userFile(env);
  const home = os.homedir();
  return f.startsWith(home + path.sep) ? '~/' + f.slice(home.length + 1).split(path.sep).join('/') : f;
}

// The model each agent of bstack names in its own file: { builder: 'opus', ... }.
function agentModels(dir = AGENTS_DIR) {
  const out = {};
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort(); } catch (_) { return out; }
  for (const n of names) {
    const head = (fs.readFileSync(path.join(dir, n), 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
    const m = head.match(/^model:\s*(\S+)\s*$/m);
    if (m) out[n.slice(0, -3)] = m[1];
  }
  return out;
}

// Why a value cannot be the model of `name`, or null when it can.
function modelProblem(name, value) {
  if (typeof value !== 'string') return 'a model is a word: ' + LADDER.join(', ') + (name in SESSIONS ? '' : ' or ' + INHERIT);
  if (name in SESSIONS) return value === INHERIT ? '`' + INHERIT + '` is for an agent: a session already runs on the model it was opened on' : null;
  if (value === '' || LADDER.includes(value) || value === INHERIT) return null;
  return 'an agent is launched on ' + LADDER.join(', ') + ' or ' + INHERIT + ', and "' + value + '" is none of them';
}

const second = (model) => { const i = LADDER.indexOf(model); return i === -1 || i === LADDER.length - 1 ? null : LADDER[i + 1]; };

// The model of every session and agent for the project in `dir`:
//   { spec: { model, from, base, second }, builder: { model, from, base }, ... }
// `from` is 'default', 'user' or 'project'; `base` is the default. A value that cannot be a model
// of that name is skipped, as if nobody had written it. An empty word in a file turns the
// `Model:` line of a session off, and gives an agent back its own model.
function models(dir, env = process.env) {
  const user = readJson(userFile(env));
  const layers = [
    ['user', isObject(user.value) && isObject(user.value.models) ? user.value.models : {}],
    ['project', isObject(project(dir).values.models) ? project(dir).values.models : {}],
  ];
  const out = {};
  const agents = agentModels();
  for (const [name, base] of Object.entries(SESSIONS).concat(Object.entries(agents))) {
    let model = base;
    let from = 'default';
    for (const [who, named] of layers) {
      if (!(name in named) || modelProblem(name, named[name])) continue;
      if (named[name] === '' && !(name in SESSIONS)) { model = base; from = 'default'; continue; }
      model = named[name];
      from = who;
    }
    out[name] = name in SESSIONS ? { model, from, base, second: second(model) } : { model, from, base };
  }
  return out;
}

// The line a `start` prints for each agent whose model somebody changed: none when nobody did.
function launchLines(dir, agents, env = process.env) {
  const all = models(dir, env);
  const lines = [];
  for (const name of agents) {
    const m = all[name];
    if (!m || m.from === 'default' || m.model === m.base) continue;
    const who = m.from === 'user' ? userFileNamed(env) : project(dir).named;
    lines.push(m.model === INHERIT
      ? 'Launch: ' + name + ' on the model of this session (' + who + ' names `' + INHERIT + '`): pass your own model when you launch it.'
      : 'Launch: ' + name + ' on ' + m.model + ' (' + who + ' names it): pass that model when you launch it. Only ' + m.base + ' is tested for this agent.');
  }
  return lines;
}

// What a `start` adds for whoever does the work it opens: the agents whose model somebody
// changed, and the languages of the project when it names them (`language: false` leaves them out).
function forWork(dir, agents, o = {}) {
  const lines = launchLines(dir, agents, o.env);
  const said = o.language === false ? null : languageLine(dir);
  return said ? lines.concat([said]) : lines;
}

// The main checkout of the repository `root` is a copy of: `root` itself unless git made it with
// `git worktree`, where `.git` is a file that names the folder git keeps for that copy. Read
// from disk, with no `git` started: the hooks ask this on every command.
function mainOf(root) {
  try {
    const named = fs.readFileSync(path.join(root, '.git'), 'utf8').match(/^gitdir:\s*(.+)$/m);
    if (!named) return root;
    const own = path.resolve(root, named[1].trim());
    const common = path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim());
    return path.basename(common) === '.git' ? path.dirname(common) : root;
  } catch (_) { return root; }
}

// Whether a pull request opened from `root` belongs to a project that is set up: the file is
// in that repository, or in one of `sessions` (the repositories the session is in) and names
// `root` as its product. A copy of the product made with `git worktree` is the product: DNexus,
// 2026-12-23, 12 copies whose pull requests no rule of a pull request looked at.
function covers(root, sessions) {
  if (setUp(root) || linkedHome(root)) return true;
  return sessions.some((dir) => Boolean(dir) && names(dir, root));
}

// Does the file of the project in `dir` name `root`, or the repository `root` is a copy of, as its product?
function names(dir, root) {
  const named = product(dir);
  return named !== null && [root, mainOf(root)].some((r) => sameDir(named, r));
}

// Where the product keeps which project it is of: in the git directory of its main checkout,
// which every copy shares. null when that is not a folder (a submodule).
function linkFile(root) {
  const dir = path.join(mainOf(root), '.git');
  try { return fs.statSync(dir).isDirectory() ? path.join(dir, 'bstack', 'project.json') : null; } catch (_) { return null; }
}
// Writes in the product `root` that its project is `dir`. false when the file of `dir` does not
// name that product, or when the project and the product are one repository: nothing to write.
function link(root, dir) {
  const file = linkFile(root);
  if (!file || sameDir(mainOf(root), mainOf(dir)) || !names(dir, root)) return false;
  const value = JSON.stringify({ project: path.resolve(dir) }, null, 2) + '\n';
  try { if (fs.readFileSync(file, 'utf8') === value) return true; } catch (_) { /* not written yet */ }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
  return true;
}
// The project the product `root` says it is of: { dir, why }, or null when it says none. `why` is
// what no longer holds of it (the folder moved, or its file names another product), or null.
function linked(root) {
  const file = linkFile(root);
  const own = file ? readJson(file).value : null;
  if (!isObject(own) || !filled(own.project)) return null;
  const dir = own.project;
  const why = !setUp(dir) ? 'there is no ' + FILE + ' there now' : !names(dir, root) ? 'its ' + FILE + ' does not name this product' : null;
  return { dir, why };
}
const linkedHome = (root) => { const l = linked(root); return l && !l.why ? l.dir : null; };

// The folder the file of the repository `dir` names as its product, as a full path, or null when
// it names none: the product is then that repository itself.
function product(dir) {
  const p = project(dir).values.product;
  return filled(p) ? expand(p.trim(), dir) : null;
}

// The repository a directory is in, or null.
function repoOf(dir) {
  let d = path.resolve(dir);
  while (!fs.existsSync(path.join(d, '.git'))) {
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
  return d;
}

// The repository that holds what the project wrote down, for a script working on `root`: the
// one it was told (`--project`), `root` when it has a file, the one the command runs in when
// its file names `root` as the product, the one the product says it is of, and `root` otherwise.
// A session in a copy says that copy as its `--project`: the project of the copy is the answer.
function home(root, named, cwd = process.cwd()) {
  if (named) { const dir = path.resolve(named); return setUp(dir) ? dir : linkedHome(repoOf(dir) || dir) || dir; }
  if (setUp(root)) return root;
  const here = repoOf(cwd);
  return here && names(here, root) ? here : linkedHome(root) || root;
}
// Where a record of the project is (its client, its plan, its decisions) for a command told `dir`:
// the project of that product, and `dir` as it is when it is of none or has a file of its own.
function homeOf(dir) {
  const root = repoOf(dir);
  return !root || setUp(root) ? dir : linkedHome(root) || dir;
}

// The folder that is never a copy, where every change under way is seen and merged: the project
// when it is a repository apart, or the main checkout.
function desk(root, cwd = process.cwd()) {
  const at = home(root, null, cwd);
  return sameDir(mainOf(at), mainOf(root)) ? mainOf(root) : at;
}
// Does a command run in `cwd` run from inside a copy of the repository of `root`, and not from its main checkout?
function inCopy(root, cwd = process.cwd()) {
  const here = repoOf(cwd);
  return Boolean(here) && !sameDir(mainOf(here), here) && sameDir(mainOf(here), mainOf(root));
}

const expand = (p, base) => path.resolve(base, p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);
function sameDir(a, b) {
  const real = (d) => { try { return fs.realpathSync(d); } catch (_) { return path.resolve(d); } };
  return real(a) === real(b);
}

module.exports = { VERSION, isVersion, compareVersions, minimumVersion, behind, UPDATE, FILE, CLIENT, HANDOFF, handoff, SPECS, specs, holdsSpec, LEARNED, learned, LADDER, INHERIT, SESSIONS, readJson, project, setUp, hasClient, client, checkCommand, checkOfChange, proof, language, languageLine, userFile, userFileNamed, agentModels, modelProblem, second, models, launchLines, forWork, covers, expand, product, repoOf, home, homeOf, link, linked, desk, inCopy, mainOf, sameDir, worktree, WORKTREE, land, LAND, LOCAL_MERGE, ports, PORT_NAME, isPort };
