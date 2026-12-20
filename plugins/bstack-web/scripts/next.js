#!/usr/bin/env node
'use strict';
// bstack-web · says where a change stands and which step comes next, from the records the
// other scripts left: the spec, the build, the check, the review, the walk and the delivery.
// In the pilot project the owner opened 148 of 217 sessions to say which step was next, 50 of
// them by pasting the line the agent had written at the end of the session before. The records
// already hold that answer; this script reads it. It runs nothing, asks nothing of the network
// and decides nothing a record does not say: what `Next:` names is the skill to open.
//
//   node next.js [--repo <dir>]
//
// <dir> is the repository the session is in. When the product is another repository, or to find
// specs nobody built yet, the project says where in `.claude/bstack-web.json`:
//   { "product": "../shop", "specs": "docs/specs", "models": { "define": "fable", "build": "opus" } }
// When the project has a milestone plan (the core's `plan` skill writes it and `phase.js` keeps
// its states), a phase is a change: its spec carries `Phase: P3`. This script reads the plan to
// say how far it is and which phase comes next. It never writes in it.
// Exit code: 0 when the records could be read, whatever they say; 1 when they could not.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const checks = require('./check.js');
const specs = require('./spec.js');
const builds = require('./build.js');
const reviews = require('./review.js');
const walks = require('./walk.js');
const delivers = require('./deliver.js');
const plans = require('./lib/plan.js');

const CONFIG = path.join('.claude', 'bstack-web.json');
const ALSO = 2;

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null;
}
const branchOf = (root) => git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
const hasBranch = (root, name) => git(root, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + name]) !== null;
const expand = (p, base) => path.resolve(base, p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);

function parseArgs(argv) {
  const o = { repo: process.cwd() };
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--repo') o.repo = argv[++i];
  return o;
}

// Where the session is, where the product is and where specs are kept. null outside a repository.
function locate(dir) {
  const here = checks.repoRoot(path.resolve(dir));
  if (!here) return null;
  let config = null;
  try { config = JSON.parse(fs.readFileSync(path.join(here, CONFIG), 'utf8')); } catch (_) { config = null; }
  const c = config && typeof config === 'object' ? config : {};
  const named = typeof c.product === 'string' && c.product.trim() !== '';
  return {
    here,
    product: named ? checks.repoRoot(expand(c.product, here)) : here,
    productNamed: named ? expand(c.product, here) : null,
    specsDir: typeof c.specs === 'string' && c.specs.trim() !== '' ? expand(c.specs, here) : null,
    models: c.models && typeof c.models === 'object' ? c.models : {},
  };
}

const pad = (s) => (s + '          ').slice(0, 10);
const row = (step, text) => '  ' + pad(step) + text;
function specOf(file) {
  try { return specs.state(fs.readFileSync(file, 'utf8')); } catch (_) { return { kind: 'unreadable', why: 'the file can no longer be read' }; }
}

// A spec says itself that its change landed (`deliver.js landed` writes the line), so any copy
// of the project knows it.
function landedSpec(file) {
  try { return specs.landedOf(fs.readFileSync(file, 'utf8')) !== null; } catch (_) { return false; }
}

// Commits of this branch that are in no main branch of the product. 0 on a main branch, and
// when the repository has none to compare with.
function ownCommits(product, branch) {
  if (!branch || delivers.NEVER.includes(branch)) return 0;
  const refs = (git(product, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']) || '').split('\n').filter((r) => r && delivers.NEVER.includes(r.split('/').pop()));
  if (!refs.length) return 0;
  return Number(git(product, ['rev-list', '--count', 'HEAD', '--not'].concat(refs))) || 0;
}

// Specs of the project nobody built: drafts, approved ones without a build, and approved ones
// edited since. The ones whose change landed, and the one being built, are left out.
function waiting(place, product, building) {
  if (!place.specsDir) return [];
  let names = [];
  try { names = fs.readdirSync(place.specsDir).filter((f) => f.endsWith('.md')); } catch (_) { return []; }
  const found = [];
  for (const name of names) {
    const file = path.join(place.specsDir, name);
    if (file === building || landedSpec(file)) continue;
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
  if (stale) return 'Next: phase - ' + stale.id + ' "' + stale.name + '" landed and the plan still reads planned. The `phase` skill of the core from its step 4: `phase.js set ' + stale.id + ' built`, commit the plan, and ask the owner to look at it deployed.';
  if (!plan.signed) return 'Next: plan - ' + plan.name + ' is not signed, and no phase opens before the owner signs it: the `plan` skill of the core (step 7).';
  const built = waitingVerdict(plan);
  const wait = 'Next: nothing until the owner says how it went - ' + ids(built) + ' landed and wait' + (built.length === 1 ? 's' : '') + ' for the owner\'s verdict';
  if (built.length >= plans.UNTESTED_CAP) return wait + ', and with ' + plans.UNTESTED_CAP + ' waiting no other phase opens. When they answer: the `phase` skill of the core (step 6).';
  const coming = nextPhase(plan);
  if (coming) return 'Next: define - ' + coming.id + ' "' + coming.name + '" is the next phase of ' + plan.name + '. `phase.js open ' + coming.id + '` (the `phase` skill of the core, step 2) prints its contract: define from it, and write `Phase: ' + coming.id + '` in the spec.';
  if (built.length) return wait + '. When they answer: the `phase` skill of the core (step 6).';
  return null;
}

const nextForSpec = (w) => (w.kind === 'approved'
  ? 'Next: build - ' + w.file + ' is approved and nothing was built from it. In a session other than the one that defined it.'
  : w.kind === 'draft'
    ? 'Next: define - ' + w.file + ' is a draft. Finish the interview, or show the criteria and wait for the owner to approve; nothing is built from a draft.'
    : 'Next: define - ' + w.file + ': ' + w.why + '. Show the owner what changed; it needs a new approval.');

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
  if (spec.kind !== 'approved') say('define - the spec of this change cannot be built from: ' + spec.why + '. That is the owner\'s to approve.');

  const need = run.criteria.filter(builds.needsTest);
  const missing = need.filter((c) => { const s = run.slices[c.id]; return !(s && ((s.red && s.green) || s.covered)); }).map((c) => c.id);
  const closed = run.state === 'closed' && checks.sameCode(product, run.tree, head);
  const check = head === null ? { ok: false, why: 'the branch has no commit' } : checks.stampCovers(product, head);
  const dirty = checks.workingTree(product) !== head;
  if (closed) lines.push(row('build', 'CLOSED on this code, full check green' + (dirty ? '; there are changes that are not committed' : '')));
  else if (run.state === 'closed') lines.push(row('build', 'CLOSED EARLIER - the code changed since. Full check: ' + check.why));
  else lines.push(row('build', 'OPEN - ' + (need.length - missing.length) + ' of ' + need.length + ' criteria with a test seen red and then green' + (missing.length ? '; missing ' + missing.join(', ') : '')));
  if (!closed) {
    if (run.state === 'open' && missing.length) say('build (step 4) - a slice for ' + missing.join(', ') + '. Each one by a new builder.');
    else say('build (step 6) - ' + (run.state === 'closed' ? 'the code changed since the build was closed' : 'every slice is in') + ': the full check, then `build.js close`. Then on to the review, the walk and the delivery without waiting for the owner.');
  } else if (dirty) say('build - there are changes that are not committed. Commit them as a slice or put them away: nothing unrecorded is delivered.');

  const review = reviews.stampCovers(product);
  lines.push(row('review', (review.ok ? 'CLOSED - ' : 'NOT CLOSED - ') + review.why));
  if (!review.ok) say('review - ' + review.why + '.');

  const walk = walks.stampCovers(product, head);
  const stamp = walks.readStamp(product);
  lines.push(row('walk', (walk.ok ? 'VERIFIED - ' : 'NOT VERIFIED - ') + walk.why));
  if (!walk.ok) {
    if (stamp && stamp.tree === head && stamp.verdict === 'fail') say('build - the walk of this code ended in FAIL. Each criterion not met goes back as a slice (a test that fails for it, the fix, green), then `close` and a walk by a new walker.');
    else say('walk - ' + walk.why + '.');
  }

  if (delivery) lines.push(row('delivery', 'OPEN EARLIER - ' + delivery.url + ' was delivered at ' + String(delivery.sha).slice(0, 8) + ' and the branch has moved since'));
  else lines.push(row('delivery', 'not opened'));
  say('deliver - built, reviewed and walked on this code' + (delivery ? '; `open` updates ' + delivery.url : '; nothing was delivered yet') + '.');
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

  if (!run.criteria.some((c) => specs.isWalked({ proof: c.proof || undefined }))) lines.push(row('walk', 'NOT NEEDED - no criterion of this fix is seen in the application'));
  else {
    const walk = walks.stampCovers(product, head);
    const stamp = walks.readStamp(product);
    lines.push(row('walk', (walk.ok ? 'VERIFIED - ' : 'NOT VERIFIED - ') + walk.why));
    if (!walk.ok) {
      if (stamp && stamp.tree === head && stamp.verdict === 'fail') say('fix (step 3) - the walk of this code ended in FAIL: what the owner saw is still there. Back to the cause, not to another guard; then `close` and a walk by a new walker.');
      else say('fix (step 6) - the walk of the reported case: ' + walk.why + '.');
    }
  }

  if (delivery) lines.push(row('delivery', 'OPEN EARLIER - ' + delivery.url + ' was delivered at ' + String(delivery.sha).slice(0, 8) + ' and the branch has moved since'));
  else lines.push(row('delivery', 'not opened'));
  say('fix (step 7) - reproduced, fixed, read' + (delivery ? '; `deliver.js open` updates ' + delivery.url : '; nothing was delivered yet') + '.');
  return { lines, next: next() };
}

// A change that was delivered and has not landed: what the last look at its checks said.
function delivered(d, branch) {
  const where = d.url + ', "' + d.branch + '" at ' + String(d.sha).slice(0, 8) + (d.branch === branch ? '' : ' (this is "' + branch + '")');
  if (d.state === 'merged') return { line: row('delivery', 'MERGED - ' + where), next: 'Next: deliver (step 6) - it is merged: `deliver.js landed`, then look at the deploy as the recipe says.' };
  if (d.ci === 'green') return { line: row('delivery', 'READY - ' + where + ', checks green'), next: 'Next: nothing until the owner asks - the pull request is green and the merge is theirs. When they ask for it, or say they merged it: deliver (step 5 or 6).' };
  if (d.ci === 'red') return { line: row('delivery', 'RED - ' + where + ', checks failed at the last look'), next: 'Next: deliver (step 4) - read the failed check. A failure the change caused goes back to build as a slice.' };
  return { line: row('delivery', 'OPEN - ' + where + ', checks not seen green yet'), next: 'Next: deliver (step 4) - `deliver.js watch`, in the background.' };
}

function model(place, next) {
  const step = (next.match(/^Next: (define|build)\b/) || [])[1];
  const m = step && place.models[step];
  return typeof m === 'string' && m ? ['Model: the project runs the session of "' + step + '" on ' + m + '. If this session is on another, say so before starting.'] : [];
}

// A phase that landed and that the owner has not judged is said before anything else, whatever
// the step that comes next: a session opened for something else ends without asking, and the
// phase stays `built` with nobody waiting for it.
function next(o) {
  const r = route(o);
  if (r.code !== 0) return r;
  let plan = null;
  try { const place = locate(o.repo); plan = place && place.product ? planOf(place, place.product) : null; } catch (_) { plan = null; }
  if (!plan || plan.problem) return r;
  const built = waitingVerdict(plan);
  if (!built.length || r.lines.some((l) => l.startsWith('Next: nothing until the owner says how it went'))) return r;
  const first = 'First: ' + ids(built) + ' landed and the owner has not said how it went. Whatever this session is for, ask for the verdict at the end of your first answer, with the steps of its test; the `phase` skill of the core (step 6) records it.';
  return Object.assign({}, r, { flight: true, lines: [first].concat(r.lines) });
}

// { code, lines, flight }: `flight` is true when a change is under way and a step is waiting.
function route(o) {
  const place = locate(o.repo);
  if (!place) return { code: 1, flight: false, lines: ['Next: UNKNOWN - ' + path.resolve(o.repo) + ' is not inside a git repository.'] };
  if (!place.product) return { code: 1, flight: false, lines: ['Next: UNKNOWN - the product named in ' + path.join(place.here, CONFIG) + ' (' + place.productNamed + ') is not a git repository.'] };
  const product = place.product;
  if (!checks.isWebProject(product)) return { code: 0, flight: false, lines: ['Next: NONE - ' + product + ' is not a web project (its package.json declares no check).' + (place.productNamed ? '' : ' If the product is another repository, name it in ' + CONFIG + '.')] };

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
  const plan = planOf(place, product);
  const planLines = plan ? [planLine(plan)] : [];
  const out = (lines, nextLine, building) => {
    const rest = waiting(place, product, building).slice(0, ALSO).map((w) => 'Also: ' + w.file + ' (' + w.kind + ').');
    return { code: 0, flight: true, lines: lines.concat([nextLine], model(place, nextLine), planLines, rest) };
  };

  // Delivered, not landed, and nothing was committed on top of it. A delivery left on another
  // branch does not hide the change being built on this one.
  const buildHere = Boolean(run && run.branch === branch);
  const pending = Boolean(d && d.state !== 'landed');
  if (pending && (d.branch === branch ? !(d.sha !== sha && d.state === 'open') : !buildHere)) {
    const s = delivered(d, branch);
    return out(['Change: "' + d.branch + '" in ' + product + (d.specFile ? ', spec ' + d.specFile : ''), s.line], s.next, d.specFile);
  }
  const landedHere = d && d.state === 'landed' && d.branch === branch && d.sha === sha;
  // A build on this branch.
  if (buildHere && !landedHere) {
    const c = chain(product, run, pending && d.branch === branch ? d : null);
    const what = run.kind === builds.FIX ? ', a fix: "' + run.asked + '"' : ', spec ' + run.specFile;
    const r = out(['Change: "' + branch + '" in ' + product + what + ' (' + run.criteria.length + ' criteria)'].concat(c.lines), c.next, run.specFile);
    if (pending && d.branch !== branch) r.lines.push('Also: ' + d.url + ' was delivered from "' + d.branch + '" and was never recorded as landed.');
    return r;
  }
  // A build left on another branch that still exists.
  const landedElsewhere = run && d && d.state === 'landed' && d.branch === run.branch;
  if (run && run.branch !== branch && !landedElsewhere && hasBranch(product, run.branch)) {
    const isFix = run.kind === builds.FIX;
    return out(['Change: "' + run.branch + '" in ' + product + (isFix ? ', a fix: "' + run.asked + '"' : ', spec ' + run.specFile), row(isFix ? 'fix' : 'build', (run.state === 'closed' ? 'CLOSED' : 'OPEN') + ' on "' + run.branch + '", and this is "' + branch + '"')],
      'Next: ' + (isFix ? 'fix' : 'build') + ' - switch to "' + run.branch + '" and run this again: the records are of that branch.', run.specFile);
  }
  // Nothing being built here, as far as this copy knows. The records of a change stay in the
  // copy that built it: a branch with work of its own and no record is said, not guessed at.
  const own = (run && run.branch === branch) || (d && d.branch === branch) ? 0 : ownCommits(product, branch);
  const stray = own ? '"' + branch + '" carries ' + own + ' commit(s) that are in no main branch, and no record of this copy says what built them' : null;
  const end = (r) => { if (stray) r.lines.push('Note: ' + stray + '. The records of a change stay in the copy that built it.'); return r; };
  // A phase that landed and that the plan does not know about comes first: until its state is
  // written, the plan answers "what is left?" with a phase that is done.
  const fromPlan = plan ? nextForPlan(plan) : null;
  if (fromPlan && fromPlan.startsWith('Next: phase')) return end({ code: 0, flight: true, lines: ['Change: none is being built in ' + product + '.'].concat(planLines, [fromPlan]) });
  // A spec may be waiting.
  const specsWaiting = waiting(place, product, null);
  if (specsWaiting.length) {
    const first = specsWaiting[0];
    // An approved spec next to a branch nobody here built: opening a build would ask for
    // failing tests of code that may already be written.
    if (stray && first.kind === 'approved') {
      return { code: 0, flight: true, lines: ['Change: none is recorded in ' + product + '.', row('spec', 'APPROVED - ' + first.file),
        'Next: nothing until the owner says what this branch is - ' + stray + '. If it is the change of that spec, built in another copy, it is finished there; if it is something else, switch to the branch the build starts from.']
        .concat(planLines, specsWaiting.slice(1, 1 + ALSO).map((w) => 'Also: ' + w.file + ' (' + w.kind + ').')) };
    }
    const nextLine = nextForSpec(first);
    return end({ code: 0, flight: true, lines: ['Change: none is being built in ' + product + '.', row('spec', first.kind.toUpperCase() + ' - ' + first.file), nextLine]
      .concat(model(place, nextLine), planLines, specsWaiting.slice(1, 1 + ALSO).map((w) => 'Also: ' + w.file + ' (' + w.kind + ').')) });
  }
  // No change and no spec: the plan says which phase comes next, or what it waits for.
  if (fromPlan) return end({ code: 0, flight: true, lines: ['Change: none is being built in ' + product + '.'].concat(planLines, [fromPlan], model(place, fromPlan)) });
  if (plan) return end({ code: 0, flight: false, lines: planLines.concat(['Next: NONE - no change is under way in ' + product + ' and the plan asks for nothing. New work starts at the table of the `next` skill.']) });
  return end({ code: 0, flight: false, lines: ['Next: NONE - no change is under way in ' + product + (place.specsDir ? ' and no spec is waiting in ' + place.specsDir : '') + '. New work starts at the table of the `next` skill.'] });
}

if (require.main === module) {
  const result = next(parseArgs(process.argv.slice(2)));
  process.stdout.write(result.lines.filter(Boolean).join('\n') + '\n');
  process.exit(result.code);
}

module.exports = { next, parseArgs, locate, waiting, planOf, planLine, nextForPlan, CONFIG };
