#!/usr/bin/env node
'use strict';
// bstack · records the verdict of a walk through the running application.
// A walk is done by an agent that did not write the code: it drives the real application against
// the acceptance criteria of the change, on every viewport, and keeps evidence of each one. This
// script does not walk. It opens a run (which code, which criteria, where the evidence goes),
// and when the walk is over it reads the report, refuses one with holes in it, DERIVES the
// verdict from what the report says, and stamps the code that was walked. The agent never
// chooses "pass".
// A walk that would pass is not recorded until every reader of the proof left a reading with no
// holes in it. A reader is a second agent that looks at what the walk captured, and what it finds
// counts for the verdict like what the acceptance-tester found. lib/tech.js says which readers a
// proof has; what each one asks, and when it does not read, is its own (scripts/readers/, whose
// contract is in screen-review.js). When one does not read, the record says why.
//
//   node proof.js start --criteria <file.md> [--project <dir>] [--repo <dir>] [--viewports phone,desktop]
//   node proof.js record [--repo <dir>]
//   node proof.js waive --note "<the owner's reason>" [--repo <dir>]
//   node proof.js --status [--repo <dir>]
//   (a web project, walked by an agent; what an addon has apart is below)
//
// Who proves is the driver (lib/tech.js): what is above is `browser`, the one of a web project.
// With `pg`, the one of an addon, the owner proves the change in the game: they walk a script
// loaded into the test bench (ProvingGrounds) and the reader of the bench says how it went. The
// contract is the same (criteria, evidence of each, a verdict that is derived), with one command
// more and a state in the middle, waiting for a person:
//
//   node proof.js start --criteria <file.md> [--clients retail] [--project <dir>] [--repo <dir>]
//       opens the proof and gives the script its id; the agent then rewrites the script file
//   node proof.js deploy [--repo <dir>]
//       loads the script file with Lua, refuses one the bench or the reading would trip on,
//       runs the deploy command of the project, and leaves the proof waiting for the owner
//   node proof.js record [--repo <dir>]
//       asks the reader for the line of that script: still waiting, a fail with its step, its
//       criterion and the owner's note, or a pass
//   (an addon, proven in the game by the owner; `waive` and `--status` as above)
//
// The script file, the clients and the two commands are `proof` in .claude/bstack.json
// (lib/config.js). A proof runs on the first client the project names unless --clients says
// another. The script file is not code of the product (check.js): rewriting it leaves the check
// standing. A verdict stands for the code that was deployed: `record` refuses another.
//
// A project that lists its ports (`ports` in .claude/bstack.json, lib/ports.js): `start` says the
// ones of the copy that is walked, for whoever starts the application, and names the program
// that already listens on one. It starts nothing and stops nothing.
//
// The criteria are the list or table under the `<!-- bstack:criteria -->` marker of a Markdown
// file, each with an ID (C1, C2, AC-3...). The file may live in another repository. When it is
// a spec (scripts/spec.js), it must be approved and unchanged since, and only the criteria it
// says are proven by a walk are walked.
// What does not stop the change is kept by scripts/notes.js until someone answers it: the
// record of a walk is replaced by the next one.
// Exit code: 0 for PASS and NOTES (and for a start or a waiver that worked), 1 for anything else.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const checks = require('./check.js');
const specs = require('./spec.js');
const builds = require('./build.js');
const notes = require('./notes.js');

const { MARK, parseCriteria } = specs;
const RESULTS = ['met', 'not-met', 'n/a'];
const CLASSES = ['defect', 'design', 'decision'];
const GOOD = ['pass', 'notes', 'waived'];
const DEFAULT_VIEWPORTS = ['phone', 'desktop'];
const config = require('./lib/config.js');
const tech = require('./lib/tech.js');
const ports = require('./lib/ports.js');
const learned = require('./lib/learned.js');
const pg = require('../tech/wow/proof.js');
const BROWSER = tech.DRIVERS[tech.WEB];
const PG = tech.DRIVERS[tech.WOW];
// What an addon adds to the procedure of a proof: read by whoever writes the script.
const IN_GAME = path.join(__dirname, '..', 'tech', 'wow', 'prove-it-works.md');

function dir(root) {
  const d = checks.stampFile(root);
  return d === null ? null : path.dirname(d);
}
const runFile = (root) => path.join(dir(root), 'proof-run.json');
const stampFile = (root) => path.join(dir(root), 'proof.json');
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); };
const readStamp = (root) => readJson(stampFile(root));

// Does `tree` carry a verdict the pull request gate accepts? Returns { ok, why }.
function stampCovers(root, tree) {
  const stamp = readStamp(root);
  if (!stamp) return { ok: false, why: 'no walk has been recorded for this repository' };
  if (!checks.sameCode(root, stamp.tree, tree)) return { ok: false, why: 'the code changed after the last recorded walk (' + String(stamp.at).slice(0, 16) + ', ' + stamp.verdict + ')' };
  if (!GOOD.includes(stamp.verdict)) return { ok: false, why: 'the last walk of this code ended in "' + stamp.verdict + '"' };
  return { ok: true, why: stamp.verdict + ' recorded ' + String(stamp.at).slice(0, 16) };
}

function parseArgs(argv) {
  const o = { command: null, repo: process.cwd(), criteria: null, project: null, viewports: null, clients: null, note: null, status: false, now: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = argv[++i];
    else if (a === '--criteria') o.criteria = argv[++i];
    else if (a === '--project') o.project = argv[++i];
    else if (a === '--viewports') o.viewports = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--clients') o.clients = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--note') o.note = argv[++i];
    else if (a === '--status') o.status = true;
    else if (!a.startsWith('--') && o.command === null) o.command = a;
  }
  return o;
}

const blocked = (why) => ({ code: 1, lines: ['Verdict: BLOCKED - ' + why] });
const stampName = (d) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

// The files this change touches, as the closed review of this branch pinned its base. Null when
// no review says where the change starts.
function changedFiles(root, tree) {
  const reviews = require('./review.js'); // here and not above: review.js loads this file
  if (!reviews.stampCovers(root).ok) return null;
  const r = spawnSync(bin('git'), ['diff', '--name-only', '--no-renames', '-z', reviews.readStamp(root).mergeBase, tree], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.split('\0').filter(Boolean) : null;
}

// The readers of a proof of the product in `root`, as modules.
const readersOf = (root) => tech.readers(root).map((name) => require('./readers/' + name + '.js'));

// Which readers will read this proof: the `agents` to launch, what the open run keeps of each
// reader once its `evidence` folder has a name, and a line for each that will not read; or { error }.
function askReaders(readers, proof) {
  const asked = readers.map((r) => ({ r, skip: r.skip(proof) }));
  const wrong = asked.find((x) => x.skip && x.skip.error);
  if (wrong) return { error: wrong.skip.error };
  return {
    agents: asked.filter((x) => !x.skip).map((x) => x.r.agent),
    skipped: asked.filter((x) => x.skip).map((x) => x.r.says.willNot + ': ' + x.skip.why + '.'),
    run: (evidence) => Object.assign({}, ...asked.map(({ r, skip }) => ({ [r.keys.at]: skip ? null : path.join(evidence, r.keys.file), [r.keys.skipped]: skip ? skip.why : null }))),
  };
}
// What the stamp keeps of each reader. `clean` is false when the proof itself stopped the change,
// and then nobody was asked to read.
function readStamps(readers, run, clean) {
  const out = {};
  for (const r of readers) {
    out[r.keys.done] = Boolean(run[r.keys.at]) && clean;
    out[r.keys.skipped] = run[r.keys.at] ? null : run[r.keys.skipped] || null;
  }
  return out;
}
const notReadLines = (readers, run) => readers.filter((r) => !run[r.keys.at] && run[r.keys.skipped]).map((r) => r.says.didNot + ': ' + run[r.keys.skipped] + '.');

function start(root, o) {
  const home = config.home(root, o.project);
  const driver = tech.driver(root, home);
  if (driver === PG) return startInGame(root, o, home);
  if (driver !== null && driver !== BROWSER) return blocked('`proof.driver` in ' + config.project(home).named + ' is "' + driver + '", and a change is proven with `' + BROWSER + '` (an agent walks the application) or `' + PG + '` (the owner walks a script in the game).');
  if (!o.criteria) return blocked('`start` needs --criteria <file.md>: the acceptance criteria of the change. Without them there is nothing to walk against.');
  const file = path.resolve(o.criteria);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return blocked('the criteria file ' + file + ' cannot be read.'); }
  const all = parseCriteria(text);
  if (all.error) return blocked('the criteria file ' + file + ' cannot be used: ' + all.error);
  const refusal = specs.refusal(text);
  if (refusal) return blocked('the criteria of ' + file + ' cannot be walked: ' + refusal);
  const spec = specs.state(text);
  const criteria = all.filter(specs.isWalked);
  const tested = all.filter((c) => !specs.isWalked(c));
  if (criteria.length === 0) return blocked('no criterion of ' + file + ' is proven by a walk: every one names a test, so there is nothing to walk and this change needs no walk. It is delivered as it is: `pr.js open` asks for none.');
  const viewports = o.viewports && o.viewports.length ? o.viewports : DEFAULT_VIEWPORTS;
  const tree = checks.workingTree(root);
  if (tree === null) return blocked('git could not describe the code of ' + root + '.');
  // A fix is walked on its quick check.
  const fix = Boolean(builds.fixOn(root));
  const cover = checks.stampCovers(root, tree, fix);
  if (!cover.ok) return blocked('the code to walk has not passed ' + (fix || config.checkOfChange(config.home(root)) ? 'its check' : 'the full check') + ': ' + cover.why + '. Run check.js first; a walk over code that does not pass its own tests proves nothing.');

  const reads = askReaders(readersOf(root), { driver: BROWSER, fix, home: o.project ? path.resolve(o.project) : root, files: () => changedFiles(root, tree) });
  if (reads.error) return blocked(reads.error + '.');

  const now = o.now || new Date();
  const evidence = path.join(dir(root), 'proof', stampName(now) + '-' + tree.slice(0, 8));
  fs.mkdirSync(evidence, { recursive: true });
  const report = path.join(evidence, 'report.json');
  writeJson(report, {
    blocked: '',
    ran: [],
    criteria: criteria.map((c) => ({ id: c.id, text: c.text, result: '', evidence: Object.fromEntries(viewports.map((v) => [v, ''])), note: '' })),
    findings: [],
    notRun: [],
  });
  writeJson(runFile(root), Object.assign({ tree, startedAt: now.toISOString(), criteriaFile: file, spec: spec.kind, criteria, viewports, evidence, report }, reads.run(evidence)));

  const lines = ['Walk opened for the code as it is now (' + tree.slice(0, 8) + ').', 'Criteria (' + criteria.length + '), each on ' + viewports.join(' and ') + ':'];
  for (const c of criteria) lines.push('  ' + c.id + '  ' + c.text);
  if (tested.length) lines.push('Not walked, because the spec says a test proves them (the spec reviewer checks that the test exists): ' + tested.map((c) => c.id + ' (' + c.proof + ')').join(', '));
  if (spec.kind === 'none') lines.push('Note: ' + spec.why + '. Say so wherever the verdict is reported.');
  lines.push.apply(lines, reads.skipped);
  lines.push('Evidence folder: ' + evidence);
  lines.push('Report to fill:  ' + report);
  lines.push('For each criterion: "result" is met, not-met or n/a (n/a needs a "note" saying why), and "evidence" names one file per viewport, saved in the evidence folder during this walk.');
  lines.push('"ran" lists every command you ran: { "command", "outcome" }. "findings" lists anything else you saw: { "class": defect | design | decision, "text", "evidence" }.');
  lines.push('If the environment kept you from walking, write why in "blocked" and stop. Leave the product code exactly as it is: `record` refuses a tree that changed.');
  // The application is started by whoever walks: this script only says where, and who is there.
  const pre = ports.before(root, home, { listening: o.listening, env: o.env });
  if (pre.env) lines.push('Ports: ' + ports.line(pre.entry) + ', the ones of this copy. Start the application with them (`env ' + ports.line(pre.entry) + ' <command>`): the numbers the recipe gives are the ones of the main checkout.');
  else lines.push.apply(lines, pre.lines);
  for (const b of pre.busy) {
    lines.push('Ports: ' + ports.said(b) + '. ' + (b.inside
      ? 'It was started from this copy: make sure it runs the code as it is now before you walk it.'
      : 'It is not this copy: what answers there is not the code of this change. Do not walk it, and do not stop it: wait for it to end, or tell the owner which program it is.'));
  }
  lines.push.apply(lines, learned.lines(root, home, 'proof'));
  lines.push.apply(lines, config.forWork(config.home(root, o.project), ['acceptance-tester'].concat(reads.agents), { language: false }));
  return { code: 0, lines };
}

// What is wrong with a report, as a list of sentences. Empty when it can be recorded.
function holes(report, run) {
  const bad = [];
  if (!report || typeof report !== 'object') return ['the report is not valid JSON'];
  if (!Array.isArray(report.ran) || report.ran.filter((r) => r && typeof r.command === 'string' && r.command.trim()).length === 0) {
    bad.push('"ran" is empty: a walk that ran nothing is not a walk');
  }
  const byId = new Map((Array.isArray(report.criteria) ? report.criteria : []).map((c) => [c && c.id, c]));
  const started = Date.parse(run.startedAt) - 2000;
  for (const want of run.criteria) {
    const c = byId.get(want.id);
    if (!c) { bad.push(want.id + ' is missing from the report'); continue; }
    if (!RESULTS.includes(c.result)) { bad.push(want.id + ' has no result (met, not-met or n/a)'); continue; }
    if (c.result === 'n/a') {
      if (!c.note || !String(c.note).trim()) bad.push(want.id + ' is n/a without a note saying why');
      continue;
    }
    for (const v of run.viewports) {
      const named = c.evidence && c.evidence[v];
      if (!named || !String(named).trim()) { bad.push(want.id + ' has no evidence on ' + v); continue; }
      const file = path.resolve(run.evidence, String(named));
      if (file !== run.evidence && !file.startsWith(run.evidence + path.sep)) { bad.push(want.id + ' on ' + v + ': ' + named + ' is outside the evidence folder, where a cleanup can delete it'); continue; }
      let st = null;
      try { st = fs.statSync(file); } catch (_) { st = null; }
      if (!st || !st.isFile() || st.size === 0) { bad.push(want.id + ' on ' + v + ': the file ' + named + ' does not exist or is empty'); continue; }
      if (st.mtimeMs < started) bad.push(want.id + ' on ' + v + ': ' + named + ' is older than this walk');
    }
  }
  for (const [i, f] of (Array.isArray(report.findings) ? report.findings : []).entries()) {
    if (!f || !CLASSES.includes(f.class)) bad.push('finding ' + (i + 1) + ' has no class (defect, design or decision)');
    else if (!f.text || !String(f.text).trim()) bad.push('finding ' + (i + 1) + ' has no text');
  }
  return bad;
}

// ---- the `pg` driver: the owner proves the change in the game --------------------------------

const short = (iso) => String(iso).slice(0, 16).replace('T', ' ');
const lastLines = (text, n) => String(text || '').replace(/\s+$/, '').split(/\r?\n/).slice(-n);

function startInGame(root, o, home) {
  if (!o.criteria) return blocked('`start` needs --criteria <file.md>: the acceptance criteria of the change. Without them there is nothing to prove.');
  const file = path.resolve(o.criteria);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return blocked('the criteria file ' + file + ' cannot be read.'); }
  const all = parseCriteria(text);
  if (all.error) return blocked('the criteria file ' + file + ' cannot be used: ' + all.error);
  const refusal = specs.refusal(text);
  if (refusal) return blocked('the criteria of ' + file + ' cannot be proven: ' + refusal);
  const spec = specs.state(text);
  const criteria = all.filter(specs.isWalked);
  const tested = all.filter((c) => !specs.isWalked(c));
  if (criteria.length === 0) return blocked('no criterion of ' + file + ' is proven by the owner: every one names a test. There is nothing to see in the game; if that is right, the owner waives the proof.');

  const named = config.project(home).named;
  const p = config.proof(home);
  const missing = ['script', 'clients', 'deploy', 'reader'].filter((k) => (k === 'clients' ? p.clients.length === 0 : !p[k]));
  if (missing.length) return blocked('a proof in the game needs `proof.' + missing.join('`, `proof.') + '` in ' + named + ', and the file does not name ' + (missing.length === 1 ? 'it' : 'them') + '. `setup.js` sees them in the addon or takes them with a flag (`/bstack:setup-project`); an addon the bench does not know is registered in ProvingGrounds first.');
  const scriptFile = path.resolve(root, p.script);
  if (!fs.existsSync(scriptFile)) return blocked('the script file ' + scriptFile + ' (`proof.script` in ' + named + ') does not exist. It is copied once from the template of ProvingGrounds and named in the .toc.');
  const clients = o.clients && o.clients.length ? o.clients : [p.clients[0]];
  const unknown = clients.filter((c) => !p.clients.includes(c));
  if (unknown.length) return blocked('"' + unknown.join(', ') + '" is no client of this project: ' + named + ' names ' + p.clients.join(', ') + '.');

  const tree = checks.workingTree(root);
  if (tree === null) return blocked('git could not describe the code of ' + root + '.');
  const fix = Boolean(builds.fixOn(root));
  const cover = checks.stampCovers(root, tree, fix);
  if (!cover.ok) return blocked('the code to prove has not passed its check: ' + cover.why + '. Run check.js first; the owner is not sent into the game for code that does not pass its own tests.');

  const reads = askReaders(readersOf(root), { driver: PG, fix, home, files: () => changedFiles(root, tree) });
  if (reads.error) return blocked(reads.error + '.');

  const now = o.now || new Date();
  const id = 'proof-' + stampName(now);
  const evidence = path.join(dir(root), 'proof', stampName(now) + '-' + tree.slice(0, 8));
  fs.mkdirSync(evidence, { recursive: true });
  writeJson(runFile(root), Object.assign({ driver: PG, state: 'open', tree, startedAt: now.toISOString(), criteriaFile: file, spec: spec.kind, criteria, clients,
    script: { file: scriptFile, named: p.script, id }, deploy: p.deploy, reader: p.reader, evidence }, reads.run(evidence)));

  const lines = ['Proof opened for the code as it is now (' + tree.slice(0, 8) + '): the owner proves it in the game, on ' + clients.join(' and ') + '.', 'Criteria (' + criteria.length + '):'];
  for (const c of criteria) lines.push('  ' + c.id + '  ' + c.text);
  if (tested.length) lines.push('Not proven in the game, because the spec says a test proves them (the spec reviewer checks that the test exists): ' + tested.map((c) => c.id + ' (' + c.proof + ')').join(', '));
  if (spec.kind === 'none') lines.push('Note: ' + spec.why + '. Say so wherever the verdict is reported.');
  if (p.clients.length > clients.length) lines.push('Not proven on ' + p.clients.filter((c) => !clients.includes(c)).join(', ') + ': each client costs the owner a trip. `--clients` names another when the change touches what differs there.');
  lines.push('Script file to rewrite: ' + scriptFile);
  lines.push('Script id:              ' + id + '   (the script carries this id and no other: `deploy` refuses an old one)');
  lines.push('A step that proves a criterion starts its text with the ID ("' + criteria[0].id + ': ..."), and every criterion above has at least one. At most ' + pg.MAX.steps + ' steps; a text of up to ' + pg.MAX.text + ' bytes. Change nothing else of the product: only the script file moves between `start` and `deploy`.');
  lines.push('Knowledge: ' + IN_GAME + ' - what goes to the owner and how a script is written. Read it before you write this one.');
  lines.push('Then `deploy`: it loads the file, deploys it and leaves the proof waiting for the owner.');
  return { code: 0, lines };
}

function deploy(root, o) {
  const run = readJson(runFile(root));
  if (!run) return blocked('no proof is open in ' + root + '. Open one with `start --criteria <file.md>`.');
  if (run.driver !== PG) return blocked('the proof that is open is walked by an agent, and nothing is deployed for it: `record` when the walk is over.');
  const tools = o.tools || {};
  const tree = checks.workingTree(root);
  if (tree === null) return blocked('git could not describe the code of ' + root + '.');
  if (!checks.sameCode(root, run.tree, tree)) {
    return { code: 1, lines: ['Verdict: NOT DEPLOYED - the code is not the code this proof was opened on (' + run.tree.slice(0, 8) + ' then, ' + tree.slice(0, 8) + ' now), and only the script file moves between `start` and `deploy`. ' +
      'Run the check on the code as it is and open a new proof: it gets a new id.'] };
  }
  const script = (tools.load || pg.load)(run.script.file, root);
  if (script.blocked) return blocked(script.error + '. Nothing was deployed.');
  const bad = pg.problems(script, run.script.id, run.criteria);
  if (bad.length) return { code: 1, lines: ['The script cannot be deployed:'].concat(bad.map((b) => '  - ' + b), ['Verdict: NOT DEPLOYED - ' + bad.length + ' problem(s) in ' + run.script.file + '. Fix the file and deploy again; nothing was copied into the game and the owner was asked nothing.']) };

  const done = [];
  for (const client of run.clients) {
    const line = pg.command(run.deploy, client);
    const r = (tools.run || pg.shell)(line, root);
    if (r.status !== 0) {
      return { code: 1, lines: lastLines(r.output, 8).map((l) => '  | ' + l).concat(['Verdict: NOT DEPLOYED - `' + line + '` exited with ' + r.status + (done.length ? ' (' + done.join(', ') + ' did get the code)' : '') + '. The game does not run this code on ' + client + ', so the owner is asked nothing. ' +
        'Fix what it says; if the game is not on this machine, the proof is deployed and recorded on the one that has it.']) };
    }
    done.push(client);
  }
  const now = o.now || new Date();
  const ids = run.criteria.map((c) => c.id);
  run.state = 'waiting';
  run.deployed = { tree, at: now.toISOString(), title: script.title, steps: pg.steps(script, ids) };
  writeJson(runFile(root), run);

  const count = script.steps.length + ' step' + (script.steps.length === 1 ? '' : 's');
  const prepare = script.steps.filter((s) => s.kind === 'wait').map((s) => s.text);
  const lines = ['Deployed to ' + run.clients.join(' and ') + ': the script "' + script.title + '" (' + run.script.id + ', ' + count + '), on the code ' + tree.slice(0, 8) + '. The proof waits for the owner since ' + short(run.deployed.at) + '.',
    'Say this to the owner as the last thing of your message, in their language and with this heading, and end the turn. Write no step of the script in the chat, and do not go on as if it had passed:',
    '## Proof: ' + script.title,
    'Client: ' + run.clients.join(' and ') + '. Loaded: "' + script.title + '" (' + count + ').' + (prepare.length ? ' It asks them to prepare: ' + prepare.join('; ') : '')];
  lines.push('Do: /reload, open /pg, walk that script and press "save and reload".');
  lines.push('Tell me with one word when you are done.');
  lines.push('When they answer: `record`. The verdict is the line of the reader of the bench, not what they write in the chat.');
  return { code: 0, lines };
}

// What a client that has no verdict yet is waiting for, in words.
function waitingFor(client, v) {
  if (v.state === 'no-save') return client + ' has no save of the bench: the owner has not entered the game with ProvingGrounds on and reloaded';
  if (v.state === 'not-loaded') return 'the script is not in the last saved session of ' + client + (v.why ? ' (' + v.why + ')' : '') + ': the owner has not done /reload since the deploy';
  return 'the script is loaded on ' + client + ' and has no answer (' + v.steps + ' steps' + (v.why ? '; the reader says: ' + v.why : '') + '): the owner has not walked it, or has not pressed "save and reload"';
}

function recordInGame(root, o, run) {
  if (run.state === 'recorded') return blocked('the proof ' + run.script.id + ' already has its verdict (`--status` says it). A new proof starts with `start`, and gets a new id.');
  if (run.state !== 'waiting' || !run.deployed) return { code: 1, lines: ['Verdict: NOT RECORDED - nothing was deployed for the proof ' + run.script.id + ', so the owner has walked nothing. Write the script and run `deploy`.'] };
  const tree = checks.workingTree(root);
  if (tree !== run.deployed.tree) {
    return { code: 1, lines: ['Verdict: NOT RECORDED - the code is not the code that was deployed (' + run.deployed.tree.slice(0, 8) + ' then, ' + String(tree).slice(0, 8) + ' now). What the owner walked in the game is other code, and a verdict stands for the code that was loaded. ' +
      'Run the check and open a new proof; say to the owner why they are asked again.'] };
  }
  const tools = o.tools || {};
  const read = [];
  for (const client of run.clients) {
    const line = pg.command(run.reader, client, run.script.id);
    const r = (tools.run || pg.shell)(line, root);
    try { fs.mkdirSync(run.evidence, { recursive: true }); fs.writeFileSync(path.join(run.evidence, 'reader-' + client + '.txt'), String(r.output || '')); } catch (_) { /* the verdict does not depend on the copy */ }
    const v = pg.verdict(r.output, run.script.id);
    if (!v) {
      return { code: 1, lines: lastLines(r.output, 6).map((l) => '  | ' + l).concat(['Verdict: BLOCKED - the reader gave no line for the script ' + run.script.id + ' on ' + client + ' (`' + line + '` exited with ' + r.status + '). Nothing was recorded: this is neither a pass nor a fail. ' +
        'If the game is not on this machine, the proof is recorded on the one that has it; if the reader changed its words, tell the owner.']) };
    }
    read.push({ client, v });
  }
  const notYet = read.filter((x) => ['no-save', 'not-loaded', 'unanswered'].includes(x.v.state));
  if (notYet.length) {
    return { code: 1, lines: notYet.map((x) => '  ' + waitingFor(x.client, x.v)).concat(['Verdict: WAITING - the owner has not walked "' + run.deployed.title + '" on ' + notYet.map((x) => x.client).join(' and ') + ' yet (deployed ' + short(run.deployed.at) + '). Nothing was recorded. ' +
      'Tell them in one line what is missing; do not take their word in the chat in place of the reader.']) };
  }
  const failed = read.filter((x) => x.v.state === 'fail');
  const halfway = read.filter((x) => x.v.state === 'incomplete');
  if (!failed.length && halfway.length) {
    return { code: 1, lines: halfway.map((x) => '  ' + x.client + ': ' + x.v.pending + ' of ' + (x.v.pass + x.v.failed + x.v.pending) + ' steps have no answer (' + x.v.pass + ' pass)').concat(['Verdict: WAITING - the script was walked halfway. Nothing was recorded. ' +
      'Ask the owner for the steps that are left and for those alone: the panel keeps the answers it has. The reader without its brief flag says which they are.']) };
  }

  // A pass or a fail on every client: the verdict is derived from the lines.
  const byId = new Map(run.criteria.map((c) => [c.id, c]));
  const notMet = new Map();
  const findings = [];
  const told = [];
  for (const { client, v } of failed) {
    for (const f of v.failures) {
      const step = run.deployed.steps[f.n - 1] || { criterion: null, text: '' };
      const said = 'step ' + f.n + ' on ' + client + (step.text ? ' ("' + step.text + '")' : '') + (f.note ? ': ' + f.note : '');
      if (step.criterion && byId.has(step.criterion)) { if (!notMet.has(step.criterion)) notMet.set(step.criterion, said); told.push('  not met  ' + step.criterion + '  ' + said); }
      else findings.push({ class: 'defect', text: said + '. It names no criterion, and it failed' });
    }
    if (v.errors) findings.push({ class: 'defect', text: 'the addon threw ' + v.errors + ' error(s) while the script was open on ' + client + '; the reader without its brief flag shows them' });
    if (!v.failures.length && !v.errors) findings.push({ class: 'defect', text: 'the reader says the script failed on ' + client + ' and names no step: ' + v.line });
  }
  const whole = read.every((x) => x.v.pending === 0);
  const met = run.criteria.filter((c) => !notMet.has(c.id) && (whole || !failed.length)).map((c) => c.id);
  const verdict = notMet.size || findings.length ? 'fail' : 'pass';
  const now = o.now || new Date();
  let kept;
  let earlier;
  try {
    kept = notes.keep(root, findings, run.evidence, now.toISOString());
    earlier = notes.open(notes.read(root), notes.branchOf(root)).filter((n) => !kept.includes(n.id));
  } catch (e) { return blocked(e.message + ' Nothing was recorded.'); }
  const readers = readersOf(root);
  const answered = read.map((x) => x.v.answered).filter(Boolean).sort().pop() || null;
  writeJson(stampFile(root), {
    verdict, tree, at: now.toISOString(), criteriaFile: run.criteriaFile, spec: run.spec || 'none', evidence: run.evidence,
    met, notMet: [...notMet.keys()], na: [], findings: findings.map((f) => ({ class: f.class, text: f.text })),
    ...readStamps(readers, run, false), unseen: [],
    driver: PG, clients: run.clients, script: { id: run.script.id, title: run.deployed.title }, answered,
  });
  run.state = 'recorded';
  writeJson(runFile(root), run);

  const lines = told.slice();
  for (const f of findings) lines.push('  defect   ' + f.text);
  if (earlier.length) lines.push('Notes of earlier proofs of this branch still without an answer (`notes.js answer`: fixed, stays, or the same as a new one):');
  for (const n of earlier) lines.push('  ' + (n.class + '   ').slice(0, 9) + n.id + '  ' + n.text);
  lines.push.apply(lines, notReadLines(readers, run));
  const count = met.length + ' of ' + run.criteria.length + ' criteria met, proven by the owner in the game on ' + run.clients.join(' and ');
  if (verdict === 'fail') {
    lines.push('Verdict: FAIL - ' + count + '; ' + notMet.size + ' not met, ' + findings.length + ' defect(s). Each one goes back to be fixed with a test that fails first; then the check runs again and a NEW proof is opened, with a new script the owner walks again. No pull request on this code.');
    return { code: 1, lines };
  }
  lines.push('Verdict: PASS - ' + count + (answered ? ' (answered ' + answered + ')' : '') + '. The line of the reader: ' + path.join(run.evidence, 'reader-' + run.clients[0] + '.txt'));
  return { code: 0, lines };
}

// The proof in the game that is open in this repository and has no verdict yet:
// { state: 'open' | 'waiting', id, title, clients, since, tree }. null when there is none.
function pending(root) {
  const run = readJson(runFile(root));
  if (!run || run.driver !== PG || (run.state !== 'open' && run.state !== 'waiting')) return null;
  const d = run.state === 'waiting' ? run.deployed : null;
  return { state: run.state, id: run.script.id, title: d ? d.title : null, clients: run.clients, since: d ? d.at : run.startedAt, tree: d ? d.tree : run.tree };
}

function record(root, o) {
  const run = readJson(runFile(root));
  if (!run) return blocked('no walk is open in ' + root + '. Open one with `start --criteria <file.md>`.');
  if (run.driver === PG) return recordInGame(root, o, run);
  const report = readJson(run.report);
  if (report && typeof report.blocked === 'string' && report.blocked.trim()) {
    return blocked('the acceptance-tester could not walk the application: ' + report.blocked.trim() + ' Nothing was recorded: this is neither a pass nor a fail. Tell the owner what blocks and stop.');
  }
  const tree = checks.workingTree(root);
  if (tree !== run.tree) {
    return { code: 1, lines: ['Verdict: NOT RECORDED - the code is not the code that was walked (' + run.tree.slice(0, 8) + ' then, ' + String(tree).slice(0, 8) + ' now). ' +
      'If the walk left a file behind (a temporary test, a seed), remove it and record again. If the product code was edited, the walk no longer covers it: open a new one.'] };
  }
  const bad = holes(report, run);
  if (bad.length) return { code: 1, lines: ['The report cannot be recorded:'].concat(bad.map((b) => '  - ' + b), ['Verdict: NOT RECORDED - ' + bad.length + ' hole(s) in the report. Fill them from what you actually ran; do not mark as met what you did not see.']) };

  const notMet = report.criteria.filter((c) => c.result === 'not-met');
  const na = report.criteria.filter((c) => c.result === 'n/a');
  const walked = Array.isArray(report.findings) ? report.findings : [];
  const read = [];
  const unseen = [];
  const readers = readersOf(root);
  // A reading is asked for only when the walk itself stops nothing: a change that goes back
  // to be fixed is read after the fix, on the code that stays.
  const clean = notMet.length === 0 && !walked.some((f) => f.class === 'defect');
  for (const r of clean ? readers.filter((x) => run[x.keys.at]) : []) {
    const file = run[r.keys.at];
    if (!fs.existsSync(file)) {
      return { code: 1, lines: ['Verdict: NOT RECORDED - the walk is whole and ' + r.says.missing + '. ' + r.ask({ root, evidence: run.evidence, report: run.report, file }) + ' Then record again.'] };
    }
    const reading = readJson(file);
    const wrong = r.holes(reading, report, run);
    if (wrong.length) return { code: 1, lines: ['The ' + r.says.reading + ' cannot be counted:'].concat(wrong.map((b) => '  - ' + b), ['Verdict: NOT RECORDED - ' + wrong.length + ' hole(s) in the ' + r.says.reading + '. Send them to the same ' + r.says.reader + '; the acceptance-tester has nothing to redo.']) };
    unseen.push(...r.unseen(reading));
    read.push(...r.findings(reading).map((f) => Object.assign(f, { from: r.agent })));
  }
  const findings = walked.concat(read);
  const defects = findings.filter((f) => f.class === 'defect');
  const verdict = notMet.length || defects.length ? 'fail' : (findings.length || na.length ? 'notes' : 'pass');
  const now = o.now || new Date();
  let kept;
  let earlier;
  try {
    kept = notes.keep(root, findings, run.evidence, now.toISOString());
    earlier = notes.open(notes.read(root), notes.branchOf(root)).filter((n) => !kept.includes(n.id));
  } catch (e) { return blocked(e.message + ' Nothing was recorded.'); }
  writeJson(stampFile(root), {
    verdict, tree, at: now.toISOString(), criteriaFile: run.criteriaFile, spec: run.spec || 'none', evidence: run.evidence,
    met: report.criteria.filter((c) => c.result === 'met').map((c) => c.id), notMet: notMet.map((c) => c.id), na: na.map((c) => c.id),
    findings: findings.map((f, i) => Object.assign({ class: f.class, text: String(f.text).trim() }, f.from ? { from: f.from } : {}, kept[i] ? { note: kept[i] } : {})),
    ...readStamps(readers, run, clean), unseen,
  });

  const lines = [];
  for (const c of notMet) lines.push('  not met  ' + c.id + '  ' + (c.note ? String(c.note).trim() : c.text || ''));
  for (const c of na) lines.push('  n/a      ' + c.id + '  ' + String(c.note).trim());
  for (const [i, f] of findings.entries()) lines.push('  ' + (f.class + '   ').slice(0, 9) + (kept[i] ? kept[i] + '  ' : '') + String(f.text).trim());
  if (earlier.length) lines.push('Notes of earlier walks of this branch still without an answer (`notes.js answer`: fixed, stays, or the same as a new one):');
  for (const n of earlier) lines.push('  ' + (n.class + '   ').slice(0, 9) + n.id + '  ' + n.text);
  if (unseen.length) lines.push('Read only in the code, because no capture of the walk shows them: ' + unseen.join('; ') + '.');
  lines.push.apply(lines, notReadLines(readers, run));
  const count = report.criteria.length - notMet.length - na.length + ' of ' + report.criteria.length + ' criteria met on ' + run.viewports.join(' and ');
  if (verdict === 'fail') {
    lines.push('Verdict: FAIL - ' + count + '; ' + notMet.length + ' not met, ' + defects.length + ' defect(s). Each one goes back to be fixed with a test that fails first; then the check runs again and a NEW acceptance-tester walks the new code. No pull request on this code.');
    return { code: 1, lines };
  }
  if (verdict === 'notes') {
    lines.push('Verdict: NOTES - ' + count + '. Nothing stops the change; the lines above go into the pull request, and a "decision" is the owner\'s to answer at the merge. Evidence: ' + run.evidence);
    return { code: 0, lines };
  }
  lines.push('Verdict: PASS - ' + count + '. Evidence: ' + run.evidence);
  return { code: 0, lines };
}

function waive(root, o) {
  if (!o.note || !String(o.note).trim()) return blocked('a waiver needs --note with the owner\'s reason.');
  const tree = checks.workingTree(root);
  if (tree === null) return blocked('git could not describe the code of ' + root + '.');
  const now = o.now || new Date();
  writeJson(stampFile(root), { verdict: 'waived', tree, at: now.toISOString(), note: String(o.note).trim() });
  return { code: 0, lines: ['Verdict: WAIVED - the owner let this code go without a walk: ' + String(o.note).trim() + ' Say so in the pull request.'] };
}

function walk(o) {
  const root = checks.repoRoot(path.resolve(o.repo));
  if (!root) return blocked(path.resolve(o.repo) + ' is not inside a git repository.');
  if (o.status) {
    const tree = checks.workingTree(root);
    const cover = stampCovers(root, tree);
    const wait = cover.ok ? null : pending(root);
    if (wait && wait.state === 'waiting' && wait.tree === tree) return { code: 1, lines: ['Verdict: WAITING - the script "' + wait.title + '" (' + wait.id + ') is deployed to ' + wait.clients.join(' and ') + ' since ' + short(wait.since) + ', and the owner has not said they walked it. `record` reads the verdict.'] };
    return { code: cover.ok ? 0 : 1, lines: ['Verdict: ' + (cover.ok ? 'VERIFIED - ' : 'NOT VERIFIED - ') + cover.why + '.'] };
  }
  if (o.command === 'start') return start(root, o);
  if (o.command === 'deploy') return deploy(root, o);
  if (o.command === 'record') return record(root, o);
  if (o.command === 'waive') return waive(root, o);
  return blocked(require('./lib/help.js').unknown(o.command, 'start, deploy (a proof in the game), record, waive or --status'));
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const result = walk(parseArgs(process.argv.slice(2)));
  process.stdout.write(result.lines.filter(Boolean).join('\n') + '\n');
  process.exit(result.code);
}

module.exports = { MARK, walk, parseArgs, parseCriteria, holes, stampCovers, readStamp, stampFile, runFile, pending };
