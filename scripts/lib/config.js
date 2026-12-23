'use strict';
// bstack · the one reader of what a project and its owner wrote down for bstack.
//
// A project says it uses bstack with `.claude/bstack.json` (setup.js writes it). A project that
// has none is not set up: the rules of the owner still run there, and the rules of a pull request
// and the notice of a session say nothing. The two files of before (`bstack-web.json` and
// `bstack-client.json`) are read when the new one is missing, in the shape of the new one, so a
// project that has them is set up and changes nothing the day the plugin is updated.
//
//   { "product": "../shop", "specs": "docs/specs", "handoff": "docs/handoff",
//     "language": { "code": "en", "screens": ["es"] },
//     "client": { "evidence": "docs/client", "said": "docs/client/said.md", "questions": "docs/client/questions.md" },
//     "check": { "command": "make check" },
//     "proof": { "driver": "pg", "script": "Addon/dev/PGPull.lua", "clients": ["forever", "retail"],
//                "deploy": "<command with {client}>", "reader": "<command with {client} and {script}>" },
//     "fix": { "maxLines": 60, "never": ["**/migrations/**"] },
//     "design": { "screens": ["apps/web/src/**"] },
//     "models": { "spec": "opus", "builder": "sonnet" } }
//
// `check` and `proof` are the two things a technology gives a step (lib/tech.js), said by the
// project: another command for its full check, and how its changes are proven. A web project
// needs neither. An addon names under `proof` the script file ProvingGrounds loads, the clients
// of the game it is proven on (the first is the one a proof runs on unless told otherwise), the
// command that deploys to one and the command that reads the verdict of a script from one.
//
// `handoff` is the folder where the note of a pause is kept (pause.js), from the root of the
// repository the session is in: `docs/handoff` when the project names none.
//
// `client` says the project has a client, and where the record of what they said is kept
// (client.js). Without it nothing is asked about a client, unless there is a record already.
//
// Models come in three layers and the last one that names a model wins: the default (of a
// session, here; of an agent, the `model:` of its own file), the file of the person
// (`~/.claude/bstack.json`, for all their projects) and the file of the project.

const fs = require('fs');
const os = require('os');
const path = require('path');

// Written with `/` on every system: these names are printed, and `path.join(dir, FILE)` takes them as they are.
const FILE = '.claude/bstack.json';
const BEFORE = { web: '.claude/bstack-web.json', client: '.claude/bstack-client.json' };
const HANDOFF = 'docs/handoff';
const CLIENT = { evidence: 'docs/client', said: 'docs/client/said.md', questions: 'docs/client/questions.md' };
// From the most capable to the least. The second model of a session is the next one down.
const LADDER = ['fable', 'opus', 'sonnet', 'haiku'];
const INHERIT = 'inherit';
const SESSIONS = { spec: 'fable', build: 'opus' };
const AGENTS_DIR = path.join(__dirname, '..', '..', 'agents');

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const filled = (v) => typeof v === 'string' && v.trim() !== '';

// { value } | { missing: true } | { error }
function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return { missing: true }; }
  try { return { value: JSON.parse(text) }; } catch (e) { return { error: e.message }; }
}

// What the files of before say, in the shape of the new one. null when the project has neither.
function before(dir) {
  const web = readJson(path.join(dir, BEFORE.web));
  const client = readJson(path.join(dir, BEFORE.client));
  if (web.missing && client.missing) return null;
  const values = Object.assign({}, isObject(web.value) ? web.value : {});
  if (isObject(values.models) && 'define' in values.models) {
    const m = Object.assign({}, values.models);
    if (!('spec' in m)) m.spec = m.define;
    delete m.define;
    values.models = m;
  }
  if (isObject(client.value)) values.client = client.value;
  else if (!client.missing) values.client = {};
  return { values, files: [web.missing ? null : BEFORE.web, client.missing ? null : BEFORE.client].filter(Boolean), error: web.error || client.error || null };
}

// What the project in `dir` wrote down: { dir, setUp, named, files, values, error }.
// `named` is the file a message tells the person to look at.
function project(dir) {
  const own = readJson(path.join(dir, FILE));
  if (!own.missing) return { dir, setUp: true, named: FILE, files: [FILE], values: isObject(own.value) ? own.value : {}, error: own.error || (isObject(own.value) ? null : 'it is not an object') };
  const old = before(dir);
  if (old) return { dir, setUp: true, named: old.files[0], files: old.files, values: old.values, error: old.error };
  return { dir, setUp: false, named: FILE, files: [], values: {}, error: null };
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

// The command the project names as its full check, or null: its technology says it then.
function checkCommand(dir) {
  const c = project(dir).values.check;
  return isObject(c) && filled(c.command) ? c.command.trim() : null;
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

// Whether a pull request opened from `root` belongs to a project that is set up: the file is
// in that repository, or in one of `sessions` (the repositories the session is in) and names
// `root` as its product.
function covers(root, sessions) {
  if (setUp(root)) return true;
  for (const dir of sessions) {
    if (!dir) continue;
    const p = project(dir);
    if (!p.setUp) continue;
    if (path.resolve(dir) === path.resolve(root)) return true;
    if (filled(p.values.product) && sameDir(expand(p.values.product, dir), root)) return true;
  }
  return false;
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
// its file names `root` as the product, and `root` otherwise.
function home(root, named, cwd = process.cwd()) {
  if (named) return path.resolve(named);
  if (setUp(root)) return root;
  const here = repoOf(cwd);
  return here && covers(root, [here]) ? here : root;
}

const expand = (p, base) => path.resolve(base, p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);
function sameDir(a, b) {
  const real = (d) => { try { return fs.realpathSync(d); } catch (_) { return path.resolve(d); } };
  return real(a) === real(b);
}

module.exports = { FILE, BEFORE, CLIENT, HANDOFF, handoff, LADDER, INHERIT, SESSIONS, readJson, before, project, setUp, hasClient, client, checkCommand, proof, language, languageLine, userFile, userFileNamed, agentModels, modelProblem, second, models, launchLines, forWork, covers, expand, repoOf, home };
