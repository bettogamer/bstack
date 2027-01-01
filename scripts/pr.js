#!/usr/bin/env node
'use strict';
// bstack · delivers a change that was built, checked, reviewed and walked: pushes its branch
// and opens the pull request. It is the one way the agent publishes without being asked, so it
// is narrow on purpose: it refuses the branches a deploy reads, it refuses code whose records
// are not all green, it never forces a push, and it merges only what it delivered.
//
// The body of the pull request is the page the owner reads before merging, not a review of the
// diff (14 pull requests of the pilot project were merged 3.5 minutes after they were opened).
// This script writes it from what the other scripts recorded, with what waits for the owner on
// top. The agent adds two things in a file: a drawing of the change and the door.
//
//   node pr.js open [--remote <name>] --base <branch> --title <text> --body <file.md> [--dry-run] [--repo <dir>]
//   node pr.js watch [--rerun] [--once] [--repo <dir>]
//   node pr.js checks [--repo <dir>]
//   node pr.js merge [--method merge|squash|rebase] [--owing-the-full-check "<the owner's words>"] [--repo <dir>]
//       (--remote is left out, and rebase is not a method, where the project lands by a local merge)
//   node pr.js landed [--mirror <remote>] [--repo <dir>]
//   node pr.js full-check [--repo <dir>]
//   node pr.js --status [--repo <dir>]
// Nothing waits for a pull request but the pull request: `watch --once` reads its checks one time
// and comes back, and `checks` does that for the pull request of every copy of the product
// (worktree.js), so the owner asks how they all stand from wherever they are.
// One session can carry two changes, and the watch of one ends while it is in the middle of the
// other: what both print names the change and its copy, and an `Apart:` line says that it is told
// to the owner and does not take the place of the work under way.
// A change made on the branch of a pull request that has not landed (`worktree.js add --on`) is
// opened against that branch: its page and its checks are of that change alone. `merge` refuses
// it until the one below has landed, then moves it to the base and merges it there.
// A fix (scripts/build.js fix) is delivered the same way with less behind it: the quick check,
// one reader, and a walk only when something of it is seen in the application. Its page opens
// with what the owner asked and how it was understood, since nobody approved a spec.
// A change the owner proved in the game (the `pg` driver of proof.js) was seen working before
// its merge, on the code that landed: `landed` writes that proof as the verdict of the phase its
// spec builds, and nobody asks the owner to look at it again. A change an agent walked still
// waits for the owner's look after the merge.
// A change delivered on the check of the change, or a fix on the quick check, lands owing the full
// check: `landed` writes that down (lib/owed.js) and `next.js` says it in every session.
// `full-check` reads the runs the merge started on the commit that landed, or on the tip of the
// base when it holds that commit, and takes what is owed off the list only when they are green.
// A project that says its changes land by a local merge (`"land": "local-merge"`, lib/config.js)
// has no pull request: one person who works alone has no one to read it, and every push spends
// minutes of the checks of GitHub. The same commands deliver it with nothing pushed and no `gh`:
// `open` (with no --remote) asks the records for the same things and leaves the page the owner
// reads, `merge` merges the branch into the base branch on this machine, and `landed` records
// it. A change closes on the quick check and its own tests, so the whole product runs once for
// it, at its delivery: `open` says to start `check.js --full` in the background, the owner reads
// the page meanwhile, and `merge` is refused until that run is green on the code delivered. It
// is the place the checks of a pull request had. When it is red for something the change did not
// cause, the owner may ask for the merge all the same (`--owing-the-full-check`, with their
// words): the change lands owing it, and so does one whose base moved meanwhile, since the
// merged code was never checked. What is owed is paid by `check.js --full` on the base, before
// anything is published. The base is left ahead of its remote: the push is the owner's to ask for.
// The record of what the client said (client.js) is read before `open` and `merge`: with the marks
// of a merge in it, or one id on two entries, nothing is delivered until it is settled there.
// `merge` is refused from inside a copy: a change is delivered from its own copy, and merged from the
// folder that is never one (the project, or the main checkout), where every change under way is
// seen. So is any delivery of a product whose project is no longer where it says.
// Every command takes --repo <dir>. Exit code: 0 when the command did what it was asked.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const checks = require('./check.js');
const owed = require('./lib/owed.js');
const QUICK = 'quick';
const specs = require('./spec.js');
const builds = require('./build.js');
const reviews = require('./review.js');
const walks = require('./proof.js');
const notes = require('./notes.js');
const phases = require('./phase.js');
const config = require('./lib/config.js');
const client = require('./client.js');
const copies = require('./lib/copies.js');
const learned = require('./lib/learned.js');

const NEVER = ['main', 'master', 'production', 'prod', 'release', 'HEAD'];
const MAX_OWN = 25;
const METHODS = ['merge', 'squash', 'rebase'];
const WHAT = '## What changes';
const DOOR = '## Door';

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status === null ? 1 : r.status, out: (r.stdout || '').replace(/\s+$/, ''), err: (r.stderr || '').replace(/\s+$/, '') };
}
const gitOut = (root, args) => { const r = git(root, args); return r.status === 0 ? r.out : null; };
function spawnGh(args, root) {
  const r = spawnSync(bin('gh'), args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) return { status: 127, out: '', err: String(r.error.message) };
  return { status: r.status === null ? 1 : r.status, out: (r.stdout || '').replace(/\s+$/, ''), err: (r.stderr || '').replace(/\s+$/, '') };
}

const file = (root) => { const d = checks.stampFile(root); return d === null ? null : path.join(path.dirname(d), 'pr.json'); };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const read = (root) => readJson(file(root));
function write(root, value) {
  fs.mkdirSync(path.dirname(file(root)), { recursive: true });
  fs.writeFileSync(file(root), JSON.stringify(value, null, 2) + '\n');
}
const branchOf = (root) => gitOut(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
const headOf = (root) => gitOut(root, ['rev-parse', 'HEAD']);

function parseArgs(argv) {
  const o = { command: null, repo: process.cwd(), remote: null, base: null, title: null, body: null, mirror: null, method: 'merge', owing: null, dryRun: false, rerun: false, once: false, status: false, now: null, cwd: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = argv[++i];
    else if (a === '--remote') o.remote = argv[++i];
    else if (a === '--base') o.base = argv[++i];
    else if (a === '--title') o.title = argv[++i];
    else if (a === '--body') o.body = argv[++i];
    else if (a === '--mirror') o.mirror = argv[++i];
    else if (a === '--method') o.method = argv[++i];
    else if (a === '--owing-the-full-check') o.owing = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : '';
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--rerun') o.rerun = true;
    else if (a === '--once') o.once = true;
    else if (a === '--status') o.status = true;
    else if (!a.startsWith('--') && o.command === null) o.command = a;
  }
  return o;
}

// How a folder is written in what this prints: git names a folder of Windows with `/` and
// path.join with `\`. A folder is said the way the system writes it, as pause.js does.
const folder = (dir) => path.resolve(dir);

// `owner/name` of a GitHub remote, from its URL, or null.
function slug(url) {
  const m = String(url || '').trim().match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  return m ? m[1] + '/' + m[2] : null;
}

const refused = (what, why) => ({ code: 1, lines: ['PR: ' + what + ' - ' + why] });
const one = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// What the agent wrote: the drawing and the door. Returns { what, door, bad }.
function ownPart(text) {
  const bad = [];
  const lines = String(text).replace(/\s+$/, '').split(/\r?\n/);
  const a = lines.findIndex((l) => l.trim() === WHAT);
  const b = lines.findIndex((l) => l.trim() === DOOR);
  if (a < 0 || b < 0 || b < a) return { bad: ['it needs two parts, in this order: `' + WHAT + '` (the smallest drawing that explains the change) and `' + DOOR + '`'] };
  if (lines.slice(0, a).some((l) => l.trim())) bad.push('nothing goes before `' + WHAT + '`: the rest of the page is written from the records');
  const what = lines.slice(a + 1, b).join('\n').trim();
  const door = lines.slice(b + 1).join('\n').trim();
  if (!what) bad.push('`' + WHAT + '` is empty');
  if (!/^\**Door:\**\s*(one-way|two-way)\b/im.test(door)) bad.push('`' + DOOR + '` needs a line `Door: one-way` or `Door: two-way`: can this merge be walked back?');
  if (!/^\**Blast radius:\**\s*\S/im.test(door)) bad.push('`' + DOOR + '` needs a line `Blast radius: <what else this can break, in a few words>`');
  if (/^\**Door:\**\s*one-way\b/im.test(door) && door.split('\n').filter((l) => l.trim()).length < 3) bad.push('a one-way door says in one more line what cannot be undone and why it is safe');
  if (/^\**Door:\**\s*one-way\b/im.test(door) && !/^\**Way back:\**\s*\S/im.test(door)) bad.push('a one-way door needs a line `Way back: <what is done if it goes wrong once merged, and what would be lost>`. "None" is an answer only with what is lost next to it');
  const count = lines.filter((l) => l.trim()).length;
  if (count > MAX_OWN) bad.push('it has ' + count + ' lines and the limit is ' + MAX_OWN + ': the owner reads this page in minutes. Keep the one drawing that explains the change');
  return { what, door, bad };
}

// Everything the records say about this code, or the reasons it cannot be delivered.
function gather(root) {
  const bad = [];
  const head = checks.headTree(root);
  const branch = branchOf(root);
  if (checks.workingTree(root) !== head) bad.push('there are changes that are not committed');
  const run = builds.read(root);
  let criteria = [];
  let decisions = [];
  const fix = Boolean(run && run.branch === branch && run.kind === builds.FIX);
  if (!run || run.branch !== branch) bad.push('no build was opened on this branch: a change is delivered from its approved spec, through `build-from-spec`, and a fix from its reproduction, through `fix`');
  else {
    criteria = run.criteria;
    if (run.state !== 'closed' || !checks.sameCode(root, run.tree, head)) bad.push('the build: it is not closed on this code. `build.js close` closes it once every criterion has its test and the ' + (fix ? '' : 'full ') + 'check is green');
    let text = null;
    try { text = fs.readFileSync(run.specFile, 'utf8'); } catch (_) { text = null; }
    if (text === null) bad.push('the spec ' + run.specFile + ' can no longer be read');
    else {
      const why = specs.refusal(text);
      const now = specs.parseCriteria(text);
      if (why) bad.push('the spec: ' + why);
      else if (now.error || specs.fingerprint(now) !== specs.fingerprint(run.criteria)) bad.push('the criteria of the spec are not the ones that were built');
      decisions = specs.parseDecisions(text);
    }
  }
  const check = head === null ? { ok: false, why: 'the branch has no commit' } : checks.stampCovers(root, head, fix);
  if (!check.ok) bad.push((fix ? 'the check: ' : 'the full check: ') + check.why);
  const review = reviews.stampCovers(root);
  const reviewStamp = reviews.readStamp(root) || {};
  const axes = Array.isArray(reviewStamp.axes) ? reviewStamp.axes : reviews.AXES;
  if (!review.ok) bad.push('the review: ' + review.why);
  else if (!axes.includes('bugs')) bad.push('the review: nobody read this change for what it breaks (it read only on ' + axes.join(', ') + ')');
  else if (!fix && !axes.includes('standards')) bad.push('the review: it read only on ' + axes.join(', ') + '. One reader is for a fix; a change built from a spec is read on every axis');
  // A change nobody can see in the application has nothing to walk; the page says so.
  const noWalk = specs.nothingToWalk(criteria);
  const walk = walks.stampCovers(root, head);
  if (!noWalk && !walk.ok) bad.push('the walk: ' + walk.why);
  // The notes of every walk of this branch, not only of the last one: its record is all that is
  // left of a walk, and the next walk replaces it.
  let kept = [];
  try { kept = notes.read(root); } catch (e) { bad.push(e.message); }
  const findings = reviewStamp.folder ? readJson(path.join(reviewStamp.folder, 'findings.json')) : null;
  return { bad, head, branch, kept, run, fix, noWalk, axes, criteria, decisions, check, review: reviewStamp, findings: Array.isArray(findings) ? findings : [], walk: noWalk ? {} : walks.readStamp(root) || {} };
}

// The page: what waits for the owner, the agent's drawing, the evidence, the door.
function page(g, own, note) {
  const slices = (g.run && g.run.slices) || {};
  const yours = [];
  if (g.on) yours.push('- It builds on ' + g.on.url + ', which has not landed. This page and its checks show only what this change adds; it merges after that one.');
  for (const d of g.decisions.filter((x) => x.by === 'agent')) yours.push('- Decided by the agent, ' + d.id + ': ' + one(d.decision) + ' → ' + one(d.answer));
  for (const d of g.decisions.filter((x) => x.by === 'client')) yours.push('- Waiting for the client, ' + d.id + ': ' + one(d.decision) + ' → taken meanwhile: ' + one(d.answer));
  for (const f of g.findings.filter((x) => x.answer === 'owner')) yours.push('- Review finding left for you, ' + f.id + ' [' + f.weight + '] ' + (f.where || '') + ': ' + one(f.text) + ' → ' + one(f.note));
  if (g.walk.verdict === 'waived') yours.push('- Nobody walked the application: ' + one(g.walk.note));
  const answered = new Set(g.kept.filter((n) => n.answer).map((n) => n.id));
  const last = (g.walk.findings || []).filter((f) => !(f.note && answered.has(f.note)));
  for (const f of last) yours.push('- Seen on the walk' + (f.note ? ', ' + f.note : '') + ' (' + f.class + '): ' + one(f.text));
  for (const n of notes.open(g.kept, g.branch)) if (!last.some((f) => f.note === n.id)) yours.push('- Seen on an earlier walk, ' + n.id + ' (' + n.class + '): ' + one(n.text));
  for (const id of g.walk.na || []) yours.push('- Not walked, ' + id + ': the acceptance-tester could not reach it');
  const covered = g.criteria.filter((c) => slices[c.id] && slices[c.id].covered);
  for (const c of covered) yours.push('- ' + c.id + ' has a test nobody saw fail: it passed on the code of ' + slices[c.id].covered.by);
  const declined = g.findings.filter((x) => x.answer === 'declined').length;

  const lines = ['## For you', ''];
  if (g.fix) {
    lines.push('You asked: "' + one(g.run.asked) + '"', '', 'It was understood as:');
    for (const c of g.criteria) lines.push('- ' + c.id + ': ' + one(c.text));
    lines.push('', 'This is a fix and took the short route: nobody approved a spec, one reader read it for what it breaks instead of three, and it passed ' + (g.check.quick ? 'the quick check alone, not the full one' : g.check.change ? 'the check of the change, not the full one' : 'the full check') +
      (g.noWalk ? '. Nobody walked the application: the fix was written down as something no user sees.' : '.'), '');
  }
  lines.push.apply(lines, yours.length ? yours : ['Nothing waits for you: no decision taken alone, no finding left open, no note from the walk.']);
  lines.push('', WHAT, '', own.what, '', '## Evidence', '');
  const met = new Set(g.walk.met || []);
  const proven = g.criteria.filter((c) => slices[c.id] && slices[c.id].red && slices[c.id].green).length;
  lines.push('- ' + (g.fix ? 'Fix' : 'Build') + ': ' + g.criteria.length + ' criteria; ' + proven + ' with a ' + (g.fix ? 'reproduction' : 'test') + ' seen failing and then passing' + (covered.length ? ', ' + covered.length + ' covered by another slice' : '') +
    (g.fix && Number.isInteger(g.run.lines) ? '; ' + g.run.lines + ' lines of product code' : '') + '.');
  lines.push('- Check: ' + g.check.why + '.');
  if (note) lines.push('- ' + note);
  lines.push('- Review' + (g.axes.length < reviews.AXES.length ? ' (read only on ' + g.axes.join(', ') + ')' : '') + ': ' + (g.review.total || 0) + ' finding(s): ' + (g.review.fixed || 0) + ' fixed, ' + declined + ' declined, ' + (g.review.owner || 0) + ' for the owner.');
  if (g.noWalk) lines.push('- Proof: none. No criterion of this ' + (g.fix ? 'fix' : 'change') + ' is seen in the application' + (g.fix ? '.' : ': the approved spec says a test proves every one.'));
  else lines.push('- Proof: ' + String(g.walk.verdict || 'none').toUpperCase() + (g.walk.verdict === 'waived' ? '' : ', ' + met.size + ' of ' + g.criteria.length + ' criteria met') + (g.walk.evidence ? '. Evidence on the machine that walked it: `' + g.walk.evidence + '`' : '') + '.' + (g.walk.noDesign ? ' Its screens were not read for design: ' + one(g.walk.noDesign) + '.' : ''));
  lines.push('', '<details><summary>Criterion by criterion</summary>', '', '| ID | Criterion | Proven by | Test | Walk |', '|---|---|---|---|---|');
  for (const c of g.criteria) {
    const s = slices[c.id];
    const test = s && s.covered ? 'covered by ' + s.covered.by : s && s.red && s.green ? 'red → green' : builds.needsTest(c) ? 'MISSING' : '-';
    const walked = met.has(c.id) ? 'met' : (g.walk.na || []).includes(c.id) ? 'n/a' : (g.walk.notMet || []).includes(c.id) ? 'NOT MET' : '-';
    lines.push('| ' + c.id + ' | ' + one(c.text).replace(/\|/g, '\\|') + ' | ' + (c.proof || '-') + ' | ' + test + ' | ' + walked + ' |');
  }
  lines.push('', '</details>', '', DOOR, '', own.door, '');
  return lines.join('\n');
}

function prOf(root, gh, repo, branch) {
  const r = gh(['pr', 'view', branch, '-R', repo, '--json', 'number,state,url,headRefOid,baseRefName,mergedAt,mergeCommit'], root);
  if (r.status !== 0) return null;
  try { return JSON.parse(r.out); } catch (_) { return null; }
}

// The route the project of `root` wrote down: true when its changes land by a local merge.
// Where a change delivered from inside its copy is merged, as a sentence, or nothing.
const mergedFrom = (root, o) => (config.inCopy(root, o.cwd || undefined) ? ' It is merged from ' + folder(config.desk(root, o.cwd || undefined)) + ', not from this copy: say so to the owner.' : '');
const landsHere = (root) => config.land(config.home(root)) === config.LOCAL_MERGE;
const localName = (branch, base) => 'the local merge of "' + branch + '" into "' + base + '"';
const tipOf = (root, branch) => gitOut(root, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + branch + '^{commit}']);

// The delivery of a project that lands by a local merge: the same records are asked for, the
// page is written, and nothing leaves the machine.
function openLocal(root, o) {
  const what = 'NOT DELIVERED';
  for (const [k, hint] of [['base', 'the branch of this machine the change is merged into'], ['title', 'the first line of the merge commit'], ['body', 'the file with `' + WHAT + '` and `' + DOOR + '`']]) {
    if (!o[k]) return refused(what, '`open` needs --' + k + ': ' + hint + '. The recipe `pr-<app>` of the project says which.');
  }
  if (o.remote) return refused(what, 'this project lands its changes by a local merge (' + config.FILE + ' says `"land": "' + config.LOCAL_MERGE + '"`), so nothing is pushed and --remote has no meaning here. Leave it out. A pull request for this one change is the owner\'s to ask for, and they open it.');
  const branch = branchOf(root);
  if (branch === null || NEVER.includes(branch) || branch === o.base) {
    return refused(what, 'this is "' + String(branch) + '", a branch that is deployed or merged into. This script delivers the branch of one change and nothing else; what reaches "' + String(branch) + '" is the owner\'s to merge.');
  }
  const tip = tipOf(root, o.base);
  if (tip === null) return refused(what, '"' + o.base + '" is not a branch of ' + root + '. A local merge goes into a branch of this machine: name it without its remote.');
  let text;
  try { text = fs.readFileSync(path.resolve(o.body), 'utf8'); } catch (_) { return refused(what, 'the body file ' + path.resolve(o.body) + ' cannot be read.'); }
  const own = ownPart(text);
  const g = gather(root);
  const bad = g.bad.concat((own.bad || []).map((b) => 'the body: ' + b));
  // A change made on the branch of another lands after it: there is no pull request to open
  // against that branch meanwhile.
  const copy = copies.of(root);
  if (copy && copy.on && git(root, ['merge-base', '--is-ancestor', 'refs/heads/' + copy.on, tip]).status !== 0) bad.push('it builds on "' + copy.on + '", which is not in "' + o.base + '" yet. That one lands first, from its own copy');
  const off = checks.offBase(root, o.base);
  if (off) bad.push(off);
  const behind = Number(gitOut(root, ['rev-list', '--count', 'HEAD..' + tip]) || 0);
  if (behind > 0 && git(root, ['merge-tree', '--write-tree', '--name-only', tip, 'HEAD']).status === 1) {
    bad.push('"' + o.base + '" moved ' + behind + ' commit(s) ahead and no longer merges without conflicts. Bringing it in makes new code: merge it into the branch, then the check and a new walk');
  }
  if (bad.length) return { code: 1, lines: bad.map((b) => '  - ' + b).concat(['PR: ' + what + ' - ' + bad.length + ' thing(s) in the way. Nothing was merged. Each one goes back to the step that leaves that record; `next.js` says which comes first.']) };

  // The one run of the whole product this change gets: where the checks of a pull request were.
  const whole = checks.fullCovers(root, g.head);
  const body = page(g, own, whole.ok ? null : 'Full check: it had not run on this code when this page was written. It runs once for each change, at its delivery, and the merge waits for it.');
  const name = localName(branch, o.base);
  if (o.dryRun) return { code: 0, lines: body.split('\n').concat(['PR: DRY RUN - nothing was written. It would leave "' + branch + '" ready to be merged into "' + o.base + '" on this machine, with no push and no pull request.']) };
  const bodyFile = path.join(path.dirname(file(root)), 'pr-body.md');
  fs.mkdirSync(path.dirname(bodyFile), { recursive: true });
  fs.writeFileSync(bodyFile, body);
  const now = o.now || new Date();
  write(root, { state: 'open', local: true, branch, kind: g.fix ? builds.FIX : 'change', specFile: g.run && !g.fix ? g.run.specFile : null, remote: null, base: o.base, on: null, repo: null, number: null, url: name, title: o.title, sha: headOf(root), tree: g.head,
    checked: g.check.change ? checks.CHANGE : g.check.quick ? QUICK : 'full', at: now.toISOString(), reruns: 0 });
  const lines = ['PR: READY - ' + name + ' in ' + folder(root) + ' waits for the owner. Nothing was pushed and no pull request was opened: this project lands its changes by a local merge. The page is ' + bodyFile + '.'];
  lines.push(whole.ok
    ? 'Full check: green on this code (' + whole.why + '). `merge` asks for nothing more.'
    : 'Full check: not green on this code yet: ' + whole.why + '. Every change gets one run of the whole product, at its delivery: start `check.js --full --repo ' + folder(root) + '` in the background now, unless this session already started one that has not ended, and go on. One at a time on the machine: when another copy is running its own, wait for that one to end. `merge` is refused until it is green on this code. When it ends green, say so to the owner in one line: the merge is theirs to ask for. Red for something the change caused (a test of its own, or one of another part it left wrong): ' + (g.fix ? 'it goes back to `fix`, with a test that fails first' : 'it goes back to `build-from-spec` as a slice') + ', and it is delivered again. Red for something it does not touch (a test that fails some of the time, a machine that slept or was loaded): run it once more; a second failure is told to the owner, with the name of what failed, and only if they ask for the merge all the same does `merge --owing-the-full-check "<their words>"` land it.');
  if (behind > 0) lines.push('Note: "' + o.base + '" is ' + behind + ' commit(s) ahead of where this branch started. It merges without conflicts, and no check ran on the merged code: the full check is owed once it lands.');
  lines.push('Next: tell the owner, in one message: the title, and the "For you" part of the page. The merge is theirs to ask for; there is nothing to watch.' + mergedFrom(root, o) + ' Another change can start now, in a copy of its own (`worktree.js add`).');
  return { code: 0, lines };
}

// Merges a change delivered locally into its base branch on this machine: in the copy that has
// the base checked out when one does, and with no working tree when none does.
function mergeLocal(root, d, o) {
  const what = 'NOT MERGED';
  if (d.state === 'merged' || d.state === 'landed') return { code: 0, lines: ['PR: MERGED - ' + d.url + ' was already merged. Run `landed`.'] };
  if (!['merge', 'squash'].includes(o.method)) return refused(what, '--method is merge or squash where a change lands by a local merge.');
  const sha = tipOf(root, d.branch);
  if (sha !== d.sha) return refused(what, '"' + d.branch + '" is at ' + String(sha).slice(0, 8) + ' and what was checked, reviewed and walked is ' + d.sha.slice(0, 8) + '. Nobody verified the code that would be merged: deliver it again with `open`.');
  const tip = tipOf(root, d.base);
  if (tip === null) return refused(what, '"' + d.base + '" is no longer a branch of ' + root + '.');
  // A change closes on its own tests: the whole product runs once for it, before it lands.
  const whole = checks.fullCovers(root, d.tree || gitOut(root, ['rev-parse', sha + '^{tree}']));
  const owing = o.owing === null ? null : one(o.owing);
  if (owing === '') return refused(what, '`--owing-the-full-check` needs what the owner said, in their words: a change lands without the full check only when they ask for it, and their words are kept with what is owed.');
  if (!whole.ok && owing === null) {
    return refused(what, 'the full check is not green on the code of "' + d.branch + '": ' + whole.why + '. Every change gets one run of the whole product, at its delivery: `check.js --full --repo ' + folder(root) + '`, in the background, and `merge` again once it is green. When it is red for something this change did not cause, tell the owner what failed: they may ask for the merge all the same, and `merge --owing-the-full-check "<their words>"` lands it and writes down that the full check is owed.');
  }
  if (whole.ok) { d.checked = 'full'; delete d.owing; } else { d.checked = d.checked === QUICK ? QUICK : checks.CHANGE; d.owing = owing; }
  const moved = git(root, ['merge-base', '--is-ancestor', tip, sha]).status !== 0;
  const tree = git(root, ['merge-tree', '--write-tree', tip, sha]);
  if (tree.status !== 0) return refused(what, '"' + d.base + '" moved since this change was delivered and no longer merges with it without conflicts. Bringing it in makes new code: merge "' + d.base + '" into the branch, then the check and a new walk, and deliver it again.');
  const message = d.title || 'Merge "' + d.branch + '" into "' + d.base + '"';
  const holder = copies.list(root).find((c) => !c.gone && c.branch === d.base);
  let commit = null;
  if (holder) {
    // The owner may be at work in that copy: a merge never runs over what is not committed there.
    if ((gitOut(holder.dir, ['status', '--porcelain', '--untracked-files=no']) || '') !== '') return refused(what, folder(holder.dir) + ' has "' + d.base + '" checked out with changes that are not committed. A merge would run over them: tell the owner, who commits them or puts them away.');
    const m = o.method === 'squash' ? git(holder.dir, ['merge', '--squash', sha]) : git(holder.dir, ['merge', '--no-ff', '-m', message, sha]);
    const c = m.status === 0 && o.method === 'squash' ? git(holder.dir, ['commit', '-m', message]) : m;
    if (c.status !== 0) {
      git(holder.dir, o.method === 'squash' ? ['reset', '--merge'] : ['merge', '--abort']);
      return { code: 1, lines: (c.err || c.out).split('\n').slice(-6).map((l) => '  | ' + l).concat(['PR: ' + what + ' - git refused the merge in ' + folder(holder.dir) + ' and it was undone: "' + d.base + '" is where it was. Do not look for another route: fix what it says, or tell the owner.']) };
    }
    commit = headOf(holder.dir);
  } else {
    const made = git(root, ['commit-tree', tree.out.split('\n')[0], '-p', tip].concat(o.method === 'squash' ? [] : ['-p', sha], ['-m', message]));
    if (made.status !== 0 || git(root, ['update-ref', '-m', 'bstack: ' + d.url, 'refs/heads/' + d.base, made.out, tip]).status !== 0) return refused(what, 'git could not write the merge commit on "' + d.base + '": ' + one(made.err) + '. Nothing was merged.');
    commit = made.out;
  }
  d.state = 'merged';
  d.mergeCommit = commit;
  d.moved = moved;
  write(root, d);
  return { code: 0, lines: ['PR: MERGED - ' + d.url + ' as ' + commit.slice(0, 8) + ', on this machine. Nothing was pushed: "' + d.base + '" is ahead of its remote, and the push is the owner\'s to ask for. Run `landed`.'] };
}

function open(root, o, gh) {
  const what = 'NOT DELIVERED';
  if (landsHere(root)) return openLocal(root, o);
  for (const [k, hint] of [['remote', 'the remote the branch goes to'], ['base', 'the branch the pull request merges into'], ['title', 'the title of the pull request'], ['body', 'the file with `' + WHAT + '` and `' + DOOR + '`']]) {
    if (!o[k]) return refused(what, '`open` needs --' + k + ': ' + hint + '. The recipe `pr-<app>` of the project says which.');
  }
  const branch = branchOf(root);
  if (branch === null || NEVER.includes(branch) || branch === o.base) {
    return refused(what, 'this is "' + String(branch) + '", a branch that is deployed or merged into. This script delivers the branch of one change and nothing else; what reaches "' + String(branch) + '" is the owner\'s to merge.');
  }
  const url = gitOut(root, ['config', '--get', 'remote.' + o.remote + '.url']);
  if (url === null) return refused(what, '"' + o.remote + '" is not a remote of ' + root + '.');
  const repo = slug(url);
  if (repo === null) return refused(what, 'the remote "' + o.remote + '" (' + url + ') is not a GitHub repository, and this script opens pull requests with `gh`. Do not deliver another way: tell the owner, who decides where this change goes.');
  let text;
  try { text = fs.readFileSync(path.resolve(o.body), 'utf8'); } catch (_) { return refused(what, 'the body file ' + path.resolve(o.body) + ' cannot be read.'); }
  const own = ownPart(text);
  const g = gather(root);
  const bad = g.bad.concat((own.bad || []).map((b) => 'the body: ' + b));

  // A change made on the branch of another pull request is opened against that branch while
  // that one has not landed, and against the base once it has.
  const copy = copies.of(root);
  if (copy && copy.on) {
    const below = prOf(root, gh, repo, copy.on);
    if (!below) bad.push('it builds on "' + copy.on + '", which has no pull request on ' + repo + '. That one is delivered first, from its own copy: this one is opened against its branch');
    // `sha`: the commit that one is at now. The checks of this pull request run on its code
    // merged into that branch as it is at this push, and `merge` asks whether that is what landed.
    else if (below.state === 'OPEN') g.on = { branch: copy.on, number: below.number, url: below.url, sha: below.headRefOid || null };
    else if (below.state !== 'MERGED') bad.push('it builds on "' + copy.on + '", whose pull request ' + below.url + ' was closed without merging. What this change builds on now is the owner\'s to say');
  }
  const against = g.on ? g.on.branch : o.base;

  // The base as the remote has it now: a change that no longer merges cleanly is other code.
  let behind = 0;
  if (git(root, ['fetch', '--quiet', o.remote, o.base]).status !== 0) bad.push('`git fetch ' + o.remote + ' ' + o.base + '` failed: the base cannot be read');
  else {
    const baseRef = o.remote + '/' + o.base;
    // The check of a change read what it touches from a base: it has to be the one this merges into.
    const off = g.on ? null : checks.offBase(root, baseRef);
    if (off) bad.push(off);
    behind = Number(gitOut(root, ['rev-list', '--count', 'HEAD..' + baseRef]) || 0);
    if (behind > 0 && git(root, ['merge-tree', '--write-tree', '--name-only', baseRef, 'HEAD']).status === 1) {
      bad.push('"' + baseRef + '" moved ' + behind + ' commit(s) ahead and no longer merges without conflicts. Bringing it in makes new code: merge it into the branch, then the check and a new walk');
    }
  }
  if (bad.length) return { code: 1, lines: bad.map((b) => '  - ' + b).concat(['PR: ' + what + ' - ' + bad.length + ' thing(s) in the way. Nothing was pushed. Each one goes back to the step that leaves that record; `next.js` says which comes first.']) };

  const body = page(g, own);
  if (o.dryRun) return { code: 0, lines: body.split('\n').concat(['PR: DRY RUN - nothing was pushed. It would push "' + branch + '" to "' + o.remote + '" and open a pull request on ' + repo + ' into "' + against + '"' + (g.on ? ', the branch of ' + g.on.url + ', until that one lands' : '') + '.']) };

  const push = git(root, ['push', '--set-upstream', o.remote, branch]);
  if (push.status !== 0) return { code: 1, lines: push.err.split('\n').slice(-6).map((l) => '  | ' + l).concat(['PR: ' + what + ' - the push of "' + branch + '" was rejected. Never force it: find out what is on the remote branch.']) };
  const bodyFile = path.join(path.dirname(file(root)), 'pr-body.md');
  fs.mkdirSync(path.dirname(bodyFile), { recursive: true });
  fs.writeFileSync(bodyFile, body);
  const before = prOf(root, gh, repo, branch);
  const again = before && before.state === 'OPEN';
  const r = again
    ? gh(['pr', 'edit', String(before.number), '-R', repo, '--title', o.title, '--body-file', bodyFile].concat(before.baseRefName && before.baseRefName !== against ? ['--base', against] : []), root)
    : gh(['pr', 'create', '-R', repo, '--base', against, '--head', branch, '--title', o.title, '--body-file', bodyFile], root);
  if (r.status !== 0) return { code: 1, lines: (r.err || r.out).split('\n').slice(-6).map((l) => '  | ' + l).concat(['PR: ' + what + ' - the branch was pushed and `gh` could not ' + (again ? 'update' : 'open') + ' the pull request. Fix what it says and run `open` again.']) };
  const pr = prOf(root, gh, repo, branch) || {};
  const now = o.now || new Date();
  const earlier = read(root);
  write(root, { state: 'open', branch, kind: g.fix ? builds.FIX : 'change', specFile: g.run && !g.fix ? g.run.specFile : null, remote: o.remote, base: o.base, on: g.on || null, repo, number: pr.number || null, url: pr.url || r.out.split('\n').pop(), sha: headOf(root), tree: g.head, checked: g.check.change ? checks.CHANGE : g.check.quick ? QUICK : 'full', at: now.toISOString(),
    reruns: earlier && earlier.branch === branch && earlier.sha === headOf(root) ? earlier.reruns || 0 : 0 });
  const lines = ['PR: ' + (again ? 'UPDATED' : 'OPENED') + ' - ' + (pr.url || r.out.split('\n').pop()) + '  ("' + branch + '" into "' + against + '" of ' + repo + ').'];
  if (g.on) lines.push('Stacked: it is opened against the branch of ' + g.on.url + ', which has not landed, so its page and its checks are of this change alone. It cannot merge before that one: `merge` moves it to "' + o.base + '" once that one has landed.');
  lines.push.apply(lines, onTop(root, branch, headOf(root)).filter((t) => t.moved).map((t) => t.said + ' Before it can merge, that change brings them in: merge "' + branch + '" into its branch, then the check and a new walk, and it is delivered again.'));
  if (behind > 0) lines.push('Note: "' + o.remote + '/' + o.base + '" is ' + behind + ' commit(s) ahead of where this branch started. It merges without conflicts; the checks of the pull request run on the merged code.');
  lines.push('Next: `watch`, in the background. Do not tell the owner it is ready before its checks are green.' + mergedFrom(root, o) + ' Nothing else waits for them: another change can start now, in a copy of its own (`worktree.js add`).');
  return { code: 0, lines };
}

// The pull requests opened on top of `branch` from another copy, each with whether it was
// delivered on the commit `sha` of this branch: [{ k, dir, moved, said }]. `said` is the line for
// one that was not: its checks ran on this branch as it was then.
function onTop(root, branch, sha) {
  const found = [];
  for (const c of copies.list(root)) {
    const k = c.gone || copies.same(c.dir, root) ? null : read(c.dir);
    if (!k || k.state !== 'open' || !k.on || k.on.branch !== branch) continue;
    const moved = Boolean(k.on.sha) && k.on.sha !== sha;
    found.push({ k, dir: c.dir, moved, said: moved ? 'Stacked: ' + k.url + ' ("' + k.branch + '", in ' + folder(c.dir) + ') was delivered on this branch as it was at ' + k.on.sha.slice(0, 8) + ', and it has commits since. Its checks never saw them.' : null });
  }
  return found;
}

// The delivery of this branch, or a refusal.
function current(root, what) {
  const d = read(root);
  if (!d) return { error: refused(what, 'nothing was delivered from ' + root + '. `open` comes first.') };
  return { d };
}

// The changes of the product somebody is working on now, each in its copy, without the one of
// `but`: ['"fix-b" in /x/shop-worktrees/fix-b']. One that was delivered and waits for its checks
// is not one, until its branch moves.
function underWork(root, but) {
  return copies.list(root).filter((c) => {
    if (c.gone || !c.branch || (but && copies.same(c.dir, but))) return false;
    const run = builds.read(c.dir);
    const d = read(c.dir);
    return Boolean(run && run.branch === c.branch && !(d && d.branch === c.branch && d.sha === headOf(c.dir)));
  }).map((c) => '"' + c.branch + '" in ' + c.dir);
}
const APART = 'What this says is one message to the owner that opens with the name of its change, and then the step under way goes on. A red one is told and not taken up: the owner says whether it goes now or when that step closes.';

function watch(root, o, gh) {
  const r = look(root, o, gh);
  const others = read(root) ? underWork(root, root) : [];
  if (others.length) r.lines.push('Apart: this is about "' + read(root).branch + '" and nothing else. Also under way: ' + others.join(', ') + '. If this session is on ' + (others.length === 1 ? 'that one' : 'one of those') + ': ' + APART);
  return r;
}

// The checks of the pull request of `root`. The last line names the change and its copy.
function look(root, o, gh) {
  const got = current(root, 'NOT WATCHED');
  if (got.error) return got.error;
  const { d } = got;
  const who = '"' + d.branch + '" in ' + folder(root) + ': ';
  if (d.local) {
    if (d.state !== 'open') return { code: 0, lines: ['PR: MERGED - ' + who + d.url + ' is already merged. Run `landed`.'] };
    if (tipOf(root, d.branch) !== d.sha) return refused('NOT WATCHED', who + 'the branch has commits since it was delivered at ' + d.sha.slice(0, 8) + '. Deliver it again with `open`.');
    return { code: 0, lines: ['PR: READY - ' + who + d.url + ' has no checks to wait for: this project lands its changes by a local merge. Tell the owner, in one message: the title, and the "For you" part of the page. The merge is theirs to ask for.'] };
  }
  const pr = prOf(root, gh, d.repo, String(d.number));
  if (pr && pr.state === 'MERGED') return { code: 0, lines: ['PR: MERGED - ' + who + d.url + ' is already merged. Run `landed`.'] };
  if (pr && pr.headRefOid && pr.headRefOid !== d.sha) return refused('NOT WATCHED', who + 'the pull request is at ' + pr.headRefOid.slice(0, 8) + ' and what was delivered is ' + d.sha.slice(0, 8) + '. Somebody pushed to the branch another way; deliver it again with `open`.');
  if (o.rerun) {
    if ((d.reruns || 0) >= 1) return refused('NOT RERUN', who + 'the checks of this commit already had their one new run. A check that fails twice is not flaky: read it, and if the change did not cause it, tell the owner.');
    const runs = gh(['run', 'list', '-R', d.repo, '--commit', d.sha, '--status', 'failure', '--json', 'databaseId'], root);
    let ids = [];
    try { ids = JSON.parse(runs.out).map((x) => x.databaseId); } catch (_) { ids = []; }
    if (ids.length === 0) return refused('NOT RERUN', who + 'no failed run was found for ' + d.sha.slice(0, 8) + '.');
    for (const id of ids) gh(['run', 'rerun', String(id), '-R', d.repo, '--failed'], root);
    d.reruns = (d.reruns || 0) + 1;
    write(root, d);
    return { code: 0, lines: ['PR: RERUN - ' + who + ids.length + ' failed run(s) started again, once. Run `watch` again, in the background.'] };
  }
  if (!o.once) gh(['pr', 'checks', String(d.number), '-R', d.repo, '--watch', '--interval', '30'], root);
  const r = gh(['pr', 'checks', String(d.number), '-R', d.repo, '--json', 'name,bucket,link'], root);
  let list = null;
  try { list = JSON.parse(r.out); } catch (_) { list = null; }
  if (!Array.isArray(list)) return refused('NOT WATCHED', who + '`gh pr checks` gave no answer for ' + d.url + ': ' + one(r.err || r.out));
  const failed = list.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');
  const pending = list.filter((c) => c.bucket === 'pending');
  const lines = list.map((c) => '  ' + (c.bucket + '     ').slice(0, 8) + c.name + (c.bucket === 'fail' ? '  ' + c.link : ''));
  if (failed.length) {
    d.ci = 'red';
    write(root, d);
    return { code: 1, lines: lines.concat(['PR: RED - ' + who + failed.length + ' check(s) failed on ' + d.url + '. Read the log of each. A failure the change caused goes back to `build-from-spec` as a slice, and the change is delivered again. ' +
      'A failure in something the change does not touch gets one new run: `watch --rerun`' + ((d.reruns || 0) >= 1 ? ' (already used for this commit: tell the owner)' : '') + '.']) };
  }
  if (pending.length || list.length === 0) return { code: 1, lines: lines.concat(['PR: WAITING - ' + who + (list.length === 0 ? 'no check has started' : pending.length + ' check(s) still running') + ' on ' + d.url + '. Run `watch` again.']) };
  d.ci = 'green';
  write(root, d);
  return { code: 0, lines: lines.concat(['PR: READY - ' + who + 'every check is green on ' + d.url + '. Tell the owner, in one message: the link, and the "For you" part of the page. The merge is theirs to ask for.']) };
}

// The checks of the pull request of every copy of the product, read once: where they all stand,
// asked from any of them.
function every(root, gh) {
  const lines = [];
  for (const c of copies.list(root)) {
    const d = c.gone ? null : read(c.dir);
    if (!d || d.state === 'landed') continue;
    const r = look(c.dir, { once: true, rerun: false }, gh);
    lines.push(r.lines[r.lines.length - 1] + (d.on ? ' It is on top of ' + d.on.url + '.' : ''));
  }
  const working = lines.length ? underWork(root) : [];
  if (working.length) lines.push('Apart: under way now: ' + working.join(', ') + '. If this session is on ' + (working.length === 1 ? 'it' : 'one of them') + ': ' + APART);
  return { code: 0, lines: lines.length ? lines : ['PR: NONE - no pull request of ' + copies.mainOf(root) + ' or of its copies waits to land.'] };
}

function merge(root, o, gh) {
  const what = 'NOT MERGED';
  const got = current(root, what);
  if (got.error) return got.error;
  const { d } = got;
  if (d.local) return mergeLocal(root, d, o);
  if (!METHODS.includes(o.method)) return refused(what, '--method is merge, squash or rebase.');
  const pr = prOf(root, gh, d.repo, String(d.number));
  if (!pr) return refused(what, '`gh` could not read ' + d.url + '.');
  if (pr.state === 'MERGED') return { code: 0, lines: ['PR: MERGED - ' + d.url + ' was already merged. Run `landed`.'] };
  if (pr.state !== 'OPEN') return refused(what, d.url + ' is ' + pr.state + '.');
  if (pr.headRefOid !== d.sha) return refused(what, 'the pull request is at ' + String(pr.headRefOid).slice(0, 8) + ' and what was checked, reviewed and walked is ' + d.sha.slice(0, 8) + '. Nobody verified the code that would be merged: deliver it again.');
  // A pull request opened against the branch of another merges into that branch, not into the
  // base. It waits for the one below, then moves to the base, and only there is it merged.
  let moved = false;
  if (d.on) {
    const below = prOf(root, gh, d.repo, String(d.on.number));
    if (!below || below.state !== 'MERGED') return refused(what, 'it builds on ' + d.on.url + ', which ' + (below ? 'is ' + below.state : 'could not be read') + ' and not merged. This pull request is opened against the branch of that one: merged now, it would land there and not in "' + d.base + '". That one lands first.');
    // What landed of the one below has to be what this change was delivered on: its checks ran
    // on its code merged into that branch as it was then. Commits that one received afterwards
    // were never checked, reviewed or walked together with this change, unless its branch
    // already holds them (audit of 2026-12-23). Asked before anything is moved.
    const landedAt = below.headRefOid || null;
    const held = Boolean(landedAt) && (landedAt === d.on.sha || git(root, ['merge-base', '--is-ancestor', landedAt, d.sha]).status === 0);
    if (!held) {
      return refused(what, 'it builds on ' + d.on.url + ', which ' + (d.on.sha && landedAt
        ? 'was at ' + d.on.sha.slice(0, 8) + ' when this change was delivered and landed at ' + landedAt.slice(0, 8) + ': it received commits afterwards'
        : 'landed with commits this branch does not hold') + '. The checks, the review and the walk of this change never saw that code together with it. Bringing it in makes new code: merge "' + d.remote + '/' + d.base + '" into the branch, then the check and a new walk, and deliver it again.');
    }
    if (pr.baseRefName && pr.baseRefName !== d.base) {
      const e = gh(['pr', 'edit', String(d.number), '-R', d.repo, '--base', d.base], root);
      if (e.status !== 0) return { code: 1, lines: (e.err || e.out).split('\n').slice(-6).map((l) => '  | ' + l).concat(['PR: ' + what + ' - ' + d.on.url + ' landed, and this pull request could not be moved from its branch to "' + d.base + '". Nothing was merged.']) };
      moved = true;
    }
    const baseRef = d.remote + '/' + d.base;
    if (git(root, ['fetch', '--quiet', d.remote, d.base]).status !== 0) return refused(what, '`git fetch ' + d.remote + ' ' + d.base + '` failed: whether this change still merges into the base cannot be read.');
    if (git(root, ['merge-tree', '--write-tree', '--name-only', baseRef, d.sha]).status === 1) {
      return refused(what, '"' + baseRef + '" now holds ' + d.on.url + ' as it landed, and this change no longer merges into it without conflicts. Bringing it in makes new code: merge "' + baseRef + '" into the branch, then the check and a new walk, and deliver it again.');
    }
    d.below = d.on;
    d.on = null;
    write(root, d);
  } else if (pr.baseRefName && pr.baseRefName !== d.base) {
    return refused(what, 'the pull request is opened against "' + pr.baseRefName + '" and this change was delivered into "' + d.base + '". Merged now, it would land in that branch. Somebody moved it another way: tell the owner.');
  }
  const r = gh(['pr', 'checks', String(d.number), '-R', d.repo, '--json', 'name,bucket'], root);
  let list = null;
  try { list = JSON.parse(r.out); } catch (_) { list = null; }
  const notGreen = Array.isArray(list) ? list.filter((c) => c.bucket !== 'pass' && c.bucket !== 'skipping') : null;
  if (notGreen === null || list.length === 0 || notGreen.length) {
    return refused(what, (notGreen && notGreen.length ? notGreen.length + ' check(s) of the pull request are not green (' + notGreen.map((c) => c.name + ': ' + c.bucket).join(', ') + ')' : 'the checks of the pull request could not be read or have not run') + '. The owner asked for a merge of green code.');
  }
  const m = gh(['pr', 'merge', String(d.number), '-R', d.repo, '--' + o.method, '--match-head-commit', d.sha], root);
  if (m.status !== 0) return { code: 1, lines: (m.err || m.out).split('\n').slice(-6).map((l) => '  | ' + l).concat(['PR: ' + what + ' - `gh pr merge` was refused. Do not look for another route.' + (moved ? ' The pull request was moved to "' + d.base + '" a moment ago and GitHub may still be working out whether it merges: run `merge` once more.' : '')]) };
  const after = prOf(root, gh, d.repo, String(d.number)) || {};
  if (after.state !== 'MERGED') return { code: 1, lines: ['PR: QUEUED - `gh` accepted the merge and ' + d.url + ' reads ' + String(after.state) + ', not merged. Check again with `landed` before saying it landed.'] };
  d.state = 'merged';
  write(root, d);
  return { code: 0, lines: ['PR: MERGED - ' + d.url + ' into "' + d.base + '" of ' + d.repo + '. Run `landed`.'] };
}

// Writes the proof in the game of a change that landed as the verdict of its phase, and says so
// in one line. null when it does not apply: the change was walked by an agent or waived, its spec
// builds no phase, no plan holds that phase, or the phase already has its verdict.
function phaseVerdict(root, d, now) {
  const stamp = walks.readStamp(root);
  if (!d.specFile || !stamp || stamp.driver !== 'pg' || stamp.verdict !== 'pass' || !checks.sameCode(root, stamp.tree, d.tree)) return null;
  let id = null;
  try { id = specs.phaseOf(fs.readFileSync(d.specFile, 'utf8')); } catch (_) { id = null; }
  if (!id) return null;
  for (const repo of [config.repoOf(path.dirname(d.specFile)), root].filter((r, i, all) => r && all.indexOf(r) === i)) {
    let file;
    try { file = phases.findPlan(repo); } catch (_) { continue; }
    const plan = phases.parsePlan(fs.readFileSync(file, 'utf8'));
    const phase = plan.phases.find((p) => p.id === id);
    if (!phase || plan.errors.length) continue;
    if (phase.state !== 'planned' && phase.state !== 'built') return null;
    const on = (stamp.clients || []).join(', ') || '-';
    const date = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    const row = { date, phase: id, client: on, verdict: 'pass - proven in the game before the merge (' + stamp.script.id + ')', commit: String(d.sha).slice(0, 7) };
    fs.writeFileSync(file, phases.withVerdictRow(plan, phases.withState(plan, id, 'verified'), row).join(plan.eol));
    return 'Plan: ' + id + ' is verified in ' + file + '. The owner proved it in the game on ' + on + ' before the merge, on the code that landed, and that proof is its verdict: commit the plan, do not set the phase to built, and do not ask them to look at this phase again.';
  }
  return null;
}

function landed(root, o, gh) {
  const what = 'NOT LANDED';
  const got = current(root, what);
  if (got.error) return got.error;
  const { d } = got;
  let commit;
  let baseRef;
  if (d.local) {
    if (d.state === 'open') return refused(what, d.url + ' was not merged: it waits for the owner to ask for it.');
    commit = d.mergeCommit;
    baseRef = d.base;
    if (!commit || git(root, ['merge-base', '--is-ancestor', commit, 'refs/heads/' + d.base]).status !== 0) return refused(what, 'the merge commit ' + String(commit).slice(0, 8) + ' is no longer in "' + d.base + '". Somebody moved that branch back: tell the owner.');
    d.url = 'local merge ' + commit.slice(0, 8) + ' of "' + d.branch + '"';
  } else {
    const pr = prOf(root, gh, d.repo, String(d.number));
    if (!pr) return refused(what, '`gh` could not read ' + d.url + '.');
    if (pr.state !== 'MERGED') return refused(what, d.url + ' is ' + pr.state + ', not merged.');
    commit = pr.mergeCommit && pr.mergeCommit.oid;
    git(root, ['fetch', '--quiet', d.remote, d.base]);
    baseRef = d.remote + '/' + d.base;
    if (!commit || git(root, ['merge-base', '--is-ancestor', commit, baseRef]).status !== 0) return refused(what, 'the merge commit ' + String(commit).slice(0, 8) + ' is not in "' + baseRef + '" yet. Fetch and look again.');
  }
  const now = o.now || new Date();
  d.state = 'landed';
  d.mergeCommit = commit;
  d.landedAt = now.toISOString();
  write(root, d);
  const marked = d.specFile ? specs.markLanded(d.specFile, d.landedAt.slice(0, 10), d.url) : false;
  const lines = ['PR: LANDED - ' + d.url + ' is in "' + baseRef + '" as ' + commit.slice(0, 8) + '.'];
  if (marked) lines.push('Spec: ' + d.specFile + ' now carries a `Landed:` line. Commit it where the spec lives, alone and now: that line is how every other copy of the project (another machine, a new clone) knows this change is in. Never write it by hand.');
  // The whole product was never checked with this change in it: somebody has to look, now.
  if (d.local && (d.checked === checks.CHANGE || d.checked === QUICK || d.moved)) {
    const on = d.checked === checks.CHANGE || d.checked === QUICK ? d.checked : 'moved';
    owed.add(root, Object.assign({ commit, base: d.base, remote: null, repo: null, url: d.url, branch: d.branch, on, at: d.landedAt }, d.owing && on !== 'moved' ? { asked: d.owing } : {}));
    lines.push('Full check: this ' + (on === QUICK ? 'fix was delivered on the quick check' : on === 'moved' ? 'change passed the full check on its branch, and "' + d.base + '" had commits it never ran with' : 'change was delivered on the check of the change alone') + (d.owing && on !== 'moved' ? ', and the owner asked for the merge before the full check was green ("' + d.owing + '")' : '') + ', so the full check has not run on "' + d.base + '" as it is now, and no run of GitHub will: it landed by a local merge. That is written down as owed, and `next.js` says it in every session until it is paid. `check.js --full` on "' + d.base + '" pays it, once for every change that owes it, before anything is published: say so to the owner, and do not run it now unless they ask or the recipe says to.');
  } else if (!d.local && (d.checked === checks.CHANGE || d.checked === QUICK)) {
    owed.add(root, { commit, base: d.base, remote: d.remote, repo: d.repo, url: d.url, branch: d.branch, on: d.checked, at: d.landedAt });
    lines.push('Full check: this ' + (d.checked === QUICK ? 'fix was delivered on the quick check' : 'change was delivered on the check of the change alone') + ', so the full check has not run with it in "' + baseRef + '". That is written down as owed, and `next.js` says it in every session until it is paid. `pr.js full-check` reads the runs this merge started on ' + commit.slice(0, 8) + ': they have not ended yet, so read them before the session ends, or say to the owner that it is still owed. Where the project starts none on a merge, `check.js --full` on "' + d.base + '" pays it, before anything is published.');
  }
  if (marked === null) lines.push('Spec: ' + d.specFile + ' could not be marked as landed (it cannot be read, or has no `Spec:` line). Until it carries a `Landed:` line, `next.js` offers it again.');
  const verdict = phaseVerdict(root, d, now);
  if (verdict) lines.push(verdict);
  if (o.mirror) {
    const ok = git(root, ['fetch', '--quiet', o.mirror, d.base]).status === 0;
    const n = ok ? Number(gitOut(root, ['rev-list', '--count', o.mirror + '/' + d.base + '..' + baseRef]) || 0) : null;
    lines.push(n === null ? 'Mirror: "' + o.mirror + '" could not be read.' : n === 0 ? 'Mirror: "' + o.mirror + '/' + d.base + '" is up to date.' : 'Mirror: "' + o.mirror + '/' + d.base + '" is ' + n + ' commit(s) behind. Bringing it up to date is the owner\'s: tell them the number.');
  }
  for (const t of onTop(root, d.branch, d.sha)) {
    lines.push(t.moved
      ? t.said + ' Its `merge` is refused until it holds them: merge "' + baseRef + '" into its branch, then the check and a new walk, and it is delivered again.'
      : 'Stacked: ' + t.k.url + ' ("' + t.k.branch + '", in ' + folder(t.dir) + ') was opened against this branch and waited for it: tell the owner it can merge now. Its `merge` moves it to "' + d.base + '" when they ask.');
  }
  // What the change found that the recipes lack goes to them now, and not before.
  const found = learned.after(root, config.home(root), d.branch, 'landed');
  if (found) lines.push(found);
  if (!copies.isMain(root)) lines.push('Copy: once the lines above are committed where they live, `worktree.js remove --repo ' + folder(root) + '`, run from another folder, removes this copy and its branch and keeps its records. Stop first what you started in it (a server, a watcher). When it says the copy stays, tell the owner why, and never force it.');
  lines.push(d.local
    ? 'Next: what the recipe says comes after a merge. Nothing was pushed: "' + d.base + '" of this machine holds the change and its remote does not, until the owner asks for the push.'
    : 'Next: what the recipe says comes after a merge (the deploy to look at, the branch to clean). The merged code is deployed code only when you have seen it answer.');
  return { code: 0, lines };
}

// The runs a commit started, as what they say of the full check: 'green' (at least one ended in
// success and none failed or is still running), 'red', 'waiting' or 'none'. A run that was
// skipped or cancelled did not run.
function runsOf(gh, root, repo, commit) {
  const r = gh(['run', 'list', '--commit', commit, '-R', repo, '--json', 'workflowName,status,conclusion,url'], root);
  let list = null;
  try { list = JSON.parse(r.out); } catch (_) { list = null; }
  if (r.status !== 0 || !Array.isArray(list)) return { state: 'unread', names: [] };
  const ran = list.filter((x) => !(x.status === 'completed' && ['skipped', 'cancelled', 'neutral'].includes(x.conclusion)));
  const name = (x) => String(x.workflowName || 'a run');
  const failed = ran.filter((x) => x.status === 'completed' && x.conclusion !== 'success');
  if (failed.length) return { state: 'red', names: failed.map((x) => name(x) + (x.url ? ' (' + x.url + ')' : '')) };
  const going = ran.filter((x) => x.status !== 'completed');
  if (going.length) return { state: 'waiting', names: going.map(name) };
  return ran.length ? { state: 'green', names: ran.map(name) } : { state: 'none', names: list.map(name) };
}

// What is owed, read once: paid when the runs of the commit that landed are green, or the ones
// of the tip of its base when that holds it (a later merge cancels or replaces the earlier run).
function fullCheck(root, gh) {
  const debts = owed.read(root);
  if (!debts.length) return { code: 0, lines: ['Full check: NOTHING OWED - no change that landed from this repository waits for the full check.'] };
  const lines = [];
  const left = [];
  for (const d of debts) {
    if (!d.repo) {
      left.push(d);
      lines.push('Full check: OWED - ' + owed.named(d) + ', landed ' + String(d.at).slice(0, 10) + ': it landed by a local merge, so no run was started for it. `check.js --full` on "' + d.base + '" pays it; tell the owner it is owed before anything is published.');
      continue;
    }
    git(root, ['fetch', '--quiet', d.remote, d.base]);
    const tip = gitOut(root, ['rev-parse', '--verify', '--quiet', d.remote + '/' + d.base + '^{commit}']);
    let read = runsOf(gh, root, d.repo, d.commit);
    let at = d.commit;
    if (read.state !== 'green' && tip && tip !== d.commit && owed.holds(root, tip, d.commit)) {
      const later = runsOf(gh, root, d.repo, tip);
      if (later.state === 'green' || read.state === 'none' || read.state === 'unread') { read = later; at = tip; }
    }
    const what = owed.named(d) + ', landed ' + String(d.at).slice(0, 10);
    const where = at === d.commit ? 'the runs of ' + at.slice(0, 8) : 'the runs of ' + at.slice(0, 8) + ', the tip of "' + d.base + '", which holds it';
    if (read.state === 'green') { lines.push('Full check: PAID - ' + what + ': ' + where + ' are green (' + read.names.join(', ') + '). If none of those is the full check of the project, say so to the owner: it is still owed.'); continue; }
    left.push(d);
    if (read.state === 'red') lines.push('Full check: RED - ' + what + ': ' + where + ' failed: ' + read.names.join(', ') + '. Tell the owner now, with the name of what failed. What it broke is code that landed: the `fix` skill, when they say so.');
    else if (read.state === 'waiting') lines.push('Full check: WAITING - ' + what + ': ' + where + ' have not ended (' + read.names.join(', ') + '). Read again before the session ends.');
    else if (read.state === 'unread') lines.push('Full check: NOT READ - ' + what + ': `gh` could not read the runs of ' + d.repo + '. It is still owed.');
    else lines.push('Full check: OWED - ' + what + ': no run was started for it in ' + d.repo + (read.names.length ? ' (skipped or cancelled: ' + read.names.join(', ') + ')' : '') + '. `check.js --full` on "' + d.base + '" pays it; tell the owner it is owed before anything is published.');
  }
  owed.write(root, left);
  return { code: left.length ? 1 : 0, lines };
}

function deliver(o, gh) {
  const root = checks.repoRoot(path.resolve(o.repo));
  if (!root) return { code: 1, lines: ['PR: ' + path.resolve(o.repo) + ' is not inside a git repository.'] };
  if (o.status) {
    const d = read(root);
    if (!d) return { code: 1, lines: ['PR: NONE - nothing was delivered from ' + root + '.'] };
    const moved = d.branch === branchOf(root) && d.sha !== headOf(root);
    return { code: d.state === 'landed' ? 0 : 1, lines: ['PR: ' + d.state.toUpperCase() + ' - ' + d.url + ', "' + d.branch + '" at ' + d.sha.slice(0, 8) + (d.ci ? ', checks ' + d.ci : '') + '.' + (moved ? ' The branch has commits that were not delivered.' : '')] };
  }
  // A change is merged from the folder that sees them all. The owner, 2026-12-30.
  if (o.command === 'merge' && config.inCopy(root, o.cwd || undefined)) {
    const desk = folder(config.desk(root, o.cwd || undefined));
    return refused('NOT MERGED', 'this runs from inside a copy, and a change is merged from ' + desk + ', where every change under way is seen. A session that was opened there goes back to that folder and runs this again with `--repo ' + folder(root) + '`. A session that was opened in the copy does not merge: tell the owner to ask for it in ' + desk + '.');
  }
  // The project of this product moved, or no longer names it: how its changes land cannot be read.
  const link = ['open', 'merge'].includes(o.command) && !config.setUp(config.home(root, null, o.cwd || undefined)) ? config.linked(root) : null;
  if (link) return refused(o.command === 'open' ? 'NOT DELIVERED' : 'NOT MERGED', 'this product says its project is ' + link.dir + ', and ' + link.why + ': how its changes land cannot be read. Run `setup.js --write` in the project where it is now, and this again. Do not deliver another way: tell the owner.');
  // An older bstack reads the file of the project without the keys it does not know: nothing
  // leaves this machine and nothing is merged until it is the one the project asks for.
  const old = ['open', 'merge'].includes(o.command) ? config.behind(config.home(root), o.version) : null;
  if (old) return refused(o.command === 'open' ? 'NOT DELIVERED' : 'NOT MERGED', path.join(config.home(root), config.FILE) + ' asks for bstack ' + old.needs + ' or newer and this machine has ' + old.has + ': what the project wrote for a newer bstack is not read here, and a change could be delivered another way than the project says. ' + config.UPDATE + ' Do not deliver another way: tell the owner.');
  // Two copies that wrote to the record of the client at once leave one id on two entries, or
  // the marks of a merge: what this change cites would name two things. The other things `check`
  // says of a record are older than this change and do not hold it.
  const torn = ['open', 'merge'].includes(o.command) ? client.torn(client.read(config.home(root))) : [];
  if (torn.length) return refused(o.command === 'open' ? 'NOT DELIVERED' : 'NOT MERGED', 'the record of the client in ' + config.home(root) + ' has one id on two entries, so what a change cites there names two things: ' + torn.join(' | ') + ' Settle it there first, run `client.js check`, and deliver again. Do not deliver another way: tell the owner.');
  if (o.command === 'open') return open(root, o, gh);
  if (o.command === 'watch') return watch(root, o, gh);
  if (o.command === 'checks') return every(root, gh);
  if (o.command === 'merge') return merge(root, o, gh);
  if (o.command === 'landed') return landed(root, o, gh);
  if (o.command === 'full-check') return fullCheck(root, gh);
  return { code: 1, lines: ['PR: ' + require('./lib/help.js').unknown(o.command, 'open, watch, checks, merge, landed, full-check or --status')] };
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const result = deliver(parseArgs(process.argv.slice(2)), spawnGh);
  process.stdout.write(result.lines.filter((l) => l !== null && l !== undefined).join('\n') + '\n');
  process.exit(result.code);
}

module.exports = { deliver, parseArgs, slug, ownPart, page, read, file, NEVER };
