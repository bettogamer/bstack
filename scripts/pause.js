#!/usr/bin/env node
'use strict';
// bstack · the note a session leaves when it stops before its work is done, for the session that
// goes on, maybe on another machine. Briefly wrote 16 of them in four days (docs/research 58):
// by the titles of their sections, 45 % of the bytes repeated what the records already say (where
// the change stands, what was done, what comes next) and 44 % was what no record holds. This
// script prints the first, so that the note carries only the second, in four parts:
//   what the owner said that no file holds; what waits for their answer; what was not verified;
//   and what to know before touching anything.
// It writes no note and commits nothing: it says where the note goes and what it cannot leave out.
//
//   node pause.js start [--repo <dir>]    what the records say, the loose ends, the note before, the path
//   node pause.js check [--repo <dir>]    refuses a note that cannot be picked up from
//
// The first line of the note is the step the next session opens, as the records say it. With no
// change under way they say none, and the work the owner already agreed to is in no record: the
// session that stops names it there, with the skill it opens by (lib/handoff.js).
//
// One note per change, named after the branch of the product, in the folder the project names
// under `handoff` in `.claude/bstack.json` (`docs/handoff` when it names none), in the repository
// the session is in (lib/handoff.js). It is replaced at every pause and git keeps the ones before: it goes in with
// a commit, because the owner works on two machines and a temporary folder stays on one.
// Exit code: 0 when it said what it was asked or the note passes; 1 otherwise.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./lib/bin.js');
const nexts = require('./next.js');
const builds = require('./build.js');
const notes = require('./notes.js');
const reviews = require('./review.js');
const walks = require('./proof.js');
const handoffs = require('./lib/handoff.js');

// The longest of the 16 notes of Briefly was 96 lines and the one in the middle 40, with what
// the records know still in them.
const MAX_LINES = 40;
const PARTS = [
  ['Said and not written', 'what the owner decided or asked for in the conversation that no file, commit or record holds'],
  ['Waiting for the owner', 'each thing they have to answer, with your recommendation; a finding or a note that has an ID goes by its ID'],
  ['Not verified', 'what was taken for true, what was only read in the code, a failure nobody explained'],
  ['Before touching', 'what is outside the repository (a migration applied, something deployed, a file put away) and the traps'],
];
const { FIRST, NOTHING, AGREED } = handoffs;

function git(root, args) {
  const r = spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null;
}
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };
const { dirty } = handoffs;
// How a folder and a file are written in what this prints: git names a folder of Windows with `/`
// and path.join a file with `\`. A folder is said the way the system writes it, and a file with `/`.
const folder = (dir) => path.resolve(dir);
const slashed = (file) => file.split(path.sep).join('/');

function parseArgs(argv) {
  const o = { command: null, repo: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = argv[++i];
    else if (!a.startsWith('--') && o.command === null) o.command = a;
  }
  return o;
}

// Where the note of the change under way goes: { here, product, branch, file, shown }, or { error }.
function place(o) {
  const at = nexts.locate(o.repo);
  if (!at) return { error: path.resolve(o.repo) + ' is not inside a git repository. Run it in the repository the session is in.' };
  if (!at.product) return { error: 'the product named in ' + path.join(at.here, at.config) + ' (' + at.productNamed + ') is not a git repository. Fix the file, or run `setup.js`.' };
  const branch = handoffs.branchOf(at.product);
  if (!branch) return { error: folder(at.product) + ' is on no branch (a detached HEAD), and a note is named after the branch of its change. Switch to the branch, then run this again.' };
  // The owner, 2026-12-24: a note about something else was named after a fix nobody was making
  // any more, because the product was still on its branch.
  const gone = builds.dropped(at.product);
  const run = builds.read(at.product);
  if (gone && gone.branch === branch && !(run && run.branch === branch)) {
    return { error: folder(at.product) + ' is on "' + branch + '", the branch of a change that was dropped on ' + String(gone.at).slice(0, 10) + ' at the owner\'s request: a note named after it would be handed on as that change. Switch it to the branch new work starts from, then run this again.' };
  }
  const note = handoffs.of(at.here, branch);
  // From a session opened in a copy, the note is in another repository: it is named by its whole path.
  if (at.apart) note.shown = slashed(note.file);
  return Object.assign({ here: at.here, product: at.product, branch, apart: at.apart }, note);
}

// The first line of the note: the step the next session opens and, when the project says it,
// the model it runs on. It is the sentence the `Model:` line of next.js gives.
function firstLine(lines) {
  const model = lines.find((l) => l.startsWith('Model: '));
  const said = model && model.match(/"(Next session: [^"]+)"/);
  if (said) return said[1];
  const next = lines.find((l) => l.startsWith('Next: ')) || '';
  const step = next.slice('Next: '.length).split(' - ')[0].trim();
  return step === '' || step === 'NONE' ? NOTHING : FIRST + step;
}

// Why a first line that names work the owner agreed to cannot be picked up from, or null when it can.
function notAgreed(top, at) {
  const a = handoffs.agreedIn(top);
  if (!a) return 'its first line is not one of the two a note has when no change is under way: "' + NOTHING + '", or, when the owner already agreed to work that no record holds, "' + AGREED + '"';
  if (!handoffs.isSkill(a.step, at.here)) return 'its first line names "' + a.step + '" as the step, and no skill of bstack or of this project has that name. Write the skill that work opens by, as the table of `whats-next` says: "' + AGREED + '"';
  const model = nexts.modelOf(at, a.step);
  if (model && a.model !== model) return 'its first line opens "' + a.step + '"' + (a.model ? ' on ' + a.model : ' and names no model') + ', and the session of that step runs on ' + model + '. Write it: "' + FIRST + a.step + ', on ' + model + ' - ' + a.what + '"';
  return null;
}

// What a script can see that is not finished. Each one is a sentence that says what to do with it.
function looseEnds(p) {
  const ends = [];
  const note = path.resolve(p.file);
  for (const root of p.here === p.product ? [p.product] : [p.product, p.here]) {
    const files = dirty(root).filter((f) => path.resolve(root, f) !== note);
    if (files.length) ends.push(files.length + ' file(s) not committed in ' + folder(root) + ': ' + files.slice(0, 12).join(', ') + (files.length > 12 ? ' and ' + (files.length - 12) + ' more' : '') + '. Commit what is finished; name in the note each one that stays as it is, and why.');
    // A repository with no remote has nowhere to push to: nothing to say.
    const branch = git(root, ['remote']) ? handoffs.branchOf(root) : null;
    const ahead = branch && git(root, ['rev-list', '--count', '@{upstream}..HEAD']);
    if (branch && ahead === null) ends.push('"' + branch + '" of ' + folder(root) + ' was never pushed. What is only on this machine does not reach the other: say so to the owner, the push is theirs to ask.');
    else if (Number(ahead) > 0) ends.push(ahead + ' commit(s) of "' + branch + '" in ' + folder(root) + ' are not pushed. What is only on this machine does not reach the other: say so to the owner, the push is theirs to ask.');
  }
  const waiting = walks.pending(p.product);
  if (waiting && waiting.state === 'waiting') ends.push('the script "' + waiting.title + '" (' + waiting.id + ') is deployed and waits for the owner in the game. The record says it: the note does not.');
  const stamp = reviews.readStamp(p.product);
  if (stamp && stamp.state === 'open' && stamp.branch === p.branch) {
    const run = readJson(reviews.runFile(p.product));
    const findings = run ? readJson(run.findings) : null;
    const open = Array.isArray(findings) ? findings.filter((f) => !String(f.answer || '').trim()).map((f) => f.id) : [];
    ends.push('the review has ' + (open.length ? 'finding(s) without an answer: ' + open.join(', ') : stamp.open + ' finding(s) without an answer') + '. One that waits for the owner goes in the note by its ID; its text is in ' + (run ? run.findings : 'the record') + '.');
  }
  let left = [];
  try { left = notes.open(notes.read(p.product)); } catch (_) { left = []; }
  if (left.length) ends.push(left.length + ' note(s) of the walks without an answer: ' + left.map((n) => n.id).join(', ') + '. One that waits for the owner goes in the note by its ID; `notes.js` has the text.');
  return ends;
}

function start(o) {
  const p = place(o);
  if (p.error) return { code: 1, lines: ['Handoff: NOT STARTED - ' + p.error] };
  const r = nexts.next({ repo: o.repo });
  const before = handoffs.writtenAt(p.here, p);
  const lines = ['Handoff: ' + p.shown + ' in ' + folder(p.here) + (before ? ' - it replaces the note of ' + before + ' (git keeps that one)' : ' - there is no note of "' + p.branch + '" yet')];
  const first = firstLine(r.lines);
  lines.push('Its first line, as it is: ' + first);
  if (first === NOTHING) lines.push('Unless the owner already agreed in this conversation to work that no record holds (they asked for it or said yes to it, and nobody opened it): then the first line names it, "' + AGREED + '", with the skill that work opens by (the table of `whats-next`), and their words go under "## Said and not written". What you would propose is not that: it goes under "## Waiting for the owner".');
  lines.push('The records already say this, and `next.js` says it to the session that goes on. The note repeats none of it:');
  lines.push.apply(lines, r.lines.map((l) => '  | ' + l));
  const ends = looseEnds(p);
  lines.push(ends.length ? 'Loose ends a script can see:' : 'Loose ends a script can see: none.');
  lines.push.apply(lines, ends.map((e) => '  - ' + e));
  if (before) {
    lines.push('The note before this one. What still holds goes into the new one, in its part; the rest is left out:');
    lines.push.apply(lines, fs.readFileSync(p.file, 'utf8').replace(/\s+$/, '').split(/\r?\n/).map((l) => '  | ' + l));
  }
  lines.push('After the first line, four parts, each with this title and at least one line under it ("nothing" is an answer):');
  lines.push.apply(lines, PARTS.map(([title, what]) => '  ## ' + title + '  - ' + what));
  lines.push('No other part and at most ' + MAX_LINES + ' lines: point to a file, a commit or an ID instead of copying it. Then `pause.js check`.');
  return { code: 0, lines };
}

// What is wrong with the note, as sentences that say what to do. Empty when it can be picked up from.
// `at` is where the session is (next.js `locate`): with it, and with no change under way, the
// first line may name the work the owner agreed to.
function holes(text, first, files, at) {
  const bad = [];
  const lines = text.replace(/\r\n/g, '\n').replace(/\s+$/, '').split('\n');
  const top = lines[0].trim();
  if (top !== first) {
    const why = at && first === NOTHING ? notAgreed(top, at) : 'its first line is not the step the next session opens. Write it as it is: "' + first + '"';
    if (why) bad.push(why);
  }
  const titles = lines.map((l, i) => ({ title: (l.match(/^##\s+(.*?)\s*$/) || [])[1], i })).filter((t) => t.title !== undefined);
  for (const [want] of PARTS) {
    const at = titles.findIndex((t) => t.title === want);
    if (at === -1) { bad.push('the part "## ' + want + '" is missing. When there is nothing to say in it, it says "nothing"'); continue; }
    const body = lines.slice(titles[at].i + 1, at + 1 < titles.length ? titles[at + 1].i : lines.length);
    if (!body.some((l) => l.trim() !== '')) bad.push('the part "## ' + want + '" is empty. When there is nothing to say in it, it says "nothing"');
  }
  const extra = titles.filter((t) => !PARTS.some(([want]) => want === t.title)).map((t) => t.title);
  if (extra.length) bad.push('it has ' + extra.length + ' part(s) that are not one of the four: "' + extra.join('", "') + '". What was done, where the change stands and what comes next are in the records, and `next.js` says them: take the part out, and move into one of the four what no record holds');
  if (lines.length > MAX_LINES) bad.push('it has ' + lines.length + ' lines and a note is at most ' + MAX_LINES + '. Point to the file, the commit or the ID instead of copying what they say');
  const unnamed = files.filter((f) => !names(text, f));
  if (unnamed.length) bad.push(unnamed.length + ' file(s) are not committed and the note does not name them: ' + unnamed.slice(0, 12).join(', ') + (unnamed.length > 12 ? ' and ' + (unnamed.length - 12) + ' more' : '') + '. Commit what is finished; name each one that stays under "## Before touching", with why (its folder, ending in `/`, names all of its files)');
  return bad;
}

// Does the note name this file: its path, its name, or a folder it is in (written with a `/` at the end).
function names(text, file) {
  if (text.includes(file) || text.includes(path.posix.basename(file))) return true;
  const parts = file.split('/');
  for (let i = parts.length - 1; i > 0; i--) if (text.includes(parts.slice(0, i).join('/') + '/')) return true;
  return false;
}

function check(o) {
  const no = (why) => ({ code: 1, lines: ['Handoff: NOT READY - ' + why] });
  const p = place(o);
  if (p.error) return no(p.error);
  let text = null;
  try { text = fs.readFileSync(p.file, 'utf8'); } catch (_) { text = null; }
  if (text === null) return no('there is no note in ' + slashed(p.file) + '. `pause.js start` says what goes in it.');
  const r = nexts.next({ repo: o.repo });
  const note = path.resolve(p.file);
  const files = [];
  for (const root of p.here === p.product ? [p.product] : [p.product, p.here]) for (const f of dirty(root)) if (path.resolve(root, f) !== note) files.push(f);
  const first = firstLine(r.lines);
  const bad = holes(text, first, files, nexts.locate(o.repo));
  if (bad.length) return { code: 1, lines: bad.map((b) => '  - ' + b).concat(['Handoff: NOT READY - ' + bad.length + ' thing(s) to fix in ' + p.shown + ', then `check` again.']) };
  const committed = !dirty(p.here).some((f) => path.resolve(p.here, f) === note);
  return { code: 0, lines: ['Handoff: READY - ' + p.shown + ', ' + text.replace(/\s+$/, '').split('\n').length + ' lines.' + (committed ? '' : ' Commit it' + (p.apart ? ' in ' + folder(p.here) : '') + ', alone (`docs: handoff of ' + p.branch + '`): a note that is not committed stays on this machine.'),
    'The last line of your answer, in the owner\'s language and with nothing after it: "' + text.split(/\r?\n/)[0].trim() + '. Handoff: ' + p.shown + '".'] };
}

function pause(o) {
  if (o.command === 'start') return start(o);
  if (o.command === 'check') return check(o);
  return { code: 1, lines: ['Handoff: ' + require('./lib/help.js').unknown(o.command, 'start or check')] };
}

if (require.main === module) {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  const r = pause(parseArgs(process.argv.slice(2)));
  process.stdout.write(r.lines.join('\n') + '\n');
  process.exit(r.code);
}

module.exports = { pause, parseArgs, place, firstLine, holes, names, notAgreed, MAX_LINES, PARTS };
