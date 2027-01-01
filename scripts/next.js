#!/usr/bin/env node
'use strict';
// bstack · says where a change stands and which step comes next, from the records the
// other scripts left: the spec, the build, the check, the review, the walk and the delivery.
// In the pilot project the owner opened 148 of 217 sessions to say which step was next, 50 of
// them by pasting the line the agent had written at the end of the session before. The records
// already hold that answer; this script reads it. It runs nothing, asks nothing of the network
// and decides nothing a record does not say: what `Next:` names is the skill to open.
//
//   node next.js [--repo <dir>]
//
// <dir> is the repository the session is in. When the product is another repository, or to find
// specs nobody built yet, the project says where in `.claude/bstack.json` (lib/config.js reads it,
// and setup.js writes it):
//   { "product": "../shop", "specs": "docs/specs", "models": { "spec": "fable", "build": "opus" } }
// The models shown are the ones a session of each step runs on when nobody names another; the
// `Model:` line also names the next one down, for the day the first is not available.
// A project with no such file is not set up: this script still answers, and says so in a line.
// A copy of the product made with `git worktree` keeps its own records: this script reads the
// ones of every copy, so a change built in a worktree is seen from the main checkout. A build
// left on another branch waits when the signed plan puts a phase that is still planned before
// the phase it builds: the order of the plan is what comes next, not the record.
// Asked about a copy, it speaks of the change of that copy and of no other: what the other copies
// hold, the specs that wait, the plan and what is owed are said from the folder that is never a
// copy. DNexus, 2026-12-30: a session opened for one change was told the step of another.
// When the project has a milestone plan (the `plan-milestone` skill writes it and `phase.js` keeps
// its states), a phase is a change: its spec carries `Phase: P3`. This script reads the plan to
// say how far it is and which phase comes next. It never writes in it.
// When the session before stopped and left a note (pause.js), a `Handoff:` line says where it is,
// and, with nothing under way, the work its first line says the owner had agreed to.
// Exit code: 0 when the records could be read, whatever they say; 1 when they could not.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const checks = require('./check.js');
const specs = require('./spec.js');
const builds = require('./build.js');
const reviews = require('./review.js');
const walks = require('./proof.js');
const notes = require('./notes.js');
const delivers = require('./pr.js');
const plans = require('./lib/plan.js');
const config = require('./lib/config.js');
const tech = require('./lib/tech.js');
const handoffs = require('./lib/handoff.js');
const copies = require('./lib/copies.js');
const owed = require('./lib/owed.js');
const learned = require('./lib/learned.js');

const ALSO = 2;
// Briefly, 2026-12-20: the `Model:` line came out in 0 of 13 sessions, because the project had no
// configuration file, and the owner changed the model by hand. A file now only changes them.
const MODELS = config.SESSIONS;
const STEP_OF = { 'write-spec': 'spec', 'build-from-spec': 'build' };

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null;
}
const branchOf = (root) => git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
const hasBranch = (root, name) => git(root, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + name]) !== null;
const expand = config.expand;

function parseArgs(argv) {
  const o = { repo: process.cwd() };
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--repo') o.repo = argv[++i];
  return o;
}

// Where the session is, where the product is and where specs are kept. null outside a repository.
function locate(dir) {
  const asked = checks.repoRoot(path.resolve(dir));
  if (!asked) return null;
  // Asked about the product, or about a copy of it, from the repository whose file names it:
  // what the project wrote down is in that file, and the change is in the folder asked about.
  const here = checks.repoRoot(config.home(asked)) || asked;
  const own = config.project(here);
  const c = here === asked ? own.values : Object.assign({}, own.values, { product: asked });
  const named = typeof c.product === 'string' && c.product.trim() !== '';
  return {
    here,
    setUp: own.setUp,
    config: own.named,
    product: named ? checks.repoRoot(expand(c.product, here)) : here,
    productNamed: named ? expand(c.product, here) : null,
    // The session is in a repository that is not the one of the project.
    apart: here !== asked && !samePath(here, config.repoOf(process.cwd()) || ''),
    // Asked about one copy of the product, and not about the product.
    copy: here === asked && named ? false : !copies.isMain(asked),
    specsDir: config.specs(here) ? expand(config.specs(here), here) : null,
    models: config.models(here),
  };
}

const pad = (s) => (s + '          ').slice(0, 10);
const row = (step, text) => '  ' + pad(step) + text;
function specOf(file) {
  try { return specs.state(fs.readFileSync(file, 'utf8')); } catch (_) { return { kind: 'unreadable', why: 'the file can no longer be read' }; }
}

// A spec says itself that its change landed (`pr.js landed` writes the line), so any copy
// of the project knows it.
function landedSpec(file) {
  try { return specs.landedOf(fs.readFileSync(file, 'utf8')) !== null; } catch (_) { return false; }
}

// Commits of this branch that are in no main branch of the product, and the files they touch
// (full paths). No commits on a main branch, and when the repository has none to compare with.
function ownCommits(product, branch) {
  const none = { count: 0, files: [] };
  if (!branch || delivers.NEVER.includes(branch)) return none;
  const refs = (git(product, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']) || '').split('\n').filter((r) => r && delivers.NEVER.includes(r.split('/').pop()));
  if (!refs.length) return none;
  const count = Number(git(product, ['rev-list', '--count', 'HEAD', '--not'].concat(refs))) || 0;
  if (!count) return none;
  const names = git(product, ['-c', 'core.quotepath=off', 'log', '-c', '--no-renames', '--format=', '--name-only', 'HEAD', '--not'].concat(refs)) || '';
  return { count, files: [...new Set(names.split('\n').filter(Boolean))].map((f) => path.join(product, f)) };
}

// Specs of the project nobody built: drafts, approved ones without a build, and approved ones
// edited since. The ones whose change landed, and the one being built, are left out.
function waiting(place, product, building) {
  if (!place.specsDir) return [];
  const skip = [].concat(building || []);
  let names = [];
  try { names = fs.readdirSync(place.specsDir).filter((f) => f.endsWith('.md')); } catch (_) { return []; }
  const found = [];
  for (const name of names) {
    const file = path.join(place.specsDir, name);
    if (skip.includes(file) || landedSpec(file)) continue;
    const s = specOf(file);
    if (s.kind === 'none' || s.kind === 'unreadable') continue;
    let at = 0;
    try { at = fs.statSync(file).mtimeMs; } catch (_) { at = 0; }
    found.push({ file, kind: s.kind, why: s.why, at });
  }
  // What can be built comes first, then the newest.
  return found.sort((a, b) => (a.kind === 'approved' ? 0 : 1) - (b.kind === 'approved' ? 0 : 1) || b.at - a.at);
}

// The plan of the project, with the spec that builds each phase. null when there is none.
function planOf(place, product) {
  const plan = plans.find(place.here) || (product !== place.here ? plans.find(product) : null);
  if (!plan) return null;
  const name = plan.file ? path.relative(place.here, plan.file).replace(/\\/g, '/') : null;
  if (plan.problem) return { problem: plan.problem };
  const specOfPhase = {};
  let names = [];
  try { names = place.specsDir ? fs.readdirSync(place.specsDir).filter((f) => f.endsWith('.md')).sort() : []; } catch (_) { names = []; }
  for (const n of names) {
    const file = path.join(place.specsDir, n);
    let id = null;
    try { id = specs.phaseOf(fs.readFileSync(file, 'utf8')); } catch (_) { id = null; }
    if (id && !specOfPhase[id]) specOfPhase[id] = file;
  }
  const landed = names.map((n) => path.join(place.specsDir, n)).filter(landedSpec);
  return { name, signed: plan.signed, phases: plan.phases, specOfPhase, landed };
}

const ids = (list) => list.map((p) => p.id).join(', ');
const waitingVerdict = (plan) => plan.phases.filter((p) => p.state === 'built');
// The planned phase no spec was written for yet: the one to define next.
const nextPhase = (plan) => plan.phases.find((p) => p.state === 'planned' && !plan.specOfPhase[p.id]) || null;

// One line that answers "what is left?": how far the plan is and what it waits for.
function planLine(plan) {
  if (plan.problem) return 'Plan: UNKNOWN - ' + plan.problem + '. `phase.js` cannot choose either: close one, or say which.';
  const done = plan.phases.filter((p) => p.state === 'verified' || p.state === 'waived').length;
  const built = waitingVerdict(plan);
  const planned = plan.phases.filter((p) => p.state === 'planned');
  const coming = nextPhase(plan);
  return 'Plan: ' + plan.name + ' - ' + done + ' of ' + plan.phases.length + ' phases verified'
    + (built.length ? '; waiting for the owner\'s verdict: ' + ids(built) : '')
    + (planned.length ? '; planned: ' + ids(planned) : '')
    + (coming ? '; the next to define is ' + coming.id + ' "' + coming.name + '"' : '')
    + (plan.signed ? '.' : '. It is not signed.');
}

// What the plan asks for when no change is under way, or null.
function nextForPlan(plan) {
  if (plan.problem) return null;
  const stale = plan.phases.find((p) => p.state === 'planned' && plan.landed.includes(plan.specOfPhase[p.id]));
  if (stale) return 'Next: open-pr - ' + stale.id + ' "' + stale.name + '" landed and the plan still reads planned. The last step of that skill: `phase.js set ' + stale.id + ' built`, commit the plan, and ask the owner to look at it deployed.';
  if (!plan.signed) return 'Next: plan-milestone - ' + plan.name + ' is not signed, and no phase opens before the owner signs it: the `plan-milestone` skill (step 7).';
  const built = waitingVerdict(plan);
  const wait = 'Next: nothing until the owner says how it went - ' + ids(built) + ' landed and wait' + (built.length === 1 ? 's' : '') + ' for the owner\'s verdict';
  if (built.length >= plans.UNTESTED_CAP) return wait + ', and with ' + plans.UNTESTED_CAP + ' waiting no other phase opens. When they answer: the `prove-it-works` skill, its section on a phase of a plan.';
  const coming = nextPhase(plan);
  if (coming) return 'Next: write-spec - ' + coming.id + ' "' + coming.name + '" is the next phase of ' + plan.name + '. `phase.js open ' + coming.id + '` prints its contract: define from it, and write `Phase: ' + coming.id + '` in the spec.';
  if (built.length) return wait + '. When they answer: the `prove-it-works` skill, its section on a phase of a plan.';
  return null;
}

const nextForSpec = (w) => (w.kind === 'approved'
  ? 'Next: build-from-spec - ' + w.file + ' is approved and nothing was built from it. In a session other than the one that defined it.'
  : w.kind === 'draft'
    ? 'Next: write-spec - ' + w.file + ' is a draft. Finish the interview, or show the criteria and wait for the owner to approve; nothing is built from a draft.'
    : 'Next: write-spec - ' + w.file + ': ' + w.why + '. Show the owner what changed; it needs a new approval.');

// A proof in the game that is open on this code and has no verdict yet: the row that says it
// and what comes next. null when there is none (or the code moved on, and it proves nothing).
function inGame(product, head) {
  const p = walks.pending(product);
  if (!p || !checks.sameCode(product, p.tree, head)) return null;
  const on = p.clients.join(' and ');
  const since = String(p.since).slice(0, 16).replace('T', ' ');
  if (p.state === 'waiting') {
    return { row: 'WAITING FOR THE OWNER - the script "' + p.title + '" (' + p.id + ') is deployed to ' + on + ' since ' + since,
      next: 'nothing until the owner says they walked it - the script "' + p.title + '" waits in the game, on ' + on + ', since ' + since + '. When they say so: `proof.js record` (the `prove-it-works` skill).' };
  }
  return { row: 'OPEN - the proof ' + p.id + ' was opened and its script was not deployed',
    next: 'prove-it-works - write the script of ' + p.id + ' and run `proof.js deploy`: the owner has been asked nothing yet.' };
}
// Did the last proof of this code end in a fail? The proof of an addon stands for the code that
// was deployed, script file included, so it is compared as code.
const failedOn = (product, stamp, head) => Boolean(stamp && stamp.verdict === 'fail' && (stamp.tree === head || (stamp.driver === 'pg' && checks.sameCode(product, stamp.tree, head))));

// The steps of the change being built on this branch, and the one that comes next.
function chain(product, run, delivery) {
  const head = checks.headTree(product);
  const lines = [];
  let next = null;
  const say = (text) => { if (next === null) next = 'Next: ' + text; };
  // A fix has no spec to approve: the owner's words are the request.
  if (run.kind === builds.FIX) return fixChain(product, run, delivery, head, lines, say, () => next);

  const spec = specOf(run.specFile);
  lines.push(row('spec', spec.kind.toUpperCase() + ' - ' + spec.why));
  if (spec.kind !== 'approved') say('write-spec - the spec of this change cannot be built from: ' + spec.why + '. That is the owner\'s to approve.');

  const need = run.criteria.filter(builds.needsTest);
  const missing = need.filter((c) => { const s = run.slices[c.id]; return !(s && ((s.red && s.green) || s.covered)); }).map((c) => c.id);
  const closed = run.state === 'closed' && checks.sameCode(product, run.tree, head);
  const check = head === null ? { ok: false, why: 'the branch has no commit' } : checks.stampCovers(product, head);
  const dirty = checks.workingTree(product) !== head;
  if (closed) lines.push(row('build', 'CLOSED on this code, ' + (check.change ? 'check of the change green (the full check did not run)' : 'full check green') + (dirty ? '; there are changes that are not committed' : '')));
  else if (run.state === 'closed') lines.push(row('build', 'CLOSED EARLIER - the code changed since. Full check: ' + check.why));
  else lines.push(row('build', 'OPEN - ' + (need.length - missing.length) + ' of ' + need.length + ' criteria with a test seen red and then green' + (missing.length ? '; missing ' + missing.join(', ') : '')));
  if (!closed) {
    if (run.state === 'open' && missing.length) say('build-from-spec (step 4) - a slice for ' + missing.join(', ') + '. Each one by a new builder.');
    else say('build-from-spec (step 6) - ' + (run.state === 'closed' ? 'the code changed since the build was closed' : 'every slice is in') + ': ' + (config.checkOfChange(config.home(product)) ? 'the check of the change (`check.js`)' : 'the full check') + ', then `build.js close`. Then on to the review, the walk and the delivery without waiting for the owner.');
  } else if (dirty) say('build-from-spec - there are changes that are not committed. Commit them as a slice or put them away: nothing unrecorded is delivered.');

  const review = reviews.stampCovers(product);
  lines.push(row('review', (review.ok ? 'CLOSED - ' : 'NOT CLOSED - ') + review.why));
  if (!review.ok) say('code-review - ' + review.why + '.');

  const unseen = specs.nothingToWalk(run.criteria);
  if (unseen) lines.push(row('proof', 'NOT NEEDED - no criterion of this spec is seen in the application: a test proves every one'));
  else {
    const walk = walks.stampCovers(product, head);
    const stamp = walks.readStamp(product);
    const wait = walk.ok ? null : inGame(product, head);
    if (wait) { lines.push(row('proof', wait.row)); say(wait.next); }
    else lines.push(row('proof', (walk.ok ? 'VERIFIED - ' : 'NOT VERIFIED - ') + walk.why));
    if (!walk.ok && !wait) {
      if (failedOn(product, stamp, head)) say(stamp.driver === 'pg'
        ? 'build-from-spec - the proof of this code in the game ended in FAIL. Each criterion not met goes back as a slice (a test that fails for it, the fix, green), then `close` and a new proof, with a new script.'
        : 'build-from-spec - the walk of this code ended in FAIL. Each criterion not met goes back as a slice (a test that fails for it, the fix, green), then `close` and a walk by a new acceptance-tester.');
      else say('prove-it-works - ' + walk.why + '.');
    }
  }

  if (delivery) lines.push(row('pr', 'OPEN EARLIER - ' + delivery.url + ' was delivered at ' + String(delivery.sha).slice(0, 8) + ' and the branch has moved since'));
  else lines.push(row('pr', 'not opened'));
  say('open-pr - built' + (unseen ? ' and reviewed on this code, with nothing to walk' : ', reviewed and walked on this code') + (delivery ? '; `open` updates ' + delivery.url : '; nothing was delivered yet') + '.');
  return { lines, next };
}

// The steps of a fix: its reproduction, the quick check, one reader, the walk of what is seen.
function fixChain(product, run, delivery, head, lines, say, next) {
  const need = run.criteria.filter(builds.needsTest);
  const missing = need.filter((c) => { const s = run.slices[c.id]; return !(s && ((s.red && s.green) || s.covered)); });
  const noRed = missing.filter((c) => !(run.slices[c.id] && run.slices[c.id].red)).map((c) => c.id);
  const closed = run.state === 'closed' && checks.sameCode(product, run.tree, head);
  const check = head === null ? { ok: false, why: 'the branch has no commit' } : checks.stampCovers(product, head, true);
  const dirty = checks.workingTree(product) !== head;
  if (closed) lines.push(row('fix', 'CLOSED on this code, ' + check.why + (dirty ? '; there are changes that are not committed' : '')));
  else if (run.state === 'closed') lines.push(row('fix', 'CLOSED EARLIER - the code changed since. Check: ' + check.why));
  else lines.push(row('fix', 'OPEN - ' + (need.length - missing.length) + ' of ' + need.length + ' reproductions seen failing and then passing' + (missing.length ? '; missing ' + missing.map((c) => c.id).join(', ') : '')));
  if (!closed) {
    if (run.state === 'open' && noRed.length) say('fix (step 2) - the reproduction of ' + noRed.join(', ') + ' was never seen failing. Nothing is fixed before that.');
    else if (run.state === 'open' && missing.length) say('fix (step 3) - ' + missing.map((c) => c.id).join(', ') + ' was seen failing and is not green yet: the cause, then the least code.');
    else say('fix (step 4) - ' + (run.state === 'closed' ? 'the code changed since the fix was closed' : 'the reproduction is green') + ': the quick check, then `build.js close`.');
  } else if (dirty) say('fix - there are changes that are not committed. Commit them or put them away: nothing unrecorded is delivered.');

  const review = reviews.stampCovers(product);
  lines.push(row('review', (review.ok ? 'CLOSED - ' : 'NOT CLOSED - ') + review.why));
  if (!review.ok) say('fix (step 5) - one reader, the bug hunter: ' + review.why + '.');

  if (specs.nothingToWalk(run.criteria)) lines.push(row('proof', 'NOT NEEDED - no criterion of this fix is seen in the application'));
  else {
    const walk = walks.stampCovers(product, head);
    const stamp = walks.readStamp(product);
    const wait = walk.ok ? null : inGame(product, head);
    if (wait) { lines.push(row('proof', wait.row)); say(wait.next); }
    else lines.push(row('proof', (walk.ok ? 'VERIFIED - ' : 'NOT VERIFIED - ') + walk.why));
    if (!walk.ok && !wait) {
      if (failedOn(product, stamp, head)) say(stamp.driver === 'pg'
        ? 'fix (step 3) - the proof of this code in the game ended in FAIL: what the owner saw is still there. Back to the cause, not to another guard; then `close` and a new proof, with a new script.'
        : 'fix (step 3) - the walk of this code ended in FAIL: what the owner saw is still there. Back to the cause, not to another guard; then `close` and a walk by a new acceptance-tester.');
      else say('fix (step 6) - the ' + (walks.pending(product) || (stamp && stamp.driver === 'pg') ? 'proof' : 'walk') + ' of the reported case: ' + walk.why + '.');
    }
  }

  if (delivery) lines.push(row('pr', 'OPEN EARLIER - ' + delivery.url + ' was delivered at ' + String(delivery.sha).slice(0, 8) + ' and the branch has moved since'));
  else lines.push(row('pr', 'not opened'));
  say('fix (step 7) - reproduced, fixed, read' + (delivery ? '; `pr.js open` updates ' + delivery.url : '; nothing was delivered yet') + '.');
  return { lines, next: next() };
}

// A change that was delivered and has not landed: what the last look at its checks said.
function delivered(d, branch, product) {
  const where = d.url + ', "' + d.branch + '" at ' + String(d.sha).slice(0, 8) + (d.branch === branch ? '' : ' (this is "' + branch + '")');
  if (d.state === 'merged') return { line: row('pr', 'MERGED - ' + where), next: 'Next: open-pr (step 6) - it is merged: `pr.js landed`, then look at the deploy as the recipe says.' };
  if (d.local) {
    // The one run of the whole product a change gets, at its delivery: the merge waits for it.
    const whole = checks.fullCovers(product, d.tree || git(product, ['rev-parse', String(d.sha) + '^{tree}']));
    if (!whole.ok) return { line: row('pr', 'READY - ' + where + ', nothing pushed; the full check is not green on this code'), waits: true, next: 'Next: open-pr (step 4) - the one run of the whole product this change gets has not been seen green: ' + whole.why + '. `check.js --full`, in the background, unless this session already started one that has not ended. The merge waits for it, and for the owner to ask.' };
    return { line: row('pr', 'READY - ' + where + ', nothing pushed, full check green'), waits: true, next: 'Next: nothing until the owner asks - the change waits to be merged on this machine and the merge is theirs. When they ask for it: open-pr (step 5).' };
  }
  if (d.ci === 'green') return { line: row('pr', 'READY - ' + where + ', checks green'), waits: true, next: 'Next: nothing until the owner asks - the pull request is green and the merge is theirs. When they ask for it, or say they merged it: deliver (step 5 or 6).' };
  if (d.ci === 'red') return { line: row('pr', 'RED - ' + where + ', checks failed at the last look'), next: 'Next: open-pr (step 4) - read the failed check. A failure the change caused goes back to build as a slice.' };
  return { line: row('pr', 'OPEN - ' + where + ', checks not seen green yet'), next: 'Next: open-pr (step 4) - `pr.js watch`, in the background.' };
}

// The change under way on the branch a copy of the product has checked out, read from the
// records of that copy: { branch, lines, next, specFile, also }. null when it has none.
function underWay(product) {
  const branch = branchOf(product);
  const sha = git(product, ['rev-parse', 'HEAD']);
  const run = builds.read(product);
  const d = delivers.read(product);
  // Delivered, not landed, and nothing was committed on top of it. A delivery left on another
  // branch does not hide the change being built on this one.
  const buildHere = Boolean(run && run.branch === branch);
  const pending = Boolean(d && d.state !== 'landed');
  if (pending && (d.branch === branch ? !(d.sha !== sha && d.state === 'open') : !buildHere)) {
    const s = delivered(d, branch, product);
    return { branch: d.branch, lines: ['Change: "' + d.branch + '" in ' + product + (d.specFile ? ', spec ' + d.specFile : ''), s.line], next: s.next, waits: s.waits, specFile: d.specFile, also: [] };
  }
  const landedHere = d && d.state === 'landed' && d.branch === branch && d.sha === sha;
  if (!buildHere || landedHere) return null;
  const c = chain(product, run, pending && d.branch === branch ? d : null);
  const what = run.kind === builds.FIX ? ', a fix: "' + run.asked + '"' : ', spec ' + run.specFile;
  return { branch, lines: ['Change: "' + branch + '" in ' + product + what + ' (' + run.criteria.length + ' criteria)'].concat(c.lines), next: c.next, specFile: run.specFile,
    also: pending && d.branch !== branch ? ['Also: ' + d.url + ' was delivered from "' + d.branch + '" and was never recorded as landed.'] : [] };
}

// Git writes a Windows path with `/` and the session with `\`: two spellings of one folder.
const samePath = (a, b) => {
  const [x, y] = [path.resolve(a), path.resolve(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
};

// The other copies of the product (`git worktree list`). Each keeps its own records.
function otherCopies(product) {
  const found = [];
  for (const line of (git(product, ['worktree', 'list', '--porcelain']) || '').split('\n')) {
    if (!line.startsWith('worktree ')) continue;
    const dir = line.slice('worktree '.length);
    const root = fs.existsSync(dir) ? path.resolve(checks.repoRoot(dir)) : null;
    if (root && !samePath(root, product) && !found.includes(root)) found.push(root);
  }
  return found;
}

// When the records of a copy were last written: the newest of two changes is the live one.
function touched(root) {
  let at = 0;
  for (const f of [builds.file(root), delivers.file(root)]) { try { at = Math.max(at, fs.statSync(f).mtimeMs); } catch (_) { /* no record */ } }
  return at;
}

// The phase a spec builds. A spec committed only on the branch of its change is read from there.
function phaseOfSpec(product, specFile, branch) {
  if (!specFile) return null;
  try { return specs.phaseOf(fs.readFileSync(specFile, 'utf8')); } catch (_) { /* not in this checkout */ }
  const rel = path.relative(product, specFile);
  if (!branch || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const text = git(product, ['show', branch + ':' + rel.split(path.sep).join('/')]);
  return text === null ? null : specs.phaseOf(text);
}

const usable = (plan) => Boolean(plan && !plan.problem);
// Where the plan puts a phase: the earlier, the sooner. What is in no plan comes after.
const rank = (plan, id) => { const i = usable(plan) && id ? plan.phases.findIndex((p) => p.id === id) : -1; return i === -1 ? Infinity : i; };
// The phases a signed plan puts before this one and that nobody built yet.
const plannedBefore = (plan, id) => (usable(plan) && plan.signed && rank(plan, id) !== Infinity ? plan.phases.slice(0, rank(plan, id)).filter((p) => p.state === 'planned') : []);

function model(place, next) {
  const step = (next.match(/^Next: (write-spec|build-from-spec)\b/) || [])[1];
  const m = step && place.models[STEP_OF[step]];
  if (!m || !m.model) return [];
  const whose = { default: 'nobody named another', user: config.userFileNamed() + ' names it', project: place.config + ' names it' }[m.from];
  // The owner, 2026-12-22: "the tokens of fable ran out, what do I do?". bstack cannot see a
  // quota: the line names the model to change to. No report compares models for a step.
  const other = m.second ? '; when ' + m.model + ' is not available, on ' + m.second + ', which nobody measured for this step' : '';
  const either = m.second ? 'neither' : 'another';
  // Briefly, 2026-12-20: this line was read only when a session opened, already on a model; the
  // session that ended before it said "sigue con P5" and not which model to open it on.
  return ['Model: the session of "' + step + '" runs on ' + m.model + ' (' + whose + '; `setup.js models` shows and changes them)' + other + '. If this session is on ' + either + ', say so before starting. A session that stops before this step ends with one line for the owner: "Next session: ' + step + ', on ' + m.model + '".'];
}

// The model the session of a step runs on, or null when the step has none.
const modelOf = (place, step) => { const m = STEP_OF[step] && place.models[STEP_OF[step]]; return (m && m.model) || null; };

// What the walks noted and nobody answered, of any change, so that it is not found again by
// another reader two changes later.
function withNotes(o, r) {
  if (r.code !== 0) return r;
  let said = null;
  try {
    const place = locate(o.repo);
    const all = place && place.product ? notes.read(place.product) : [];
    // The list is one for every copy: from a copy, the ones of its branch.
    const left = place && place.copy ? notes.open(all, notes.branchOf(place.product)) : notes.open(all);
    if (left.length) said = 'Notes: ' + left.length + ' of the walks without an answer (' + ids(left) + '). `notes.js` lists them; each one is fixed or the owner says it stays.';
  } catch (e) { said = 'Notes: UNKNOWN - ' + e.message; }
  if (!said) return r;
  // Before the `Also:` lines: the hook of the session shows only the first lines.
  const i = r.lines.findIndex((l) => l.startsWith('Also:'));
  const at = i === -1 ? r.lines.length : i;
  return Object.assign({}, r, { lines: r.lines.slice(0, at).concat([said], r.lines.slice(at)) });
}

// The note the session before left for the change of this branch (pause.js): where it is and
// when it was written, right after the step, so that it is read before the step is opened. And
// the notes whose branch is gone, which nobody will pick up. The same for what a change found
// that the recipes lack (lib/learned.js): with its branch gone, nobody passed it to them.
function withHandoff(o, r) {
  if (r.code !== 0) return r;
  let line = null;
  let gone = null;
  let found = null;
  try {
    const place = locate(o.repo);
    if (!place || !place.product) return r;
    // The change these lines are about may be in another copy: its note has the name of its
    // branch and, when the session is in the product itself, it was committed in that copy.
    const branch = r.copy ? r.copy.branch : handoffs.branchOf(place.product);
    const keeper = r.copy && samePath(place.here, place.product) ? r.copy.dir : place.here;
    const note = branch ? handoffs.of(keeper, branch) : null;
    const at = note ? handoffs.writtenAt(keeper, note) : null;
    if (at) line = 'Handoff: ' + (keeper === place.here && !place.apart ? note.shown : note.file) + ' (' + at + ') - the session before left it for "' + branch + '". Read it before the step: what the owner said that no file holds, what waits for their answer (ask it first), what was not verified and what to know before touching.';
    // No record holds work the owner agreed to and nobody opened: the note names it (pause.js).
    const agreed = at && r.lines.some((l) => l.startsWith('Next: NONE')) ? handoffs.agreedIn(handoffs.firstLineOf(note)) : null;
    if (agreed && handoffs.isSkill(agreed.step, place.here)) {
      line += ' Its first line names work the owner agreed to before that session stopped, which no record holds: "' + agreed.step + ' - ' + agreed.what + '". That is what comes next, unless the owner asks for something else'
        + (handoffs.movedSince(keeper, note, place.product) ? '; "' + branch + '" got commits after the note was written, so see first that it was not done since.' : '.');
    }
    const left = place.copy ? [] : handoffs.orphans(place.here, place.product);
    if (left.length) gone = 'Handoff: ' + left.join(', ') + ' - the note' + (left.length === 1 ? '' : 's') + ' of ' + (left.length === 1 ? 'a branch' : 'branches') + ' that no longer exist' + (left.length === 1 ? 's' : '') + '. Read what still waits for the owner and tell them, then delete the file in a commit: git keeps it.';
    found = place.copy ? null : learned.left(place.here, place.product);
  } catch (_) { return r; }
  if (!line && !gone && !found) return r;
  const lines = r.lines.slice();
  if (line) {
    let at = -1;
    lines.forEach((l, i) => { if (l.startsWith('Next:') || l.startsWith('Model:')) at = i; });
    lines.splice(at + 1, 0, line);
  }
  for (const said of [gone, found].filter(Boolean)) {
    const i = lines.findIndex((l) => l.startsWith('Also:'));
    lines.splice(i === -1 ? lines.length : i, 0, said);
  }
  return Object.assign({}, r, { lines });
}

// The copies of changes that landed, or that the owner said to drop, and are still on disk.
// DNexus, 2026-12-23: 11 of 12, at 730 MB each, because nothing said they were there.
// 2026-12-24: the line came out in every session for two days and the owner never heard it,
// because it was to be told "when nothing is under way" and something always was. The line
// itself now says when it is told: once, at the end of the first answer, whatever is under way.
const TELL_COPIES = 'Tell the owner in one line at the end of your first answer of this session, whatever it is for: how many, since when and the command that removes them. Remove them only when they say so: what git ignores in a copy goes with it.';
// The full check that changes which landed still owe (lib/owed.js). It is said in every session,
// whatever is under way: the run a merge starts ends after the session that merged has moved on.
function withOwed(o, r) {
  if (r.code !== 0) return r;
  let line = null;
  try {
    const place = locate(o.repo);
    if (!place || !place.product || place.copy) return r;
    const debts = owed.read(place.product);
    if (!debts.length) return r;
    const since = debts.map((d) => String(d.at || '').slice(0, 10)).filter(Boolean).sort()[0];
    line = 'Full check: owed for ' + debts.length + ' change' + (debts.length === 1 ? '' : 's') + ' that landed without it' + (since ? ', ' + (debts.length === 1 ? '' : 'the oldest ') + 'since ' + since : '') + ': ' + debts.map(owed.named).join(', ') + '. `pr.js full-check --repo ' + place.product + '` reads whether it ran green since. Run it now, and tell the owner what it says in one line at the end of your first answer of this session, whatever it is for. Do not run the full check itself to pay it unless they ask.';
  } catch (_) { return r; }
  const i = r.lines.findIndex((l) => l.startsWith('Also:'));
  const at = i === -1 ? r.lines.length : i;
  return Object.assign({}, r, { lines: r.lines.slice(0, at).concat([line], r.lines.slice(at)) });
}

function withCopies(o, r) {
  if (r.code !== 0) return r;
  let line = null;
  try {
    const place = locate(o.repo);
    if (!place || !place.product || place.copy) return r;
    const idle = copies.list(place.product).filter((c) => !c.main && !c.gone && !underWay(c.dir));
    const left = idle.filter((c) => { const d = delivers.read(c.dir); return Boolean(d && d.state === 'landed'); });
    const gone = idle.filter((c) => { const g = builds.dropped(c.dir); return !left.includes(c) && Boolean(g && g.branch === c.branch); });
    const said = [];
    const since = left.map((c) => String(delivers.read(c.dir).landedAt || '').slice(0, 10)).filter(Boolean).sort()[0];
    if (left.length) said.push(left.length + ' of changes that landed ' + (left.length === 1 ? 'is' : 'are') + ' still on disk' + (since ? ', ' + (left.length === 1 ? '' : 'the oldest ') + 'since ' + since : '') + '. `worktree.js remove --landed` removes the ones with nothing uncommitted and keeps their records; `worktree.js list` shows them all.');
    if (gone.length) said.push(gone.length + ' of ' + (gone.length === 1 ? 'a change' : 'changes') + ' the owner said to drop ' + (gone.length === 1 ? 'is' : 'are') + ' still on disk: ' + gone.map((c) => c.dir).join(', ') + '. `worktree.js remove --repo <that folder>` removes ' + (gone.length === 1 ? 'it' : 'each') + ', and keeps what is not committed there as a patch.');
    if (said.length) line = 'Copies: ' + said.join(' And ') + ' ' + TELL_COPIES;
  } catch (_) { return r; }
  if (!line) return r;
  const i = r.lines.findIndex((l) => l.startsWith('Also:'));
  const at = i === -1 ? r.lines.length : i;
  return Object.assign({}, r, { lines: r.lines.slice(0, at).concat([line], r.lines.slice(at)) });
}

// Whether the project is set up, and one line when it is not: what bstack leaves out there and
// what turns it on. The owner, 2026-12-22: bstack was there in a project that never asked.
function said(o, r) {
  let place = null;
  try { place = locate(o.repo); } catch (_) { place = null; }
  if (!place) return r;
  if (place.setUp && place.apart) return Object.assign({}, r, { setUp: true, lines: r.lines.concat(['Project: ' + place.here + ' - this repository is its product. The specs, the handoffs and the record of the client are there, and what is written in them is committed there.']) });
  if (place.setUp) return Object.assign({}, r, { setUp: true });
  // Said first and in every session, as a version that is behind is: nothing is delivered until it is settled.
  const link = config.linked(place.here);
  if (link) return Object.assign({}, r, { behind: true, lines: ['Project: LOST - ' + place.here + ' says its project is ' + link.dir + ', and ' + link.why + ': nothing the project wrote is read here. Tell the owner before anything else. `setup.js --write`, run in the project where it is now, settles it. Until then `pr.js` delivers and merges nothing from here.'].concat(r.lines) });
  const line = 'Setup: ' + place.here + ' has no ' + config.FILE + ', so bstack says nothing when a session opens here and holds no pull request of it to a check, a review and a proof. `/bstack:setup-project` writes the file. Tell the owner in one line: the command is theirs to type.';
  return Object.assign({}, r, { setUp: false, lines: r.lines.concat([line]) });
}

// The project asks for a newer bstack than the one on this machine: said first, in every session,
// because the file of the project travels with the repository and the plugin does not. The
// owner, 2026-12-29: two machines, and every line of the state ended in "the other one is behind".
function withVersion(o, r) {
  let place = null;
  try { place = locate(o.repo); } catch (_) { place = null; }
  const b = place && place.setUp ? config.behind(place.here, o.version) : null;
  if (!b) return r;
  const line = 'Version: BEHIND - ' + path.join(place.here, config.FILE) + ' asks for bstack ' + b.needs + ' or newer and this machine has ' + b.has + ': what the project wrote for a newer bstack is not read here. Tell the owner before anything else. ' + config.UPDATE + ' Updating is theirs to do. Until then `pr.js` delivers and merges nothing from here; building, reviewing and proving go on. Do not lower `minimumVersion` and do not deliver another way.';
  return Object.assign({}, r, { behind: true, lines: [line].concat(r.lines) });
}

// A phase that landed and that the owner has not judged is said before anything else, whatever
// the step that comes next: a session opened for something else ends without asking, and the
// phase stays `built` with nobody waiting for it.
function next(o) { return withVersion(o, steps(o)); }

function steps(o) {
  const r = said(o, withOwed(o, withCopies(o, withNotes(o, withHandoff(o, route(o))))));
  if (r.code !== 0) return r;
  let plan = null;
  try { const place = locate(o.repo); plan = place && place.product && !place.copy ? planOf(place, place.product) : null; } catch (_) { plan = null; }
  if (!plan || plan.problem) return r;
  const built = waitingVerdict(plan);
  if (!built.length || r.lines.some((l) => l.startsWith('Next: nothing until the owner says how it went'))) return r;
  const first = 'First: ' + ids(built) + ' landed and the owner has not said how it went. Whatever this session is for, ask for the verdict at the end of your first answer, with the steps of its test; the `prove-it-works` skill (its section on a phase of a plan) records it.';
  return Object.assign({}, r, { flight: true, lines: [first].concat(r.lines) });
}

// What a copy says: the change on its branch, and no other. With none recorded, what the copy was
// made for is in the note of its branch or is the owner's to say: a spec that waits in the project
// may be of any change, so none is taken for the one of this copy.
function ofCopy(place, branch, run, d) {
  const product = place.product;
  const desk = config.desk(product);
  const say = (lines, nextLine, rest) => ({ code: 0, flight: true, lines: lines.concat([nextLine], model(place, nextLine), rest || []) });
  const live = underWay(product);
  if (live) return say(live.lines, live.next + (live.waits ? ' It is merged from ' + desk + ', not from this copy.' : ''), live.also);
  const head = 'Change: "' + branch + '" in ' + product;
  const leave = ' Its copy is removed from ' + desk + ' (`worktree.js remove --repo ' + product + '`), where new work starts.';
  if (d && d.state === 'landed' && d.branch === branch) return say([head + ', landed (' + d.url + ').'], 'Next: nothing here - the change of this copy landed.' + leave);
  const gone = builds.dropped(product);
  if (gone && gone.branch === branch) return say([head + ', dropped on ' + String(gone.at).slice(0, 10) + ' at the owner\'s request.'], 'Next: nothing here - the change of this copy was dropped. Its records are in ' + gone.kept + '.' + leave);
  if (run && run.branch !== branch && hasBranch(product, run.branch)) {
    const isFix = run.kind === builds.FIX;
    return say([head + '; the records of this copy are of "' + run.branch + '"' + (isFix ? ', a fix: "' + run.asked + '"' : ', spec ' + run.specFile) + '.'], 'Next: ' + (isFix ? 'fix' : 'build-from-spec') + ' - switch to "' + run.branch + '" and run this again: the records are of that branch.');
  }
  const elsewhere = otherCopies(product).map(underWay).map((c) => c && c.specFile).filter(Boolean);
  const specsWaiting = waiting(place, product, elsewhere);
  const own = ownCommits(product, branch);
  // A spec committed on the branch of this copy is the one of its change.
  const mine = specsWaiting.find((w) => own.files.includes(w.file));
  if (mine) return say([head + ', with nothing built yet.', row('spec', mine.kind.toUpperCase() + ' - ' + mine.file)], nextForSpec(mine));
  if (own.count) return say([head + ', with nothing recorded.'], 'Next: nothing until the owner says what this branch is - "' + branch + '" carries ' + own.count + ' commit(s) that are in no main branch, and no record of this copy says what built them.');
  const approved = specsWaiting.filter((w) => w.kind === 'approved').map((w) => w.file);
  return say([head + ', with nothing recorded yet.'], 'Next: NONE - nothing was opened in this copy. The note of its branch says what it is for, or the owner does: ask when there is no note, and take no other change here. Then `build-from-spec` when it has an approved spec, or `fix`.'
    + (approved.length ? ' Approved and built by nobody: ' + approved.slice(0, ALSO + 1).join(', ') + (approved.length > ALSO + 1 ? ' and ' + (approved.length - ALSO - 1) + ' more' : '') + '.' : ''));
}

// { code, lines, flight }: `flight` is true when a change is under way and a step is waiting.
function route(o) {
  const place = locate(o.repo);
  if (!place) return { code: 1, flight: false, lines: ['Next: UNKNOWN - ' + path.resolve(o.repo) + ' is not inside a git repository.'] };
  if (!place.product) return { code: 1, flight: false, lines: ['Next: UNKNOWN - the product named in ' + path.join(place.here, place.config) + ' (' + place.productNamed + ') is not a git repository.'] };
  const product = place.product;
  if (!tech.of(product)) return { code: 0, flight: false, lines: ['Next: NONE - ' + product + ' is ' + tech.NEITHER + ': ' + tech.NO_ROUTE + '.' + (place.productNamed ? '' : ' If the product is another repository, `setup.js --product <dir> --write` names it in ' + place.config + '.')] };

  const branch = branchOf(product);
  const sha = git(product, ['rev-parse', 'HEAD']);
  const run = builds.read(product);
  const d = delivers.read(product);
  // With no folder of specs named in the configuration, specs are where this copy last kept
  // one: next to the spec of its build or of its delivery. Read from a record, not guessed.
  if (!place.specsDir) {
    const known = (run && run.specFile) || (d && d.specFile);
    if (known && fs.existsSync(path.dirname(known))) place.specsDir = path.dirname(known);
  }
  if (place.copy) return ofCopy(place, branch, run, d);
  const plan = planOf(place, product);
  const planLines = plan ? [planLine(plan)] : [];
  const out = (lines, nextLine, building) => {
    const rest = waiting(place, product, building).slice(0, ALSO).map((w) => 'Also: ' + w.file + ' (' + w.kind + ').');
    return { code: 0, flight: true, lines: lines.concat([nextLine], model(place, nextLine), planLines, rest) };
  };

  const copies = otherCopies(product).map((dir) => ({ dir, live: underWay(dir) })).filter((c) => c.live);
  for (const c of copies) { c.rank = rank(plan, phaseOfSpec(c.dir, c.live.specFile, c.live.branch)); c.at = touched(c.dir); }
  copies.sort((x, y) => (x.rank === y.rank ? y.at - x.at : x.rank - y.rank));
  const alsoCopy = (c) => 'Also: "' + c.live.branch + '" in the worktree ' + c.dir + ' - ' + c.live.next.replace(/^Next: /, '');
  const copySpecs = copies.map((c) => c.live.specFile).filter(Boolean);

  // A change on the branch this copy has checked out.
  const live = underWay(product);
  if (live) {
    const r = out(live.lines, live.next, [live.specFile].concat(copySpecs));
    r.lines.push(...live.also, ...copies.map(alsoCopy));
    return r;
  }
  // A build left on another branch that still exists. It waits when the signed plan puts a
  // phase nobody built before the one it builds, or when a change in a worktree comes first.
  const landedElsewhere = run && d && d.state === 'landed' && d.branch === run.branch;
  const left = Boolean(run && run.branch !== branch && !landedElsewhere && hasBranch(product, run.branch));
  const isFix = Boolean(run && run.kind === builds.FIX);
  const leftPhase = left && !isFix ? phaseOfSpec(product, run.specFile, run.branch) : null;
  const before = left ? plannedBefore(plan, leftPhase) : [];
  const leftRank = rank(plan, leftPhase);
  const leftFirst = left && !before.length && (!copies.length || leftRank < copies[0].rank || (leftRank === copies[0].rank && touched(product) >= copies[0].at));
  const leftSpec = left && run.specFile ? [run.specFile] : [];
  const leftWhat = left ? '"' + run.branch + '" holds ' + (run.state === 'closed' ? 'a closed' : 'an open') + (isFix ? ' fix: "' + run.asked + '"' : ' build' + (leftPhase ? ' of ' + leftPhase : '') + ' (' + run.specFile + ')') : '';
  const held = !left || leftFirst ? [] : ['Also: ' + leftWhat + (before.length ? ' that waits: the plan puts ' + ids(before) + ' before it.' : ', left on that branch of this copy.')];
  if (leftFirst) {
    const r = out(['Change: "' + run.branch + '" in ' + product + (isFix ? ', a fix: "' + run.asked + '"' : ', spec ' + run.specFile), row(isFix ? 'fix' : 'build', (run.state === 'closed' ? 'CLOSED' : 'OPEN') + ' on "' + run.branch + '", and this is "' + branch + '"')],
      'Next: ' + (isFix ? 'fix' : 'build-from-spec') + ' - switch to "' + run.branch + '" and run this again: the records are of that branch.', leftSpec.concat(copySpecs));
    r.lines.push(...copies.map(alsoCopy));
    return r;
  }
  // A change in another copy of the product. Its records, and its code, are in that folder.
  if (copies.length) {
    const c = copies[0];
    const rest = waiting(place, product, leftSpec.concat(copySpecs)).slice(0, ALSO).map((w) => 'Also: ' + w.file + ' (' + w.kind + ').');
    return { code: 0, flight: true, copy: { dir: c.dir, branch: c.live.branch }, lines: c.live.lines.concat([c.live.next, 'Worktree: this change is in ' + c.dir + ', and this is ' + path.resolve(product) + '. Its records are in that copy: every script of the step takes `--repo ' + c.dir + '`, every agent is given that folder as the product repository, and the session stays where it is.'],
      model(place, c.live.next), planLines, c.live.also, copies.slice(1).map(alsoCopy), held, rest) };
  }
  // Nothing being built here, as far as this copy knows. The records of a change stay in the
  // copy that built it: a branch with work of its own and no record is said, not guessed at.
  const specsWaiting = waiting(place, product, leftSpec);
  const own = (run && run.branch === branch) || (d && d.branch === branch) ? { count: 0, files: [] } : ownCommits(product, branch);
  // Briefly, 2026-12-19: the approval of P4 was committed on the branch of P4, and the router took
  // that commit for work nobody recorded. A branch that carries its approved spec and nothing else
  // is the one its build starts from.
  const only = own.files.length === 1 ? specsWaiting.find((w) => w.kind === 'approved' && w.file === own.files[0]) : null;
  if (only) specsWaiting.unshift(...specsWaiting.splice(specsWaiting.indexOf(only), 1));
  // A checkout still on the branch of a change the owner said to drop (`build.js drop`): its
  // commits have a record, and nothing new starts on that branch.
  const gone = builds.dropped(product);
  const droppedHere = gone && gone.branch === branch && !(run && run.branch === branch) ? '"' + branch + '" is the branch of a change that was dropped on ' + String(gone.at).slice(0, 10) + ' at the owner\'s request, and this checkout is still on it' : null;
  const stray = !droppedHere && own.count && !only ? '"' + branch + '" carries ' + own.count + ' commit(s) that are in no main branch, and no record of this copy says what built them' : null;
  const end = (r) => {
    r.lines.push(...held);
    if (droppedHere) r.lines.push('Note: ' + droppedHere + '. Switch it to the branch new work starts from before anything else; the records of that change are in ' + gone.kept + '.');
    if (stray) r.lines.push('Note: ' + stray + '. The records of a change stay in the copy that built it.');
    return r;
  };
  // A phase that landed and that the plan does not know about comes first: until its state is
  // written, the plan answers "what is left?" with a phase that is done.
  const fromPlan = plan ? nextForPlan(plan) : null;
  if (fromPlan && fromPlan.startsWith('Next: open-pr')) return end({ code: 0, flight: true, lines: ['Change: none is being built in ' + product + '.'].concat(planLines, [fromPlan]) });
  // A spec may be waiting.
  if (specsWaiting.length) {
    const first = specsWaiting[0];
    // An approved spec next to a branch nobody here built: opening a build would ask for
    // failing tests of code that may already be written.
    if (droppedHere && first.kind === 'approved') {
      return { code: 0, flight: true, lines: ['Change: none is being built in ' + product + '.', row('spec', 'APPROVED - ' + first.file),
        'Next: nothing until this checkout is off that branch - ' + droppedHere + '. A build opened here would start on top of what was dropped: switch to the branch the build starts from, then run this again.']
        .concat(planLines, held, specsWaiting.slice(1, 1 + ALSO).map((w) => 'Also: ' + w.file + ' (' + w.kind + ').')) };
    }
    if (stray && first.kind === 'approved') {
      return { code: 0, flight: true, lines: ['Change: none is recorded in ' + product + '.', row('spec', 'APPROVED - ' + first.file),
        'Next: nothing until the owner says what this branch is - ' + stray + '. If it is the change of that spec, built in another copy, it is finished there; if it is something else, switch to the branch the build starts from.']
        .concat(planLines, held, specsWaiting.slice(1, 1 + ALSO).map((w) => 'Also: ' + w.file + ' (' + w.kind + ').')) };
    }
    const nextLine = nextForSpec(first);
    return end({ code: 0, flight: true, lines: ['Change: none is being built in ' + product + '.', row('spec', first.kind.toUpperCase() + ' - ' + first.file), nextLine]
      .concat(model(place, nextLine), planLines, specsWaiting.slice(1, 1 + ALSO).map((w) => 'Also: ' + w.file + ' (' + w.kind + ').')) });
  }
  // No change and no spec: the plan says which phase comes next, or what it waits for.
  if (fromPlan) return end({ code: 0, flight: true, lines: ['Change: none is being built in ' + product + '.'].concat(planLines, [fromPlan], model(place, fromPlan)) });
  if (plan) return end({ code: 0, flight: false, lines: planLines.concat(['Next: NONE - no change is under way in ' + product + ' and the plan asks for nothing. New work starts at the table of the `whats-next` skill.']) });
  return end({ code: 0, flight: false, lines: ['Next: NONE - no change is under way in ' + product + (place.specsDir ? ' and no spec is waiting in ' + place.specsDir : '') + '. New work starts at the table of the `whats-next` skill.'] });
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const result = next(parseArgs(process.argv.slice(2)));
  process.stdout.write(result.lines.filter(Boolean).join('\n') + '\n');
  process.exit(result.code);
}

module.exports = { next, parseArgs, locate, waiting, planOf, planLine, nextForPlan, otherCopies, modelOf, MODELS };
