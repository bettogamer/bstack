#!/usr/bin/env node
'use strict';
// bstack · writes down that a project uses bstack: `.claude/bstack.json`, from what the project
// already has. It looks before it asks: the package.json, the folders, the names of the code. What it could not see it names, with the flag that answers it.
//
//   node setup.js [--repo <dir>]                       says what it sees and what it would write
//   node setup.js --write [--repo <dir>]               writes the file
//       [--product <dir>] [--specs <dir>] [--code-language en] [--screen-languages es,en]
//       [--minimum-version 0.35.0]                   the oldest bstack the project works with, when it is not the one that writes the file
//       [--client [<folder>]]                        the project has a client; the record goes in docs/client, or there
//       [--handoff <folder>]                         where the note of a pause is kept, when it is not docs/handoff
//       [--worktree never|when-needed|always]        when a change is built in a copy of its own (worktree.js)
//       [--land pull-request|local-merge]            how a change reaches its base branch: a pull request, or a merge on this machine (pr.js)
//       [--ports E2E_PORT=3100,API_PORT=43100]       the ports its check and its proof take, each under the variable that changes it
//       [--fixed-ports DB_PORT=54329]                the ones written in the code, that no variable changes
//       an addon, proven in the game:  [--proof-script <file>] [--proof-clients forever,retail]
//                                      [--proof-deploy "<command with {client}>"] [--proof-reader "<command with {client} and {script}>"]
//   node setup.js models [--repo <dir>]                the model of every session and agent, and who names it
//   node setup.js models --user spec=opus builder=     writes in the file of the person (an empty value removes)
//   node setup.js models --project builder=sonnet      writes in the file of the project
//
// The ports are looked for in the code: a variable with a number to fall back on
// (`process.env.E2E_PORT ?? 3100`, `${API_PORT:-43100}`) and a constant (`const DB_PORT = 54329`).
// Only the ones seen in a test or in the configuration of a test runner are written: a port of
// development is not one the check takes. `--write` also writes them in the file of the machine
// (lib/ports.js), and says which ones a folder of another project already holds.
// The file says the oldest bstack the project works with (`minimumVersion`), and a run that
// changes anything else in the file raises it to the bstack that writes it: what this one wrote,
// an older one may not read. It is never lowered, unless `--minimum-version` says so.
// It can be run again: what the file already says wins over what is seen, and a flag wins over both.
// The file is the switch: with none, the rules of a pull request and the notice of a session say
// nothing in that project (lib/config.js).
// Exit code: 0 when it could say or write; 1 when it refused.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const checks = require('./check.js');
const config = require('./lib/config.js');
const tech = require('./lib/tech.js');
const ports = require('./lib/ports.js');
const { list } = require('./lib/copies.js');
const windows = require('./lib/window.js');

const USAGE = 'usage: setup.js [--write] [--minimum-version <x.y.z>] [--product <dir>] [--specs <dir>] [--code-language <code>] [--screen-languages <code,code>] [--client [<folder>]] [--handoff <folder>] [--worktree <never|when-needed|always>] [--land <pull-request|local-merge>] [--ports <NAME=port,...>] [--fixed-ports <name=port,...>] [--proof-script <file>] [--proof-clients <name,name>] [--proof-deploy <command>] [--proof-reader <command>] [--repo <dir>] | setup.js models [--user|--project] [<name>=<model> ...] [--repo <dir>]';
const ORDER = ['minimumVersion', 'product', 'specs', 'handoff', 'learned', 'language', 'client', 'check', 'proof', 'fix', 'design', 'worktree', 'land', 'ports', 'models'];
const STEPS = ['spec', 'build', 'review', 'proof', 'pr', 'screen-review'];
const CODE = /\.(tsx?|jsx?|mjs|cjs|vue|svelte|py|rb|go|rs|java|kt|swift|lua|php|cs|sql)$/;
const NOT_OURS = /(^|\/)(node_modules|vendor|libs|dist|build|\.claude|test-results)\//;
const SHELLS = /(^|\/)(index\.html|app\.html|layout\.[jt]sx?|_document\.[jt]sx?|__root\.[jt]sx?|root\.[jt]sx?|app\.vue|\+layout\.svelte)$/i;
const LOCALE_FILE = /(^|\/)([a-z]{2})(?:[-_][A-Za-z]{2})?\.(json|ya?ml|po|arb)$/;
const LOCALE_DIR = /(^|\/)(?:locales?|i18n|messages|lang|translations)\/([a-z]{2})(?:[-_][A-Za-z]{2})?\//;
// The script file ProvingGrounds loads, by the name of its template, and the script that copies
// an addon into the game.
const PG_SCRIPT = /(^|\/)PGPull\.lua$/;
const DEPLOY_SCRIPT = /(^|\/)scripts\/deploy(?:[-_]local)?\.ps1$/i;
const POWERSHELL = 'powershell -NoProfile -ExecutionPolicy Bypass -File ';
// Where a port of the check is written: a test, or the configuration of what runs the tests.
const TEST_PLACE = /(^|\/)(e2e|tests?|__tests__|contract|cypress)\/|\.(test|spec)\.[a-z]+$|(^|\/)(playwright|cypress|vitest|jest|wdio)[^/]*\.config\.[a-z]+$/i;
const PORT_FILE = /\.(tsx?|jsx?|mjs|cjs|mts|cts|sh|bash|ya?ml|json|env|example)$|(^|\/)\.env[^/]*$/;
// `process.env.E2E_PORT ?? '3100'`, `Number(process.env.E2E_PORT) || 3100`, `${API_PORT:-43100}`.
const PORT_VARIABLE = [
  /process\.env(?:\.|\[['"])([A-Z_][A-Z0-9_]*PORT[A-Z0-9_]*)(?:['"]\])?\s*\)?\s*(?:\?\?|\|\|)\s*['"`]?(\d{2,5})\b/g,
  /\$\{([A-Z_][A-Z0-9_]*PORT[A-Z0-9_]*):-(\d{2,5})\}/g,
];
// `const DB_PORT = 54329;`: a number nothing outside the file changes.
const PORT_CONSTANT = /\b(?:const|let|var)\s+([A-Za-z_]*PORT[A-Za-z0-9_]*)\s*=\s*(\d{2,5})\s*;?\s*(?:\/\/.*)?$/gm;
const SAMPLE = 40;
const ENOUGH = 5;
// Words that show the language of the names of a project. The Spanish ones were chosen after
// reading the names Briefly had on 2026-12-19, before its code moved to English: measured there
// (82 names against 16), on Briefly after (0 against 102) and on DNexus (1 against 241).
const WORDS = {
  es: 'de del las los por para con sin crear editar agregar eliminar borrar guardar buscar listar cargar enviar obtener mostrar actualizar archivar entrar salir usuario usuarios cliente clientes proyecto proyectos fecha fechas nombre lista formulario pagina paginas inicio cuenta cuentas contrasena enlace enlaces persona personas accion acciones estado tabla fila filas boton pedido pedidos precio precios producto productos venta ventas compra compras prueba pruebas datos ajustes configuracion componentes servicios utilidades rutas etiqueta etiquetas dialogo dialogos barra fuentes migraciones',
  en: 'of the for with from and create edit add delete remove save search list load send get show update archive login logout user users client clients project projects date dates name form page pages home account accounts password link links person people action actions state status table row rows button order orders price prices product products sale sales test tests data settings config components services utils routes label labels dialog dialogs bar fonts migrations index layout',
};
const MARKS = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, new Set(v.split(' '))]));

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const filled = (v) => typeof v === 'string' && v.trim() !== '';
const unix = (p) => p.split(path.sep).join('/');
const refused = (why) => ({ code: 1, lines: ['Setup: NOT WRITTEN - ' + why] });

function parseArgs(argv) {
  const pairs = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => [x.slice(0, x.indexOf('=')).trim(), Number(x.slice(x.indexOf('=') + 1))]);
  const o = { command: null, repo: process.cwd(), write: false, minimum: null, product: null, specs: null, code: null, screens: null, client: null, handoff: null, worktree: null, land: null, ports: null, fixedPorts: null, proofScript: null, proofClients: null, proofDeploy: null, proofReader: null, user: false, project: false, sets: [], unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = argv[++i];
    else if (a === '--write') o.write = true;
    else if (a === '--minimum-version') o.minimum = argv[++i] || '';
    else if (a === '--product') o.product = argv[++i];
    else if (a === '--specs') o.specs = argv[++i];
    else if (a === '--code-language') o.code = argv[++i];
    else if (a === '--screen-languages') o.screens = String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean);
    else if (a === '--client') o.client = argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    else if (a === '--handoff') o.handoff = argv[++i];
    else if (a === '--worktree') o.worktree = argv[++i] || '';
    else if (a === '--land') o.land = argv[++i] || '';
    else if (a === '--ports') o.ports = pairs(argv[++i]);
    else if (a === '--fixed-ports') o.fixedPorts = pairs(argv[++i]);
    else if (a === '--proof-script') o.proofScript = argv[++i];
    else if (a === '--proof-clients') o.proofClients = String(argv[++i] || '').split(',').map((x) => x.trim()).filter(Boolean);
    else if (a === '--proof-deploy') o.proofDeploy = argv[++i];
    else if (a === '--proof-reader') o.proofReader = argv[++i];
    else if (a === '--user') o.user = true;
    else if (a === '--project') o.project = true;
    else if (a.startsWith('--')) o.unknown.push(a);
    else if (o.command === null && a === 'models') o.command = a;
    else if (o.command === 'models' && a.includes('=')) o.sets.push([a.slice(0, a.indexOf('=')).trim(), a.slice(a.indexOf('=') + 1).trim()]);
    else o.unknown.push(a);
  }
  return o;
}

function tracked(root) {
  const r = spawnSync(bin('git'), ['-c', 'core.quotepath=off', 'ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
}

// The names a person gave in the code of a project: folders and files, without what is not theirs.
function ownNames(files) {
  const names = new Set();
  for (const f of files) {
    if (!CODE.test(f) || NOT_OURS.test('/' + f)) continue;
    for (const s of f.split('/')) names.add(s.replace(/\.[^.]+$/, '').replace(/\.(test|spec|d)$/, ''));
  }
  return [...names];
}

// The language the names of the code are written in: { code, counts, sample }. `code` is null
// when the names do not say it clearly; the sample is then for someone to read.
function codeLanguage(files) {
  const names = ownNames(files);
  const counts = { es: 0, en: 0 };
  const telling = [];
  for (const n of names) {
    const words = n.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    let told = false;
    for (const k of Object.keys(MARKS)) if (words.some((w) => MARKS[k].has(w))) { counts[k]++; told = true; }
    if (told) telling.push(n);
  }
  let code = null;
  if (counts.es >= ENOUGH && counts.es >= 2 * counts.en) code = 'es';
  else if (counts.en >= ENOUGH && counts.es * 10 <= counts.en) code = 'en';
  const rest = names.filter((n) => !telling.includes(n));
  return { code, counts, names: names.length, sample: telling.concat(rest).slice(0, SAMPLE) };
}

// The languages of what a person reads, and where each was seen: [{ code, where }].
function screenLanguages(root, files) {
  const seen = new Map();
  const add = (code, where) => { const c = code.toLowerCase(); if (!seen.has(c)) seen.set(c, where); };
  for (const f of files) {
    if (NOT_OURS.test('/' + f)) continue;
    if (SHELLS.test(f)) {
      let text = '';
      try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch (_) { text = ''; }
      const m = text.match(/<html[^>]*\blang=["']([a-zA-Z]{2})(?:-[a-zA-Z]{2,4})?["']/);
      if (m) add(m[1], '<html lang> in ' + f);
    }
  }
  for (const f of files) {
    if (NOT_OURS.test('/' + f) || /(^|\/)(package|tsconfig|components)\b[^/]*\.json$/.test(f)) continue;
    const m = f.match(LOCALE_DIR) || (/(^|\/)(?:locales?|i18n|messages|lang|translations)\//.test(f) || /\.(po|arb)$/.test(f) || /(^|\/)[a-z]{2}\.json$/.test(f) ? f.match(LOCALE_FILE) : null);
    if (m) add(m[2], f);
  }
  for (const f of files) {
    if (!/\.toc$/i.test(f) || NOT_OURS.test('/' + f)) continue;
    let text = '';
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch (_) { text = ''; }
    if (/^## (?:Title|Notes):/m.test(text)) add('en', '`## Title` or `## Notes` in ' + f);
    for (const m of text.matchAll(/^## (?:Title|Notes)-([a-z]{2})[A-Z]{2}:/gm)) add(m[1], '`' + m[0].slice(3, -1) + '` in ' + f);
  }
  return [...seen].map(([code, where]) => ({ code, where }));
}

// What kind of project a repository is, in words, or null. lib/tech.js decides which.
function kind(root) {
  const is = tech.of(root);
  if (is === tech.WEB) return tech.WORDS[is] + ' (its package.json declares ' + [tech.QUICK, tech.FULL].filter((s) => typeof tech.scripts(root)[s] === 'string').join(' and ') + ')';
  if (is === tech.WOW) return tech.WORDS[is] + ' (' + tech.tocs(root).join(', ') + ')';
  return null;
}

// What the files of an addon say about how it is proven in the game: the script file
// ProvingGrounds loads, the script that deploys, and the line of AGENTS.md that names the reader
// of the bench. { script, clients, deploy, reader, from: { clients, deploy, reader } }; a thing
// it did not see is null, and `clients` an empty list.
function addonProof(root, files) {
  const read = (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch (_) { return ''; } };
  const out = { script: files.find((f) => PG_SCRIPT.test(f) && !NOT_OURS.test('/' + f)) || null, clients: [], deploy: null, reader: null, from: {} };
  let first = null;
  for (const doc of ['AGENTS.md', 'CLAUDE.md']) {
    for (const line of read(doc).split(/\r?\n/)) {
      const file = line.match(/-File\s+([^\s`]*read-pg\.ps1)/);
      const addon = line.match(/-Addon\s+([A-Za-z0-9_]+)/);
      if (!file || !addon) continue;
      out.reader = POWERSHELL + file[1] + ' -Flavor {client} -Brief -Addon ' + addon[1] + ' -Script {script}';
      out.from.reader = 'the line of ' + doc + ' that names read-pg.ps1';
      first = ((line.match(/-Flavor\s+([A-Za-z]+)/) || [])[1] || '').toLowerCase() || null;
      break;
    }
    if (out.reader) break;
  }
  const deploy = files.find((f) => DEPLOY_SCRIPT.test(f));
  if (deploy) {
    const text = read(deploy);
    out.deploy = POWERSHELL + deploy + (/\$Flavor\b/.test(text) ? ' -Flavor {client}' : '');
    out.from.deploy = deploy;
    // The clients it can copy to: the values its `-Flavor` takes. `both` is two of them, not a third.
    out.clients = ((text.match(/ValidateSet\(([^)]*)\)/) || [])[1] || '').split(',').map((s) => s.replace(/["'\s]/g, '').toLowerCase()).filter((s) => s && s !== 'both');
    if (out.clients.length) out.from.clients = 'the values `-Flavor` takes in ' + deploy;
  }
  // The client the reader is asked about comes first: it is the one the project proves on.
  if (first) { out.clients = [first].concat(out.clients.filter((c) => c !== first)); out.from.clients = (out.from.clients ? out.from.clients + ', and ' : '') + 'the client ' + out.from.reader + ' asks about, first'; }
  return out;
}

// The ports the code of a product names: { variable: [{ name, port, where, test }], constant: [...] }.
// One line for each name and number, with the first file it was seen in; `test` says a test or
// the configuration of a test runner names it.
function seenPorts(root, files) {
  const found = { variable: new Map(), constant: new Map() };
  const note = (kind, name, port, where) => {
    if (!config.isPort(port)) return;
    const key = name + '=' + port;
    const had = found[kind].get(key);
    if (!had) found[kind].set(key, { name, port, where, test: TEST_PLACE.test(where) });
    else if (!had.test && TEST_PLACE.test(where)) Object.assign(had, { where, test: true });
  };
  for (const f of files) {
    if (!PORT_FILE.test(f) || NOT_OURS.test('/' + f) || /(^|\/)(pnpm-lock\.yaml|package-lock\.json)$/.test(f)) continue;
    let text = '';
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch (_) { continue; }
    if (text.length > 512 * 1024 || !/PORT/i.test(text)) continue;
    for (const re of PORT_VARIABLE) for (const m of text.matchAll(re)) note('variable', m[1], Number(m[2]), f);
    for (const m of text.matchAll(PORT_CONSTANT)) note('constant', m[1], Number(m[2]), f);
  }
  return { variable: [...found.variable.values()], constant: [...found.constant.values()] };
}

// `skip` names the steps this project needs no recipe for.
function recipes(here, skip = []) {
  let names = [];
  try { names = fs.readdirSync(path.join(here, '.claude', 'skills')); } catch (_) { names = []; }
  const found = [];
  const missing = [];
  for (const step of STEPS.filter((s) => !skip.includes(s))) {
    const hit = names.find((n) => n.startsWith(step + '-'));
    if (hit) found.push(hit);
    else missing.push(step + '-<app>');
  }
  return { found, missing };
}

const hasSpec = (dir) => { try { return fs.readdirSync(dir).some((n) => n.endsWith('.md') && /^Spec:\s/m.test(fs.readFileSync(path.join(dir, n), 'utf8'))); } catch (_) { return false; } };

// Everything the report says and the file `--write` would write: { code, lines, file, unseen, same }.
function look(o) {
  const here = checks.repoRoot(path.resolve(o.repo));
  if (!here) return refused(path.resolve(o.repo) + ' is not inside a git repository. Run it in the repository sessions open in.');
  if (o.unknown.length) return refused('"' + o.unknown.join(' ') + '" is not something this script takes. ' + USAGE);
  const own = config.project(here);
  const of = own.setUp ? null : config.linked(here);
  if (of && !of.why) return refused(here + ' is the product of the project in ' + of.dir + ', whose ' + config.FILE + ' says everything bstack reads here. Run this with --repo ' + of.dir + ': a file written here would be in the repository of the product.');
  if (own.error) return refused(path.join(here, own.named) + ' cannot be read (' + own.error + '). Fix the file, or delete it and run this again: nothing is written over a file that cannot be read.');
  const had = own.values;
  const lines = ['Project: ' + here + (own.setUp ? ' - set up, from ' + config.FILE : ' - not set up: it has no ' + config.FILE)];
  const file = {};
  const unseen = [];

  // The product.
  const productNamed = filled(o.product) ? o.product.trim() : filled(had.product) ? had.product.trim() : null;
  const product = productNamed ? checks.repoRoot(config.expand(productNamed, here)) : here;
  if (productNamed && !product) return refused('the product "' + productNamed + '" is not a git repository (looked in ' + config.expand(productNamed, here) + '). Give the folder of the code with --product <dir>.');
  if (productNamed && path.resolve(product) !== here) file.product = productNamed;
  const files = tracked(product);
  const what = kind(product);
  lines.push('Product: ' + product + (what ? ' - ' + what : ' - ' + tech.NEITHER + ': ' + tech.NO_ROUTE));
  if (!what && !productNamed) unseen.push('where the code is, if it is another repository: --product <dir>');

  // The specs.
  const specsNamed = filled(o.specs) ? o.specs.trim() : filled(had.specs) ? had.specs.trim() : hasSpec(path.join(here, 'docs', 'specs')) ? 'docs/specs' : null;
  if (specsNamed) { file.specs = specsNamed; lines.push('Specs: ' + specsNamed + (filled(o.specs) || filled(had.specs) ? '' : ' (seen: it holds a spec)')); } else { lines.push('Specs: none seen. `write-spec` says where when it writes the first one.'); }

  // The note of a pause. The folder is written only when it is not the usual one.
  const handoffNamed = filled(o.handoff) ? o.handoff.trim() : filled(had.handoff) ? had.handoff.trim() : null;
  if (handoffNamed) {
    const folder = unix(path.relative(here, path.resolve(here, handoffNamed)));
    if (!folder || folder.startsWith('..') || path.isAbsolute(folder)) return refused('the note of a pause travels with this repository, and "' + handoffNamed + '" is not a folder of it. Give it from the root: --handoff docs/handoff.');
    if (folder !== config.HANDOFF) file.handoff = folder;
  }
  lines.push('Handoff: ' + (file.handoff || config.HANDOFF + ' (the usual folder; --handoff <folder> names another)') + '. The note a session leaves when it stops before its work is done goes there, one per change (`pause.js`).');

  // The languages.
  const language = {};
  const hadLang = isObject(had.language) ? had.language : {};
  const read = codeLanguage(files);
  if (filled(o.code)) language.code = o.code.trim();
  else if (filled(hadLang.code)) language.code = hadLang.code.trim();
  else if (read.code) language.code = read.code;
  if (language.code) {
    const how = filled(o.code) ? 'told' : filled(hadLang.code) ? 'the file says so' : 'seen in the names of ' + read.names + ' files and folders: ' + read.counts.en + ' tell English, ' + read.counts.es + ' tell Spanish';
    lines.push('Code: ' + language.code + ' (' + how + ')' + (language.code === 'en' ? '' : '. bstack writes code in English unless the project says another: this one does, and it is noted as it is. Nothing here proposes to move it.'));
  } else if (read.names === 0) {
    language.code = 'en';
    lines.push('Code: en (there is no code yet: English, as in every project that does not say another)');
  } else {
    lines.push('Code: NOT SEEN - the names do not say it clearly (' + read.counts.en + ' tell English, ' + read.counts.es + ' tell Spanish, of ' + read.names + '). Read these and say it with --code-language <code>: ' + read.sample.join(', '));
    unseen.push('the language of the code: --code-language <code>');
  }
  const screens = o.screens && o.screens.length ? o.screens.map((code) => ({ code, where: 'told' })) : Array.isArray(hadLang.screens) && hadLang.screens.some(filled) ? hadLang.screens.filter(filled).map((code) => ({ code: code.trim(), where: 'the file says so' })) : screenLanguages(product, files);
  if (screens.length) {
    language.screens = screens.map((s) => s.code);
    lines.push('Screens: ' + screens.map((s) => s.code + ' (' + s.where + ')').join(', '));
  } else {
    lines.push('Screens: NOT SEEN - nothing in the code says which languages a person reads it in. Ask the owner and say it with --screen-languages <code,code>.');
    unseen.push('the languages of the screens: --screen-languages <code,code>');
  }
  if (Object.keys(language).length) file.language = language;

  // The client.
  let paths = config.client(here);
  const record = ['said', 'questions'].filter((k) => fs.existsSync(path.join(here, paths[k])));
  if (filled(o.client)) {
    const folder = unix(path.relative(here, path.resolve(here, o.client.trim())));
    if (!folder || folder.startsWith('..') || path.isAbsolute(folder)) return refused('the record of the client is kept in a folder of this repository, and "' + o.client + '" is not one. Give it from the root: --client docs/client.');
    if (record.length && folder !== paths.evidence) return refused('the record of the client is already written in ' + record.map((k) => paths[k]).join(' and ') + ', and nothing here moves it to ' + folder + '. Move the files and name them under `client` in ' + config.FILE + '.');
    if (!record.length) paths = { evidence: folder, said: folder + '/said.md', questions: folder + '/questions.md' };
  }
  if (o.client || config.hasClient(here) || record.length) {
    file.client = paths;
    lines.push('Client: ' + paths.evidence + ' (' + (record.length ? record.map((k) => paths[k]).join(', ') : 'no record written yet') + ')');
  } else {
    lines.push('Client: none (no record in ' + paths.evidence + '). If the project has one: --client.');
  }

  // How a change is proven, where the technology cannot say all of it: an addon is proven by the
  // owner in the game, and the script only knows which file, which clients and which commands.
  const hadProof = isObject(had.proof) ? had.proof : {};
  const told = filled(o.proofScript) || (o.proofClients && o.proofClients.length) || filled(o.proofDeploy) || filled(o.proofReader);
  if (tech.of(product) === tech.WOW || told) {
    const seen = tech.of(product) === tech.WOW ? addonProof(product, files) : { script: null, clients: [], deploy: null, reader: null, from: {} };
    const proof = { driver: filled(hadProof.driver) ? hadProof.driver.trim() : tech.DRIVERS[tech.WOW] };
    const how = {};
    const pick = (key, flag, was, saw, from) => {
      if (flag) { proof[key] = flag; how[key] = 'told'; } else if (was) { proof[key] = was; how[key] = 'the file says so'; } else if (saw) { proof[key] = saw; how[key] = 'seen: ' + from; }
    };
    pick('script', filled(o.proofScript) ? o.proofScript.trim() : null, filled(hadProof.script) ? hadProof.script.trim() : null, seen.script, 'the script file of ProvingGrounds');
    pick('clients', o.proofClients && o.proofClients.length ? o.proofClients : null, Array.isArray(hadProof.clients) && hadProof.clients.some(filled) ? hadProof.clients.filter(filled).map((c) => c.trim()) : null, seen.clients.length ? seen.clients : null, seen.from.clients);
    pick('deploy', filled(o.proofDeploy) ? o.proofDeploy.trim() : null, filled(hadProof.deploy) ? hadProof.deploy.trim() : null, seen.deploy, seen.from.deploy);
    pick('reader', filled(o.proofReader) ? o.proofReader.trim() : null, filled(hadProof.reader) ? hadProof.reader.trim() : null, seen.reader, seen.from.reader);
    for (const k of Object.keys(hadProof)) if (!(k in proof)) proof[k] = hadProof[k];
    file.proof = proof;
    lines.push('Proof: ' + proof.driver + (proof.driver === tech.DRIVERS[tech.WOW] ? ', the owner walks a script in the game and the reader of ProvingGrounds gives the verdict' : '') + '. Paths and commands are from the root of the product.');
    if (proof.script) lines.push('  script   ' + proof.script + ' (' + how.script + ')');
    else { lines.push('  script   NOT SEEN - no script file of ProvingGrounds (a `PGPull.lua`, copied from its template and named in the .toc). A proof in the game needs one: --proof-script <file>.'); unseen.push('the script file ProvingGrounds loads: --proof-script <file>'); }
    if (proof.clients) lines.push('  clients  ' + proof.clients.join(', ') + ' (' + how.clients + '). A proof runs on ' + proof.clients[0] + ' unless it is told another.');
    else { lines.push('  clients  NOT SEEN - which clients of the game the addon is proven on, the usual one first: --proof-clients <name,name>.'); unseen.push('the clients of the game, the usual one first: --proof-clients <name,name>'); }
    if (proof.deploy) lines.push('  deploy   ' + proof.deploy + ' (' + how.deploy + ')');
    else { lines.push('  deploy   NOT SEEN - the command that copies the addon into one client, with {client} where its name goes: --proof-deploy "<command>".'); unseen.push('the command that deploys to a client: --proof-deploy "<command with {client}>"'); }
    if (proof.reader) lines.push('  reader   ' + proof.reader + ' (' + how.reader + ')');
    else { lines.push('  reader   NOT SEEN - the command that reads the verdict of one script from one client, with {client} and {script}: --proof-reader "<command>". The AGENTS.md of an addon registered in ProvingGrounds names it.'); unseen.push('the command that reads the verdict of a script: --proof-reader "<command with {client} and {script}>"'); }
  } else if (had.proof !== undefined) {
    file.proof = had.proof;
    lines.push('Proof: ' + JSON.stringify(had.proof) + ' (kept)');
  }

  // What only the owner writes: kept as it is.
  for (const k of ['check', 'fix', 'design']) if (had[k] !== undefined) { file[k] = had[k]; lines.push(k[0].toUpperCase() + k.slice(1) + ': ' + JSON.stringify(had[k]) + ' (kept)'); }

  // When a change gets a copy of its own. Written only when somebody chose it.
  const chosen = o.worktree !== null ? o.worktree.trim() : had.worktree;
  if (o.worktree !== null && !config.WORKTREE.includes(chosen)) return refused('--worktree is ' + config.WORKTREE.join(', ') + ', and "' + chosen + '" is none of them.');
  const copies = { never: 'one change at a time, in the main checkout', 'when-needed': 'a change gets a copy of its own only while another is under way in the main checkout', always: 'every change is built in a copy of its own, and the main checkout stays on its base branch' };
  if (config.WORKTREE.includes(chosen)) {
    file.worktree = chosen;
    lines.push('Worktree: ' + chosen + ' (' + (o.worktree !== null ? 'told' : 'the file says so') + '): ' + copies[chosen] + '.');
  } else {
    lines.push('Worktree: when-needed (what a project that names nothing gets): ' + copies['when-needed'] + '. --worktree <always|never> chooses another.' + (chosen === undefined ? '' : ' Left out: ' + JSON.stringify(chosen) + ', which is none of ' + config.WORKTREE.join(', ') + '.'));
  }

  // How a change reaches its base branch. Written only when somebody chose it.
  const lands = o.land !== null ? o.land.trim() : had.land;
  if (o.land !== null && !config.LAND.includes(lands)) return refused('--land is ' + config.LAND.join(' or ') + ', and "' + lands + '" is neither.');
  const routes = { 'pull-request': 'a change is pushed and opened as a pull request on GitHub, where its checks run, and the owner merges it there', 'local-merge': 'a change is merged into its base branch on this machine when the owner asks, with nothing pushed and no pull request; the full check is owed until it runs before anything is published' };
  if (config.LAND.includes(lands)) {
    file.land = lands;
    lines.push('Land: ' + lands + ' (' + (o.land !== null ? 'told' : 'the file says so') + '): ' + routes[lands] + '.');
  } else {
    lines.push('Land: pull-request (what a project that names nothing gets): ' + routes['pull-request'] + '. --land local-merge is for one person who works alone, with no one to read a pull request.' + (lands === undefined ? '' : ' Left out: ' + JSON.stringify(lands) + ', which is neither ' + config.LAND.join(' nor ') + '.'));
  }

  // The ports the check and the proof take. A file that already lists them is the list: what is
  // seen and not in it is named, never added, because leaving one out is a choice too. A flag
  // wins over both; a name seen with two numbers is left for a person to say.
  const listed = isObject(had.ports);
  const hadPorts = isObject(had.ports) ? had.ports : {};
  const hadFixed = isObject(hadPorts.fixed) ? hadPorts.fixed : {};
  for (const [flag, given] of [['--ports', o.ports], ['--fixed-ports', o.fixedPorts]]) {
    const wrong = (given || []).find(([n, p]) => !n || !config.isPort(p) || (flag === '--ports' && !config.PORT_NAME.test(n)));
    if (wrong) return refused(flag + ' takes <NAME>=<port>, separated by commas' + (flag === '--ports' ? ', each name the environment variable that changes that port' : '') + ', and "' + wrong[0] + '=' + wrong[1] + '" is not one.');
  }
  const seen = seenPorts(product, files);
  const inTests = (list) => list.filter((p) => p.test);
  const twice = (list) => new Set(list.filter((p, i) => list.some((q, j) => j !== i && q.name === p.name)).map((p) => p.name));
  const unsure = listed ? new Set() : twice(inTests(seen.variable));
  const env = {};
  const fixed = {};
  const how = {};
  if (!listed) for (const p of inTests(seen.variable)) if (!unsure.has(p.name)) { env[p.name] = p.port; how[p.name] = 'seen in ' + p.where; }
  for (const [k, v] of Object.entries(hadPorts)) if (config.PORT_NAME.test(k) && config.isPort(v)) { env[k] = v; how[k] = 'the file says so'; }
  for (const [k, v] of o.ports || []) { env[k] = v; how[k] = 'told'; }
  // A constant that only repeats the number a variable falls back on is that variable, not a port of its own.
  if (!listed) for (const p of inTests(seen.constant)) if (!Object.values(env).includes(p.port) && !(p.name in env)) { fixed[p.name] = p.port; how[p.name] = 'seen in ' + p.where; }
  for (const [k, v] of Object.entries(hadFixed)) if (filled(k) && config.isPort(v)) { fixed[k] = v; how[k] = 'the file says so'; }
  for (const [k, v] of o.fixedPorts || []) { fixed[k] = v; how[k] = 'told'; }
  for (const k of Object.keys(fixed)) if (k in env) delete fixed[k];
  const declared = { env, fixed };
  if (Object.keys(env).length || Object.keys(fixed).length) {
    file.ports = Object.assign({}, env, Object.keys(fixed).length ? { fixed } : {});
    lines.push('Ports: the ones the check and the proof take. The main checkout keeps them; every copy gets its own, ' + ports.STEP + ' apart, that no copy of any project on this machine holds (`worktree.js add`).');
    for (const [k, v] of Object.entries(env)) lines.push('  ' + k + '=' + v + ' (' + how[k] + ')');
    for (const [k, v] of Object.entries(fixed)) lines.push('  ' + k + ' ' + v + ' (' + how[k] + ') - FIXED: no variable changes it, so two copies cannot run what takes it at the same time. Making it a variable is a change of the product.');
    const high = Object.entries(env).concat(Object.entries(fixed)).filter(([, v]) => v >= ports.HANDED_OUT).map(([k, v]) => v + ' (' + k + ')');
    if (high.length) lines.push('  Note: ' + high.join(', ') + ' ' + (high.length === 1 ? 'is' : 'are') + ' in the range the system hands out to any program (' + ports.HANDED_OUT + ' and up): one can be taken by chance. A number under ' + ports.HANDED_OUT + ' is not.');
    for (const s of ports.shared(product, declared, o.env)) lines.push('  Note: ' + s.port + ' (' + s.name + ') is also ' + s.theirs + ' of ' + s.dir + ': the two cannot run at the same time. Which of the two moves is the owner\'s to say.');
  } else {
    lines.push('Ports: none seen in a test or in the configuration of a test runner. If the check or the proof takes one: --ports <NAME=port,...>, each under the variable that changes it.');
  }
  if (unsure.size) { lines.push('  NOT WRITTEN - seen with two numbers: ' + inTests(seen.variable).filter((p) => unsure.has(p.name)).map((p) => p.name + '=' + p.port + ' (' + p.where + ')').join(', ') + '. Say which with --ports.'); unseen.push('the number of ' + [...unsure].join(', ') + ': --ports <NAME=port>'); }
  const all = Object.values(env).concat(Object.values(fixed));
  const left = listed ? inTests(seen.variable).concat(inTests(seen.constant)).filter((p) => !(p.name in env) && !(p.name in fixed) && !all.includes(p.port)) : [];
  if (left.length) lines.push('  Seen in the tests and not in the file: ' + left.map((p) => p.name + ' ' + p.port + ' (' + p.where + ')').join(', ') + '. The file is the list: add one with --ports, or with --fixed-ports when no variable changes it.');
  const apart = seen.variable.filter((p) => !p.test && !(p.name in env)).concat(seen.constant.filter((p) => !p.test && !(p.name in fixed) && !Object.values(env).includes(p.port)));
  if (apart.length) lines.push('  Also in the code, outside the tests, and not written: ' + apart.slice(0, 12).map((p) => p.name + ' ' + p.port + ' (' + p.where + ')').join(', ') + (apart.length > 12 ? ' and ' + (apart.length - 12) + ' more' : '') + '. A port of development is not one the check takes; if the proof starts the application on one, add it with --ports.');

  // The models: one equal to the default is left out, so that the file of the person and a
  // later default still reach this project.
  if (isObject(had.models)) {
    const base = Object.assign({}, config.SESSIONS, config.agentModels());
    const kept = {};
    const same = [];
    const wrong = [];
    for (const [name, value] of Object.entries(had.models)) {
      if (!(name in base)) wrong.push(name + ' (no session or agent of bstack has that name)');
      else if (config.modelProblem(name, value)) wrong.push(name + ' (' + config.modelProblem(name, value) + ')');
      else if (value === base[name]) same.push(name + ': ' + value);
      else kept[name] = value;
    }
    if (Object.keys(kept).length) file.models = kept;
    lines.push('Models: ' + (Object.keys(kept).length ? Object.entries(kept).map(([n, v]) => n + ': ' + (v === '' ? '"" (no line)' : v)).join(', ') + ' (kept)' : 'none of its own') +
      (same.length ? '. Not written, because it is the default: ' + same.join(', ') + '. Named in the file it would win over ' + config.userFileNamed() + '; `setup.js models --project <name>=<model>` writes it when that is what the owner wants' : '') +
      (wrong.length ? '. Left out: ' + wrong.join('; ') : '') + '.');
  } else {
    lines.push('Models: the defaults. `setup.js models` shows them and changes them.');
  }

  const known = new Set(ORDER);
  const other = Object.keys(had).filter((k) => !known.has(k));
  for (const k of other) file[k] = had[k];
  if (other.length) lines.push('Kept as written, though no script reads it: ' + other.join(', ') + '.');

  // An addon proven with ProvingGrounds says how in the file itself: its proof needs no recipe.
  const r = recipes(here, file.proof && file.proof.driver === tech.DRIVERS[tech.WOW] ? ['proof'] : []);
  lines.push('Recipes: ' + (r.found.length ? r.found.join(', ') : 'none') + (r.missing.length ? '. Not written yet: ' + r.missing.join(', ') + '; each step writes its own the first time it runs' : '') + '.');

  const ordered = {};
  for (const k of ORDER.concat(other)) if (file[k] !== undefined) ordered[k] = file[k];

  // The oldest bstack the project works with. A run that changes anything else in the file
  // raises it to this one, which is the one that writes it; it is lowered only when told.
  const has = o.version || config.VERSION;
  const hadMinimum = config.isVersion(had.minimumVersion) ? had.minimumVersion.trim() : null;
  const without = (v) => JSON.stringify(Object.assign({}, v, { minimumVersion: undefined }));
  // What is there and is not a version is taken out, and that is a change too.
  const changes = !own.setUp || without(had) !== without(ordered) || (had.minimumVersion !== undefined && !hadMinimum);
  let minimum = hadMinimum;
  let why = 'the file says so';
  if (o.minimum !== null) {
    minimum = o.minimum.trim();
    if (!config.isVersion(minimum)) return refused('--minimum-version is a version of bstack, three numbers like ' + has + ', and "' + o.minimum + '" is not one.');
    if (config.isVersion(has) && config.compareVersions(has, minimum) < 0) return refused('--minimum-version ' + minimum + ' is newer than the bstack on this machine (' + has + '): nothing could be delivered from here. ' + config.UPDATE);
    why = 'told';
  } else if (changes && config.isVersion(has) && (!hadMinimum || config.compareVersions(hadMinimum, has) < 0)) {
    minimum = has;
    why = (hadMinimum ? 'raised from ' + hadMinimum : 'the bstack on this machine') + ': this run writes the file, and an older bstack may not read what it says';
  }
  if (minimum) {
    lines.push('Version: bstack ' + minimum + ' or newer (' + why + '). A session that opens on an older one is told, and `pr.js` delivers and merges nothing from it.' +
      (had.minimumVersion !== undefined && !hadMinimum ? ' Left out: ' + JSON.stringify(had.minimumVersion) + ', which is not a version.' : ''));
  }
  const written = minimum ? Object.assign({ minimumVersion: minimum }, ordered) : ordered;
  return { code: 0, here, product, lines, file: written, unseen, same: own.setUp && JSON.stringify(had) === JSON.stringify(written) };
}

const pretty = (v) => JSON.stringify(v, null, 2) + '\n';

function setup(o) {
  const seen = look(o);
  if (seen.code !== 0) return seen;
  const lines = seen.lines.slice();
  const target = path.join(seen.here, config.FILE);
  if (seen.unseen.length) lines.push('Not seen (' + seen.unseen.length + '): ' + seen.unseen.join('; ') + '.');
  if (!o.write) {
    lines.push(seen.same ? config.FILE + ' already says this:' : 'It would write ' + config.FILE + ':');
    lines.push.apply(lines, pretty(seen.file).trimEnd().split('\n'));
    lines.push(seen.same ? 'Setup: nothing to write.' : 'Setup: nothing was written. Run it again with --write' + (seen.unseen.length ? ', with what was not seen' : '') + '.');
    return { code: 0, lines, file: seen.file };
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, pretty(seen.file));
  if (config.link(seen.product, seen.here)) {
    lines.push('Copies: ' + config.mainOf(seen.product) + ' now says, in its git directory and only on this machine, that its project is this one: a session opened in it or in a copy of it reads this file.');
    // The copies made before the product knew its project get the window the new ones are made with.
    for (const c of list(seen.product).filter((x) => !x.main && !x.gone)) {
      const w = windows.prepare(c.dir, seen.here, o.env);
      lines.push('Window: ' + w.file + ' opens "' + (c.branch || c.dir) + '" with the recipes' + (w.memory ? '' : ' and the memory') + ' of this project.' + (w.memory ? ' The memory there is not the one of this project: ' + w.memory + '.' : ''));
    }
  }
  // The main checkout of the product holds the ports of the project from now on, in the file of
  // the machine: a copy of any other project is never given one of them.
  if (seen.file.ports) {
    const held = ports.of(config.mainOf(seen.product), seen.here, { env: o.env });
    if (held && !held.problem) lines.push('Ports: written down for ' + held.dir + ' in ' + ports.file(o.env) + ', the file of this machine that says which folder holds which port.');
  }
  lines.push('Setup: WRITTEN - ' + target + '. Nothing was committed: the commit is the owner\'s.' +
    (seen.unseen.length ? ' Still not seen: ' + seen.unseen.join('; ') + '.' : ''));
  lines.push('From now on this project is set up: a session that opens here is told where its work stands, and a pull request of its product waits for a check, a review and a proof.');
  return { code: 0, lines, file: seen.file };
}

// ---------------------------------------------------------------- models

const cell = (s, n) => (String(s) + ' '.repeat(n)).slice(0, n);

function table(here, env) {
  const all = config.models(here, env);
  const user = config.readJson(config.userFile(env));
  const mine = isObject(user.value) && isObject(user.value.models) ? user.value.models : {};
  const own = isObject(config.project(here).values.models) ? config.project(here).values.models : {};
  const show = (v) => (v === undefined ? '-' : v === '' ? '""' : String(v));
  const lines = ['Models for ' + here + ':', '  ' + cell('', 28) + cell('default', 9) + cell('yours', 9) + cell('project', 9) + 'runs on'];
  for (const [name, m] of Object.entries(all)) {
    const session = name in config.SESSIONS;
    const runs = m.model === '' ? 'no `Model:` line' : m.model === config.INHERIT ? 'the model of the session' : m.model + (session && m.second ? ', then ' + m.second : '');
    lines.push('  ' + cell(name + (session ? ' (session)' : ''), 28) + cell(m.base, 9) + cell(show(mine[name]), 9) + cell(show(own[name]), 9) + runs);
  }
  lines.push('Yours: ' + config.userFileNamed(env) + (user.missing ? ' (not written)' : user.error ? ' (cannot be read: ' + user.error + ')' : '') + ', for every project. Project: ' + config.project(here).named + '. The last one that names a model wins.');
  lines.push('A session runs on the model it was opened on: bstack only says which. When that one is not available, the next one down (' + config.LADDER.join(', ') + ').');
  lines.push('Only the defaults are tested. On another model the steps run the same, and nobody measured what a reader finds or a builder builds on it.');
  return lines;
}

function models(o, env = process.env) {
  const at = checks.repoRoot(path.resolve(o.repo));
  const here = at && config.homeOf(at);
  if (o.unknown.length) return refused('"' + o.unknown.join(' ') + '" is not something this script takes. ' + USAGE);
  if (!o.sets.length) {
    if (!here) return refused(path.resolve(o.repo) + ' is not inside a git repository.');
    return { code: 0, lines: table(here, env) };
  }
  if (o.user === o.project) return refused('say where to write: --user (your file, for every project) or --project (the file of this project).');
  const names = Object.keys(config.SESSIONS).concat(Object.keys(config.agentModels()));
  for (const [name, value] of o.sets) {
    if (!names.includes(name)) return refused('"' + name + '" is no session or agent of bstack. They are: ' + names.join(', ') + '.');
    const problem = value === '' ? null : config.modelProblem(name, value);
    if (problem) return refused('"' + name + '=' + value + '": ' + problem + '.');
  }
  let target;
  if (o.project) {
    if (!here) return refused(path.resolve(o.repo) + ' is not inside a git repository.');
    const own = config.project(here);
    if (!own.setUp) return refused(here + ' has no ' + config.FILE + '. `setup.js --write` writes it; then name the model.');
    if (own.error) return refused(path.join(here, config.FILE) + ' cannot be read (' + own.error + '). Fix the file first.');
    target = path.join(here, config.FILE);
  } else {
    target = config.userFile(env);
    const user = config.readJson(target);
    if (user.error || (!user.missing && !isObject(user.value))) return refused(target + ' cannot be read as an object' + (user.error ? ' (' + user.error + ')' : '') + '. Fix the file first: nothing is written over it.');
  }
  const now = config.readJson(target);
  const value = isObject(now.value) ? now.value : {};
  const named = isObject(value.models) ? Object.assign({}, value.models) : {};
  for (const [name, model] of o.sets) { if (model === '') delete named[name]; else named[name] = model; }
  if (Object.keys(named).length) value.models = named; else delete value.models;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, pretty(value));
  const lines = ['Setup: WRITTEN - ' + target + ': ' + o.sets.map(([n, m]) => (m === '' ? n + ' removed' : n + ' on ' + m)).join(', ') + '.'];
  if (here) lines.push.apply(lines, table(here, env));
  return { code: 0, lines };
}

function run(o, env = process.env) {
  return o.command === 'models' ? models(o, env) : setup(o);
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const r = run(parseArgs(process.argv.slice(2)));
  process.stdout.write(r.lines.join('\n') + '\n');
  process.exit(r.code);
}

module.exports = { run, setup, look, models, parseArgs, codeLanguage, screenLanguages, ownNames, recipes, kind, addonProof, seenPorts, CODE, NOT_OURS };
