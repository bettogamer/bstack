#!/usr/bin/env node
'use strict';
// bstack · scoreboard.
// A handful of figures about how the work went, read from git history and from
// Claude Code transcripts. Read-only: it never writes to a repository or a transcript.
// Each figure is shown for a window and for the window just before it, so the
// direction is visible. Run it before and after changing the process.
//
//   node scripts/scoreboard.js [--repo <path>]... [--days 30] [--until YYYY-MM-DD]
//                              [--big 150000] [--json]

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FORBIDDEN } = require('../hooks/rules/no-ai-attribution.js');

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
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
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

// The line the bstack-wow `pull` skill makes the agent write when the owner reports
// the result of an in-game test. Returns 'pass', 'fail' or null.
const VERDICT = /^[ \t>*_`]*Pull verdict:[ \t*_`]*(pass|fail)\b/im;
function verdictOf(text) {
  const m = VERDICT.exec(text);
  return m ? m[1].toLowerCase() : null;
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => (b && b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('\n');
}

// records: the parsed lines of one session file.
function summarizeSession(records) {
  const s = { start: null, prompts: 0, peakContext: 0, bigResults: 0, pass: 0, fail: 0, blocks: {} };
  const block = (text) => {
    const m = HOOK_BLOCK.exec(text);
    if (m) s.blocks[m[2]] = (s.blocks[m[2]] || 0) + 1;
  };
  for (const r of records) {
    if (!r || r.isSidechain) continue;
    if (r.type === 'user' && r.message) {
      const t = Date.parse(r.timestamp);
      if (s.start === null && !Number.isNaN(t)) s.start = t;
      const content = r.message.content;
      if (r.origin && r.origin.kind === 'human' && !r.isMeta) s.prompts++;
      if (Array.isArray(content)) {
        for (const b of content) {
          if (!b || b.type !== 'tool_result') continue;
          const text = textOf(b.content);
          if (text.length > BIG_RESULT_CHARS) s.bigResults++;
          if (b.is_error && /hook error/.test(text)) block(text);
        }
      }
    } else if (r.type === 'assistant' && r.message) {
      const v = verdictOf(textOf(r.message.content));
      if (v) s[v]++;
      const u = r.message.usage || {};
      const ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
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
  return {
    sessions: w.length,
    prompts: sum((s) => s.prompts),
    medianPeakContext: median(w.map((s) => s.peakContext)),
    bigSessions: w.filter((s) => s.peakContext >= big).length,
    bigResults: sum((s) => s.bigResults),
    pass: sum((s) => s.pass || 0),
    fail: sum((s) => s.fail || 0),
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
  const out = { repo: path.basename(path.resolve(repo)), git: null, sessions: null, oldestSession: null };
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
    r.push(['Peak context, median session', (x) => kTok(x.medianPeakContext), s]);
    r.push(['Sessions over ' + kTok(big) + ' tokens', (x) => x.bigSessions + ' of ' + x.sessions, s]);
    r.push(['Tool results over 20k chars, per session', (x) => (x.sessions ? (x.bigResults / x.sessions).toFixed(1) : '-'), s]);
    r.push(['In-game tests failed, share of answered', (x) => (x.pass + x.fail ? pct(x.fail, x.pass + x.fail) + ' (' + x.fail + ' of ' + (x.pass + x.fail) + ')' : '-'), s]);
    r.push(['Hook blocks', (x) => blocksLine(x.blocks), s]);
  }
  return r.map(([label, f, src]) => [label, f(src.before), f(src.now)]);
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
    if (score.oldestSession) lines.push('  oldest transcript on disk: ' + score.oldestSession);
    lines.push('');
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
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) {
    process.stderr.write(e.message + '\n');
    process.exit(2);
  }
  const opts = {
    now: args.until ? Date.parse(args.until) : Date.now(),
    days: args.days,
    big: args.big,
    projectsRoot: path.join(os.homedir(), '.claude', 'projects'),
  };
  const scores = args.repos.map((r) => scoreRepo(r, opts));
  process.stdout.write(args.json ? JSON.stringify({ until: new Date(opts.now).toISOString(), days: opts.days, big: opts.big, scores }, null, 2) + '\n' : render(scores, opts));
}

if (require.main === module) main();

module.exports = { DAY, HOOK_BLOCK, textOf, transcriptDir, readTranscripts, isFix, hasAiTrailer, summarizeGit, slugFor, verdictOf, summarizeSession, summarizeSessions, median, parseArgs, rows };
