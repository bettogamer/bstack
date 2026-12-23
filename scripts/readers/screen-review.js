'use strict';
// bstack · the reader of the screens of a proof: what the screen reviewer is asked, when a proof
// is not read, and what a reading has to hold before it counts.
//
// A reader is a tool a proof waits for. proof.js knows no reader by name: lib/tech.js says which
// ones a proof has, and each is a module of this folder with these:
//
//   name, agent      the reader, and the agent that does it (its model goes in a `Launch:` line)
//   keys             where the records of a proof keep it: `file` in the evidence folder; `at`
//                    and `skipped` in the open run (the path to write, or why there is none);
//                    `done` and `skipped` in the stamp
//   says             how proof.js names it in a message
//   skip(proof)      null when the screens are read; { why } when they are not; { error } when
//                    what the project wrote about it cannot be followed.
//                    proof: { driver, fix, home, files() }
//   ask(proof)       the sentence that says what to hand the agent and where it writes.
//                    proof: { root, evidence, report, file }
//   holes(reading, report, proof)   why the reading does not count, as a list of sentences.
//                    proof: { evidence, viewports }
//   findings(reading)   what it found, which counts for the verdict: [{ class, text, evidence }]
//   unseen(reading)     what it read only in the code, by name
//
// This one: the screen reviewer answers the same eight questions for each screen. A project
// turns it off, or says which files are its screens, with `design` in .claude/bstack.json:
// { "off": "<the owner's reason>", "screens": ["apps/web/src/**"] }.

const fs = require('fs');
const path = require('path');
const builds = require('../build.js');
const config = require('../lib/config.js');
const tech = require('../lib/tech.js');

// What the screen reviewer asks of every screen, in the order of its instructions.
const QUESTIONS = ['accident', 'answer', 'focus', 'back', 'signal', 'early', 'contrast', 'extremes'];
const CLASSES = ['defect', 'design', 'decision'];
const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
// What the web adds to the questions of the screen reviewer.
const PLATFORM = path.join(__dirname, '..', '..', 'tech', 'web', 'screen-review.md');

const filled = (v) => typeof v === 'string' && v.trim() !== '';

// In doubt, they are read.
function skip(proof) {
  if (proof.driver === tech.DRIVERS[tech.WOW]) return { why: 'the proof is in the game, and nothing reads the captures of the bench yet' };
  if (proof.fix) return { why: 'this is a fix, which takes the short route' };
  const { named, values } = config.project(proof.home);
  const d = values.design;
  const wrong = (what) => ({ error: 'the project says something about reading its screens that cannot be followed, in ' + named + ': ' + what });
  if (d === undefined || d === null) return null;
  if (typeof d !== 'object' || Array.isArray(d)) return wrong('`design` is not an object with "off" or "screens"');
  if (d.off !== undefined) return filled(d.off) ? { why: 'the project turned the reading off: ' + d.off.trim() } : wrong('`design.off` holds the owner\'s reason, in words, and it has none');
  if (d.screens === undefined) return null;
  if (!Array.isArray(d.screens) || d.screens.length === 0 || !d.screens.every(filled)) return wrong('`design.screens` is not a list of paths, like ["apps/web/src/**"]');
  const files = proof.files();
  if (files === null) return null;
  const screens = d.screens.map((g) => builds.glob(g.trim()));
  return files.some((f) => screens.some((re) => re.test(f))) ? null : { why: 'the change touches none of the screens the project lists (' + d.screens.join(', ') + ')' };
}

const ask = (proof) => 'Launch the design reader with the product repository (' + proof.root + '), ' +
  'the evidence folder (' + proof.evidence + '), the report of the walk (' + proof.report + '), what the platform adds (' + PLATFORM + ') and the file to write (' + proof.file + ').';

function holes(design, report, proof) {
  const bad = [];
  if (!design || typeof design !== 'object') return ['the design reading is not valid JSON'];
  const opened = new Set((Array.isArray(design.opened) ? design.opened : []).map((f) => path.resolve(proof.evidence, String(f))));
  const images = new Set();
  for (const c of report.criteria) for (const v of proof.viewports) {
    const named = c.evidence && c.evidence[v];
    if (named && IMAGE.test(String(named))) images.add(path.resolve(proof.evidence, String(named)));
  }
  for (const file of images) if (!opened.has(file)) bad.push('"opened" does not name ' + path.relative(proof.evidence, file) + ': every image of the walk is looked at, an overlap shows nowhere else');
  if (!Array.isArray(design.read) || design.read.filter((f) => typeof f === 'string' && f.trim()).length === 0) bad.push('"read" is empty: the code that draws the screens was not read');
  // A question that was skipped looks the same as one with nothing to report, so each is answered.
  const screens = Array.isArray(design.screens) ? design.screens : [];
  if (screens.length === 0) bad.push('"screens" is empty: each screen the change touches, and each step of it, answers ' + QUESTIONS.join(', '));
  for (const [i, s] of screens.entries()) {
    if (!s || !filled(s.screen)) { bad.push('screen ' + (i + 1) + ' has no name'); continue; }
    if (!Array.isArray(s.captures)) bad.push(s.screen.trim() + ': "captures" does not say which images show it (an empty list when none does)');
    else for (const f of s.captures) if (!filled(f) || !fs.existsSync(path.resolve(proof.evidence, f))) bad.push(s.screen.trim() + ': the capture ' + f + ' is not in the evidence folder');
    const answers = s.answers || {};
    const missing = QUESTIONS.filter((q) => !answers[q] || !filled(answers[q].says));
    if (missing.length) bad.push(s.screen.trim() + ': no answer to ' + missing.join(', '));
    const nowhere = QUESTIONS.filter((q) => !missing.includes(q) && !(filled(answers[q].at) && (/:\d+/.test(answers[q].at) || /\.(png|jpe?g|webp)\b/i.test(answers[q].at))));
    if (nowhere.length) bad.push(s.screen.trim() + ': the answer to ' + nowhere.join(', ') + ' does not say where it was looked at (file:line, or an image of the walk)');
  }
  for (const [i, f] of (Array.isArray(design.findings) ? design.findings : []).entries()) {
    if (!f || !CLASSES.includes(f.class)) bad.push('finding ' + (i + 1) + ' has no class (defect, design or decision)');
    else if (!f.text || !String(f.text).trim()) bad.push('finding ' + (i + 1) + ' has no text');
    else if (!f.evidence || !String(f.evidence).trim()) bad.push('finding ' + (i + 1) + ' has no evidence (an image of the walk, or file:line)');
  }
  return bad;
}

const findings = (design) => (Array.isArray(design.findings) ? design.findings : []).map((f) => ({ class: f.class, evidence: f.evidence, text: String(f.text).trim() + (f.inferred ? ' (read in the code, not seen)' : '') }));
const unseen = (design) => design.screens.filter((s) => s.captures.length === 0).map((s) => s.screen.trim());

module.exports = {
  name: 'screen-review',
  agent: 'screen-reviewer',
  keys: { file: 'design.json', at: 'design', skipped: 'noDesign', done: 'designRead' },
  says: {
    reader: 'design reader',
    reading: 'design reading',
    missing: 'nobody has read its screens for design yet',
    willNot: 'Its screens will not be read for design',
    didNot: 'Screens not read for design',
  },
  QUESTIONS, skip, ask, holes, findings, unseen,
};
