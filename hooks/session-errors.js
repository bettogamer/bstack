#!/usr/bin/env node
'use strict';
// bstack · SessionStart hook.
// When the session opens in an addon that ProvingGrounds watches, it reads what the bench saved and
// puts in front of the agent the errors and blocked actions of that addon that happened since the
// last notice, so the owner no longer has to report "it failed". The project says which reader
// and which addon in its file: the `proof.reader` of `.claude/bstack.json`, the command that
// carries `-File <path>/read-pg.ps1 ... -Addon <Name>`, and the clients under `proof.clients`.
// Each error is told once: the mark moves to the save it was read from, per client. Says nothing
// when there is nothing new, and in a project that names no reader. Fails silent: an error of our
// own never stops a session.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const config = require('../scripts/lib/config.js');

const FLAVORS = ['retail', 'forever'];
const MAX = 5;                          // lines per client
const FIRST_LOOK = 7 * 24 * 3600;      // with no mark yet, look back a week
const HEAD = (addon) => `bstack: ProvingGrounds saved new errors of ${addon} since the last notice. `
  + 'This is read from the saved file, not remembered. Name them to the owner in one line in your first '
  + 'message; the save only changes on a /reload, so "nothing new" is as of the time shown.';

function repoRoot(cwd) {
  let dir = path.resolve(cwd);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

// The reader, the addon and the clients, from what the project wrote down: the command under
// `proof.reader` names read-pg.ps1 and the addon. null when the project names no such reader.
function findReader(root) {
  const p = config.proof(root);
  if (!p.reader) return null;
  const file = p.reader.match(/-File\s+("[^"]*read-pg\.ps1"|'[^']*read-pg\.ps1'|\S*read-pg\.ps1)/);
  const addon = p.reader.match(/-Addon\s+([A-Za-z0-9_]+)/);
  if (!file || !addon) return null;
  return { script: path.resolve(root, file[1].replace(/^["']|["']$/g, '')), addon: addon[1], clients: p.clients.length ? p.clients : FLAVORS };
}

// Output of `read-pg.ps1 -Errors` for one client → { savedAt, head, lines } or null (no save).
function parse(output) {
  const lines = String(output || '').split(/\r?\n/).filter((l) => l.trim() && !/^== /.test(l));
  const i = lines.findIndex((l) => /\(savedAt \d+\)/.test(l));
  if (i < 0) return null;
  const savedAt = Number(lines[i].match(/\(savedAt (\d+)\)/)[1]);
  return { savedAt, head: lines[i].replace(/ \(savedAt \d+\)/, ''), lines: lines.slice(i + 1) };
}

function runReader(script, flavor, addon, since) {
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-Flavor', flavor, '-Errors', '-Addon', addon, '-Since', String(since), '-N', String(MAX)],
  { encoding: 'utf8', timeout: 15000, windowsHide: true });
  return r.status === 0 ? r.stdout : null;
}

function stateFile(root, stateDir) {
  const key = crypto.createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 12);
  return path.join(stateDir, key + '.json');
}
function readMarks(root, stateDir) {
  try { return JSON.parse(fs.readFileSync(stateFile(root, stateDir), 'utf8')).marks || {}; } catch (_) { return {}; }
}
function writeMarks(root, stateDir, marks) {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(stateFile(root, stateDir), JSON.stringify({ root, marks }));
}

// What to add to the context of a session opened in `cwd`, or null. Moves the marks it read past.
function notice(cwd, { stateDir, run = runReader, now = Math.floor(Date.now() / 1000) } = {}) {
  const root = repoRoot(cwd);
  if (!root) return null;
  const reader = findReader(root);
  if (!reader || !fs.existsSync(reader.script)) return null;
  const marks = readMarks(root, stateDir);
  const parts = [];
  let fresh = false;
  for (const flavor of reader.clients) {
    const since = marks[flavor] || now - FIRST_LOOK;
    const r = parse(run(reader.script, flavor, reader.addon, since));
    if (!r) continue;
    if (r.lines.length > 0) fresh = true;
    parts.push(`${flavor}: ${r.head}`);
    for (const l of r.lines.slice(0, MAX + 1)) parts.push('  ' + l);
    if (r.savedAt > (marks[flavor] || 0)) marks[flavor] = r.savedAt;
  }
  writeMarks(root, stateDir, marks);
  if (!fresh) return null;
  const detail = `Detail: powershell -NoProfile -ExecutionPolicy Bypass -File ${path.relative(root, reader.script)} -Flavor both`;
  return [HEAD(reader.addon)].concat(parts, detail).join('\n');
}

if (require.main === module) {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { raw += c; });
  process.stdin.on('end', () => {
    try {
      let input = {};
      try { input = JSON.parse(raw || '{}'); } catch (_) { input = {}; }
      const stateDir = path.join(process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'bstack'), 'session-errors');
      const text = notice(input.cwd || process.cwd(), { stateDir });
      if (text) process.stdout.write(text + '\n');
    } catch (_) { /* fail silent */ }
    process.exit(0);
  });
}

module.exports = { notice, findReader, parse, MAX };
