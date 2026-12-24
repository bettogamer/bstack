#!/usr/bin/env node
'use strict';
// bstack · scoreboard.
// A handful of figures about how the work went, read from git history and from
// Claude Code transcripts, and how the default standards were used, read from the specs and the
// reviews of the project. Read-only: it never writes to a repository or a transcript.
// Each figure is shown for a window and for the window just before it, so the
// direction is visible. Run it before and after changing the process.
//
//   node scripts/scoreboard.js [--repo <path>]... [--days 30] [--until YYYY-MM-DD]
//                              [--big 150000] [--json]

const { spawnSync } = require('node:child_process');
const { bin } = require('./lib/bin.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FORBIDDEN } = require('../hooks/rules/no-ai-attribution.js');
const config = require('./lib/config.js');
const standards = require('./lib/standards.js');

const DAY = 24 * 60 * 60 * 1000;
const FIX_AFTER_TAG_MS = 48 * 60 * 60 * 1000;
const BIG_RESULT_CHARS = 20000;

// ---------------------------------------------------------------- git

const isFix = (subject) => /^fix(?:\([^)]*\))?!?:/i.test(subject);
const hasAiTrailer = (text) => FORBIDDEN.some((f) => f.re.test(text));

// commits: [{ date: ms, subject, body }], tags: [{ name, date: ms }]
function summarizeGit(commits, tags, from, to) {
  const inWindow = commits.filter((c) => c.date >= from && c.date < to);
  const days = new Set(inWindow.map((c) => new Date(c.date).toISOString().slice(0, 10)));
  const fixes = inWindow.filter((c) => isFix(c.subject)).length;
  const windowTags = tags.filter((t) => t.date >= from && t.date < to);
  const tagsFixedSoon = windowTags.filter((t) => commits.some(
    (c) => isFix(c.subject) && c.date > t.date && c.date <= t.date + FIX_AFTER_TAG_MS,
  )).length;
  return {
    commits: inWindow.length,
    activeDays: days.size,
    fixes,
    aiTrailers: inWindow.filter((c) => hasAiTrailer(c.subject + '\n' + c.body)).length,
    tags: windowTags.length,
    tagsFixedSoon,
  };
}

function git(repo, args) {
  const r = spawnSync(bin('git'), ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

function readGit(repo, sinceMs) {
  const log = git(repo, ['log', '--since=' + new Date(sinceMs).toISOString(),
    '--format=%aI%x1f%s%x1f%b%x1e']);
  if (log === null) return null;
  const commits = log.split('\x1e').map((s) => s.replace(/^\s+/, '')).filter(Boolean).map((s) => {
    const [date, subject, body] = s.split('\x1f');
    return { date: Date.parse(date), subject: subject || '', body: body || '' };
  });
  const refs = git(repo, ['for-each-ref', 'refs/tags', '--format=%(refname:short)%1f%(creatordate:iso-strict)']) || '';
  const tags = refs.split('\n').filter(Boolean).map((l) => {
    const [name, date] = l.split('\x1f');
    return { name, date: Date.parse(date) };
  }).filter((t) => !Number.isNaN(t.date));
  return { commits, tags };
}

// ---------------------------------------------------------------- transcripts

// Claude Code names a project's transcript folder after its path, with every
// character that is not a letter or a digit turned into a dash.
const slugFor = (repoPath) => path.resolve(repoPath).replace(/[^a-zA-Z0-9]/g, '-');

const HOOK_BLOCK = /\b(bstack(?:-[a-z0-9]+)?) \[([a-z0-9-]+)\]/;

// The verdict of a test in the game has two forms, and both are counted so that the series does
// not break where one gives way to the other. Each returns 'pass', 'fail', 'incomplete' or null.
// A test the owner could not finish is not a failed one: it is counted apart.
// The form of before: a line the `pull` skill of bstack-wow made the agent write in its answer.
const VERDICT = /^[ \t>*_`]*Pull verdict:[ \t*_`]*(pass|fail|incomplete)\b/im;
function verdictOf(text) {
  const m = VERDICT.exec(text);
  return m ? m[1].toLowerCase() : null;
}
// The form of now: the line `proof.js record` prints for a change the owner proved in the game.
// The agent does not write it; it is in the result of the command.
const RECORDED = /^Verdict: (PASS|FAIL) - \d+ of \d+ criteria met, proven by the owner in the game\b/m;
const HALFWAY = /^Verdict: WAITING - the script was walked halfway\b/m;
function recordedVerdictOf(text) {
  const m = RECORDED.exec(text);
  if (m) return m[1].toLowerCase();
  return HALFWAY.test(text) ? 'incomplete' : null;
}
// A rule that changed its name keeps its count: `deploy-before-test` of bstack-wow is
// `deploy-before-proof` now.
const RULE_NOW = { 'deploy-before-test': 'deploy-before-proof' };
const ruleName = (name) => RULE_NOW[name] || name;

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => (b && b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('\n');
}

// What a tool call was aimed at, short enough to group by: the file for a file tool, the program
// for a shell command, the agent type or skill name for those.
function targetOf(name, input) {
  const i = input || {};
  const str = (v) => (typeof v === 'string' ? v : '');
  if (str(i.file_path)) return str(i.file_path).split(/[\\/]+/).filter(Boolean).slice(-2).join('/');
  if (str(i.command)) return str(i.command).trim().split(/\s+/).slice(0, 2).join(' ').slice(0, 40);
  return str(i.subagent_type) || str(i.skill) || '';
}

const countImages = (content) => (Array.isArray(content) ? content.filter((b) => b && b.type === 'image').length : 0);

// records: the parsed lines of one session file.
function summarizeSession(records) {
  const s = { start: null, prompts: 0, firstContext: 0, peakContext: 0, bigResults: 0, pass: 0, fail: 0, incomplete: 0, blocks: {},
    resultChars: {}, bigBy: {}, promptImages: 0, resultImages: 0, skills: {} };
  const calls = new Map(); // tool_use id -> { name, target }
  const add = (bag, k, n) => { bag[k] = (bag[k] || 0) + n; };
  const block = (text) => {
    const m = HOOK_BLOCK.exec(text);
    if (m) s.blocks[ruleName(m[2])] = (s.blocks[ruleName(m[2])] || 0) + 1;
  };
  for (const r of records) {
    if (!r || r.isSidechain) continue;
    if (r.type === 'user' && r.message) {
      const t = Date.parse(r.timestamp);
      if (s.start === null && !Number.isNaN(t)) s.start = t;
      const content = r.message.content;
      if (r.origin && r.origin.kind === 'human' && !r.isMeta) {
        s.prompts++;
        s.promptImages += countImages(content);
        // A skill the owner opened by typing its name.
        const slash = /^\s*(?:<command-name>)?\/([\w:-]+)/.exec(textOf(content));
        if (slash) add(s.skills, slash[1].split(':').pop(), 1);
      }
      if (Array.isArray(content)) {
        for (const b of content) {
          if (!b || b.type !== 'tool_result') continue;
          const text = textOf(b.content);
          const call = calls.get(b.tool_use_id) || { name: 'unknown', target: '' };
          add(s.resultChars, call.name, text.length);
          s.resultImages += countImages(b.content);
          if (text.length > BIG_RESULT_CHARS) {
            s.bigResults++;
            add(s.bigBy, call.target ? call.name + ' ' + call.target : call.name, 1);
          }
          if (b.is_error && /hook error/.test(text)) block(text);
          const recorded = call.name === 'Bash' || call.name === 'PowerShell' ? recordedVerdictOf(text) : null;
          if (recorded) s[recorded]++;
        }
      }
    } else if (r.type === 'assistant' && r.message) {
      if (Array.isArray(r.message.content)) {
        for (const b of r.message.content) {
          if (b && b.type === 'tool_use' && b.id) calls.set(b.id, { name: String(b.name), target: targetOf(b.name, b.input) });
          if (b && b.type === 'tool_use' && b.name === 'Skill' && b.input && b.input.skill) add(s.skills, String(b.input.skill).split(':').pop(), 1);
        }
      }
      const v = verdictOf(textOf(r.message.content));
      if (v) s[v]++;
      const u = r.message.usage || {};
      const ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
      // The first call carries what a session loads before any work: system prompt, tools, skills,
      // connectors, memory and the project's instructions.
      if (!s.firstContext) s.firstContext = ctx;
      if (ctx > s.peakContext) s.peakContext = ctx;
    } else if (r.type === 'system' && r.subtype === 'stop_hook_summary' && Array.isArray(r.hookErrors)) {
      for (const e of r.hookErrors) block(String(e));
    }
  }
  return s;
}

const median = (xs) => {
  if (xs.length === 0) return 0;
  const a = [...xs].sort((x, y) => x - y);
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : Math.round((a[mid - 1] + a[mid]) / 2);
};

function summarizeSessions(sessions, from, to, big) {
  const w = sessions.filter((s) => s.start !== null && s.start >= from && s.start < to && s.prompts > 0);
  const blocks = {};
  for (const s of w) for (const k of Object.keys(s.blocks)) blocks[k] = (blocks[k] || 0) + s.blocks[k];
  const sum = (f) => w.reduce((n, s) => n + f(s), 0);
  const merged = (key) => {
    const bag = {};
    for (const s of w) for (const k of Object.keys(s[key] || {})) bag[k] = (bag[k] || 0) + s[key][k];
    return bag;
  };
  return {
    resultChars: merged('resultChars'),
    bigBy: merged('bigBy'),
    skills: merged('skills'),
    promptImages: sum((s) => s.promptImages || 0),
    resultImages: sum((s) => s.resultImages || 0),
    sessions: w.length,
    prompts: sum((s) => s.prompts),
    medianFirstContext: median(w.map((s) => s.firstContext || 0).filter((n) => n > 0)),
    medianPeakContext: median(w.map((s) => s.peakContext)),
    bigSessions: w.filter((s) => s.peakContext >= big).length,
    bigResults: sum((s) => s.bigResults),
    pass: sum((s) => s.pass || 0),
    fail: sum((s) => s.fail || 0),
    incomplete: sum((s) => s.incomplete || 0),
    blocks,
  };
}

function transcriptDir(repo, projectsRoot) {
  const want = slugFor(repo).toLowerCase();
  let names;
  try { names = fs.readdirSync(projectsRoot); } catch (_) { return null; }
  const hit = names.find((n) => n.toLowerCase() === want);
  return hit ? path.join(projectsRoot, hit) : null;
}

// The conversation records of every session file in a transcript folder, one array per file.
function readTranscripts(dir) {
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    const records = [];
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      // Only these three kinds matter; skipping the rest avoids parsing most of the file.
      if (!/^\{"(?:parentUuid|type":"(?:user|assistant|system)")/.test(line)) continue;
      try { records.push(JSON.parse(line)); } catch (_) { /* a torn line: skip */ }
    }
    out.push(records);
  }
  return out;
}

const readSessions = (dir) => readTranscripts(dir).map(summarizeSession);

// ---------------------------------------------------------------- report

function scoreRepo(repo, opts) {
  const { now, days, big, projectsRoot } = opts;
  const to = now;
  const from = to - days * DAY;
  const before = from - days * DAY;
  const out = { repo: path.basename(path.resolve(repo)), git: null, sessions: null, oldestSession: null, standards: null };
  // Not of a window: the records hold every change, and ten of them is what a verdict takes.
  try {
    const named = config.project(repo).values.product;
    out.standards = standards.usage(repo, typeof named === 'string' && named.trim() ? config.expand(named, repo) : repo);
  } catch (_) { out.standards = null; }
  const g = readGit(repo, before);
  if (g) {
    out.git = { now: summarizeGit(g.commits, g.tags, from, to), before: summarizeGit(g.commits, g.tags, before, from) };
  }
  const dir = transcriptDir(repo, projectsRoot);
  if (dir) {
    const sessions = readSessions(dir);
    const starts = sessions.map((s) => s.start).filter((t) => t !== null);
    if (starts.length) out.oldestSession = new Date(Math.min(...starts)).toISOString().slice(0, 10);
    out.sessions = { now: summarizeSessions(sessions, from, to, big), before: summarizeSessions(sessions, before, from, big) };
  }
  return out;
}

const pct = (a, b) => (b ? Math.round((100 * a) / b) + ' %' : '-');
const kTok = (n) => (n ? Math.round(n / 1000) + 'k' : '-');
const blocksLine = (b) => Object.keys(b).sort().map((k) => k + ' ' + b[k]).join(', ') || '0';

// Every figure the table can print, by the start of its label. A retro names the figure a change
// should move with one of these, so the next retro can read it off the table.
const FIGURES = [/^commits \(active days\)/i, /^fix commits/i, /^tags with a fix/i, /^commits with ai attribution/i,
  /^sessions \(owner prompts\)/i, /^context at first call/i, /^peak context/i, /^sessions over \d+k tokens/i, /^tool results over 20k/i,
  /^in-game tests failed/i, /^hook blocks/i];

// Where Claude Code keeps the transcripts. BSTACK_PROJECTS_DIR points the scripts at a copy.
const projectsDir = (env = process.env) => env.BSTACK_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects');

function rows(score, big) {
  const g = score.git;
  const s = score.sessions;
  const r = [];
  if (g) {
    r.push(['Commits (active days)', (x) => x.commits + ' (' + x.activeDays + ')', g]);
    r.push(['Fix commits, share of all', (x) => pct(x.fixes, x.commits), g]);
    r.push(['Tags with a fix within 48 h', (x) => x.tagsFixedSoon + ' of ' + x.tags, g]);
    r.push(['Commits with AI attribution', (x) => String(x.aiTrailers), g]);
  }
  if (s) {
    r.push(['Sessions (owner prompts)', (x) => x.sessions + ' (' + x.prompts + ')', s]);
    r.push(['Context at first call, median session', (x) => kTok(x.medianFirstContext), s]);
    r.push(['Peak context, median session', (x) => kTok(x.medianPeakContext), s]);
    r.push(['Sessions over ' + kTok(big) + ' tokens', (x) => x.bigSessions + ' of ' + x.sessions, s]);
    r.push(['Tool results over 20k chars, per session', (x) => (x.sessions ? (x.bigResults / x.sessions).toFixed(1) : '-'), s]);
    r.push(['In-game tests failed, share of answered', (x) => (x.pass + x.fail ? pct(x.fail, x.pass + x.fail) + ' (' + x.fail + ' of ' + (x.pass + x.fail) + ')' : '-') + (x.incomplete ? ', ' + x.incomplete + ' incomplete' : ''), s]);
    r.push(['Hook blocks', (x) => blocksLine(x.blocks), s]);
  }
  return r.map(([label, f, src]) => [label, f(src.before), f(src.now)]);
}

// The text this checkout of bstack carries: its skills and agents, and their descriptions, which
// every session loads whether it uses them or not. Counted in characters.
function carried(root) {
  const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return []; } };
  const roots = [root, ...list(path.join(root, 'plugins')).filter((d) => d.isDirectory()).map((d) => path.join(root, 'plugins', d.name))];
  const c = { skills: 0, agents: 0, descriptions: 0, names: [] };
  const describe = (text) => { c.descriptions += ((text.match(/^description: (.*)$/m) || [])[1] || '').length; };
  for (const r of roots) {
    for (const d of list(path.join(r, 'skills'))) {
      let text;
      try { text = fs.readFileSync(path.join(r, 'skills', d.name, 'SKILL.md'), 'utf8'); } catch (_) { continue; }
      c.skills += text.length; c.names.push(d.name); describe(text);
    }
    for (const d of list(path.join(r, 'agents'))) {
      if (!d.name.endsWith('.md')) continue;
      const text = fs.readFileSync(path.join(r, 'agents', d.name), 'utf8');
      c.agents += text.length; describe(text);
    }
  }
  c.names.sort();
  return c;
}

// The skills opened in the current window, most opened first, and the ones of this checkout
// that nobody opened.
function skillLines(opened, names) {
  const used = Object.keys(opened).sort((a, b) => opened[b] - opened[a] || (a < b ? -1 : 1));
  const never = names.filter((n) => !opened[n]);
  return ['  Skills opened in the last window: ' + (used.map((k) => k + ' ' + opened[k]).join(', ') || 'none')]
    .concat(never.length ? ['    never opened: ' + never.join(', ')] : []);
}

// What filled the context in the current window: which tools returned the most text, which
// calls returned the oversized results, and how many images came in.
const TOP = 5;
const top = (bag) => Object.keys(bag).sort((a, b) => bag[b] - bag[a] || (a < b ? -1 : 1)).slice(0, TOP);
const chars = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n / 1000) + 'k');
function contextLines(x) {
  const total = Object.values(x.resultChars).reduce((a, b) => a + b, 0);
  if (!total && !x.promptImages && !x.resultImages) return [];
  const lines = ['  What filled the context in the last window'];
  if (total) {
    lines.push('    Tool result text, ' + chars(total) + ' chars: ' +
      top(x.resultChars).map((k) => k + ' ' + pct(x.resultChars[k], total)).join(', '));
  }
  const big = top(x.bigBy);
  if (big.length) lines.push('    Results over 20k chars: ' + big.map((k) => k + ' x' + x.bigBy[k]).join(', '));
  lines.push('    Images: ' + x.promptImages + ' in owner prompts, ' + x.resultImages + ' in tool results');
  return lines;
}

function render(scores, opts) {
  const to = new Date(opts.now).toISOString().slice(0, 10);
  const from = new Date(opts.now - opts.days * DAY).toISOString().slice(0, 10);
  const before = new Date(opts.now - 2 * opts.days * DAY).toISOString().slice(0, 10);
  const lines = ['bstack scoreboard · ' + opts.days + ' days up to ' + to, ''];
  for (const score of scores) {
    lines.push(score.repo);
    if (!score.git) lines.push('  (not a git repository)');
    if (!score.sessions) lines.push('  (no transcripts found)');
    const table = [['', before + ' → ' + from, from + ' → ' + to], ...rows(score, opts.big)];
    const w0 = Math.max(...table.map((t) => t[0].length));
    const w1 = Math.max(...table.map((t) => t[1].length));
    for (const t of table) lines.push('  ' + t[0].padEnd(w0) + '  ' + t[1].padEnd(w1) + '  ' + t[2]);
    if (score.sessions) lines.push(...contextLines(score.sessions.now));
    if (score.sessions && opts.carries) lines.push(...skillLines(score.sessions.now.skills || {}, opts.carries.names));
    if (score.standards) lines.push(...standards.usageLines(score.standards));
    if (score.oldestSession) lines.push('  oldest transcript on disk: ' + score.oldestSession);
    lines.push('');
  }
  if (opts.carries) {
    const c = opts.carries;
    lines.push('bstack carries ' + chars(c.skills) + ' chars in ' + c.names.length + ' skills and ' + chars(c.agents) + ' in its agents; every session loads their descriptions, ' + chars(c.descriptions) + ' chars.', '');
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const o = { repos: [], days: 30, until: null, big: 150000, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repos.push(argv[++i]);
    else if (a === '--days') o.days = Number(argv[++i]);
    else if (a === '--until') o.until = argv[++i];
    else if (a === '--big') o.big = Number(argv[++i]);
    else if (a === '--json') o.json = true;
    else throw new Error('unknown argument: ' + a);
  }
  if (!(o.days > 0) || !(o.big > 0)) throw new Error('--days and --big take a positive number');
  if (o.until !== null && Number.isNaN(Date.parse(o.until))) throw new Error('--until takes a date, YYYY-MM-DD');
  if (o.repos.length === 0) o.repos.push(process.cwd());
  return o;
}

function main() {
  require('./lib/help.js').answer(__filename, process.argv.slice(2));
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) {
    process.stderr.write(e.message + '\n');
    process.exit(2);
  }
  const opts = {
    now: args.until ? Date.parse(args.until) : Date.now(),
    days: args.days,
    big: args.big,
    projectsRoot: projectsDir(),
    carries: carried(path.join(__dirname, '..')),
  };
  const scores = args.repos.map((r) => scoreRepo(r, opts));
  process.stdout.write(args.json ? JSON.stringify({ until: new Date(opts.now).toISOString(), days: opts.days, big: opts.big, carries: opts.carries, scores }, null, 2) + '\n' : render(scores, opts));
}

if (require.main === module) main();

module.exports = { render, DAY, HOOK_BLOCK, textOf, transcriptDir, readTranscripts, isFix, hasAiTrailer, summarizeGit, slugFor, verdictOf, recordedVerdictOf, ruleName, summarizeSession, summarizeSessions, carried, skillLines, median, parseArgs, rows, targetOf, contextLines, scoreRepo, FIGURES, projectsDir };
