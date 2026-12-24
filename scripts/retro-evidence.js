#!/usr/bin/env node
'use strict';
// bstack · retro evidence.
// Reduces the Claude Code transcripts of one repository to a digest short enough to
// read in a conversation: what the owner said, what the hooks blocked, which in-game
// tests failed, which corrections were saved to memory, and which bstack pieces were
// used. Read-only. The learn-from-mistakes skill reads this instead of the transcripts.
//
//   node scripts/retro-evidence.js [--repo <path>] [--since YYYY-MM-DD] [--max-prompts 150]
//   node scripts/retro-evidence.js --entry [--repo <path>]        the entry a retro appends to its log, with what a script can know filled in
//   node scripts/retro-evidence.js --check-log [--repo <path>]    the figures of the last entry: can the next retro measure each?
//
// Without --since, the window starts at the last entry of the retro log of the
// repository, or 30 days ago when there is none.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DAY, HOOK_BLOCK, textOf, transcriptDir, readTranscripts, verdictOf, recordedVerdictOf, ruleName, scoreRepo, rows, FIGURES, projectsDir } = require('./scoreboard.js');

const PROMPT_CHARS = 180;
const PLUGIN_ROOT = path.join(__dirname, '..');

// ---------------------------------------------------------------- retro log

const retroDir = (env = process.env) => env.BSTACK_RETRO_DIR || path.join(os.homedir(), '.claude', 'bstack', 'retros');
const logFile = (repo, dir) => path.join(dir, path.basename(path.resolve(repo)) + '.md');

// Returns { date: 'YYYY-MM-DD', text } for the last "## YYYY-MM-DD" entry, or null.
function lastEntry(logText) {
  const heads = [...logText.matchAll(/^## (\d{4}-\d{2}-\d{2})\b.*$/gm)];
  if (heads.length === 0) return null;
  const h = heads[heads.length - 1];
  return { date: h[1], text: logText.slice(h.index).trim() };
}

// ---------------------------------------------------------------- prompts

// What the owner typed, without what the editor or the harness attached to it.
function cleanPrompt(content) {
  let t = textOf(content);
  t = t.replace(/<(ide_[a-z_]+|system-reminder|local-command-[a-z]+|command-message|command-args)>[\s\S]*?<\/\1>/g, ' ');
  t = t.replace(/<pasted_content[^>]*>([\s\S]*?)<\/pasted_content>/g, (_, body) => ' [pasted ' + body.length + ' chars] ');
  t = t.replace(/<command-name>\s*(\S+)\s*<\/command-name>/g, ' $1 ');
  t = t.replace(/\s+/g, ' ').trim();
  if (Array.isArray(content) && content.some((b) => b && b.type === 'image')) t = ('[image] ' + t).trim();
  return t;
}

// A bare go-ahead ("si", "ok dale", "hecho") carries no evidence.
const GO_AHEAD = /^(?:s[ií]|ok(?:ay)?|vale|dale|hecho|listo|perfecto|genial|gracias|contin[uú]a|sigue|sigamos|adelante|yes|yep|go|done|thanks|continue|proceed)(?![\p{L}\p{N}])/iu;
const isGoAhead = (text) => text.split(' ').length <= 4 && GO_AHEAD.test(text);

const short = (text, n = PROMPT_CHARS) => (text.length > n ? text.slice(0, n - 1) + '…' : text);
const lastSegment = (name) => String(name).trim().replace(/^\//, '').split(':').pop();

// ---------------------------------------------------------------- one session

function digestSession(records) {
  const d = { start: null, prompts: [], goAheads: 0, blocks: {}, fails: [], passes: 0, incompletes: [], skills: {}, agents: {} };
  const bump = (bag, key) => { if (key) bag[key] = (bag[key] || 0) + 1; };
  const block = (text) => { const m = HOOK_BLOCK.exec(text); if (m) bump(d.blocks, ruleName(m[2])); };
  // The verdict `proof.js record` printed for a proof in the game: what failed is in the lines
  // above it, one per criterion not met and per defect.
  const recorded = (text) => {
    const v = recordedVerdictOf(text);
    if (v === 'pass') d.passes++;
    const line = (/^Verdict: .*$/m.exec(text) || [''])[0];
    if (v === 'incomplete') d.incompletes.push(short(line));
    if (v === 'fail') d.fails.push(short(text.split(/\r?\n/).filter((l) => /^ {2}(?:not met|defect) /.test(l)).map((l) => l.trim().replace(/\s+/g, ' ')).join('; ') || line));
  };
  for (const r of records) {
    if (!r || r.isSidechain || !r.message) {
      if (r && !r.isSidechain && r.type === 'system' && r.subtype === 'stop_hook_summary' && Array.isArray(r.hookErrors)) {
        for (const e of r.hookErrors) block(String(e));
      }
      continue;
    }
    const content = r.message.content;
    if (r.type === 'user') {
      const t = Date.parse(r.timestamp);
      if (d.start === null && !Number.isNaN(t)) d.start = t;
      if (r.origin && r.origin.kind === 'human' && !r.isMeta) {
        const text = cleanPrompt(content);
        const slash = /^\/(\S+)/.exec(text);
        if (slash) bump(d.skills, lastSegment(slash[1]));
        if (text === '') continue;
        if (isGoAhead(text)) d.goAheads++; else d.prompts.push(short(text));
      }
      if (Array.isArray(content)) {
        for (const b of content) {
          if (!b || b.type !== 'tool_result') continue;
          const text = textOf(b.content);
          if (b.is_error && /hook error/.test(text)) block(text);
          recorded(text);
        }
      }
    } else if (r.type === 'assistant' && Array.isArray(content)) {
      for (const b of content) {
        if (!b) continue;
        if (b.type === 'text' && typeof b.text === 'string') {
          const v = verdictOf(b.text);
          if (v === 'pass') d.passes++;
          if (v === 'incomplete') d.incompletes.push(short((/^.*Pull verdict:.*$/im.exec(b.text) || [''])[0].replace(/^[\s>*_`]+/, '')));
          if (v === 'fail') d.fails.push(short((/^.*Pull verdict:.*$/im.exec(b.text) || [''])[0].replace(/^[\s>*_`]+/, '')));
        } else if (b.type === 'tool_use' && b.input) {
          if (b.name === 'Skill') bump(d.skills, lastSegment(b.input.skill || ''));
          if (b.name === 'Agent' || b.name === 'Task') bump(d.agents, lastSegment(b.input.subagent_type || 'general-purpose'));
        }
      }
    }
  }
  return d;
}

// ---------------------------------------------------------------- memories and pieces

// Corrections the agent saved to memory: files with "type: feedback" changed in the window.
function feedbackMemories(memoryDir, since) {
  let names;
  try { names = fs.readdirSync(memoryDir); } catch (_) { return []; }
  const out = [];
  for (const n of names) {
    if (!n.endsWith('.md') || n === 'MEMORY.md') continue;
    const file = path.join(memoryDir, n);
    const head = fs.readFileSync(file, 'utf8').slice(0, 2000);
    if (!/^\s*type:\s*feedback\s*$/m.test(head)) continue;
    const stamp = /^\s*modified:\s*(\S+)/m.exec(head);
    const when = stamp && !Number.isNaN(Date.parse(stamp[1])) ? Date.parse(stamp[1]) : fs.statSync(file).mtimeMs;
    if (when < since) continue;
    const desc = /^description:\s*"?(.*?)"?\s*$/m.exec(head);
    out.push({ name: n.replace(/\.md$/, ''), date: new Date(when).toISOString().slice(0, 10), description: desc ? desc[1] : '' });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

const listDir = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return []; } };

// The skills, agents and hook rules that this bstack checkout ships.
function installedPieces(root) {
  const roots = [root, ...listDir(path.join(root, 'plugins')).filter((d) => d.isDirectory()).map((d) => path.join(root, 'plugins', d.name))];
  const p = { skills: [], agents: [], rules: [] };
  for (const r of roots) {
    for (const d of listDir(path.join(r, 'skills'))) if (d.isDirectory()) p.skills.push(d.name);
    for (const d of listDir(path.join(r, 'agents'))) if (d.name.endsWith('.md')) p.agents.push(d.name.replace(/\.md$/, ''));
    for (const d of listDir(path.join(r, 'hooks', 'rules'))) if (d.name.endsWith('.js')) p.rules.push(d.name.replace(/\.js$/, ''));
    for (const d of listDir(path.join(r, 'hooks'))) {
      if (!d.name.endsWith('.js')) continue;
      const src = fs.readFileSync(path.join(r, 'hooks', d.name), 'utf8');
      for (const m of src.matchAll(/bstack(?:-[a-z0-9]+)? \[([a-z0-9-]+)\]/g)) if (!p.rules.includes(m[1])) p.rules.push(m[1]);
    }
  }
  return p;
}

// ---------------------------------------------------------------- report

function merge(bags) {
  const out = {};
  for (const b of bags) for (const k of Object.keys(b)) out[k] = (out[k] || 0) + b[k];
  return out;
}
const counts = (bag) => Object.keys(bag).sort((a, b) => bag[b] - bag[a] || a.localeCompare(b)).map((k) => k + ' ' + bag[k]).join(', ') || 'none';

function render(e) {
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const L = [];
  L.push('bstack retro evidence · ' + e.repo + ' · ' + day(e.since) + ' → ' + day(e.now) + ' (' + e.days + ' days)');
  L.push('');
  L.push('Retro log: ' + e.logFile);
  if (e.last) { L.push('Last entry:'); for (const l of e.last.text.split('\n').slice(0, 40)) L.push('  ' + l); } else L.push('  no earlier retro: this one is the first.');
  L.push('');
  if (!e.sessions) { L.push('No transcripts found for this repository.'); return L.join('\n') + '\n'; }
  L.push('Sessions: ' + e.sessions.length + ' · owner prompts: ' + e.promptCount + ' (' + e.goAheads + ' bare go-aheads left out)');
  L.push('Hook blocks: ' + counts(e.blocks));
  L.push('In-game tests: ' + e.passes + ' passed, ' + e.fails.length + ' failed, ' + e.incompletes.length + ' incomplete');
  for (const f of [...e.fails, ...e.incompletes]) L.push('  - ' + f);
  L.push('Skills used: ' + counts(e.skills));
  L.push('Agents used: ' + counts(e.agents));
  const unused = (kind, used) => e.pieces[kind].filter((n) => !used[n]).sort().join(', ') || 'none';
  L.push('bstack pieces with no use in the window:');
  L.push('  skills: ' + unused('skills', e.skills));
  L.push('  agents: ' + unused('agents', e.agents));
  L.push('  hook rules that never blocked: ' + unused('rules', e.blocks));
  L.push('');
  L.push('Corrections saved to memory (' + e.memories.length + '):');
  for (const m of e.memories) L.push('  - ' + m.date + ' ' + m.name + ': ' + short(m.description, 200));
  L.push('');
  L.push('Owner prompts, oldest session first' + (e.omitted ? ' (the ' + e.omitted + ' oldest left out; raise --max-prompts to see them)' : '') + ':');
  for (const s of e.sessions) {
    if (s.shown.length === 0) continue;
    L.push('  ' + day(s.start));
    for (const p of s.shown) L.push('    - ' + p);
  }
  return L.join('\n') + '\n';
}

// The entry a retro appends to its log, with everything a script can know already filled in.
function entrySkeleton(e, scoreLine) {
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  return [
    'Append this to ' + e.logFile + ', newest last, with one row per approved change.',
    'Name each figure as the Scoreboard line does; for any other figure, give the command that prints it, in backticks.',
    '',
    '## ' + day(e.now),
    '',
    'Window: ' + day(e.since) + ' → ' + day(e.now) + ', ' + (e.sessions ? e.sessions.length : 0) + ' sessions.',
    'Scoreboard: ' + scoreLine,
    '',
    '| Change | Level | Figure it should move | Value today |',
    '|---|---|---|---|',
    '',
    'Looked back: ' + (e.last ? '<one line per change of the ' + e.last.date + ' entry: moved / did not move / cannot tell yet, with the two numbers>' : 'first retro, nothing to look back on.'),
  ].join('\n') + '\n';
}

// The figures of the last entry, one verdict each: can the next retro measure it?
function checkLog(last) {
  if (!last) return 'The retro log has no entry yet.\n';
  const lines = last.text.split('\n');
  const head = lines.findIndex((l) => /^\s*\|/.test(l));
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const out = [];
  let changes = 0, open = 0;
  for (let i = head + 2; head !== -1 && i < lines.length && /^\s*\|/.test(lines[i]); i++) {
    const row = cells(lines[i]);
    changes++;
    const figures = (row[2] || '').split(';').map((f) => f.trim()).filter(Boolean);
    if (figures.length === 0) { open++; out.push('  ?   row ' + changes + ' names no figure: say what number this change should move'); }
    for (const f of figures) {
      if (FIGURES.some((re) => re.test(f))) out.push('  ok  ' + f);
      else if (/`[^`]+`/.test(f)) out.push('  ok  ' + f + ' (measured by its own command)');
      else { open++; out.push('  ?   ' + f + ': not a scoreboard figure and no command given. The next retro cannot measure it: name it as the Scoreboard line does, or add the command that prints it, in backticks'); }
    }
  }
  return ['Entry of ' + last.date + ': ' + changes + ' change(s), ' + open + ' figure(s) the next retro cannot measure.', ...out].join('\n') + '\n';
}

function collect(repo, opts) {
  const { now, since, maxPrompts, projectsRoot, retroRoot, pluginRoot } = opts;
  const file = logFile(repo, retroRoot);
  let last = null;
  try { last = lastEntry(fs.readFileSync(file, 'utf8')); } catch (_) { /* no log yet */ }
  let from = since;
  if (from === null) from = last ? Date.parse(last.date) : now - 30 * DAY;
  const e = {
    repo: path.basename(path.resolve(repo)), now, since: from, days: Math.max(1, Math.ceil((now - from) / DAY)),
    logFile: file, last, sessions: null, pieces: installedPieces(pluginRoot), memories: [],
  };
  const dir = transcriptDir(repo, projectsRoot);
  if (!dir) return e;
  e.memories = feedbackMemories(path.join(dir, 'memory'), from);
  const sessions = readTranscripts(dir).map(digestSession)
    .filter((s) => s.start !== null && s.start >= from && s.start < now)
    .sort((a, b) => a.start - b.start);
  e.sessions = sessions;
  e.promptCount = sessions.reduce((n, s) => n + s.prompts.length + s.goAheads, 0);
  e.goAheads = sessions.reduce((n, s) => n + s.goAheads, 0);
  e.blocks = merge(sessions.map((s) => s.blocks));
  e.skills = merge(sessions.map((s) => s.skills));
  e.agents = merge(sessions.map((s) => s.agents));
  e.passes = sessions.reduce((n, s) => n + s.passes, 0);
  e.fails = sessions.flatMap((s) => s.fails);
  e.incompletes = sessions.flatMap((s) => s.incompletes);
  // Keep the newest prompts when there are more than the cap.
  let room = maxPrompts;
  for (let i = sessions.length - 1; i >= 0; i--) {
    const s = sessions[i];
    s.shown = room > 0 ? s.prompts.slice(-room) : [];
    room -= s.shown.length;
  }
  e.omitted = sessions.reduce((n, s) => n + s.prompts.length - s.shown.length, 0);
  return e;
}

function parseArgs(argv) {
  const o = { repo: process.cwd(), since: null, maxPrompts: 150, entry: false, checkLog: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = argv[++i];
    else if (a === '--since') o.since = Date.parse(argv[++i]);
    else if (a === '--max-prompts') o.maxPrompts = Number(argv[++i]);
    else if (a === '--entry') o.entry = true;
    else if (a === '--check-log') o.checkLog = true;
    else throw new Error('unknown argument: ' + a);
  }
  if (!o.repo) throw new Error('--repo takes a path');
  if (o.since !== null && Number.isNaN(o.since)) throw new Error('--since takes a date, YYYY-MM-DD');
  if (!(o.maxPrompts >= 0)) throw new Error('--max-prompts takes a number');
  return o;
}

function main() {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (err) {
    process.stderr.write(err.message + '\n');
    process.exit(2);
  }
  const e = collect(args.repo, {
    now: Date.now(), since: args.since, maxPrompts: args.maxPrompts,
    projectsRoot: projectsDir(), retroRoot: retroDir(), pluginRoot: PLUGIN_ROOT,
  });
  if (args.checkLog) { process.stdout.write(checkLog(e.last)); return; }
  if (args.entry) {
    const big = 150000;
    const score = scoreRepo(args.repo, { now: e.now, days: e.days, big, projectsRoot: projectsDir() });
    process.stdout.write(entrySkeleton(e, rows(score, big).map((x) => x[0] + ' ' + x[2]).join(' · ')));
    return;
  }
  process.stdout.write(render(e));
}

if (require.main === module) main();

module.exports = { retroDir, logFile, lastEntry, cleanPrompt, isGoAhead, digestSession, feedbackMemories, installedPieces, collect, render, parseArgs, entrySkeleton, checkLog };
