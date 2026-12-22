'use strict';
// bstack · what the `pg` driver of scripts/proof.js knows about ProvingGrounds, the test bench
// the owner walks a script on inside the game. Three things, and none of them needs the game:
//
//   load       reads the script file of the addon with Lua (pg-script.lua) and says what it registers
//   problems   what the bench, or the reading of the verdict, would trip on: said before the deploy,
//              because after it each mistake costs the owner a trip into the game
//   verdict    reads the one line the reader of the bench prints for a script
//
// The line is text in Spanish written by another repository (ProvingGrounds, scripts/read-pg.lua,
// read on 2026-12-22). Its forms are pinned in the tests; if the reader changes its words, the
// line is not understood and `record` says so instead of guessing.

const path = require('path');
const { spawnSync } = require('child_process');
const wow = require('./check.js');

const LOADER = path.join(__dirname, 'pg-script.lua');
// The limits of the bench (ProvingGrounds/core/Scripts.lua): it cuts a longer text or title and
// refuses a longer macro or id. Ten steps is the rule of the owner for one trip into the game.
const MAX = { steps: 10, text: 300, title: 80, macro: 255, id: 60 };
const KINDS = ['ask', 'wait', 'run', 'show', 'click'];
const ID = /^\s*[*_`"«]*([A-Z]{1,5}-?\d+[a-z]?)[*_`"»]*\s*[:.)\-–—]/;

const bytes = (s) => Buffer.byteLength(String(s), 'utf8');

// What pg-script.lua printed: { id, title, steps: [{ kind, text, macro }] } or { error }.
function parse(output) {
  const out = { id: null, title: '', steps: [] };
  for (const line of String(output || '').split(/\r?\n/)) {
    const cells = line.split('\t');
    if (cells[0] === 'error') return { error: cells.slice(1).join(' ').trim() };
    if (cells[0] === 'id') out.id = cells.slice(1).join(' ').trim();
    else if (cells[0] === 'title') out.title = cells.slice(1).join(' ').trim();
    else if (cells[0] === 'step') out.steps.push({ kind: cells[1], macro: Number(cells[2]) || 0, text: cells.slice(3).join(' ').trim() });
  }
  return out.id === null ? { error: 'the loader printed nothing that names a script' } : out;
}

// Loads the script file with the Lua of this machine, the 5.1 of the game when it is there.
// `run(cmd, args, cwd)` gives { status, missing, lines }, as in tech/wow/check.js.
function load(file, root, run = wow.spawn) {
  const tool = wow.lua(run, root, ['lua5.1', 'lua']);
  if (!tool) return { error: 'lua is not installed or not on the PATH, so the script file cannot be loaded outside the game', blocked: true };
  const r = run(tool.cmd, [LOADER, file], root);
  if (r.missing || r.status !== 0) return { error: 'the loader could not run: ' + r.lines.slice(-3).join(' / ') };
  return parse(r.lines.join('\n'));
}

// The criterion a step proves: the ID its text starts with ("C2: ¿El botón dice 3/5?"), when it
// is one of `ids`. null for a step that only prepares something.
function criterionOf(text, ids) {
  const m = String(text).match(ID);
  return m && ids.includes(m[1]) ? m[1] : null;
}

// The steps as the record keeps them: [{ n, kind, criterion, text }].
const steps = (script, ids) => script.steps.map((s, i) => ({ n: i + 1, kind: s.kind, criterion: criterionOf(s.text, ids), text: s.text }));

// What keeps a script from being deployed, as a list of sentences. `id` is the one `start` gave
// this proof, and `criteria` the criteria the owner proves.
function problems(script, id, criteria) {
  if (script.error) return ['it does not load outside the game: ' + script.error];
  const bad = [];
  if (script.id !== id) bad.push('its id is "' + script.id + '" and this proof is "' + id + '": write that one. The reader finds a script by its id, and under an old id it would give the answers of the proof before');
  if (!script.title) bad.push('it has no title: the owner finds the script in the panel by it');
  else if (bytes(script.title) > MAX.title) bad.push('its title is ' + bytes(script.title) + ' bytes and the bench cuts it at ' + MAX.title);
  if (script.steps.length === 0) bad.push('it has no steps');
  if (script.steps.length > MAX.steps) bad.push('it has ' + script.steps.length + ' steps and the limit is ' + MAX.steps + ': the cheap ones first, and what the code can check goes in one `run` step, not in a question each');
  script.steps.forEach((s, i) => {
    const n = 'step ' + (i + 1);
    if (!KINDS.includes(s.kind)) { bad.push(n + ' is none of ' + KINDS.join(', ') + ': the bench refuses the whole script'); return; }
    if (!s.text) bad.push(n + ' (' + s.kind + ') has no text');
    else if (bytes(s.text) > MAX.text) bad.push(n + ' has ' + bytes(s.text) + ' bytes of text and the bench cuts it at ' + MAX.text + ': the owner would read half of it');
    if (s.macro > MAX.macro) bad.push(n + ': its macro is ' + s.macro + ' bytes and the game takes ' + MAX.macro);
  });
  const ids = criteria.map((c) => c.id);
  const proven = new Set(script.steps.map((s) => criterionOf(s.text, ids)).filter(Boolean));
  for (const c of criteria) if (!proven.has(c.id)) bad.push(c.id + ' has no step: a step that proves a criterion starts with its ID ("' + c.id + ': ...")');
  return bad;
}

// ---- the line of the reader ---------------------------------------------------------------------

const NO_SAVE = /sin guardado de ProvingGrounds/i;
// The accented letter is matched loosely: a console that is not UTF-8 writes it as something else.
const NOT_LOADED = /:\s*NO EST.{1,3} CARGADO\b[^(]*(?:\(([^)]*)\))?/;
const UNANSWERED = /:\s*SIN RESPONDER \((\d+) pasos(?:;\s*([^)]*))?\)/;
const ANSWERED = /:\s*(PASA|FALLA|A MEDIAS) \((\d+) pasan, (\d+) fallan, (\d+) sin responder\)/;
const ERRORS = /;\s*(\d+) error(?:es)? durante el guion/;
const WORDS = { PASA: 'pass', FALLA: 'fail', 'A MEDIAS': 'incomplete' };

// "3 (the note), 5 (the error)" → [{ n: 3, note: 'the note' }, { n: 5, note: 'the error' }].
function failedSteps(text) {
  const out = [];
  const re = /(\d+)(?: \(((?:(?!\)(?:, \d|$)).)*)\))?(?:, |$)/g;
  let m;
  while ((m = re.exec(text)) !== null && m[0] !== '') out.push({ n: Number(m[1]), note: (m[2] || '').trim() });
  return out;
}

// What the reader says about the script `id`:
//   { state, line, steps, pass, failed, pending, failures: [{ n, note }], errors, answered, why }
// `state` is one of: no-save (the client has no save of the bench), not-loaded (the script is not
// in the last saved session), unanswered, incomplete, fail, pass. null when no line names the
// script: the reader failed, or it changed its words.
function verdict(output, id) {
  const lines = String(output || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => l.includes(id));
  if (!line) {
    const none = lines.find((l) => NO_SAVE.test(l));
    return none ? { state: 'no-save', line: none } : null;
  }
  const errors = Number((line.match(ERRORS) || [])[1]) || 0;
  let m = line.match(ANSWERED);
  if (m) {
    const out = { state: WORDS[m[1]], line, pass: Number(m[2]), failed: Number(m[3]), pending: Number(m[4]), failures: [], errors, answered: null };
    const at = line.lastIndexOf('; respondido ');
    if (at !== -1) out.answered = line.slice(at + '; respondido '.length).trim();
    const from = line.indexOf('; falla el paso ');
    if (from !== -1) out.failures = failedSteps(line.slice(from + '; falla el paso '.length, at === -1 ? undefined : at).replace(ERRORS, '').trim());
    // Every step answered "pass" and the addon threw while the script was open: that is not a pass.
    if (out.state === 'pass' && errors > 0) out.state = 'fail';
    return out;
  }
  m = line.match(UNANSWERED);
  if (m) return { state: 'unanswered', line, steps: Number(m[1]), why: m[2] ? m[2].trim() : null, errors };
  m = line.match(NOT_LOADED);
  if (m) return { state: 'not-loaded', line, why: m[1] ? m[1].trim() : null };
  return null;
}

// A command of the project file with its places filled: {client} and {script}.
const command = (template, client, id) => String(template).replace(/\{client\}/g, client).replace(/\{script\}/g, id || '');

// Runs a command of the project through the shell: { status, output }.
function shell(line, cwd) {
  const r = spawnSync(line, { cwd, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.error) return { status: 127, output: String(r.error.message) };
  return { status: r.status === null ? 1 : r.status, output: (r.stdout || '') + (r.stderr || '') };
}

module.exports = { LOADER, MAX, KINDS, parse, load, criterionOf, steps, problems, failedSteps, verdict, command, shell };
