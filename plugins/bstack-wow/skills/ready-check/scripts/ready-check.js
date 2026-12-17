#!/usr/bin/env node
'use strict';
// bstack-wow · offline verification chain for a WoW addon repository.
// Runs luac -p, luacheck, taintlint and the test suite, and prints ONE short verdict: a line per
// stage plus only the lines that fail. The verbose output of the tools never reaches the caller.
//
//   node ready-check.js [--only luac,luacheck,taintlint,tests] [--max-lines 25] [file.lua ...]
//
// With file arguments, luac and luacheck run on those files only. Exit code: 0 when every stage
// is PASS or SKIP, 1 otherwise. A tool that is not installed is BLOCKED, never a silent pass.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const STAGES = ['luac', 'luacheck', 'taintlint', 'tests'];
// Never ours to verify: vendored libraries, third-party reference code, build output.
const FOREIGN = new Set(['libs', 'lib', 'related-addons', 'related-addon', 'dist', 'build', 'node_modules', '.git']);
// Ours, but not part of the addon that ships.
const NOT_ADDON = new Set(['tests', 'test', 'spec', 'scripts', 'tools', 'docs']);
const WIN = process.platform === 'win32';

const segments = (file) => file.split(/[\\/]/).map((s) => s.toLowerCase());
const isForeign = (file) => segments(file).some((s) => FOREIGN.has(s));
const isAddonSource = (file) => !isForeign(file) && !segments(file).some((s) => NOT_ADDON.has(s));

// Splits the repository's files into what each stage looks at.
function classify(files) {
  const lua = files.filter((f) => /\.lua$/i.test(f) && !isForeign(f));
  const tocs = files.filter((f) => /\.toc$/i.test(f) && isAddonSource(f));
  return {
    lua,
    addonLua: lua.filter(isAddonSource),
    addonDirs: [...new Set(tocs.map((f) => path.dirname(f).replace(/\\/g, '/')))].sort(),
  };
}

// Groups arguments so that no command line goes over `limit` characters (cmd.exe caps at 8191).
function chunk(args, limit = 6000) {
  const out = [[]];
  let size = 0;
  for (const a of args) {
    if (size + a.length + 3 > limit && out[out.length - 1].length) { out.push([]); size = 0; }
    out[out.length - 1].push(a);
    size += a.length + 3;
  }
  return out.filter((c) => c.length);
}

function formatReport(results, maxLines = 25) {
  const lines = [];
  for (const r of results) lines.push(r.stage.padEnd(10) + ': ' + r.status + (r.note ? ' (' + r.note + ')' : ''));
  for (const r of results) {
    if (!r.lines || !r.lines.length) continue;
    lines.push('', '--- ' + r.stage);
    lines.push(...r.lines.slice(0, maxLines));
    if (r.lines.length > maxLines) lines.push('... ' + (r.lines.length - maxLines) + ' more lines');
  }
  return lines.join('\n');
}

// The last line of the report says what the result allows, so the reader does not have to remember it.
function verdictLine(results, partial) {
  const of = (status) => results.filter((r) => r.status === status);
  if (of('FAIL').length) return 'Verdict: FAIL - fix the lines above and run again. Do not commit.';
  const blocked = of('BLOCKED');
  if (blocked.length) {
    return 'Verdict: BLOCKED - ' + blocked.map((r) => r.stage + ' did not run (' + r.note + ')').join('; ')
      + '. Tell the owner which tool is missing; this is not a pass.';
  }
  const skipped = of('SKIP').map((r) => r.stage);
  return 'Verdict: offline chain green' + (skipped.length ? ' (skipped: ' + skipped.join(', ') + ')' : '')
    + (partial ? ', for the part that ran. Run it whole, with no arguments, before a commit.' : '. This is not an in-game check.');
}

const exitCode = (results) => (results.every((r) => r.status === 'PASS' || r.status === 'SKIP') ? 0 : 1);

// ---- running tools -------------------------------------------------------------------------

const quote = (a) => (/[\s&()^|<>"]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a);

// Runs a tool. On Windows it goes through the shell so that .bat and .cmd shims resolve.
function run(cmd, args, cwd) {
  const r = WIN
    ? spawnSync([cmd, ...args].map(quote).join(' '), { cwd, shell: true, encoding: 'utf8', windowsHide: true })
    : spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  const text = ((r.stdout || '') + '\n' + (r.stderr || '')).replace(/\x1b\[[0-9;]*m/g, '');
  const missing = !!r.error || r.status === 127 || (WIN && r.status === 1 && /is not recognized as an internal or external command/i.test(text));
  return { status: r.status, missing, lines: text.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean) };
}

function listFiles(root) {
  const git = spawnSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (git.status === 0) return git.stdout.split(/\r?\n/).filter(Boolean).filter((f) => fs.existsSync(path.join(root, f)));
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? dir + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!FOREIGN.has(e.name.toLowerCase())) walk(rel); } else out.push(rel);
    }
  };
  walk('');
  return out;
}

function stageLuac(root, files) {
  if (!files.length) return { stage: 'luac -p', status: 'SKIP', note: 'no .lua files' };
  const bad = [];
  for (const f of files) {
    const r = run('luac', ['-p', f], root);
    if (r.missing) return { stage: 'luac -p', status: 'BLOCKED', note: 'luac is not installed or not on the PATH' };
    if (r.status !== 0) bad.push(...r.lines);
  }
  return bad.length
    ? { stage: 'luac -p', status: 'FAIL', note: bad.length + ' of ' + files.length + ' files', lines: bad }
    : { stage: 'luac -p', status: 'PASS', note: files.length + ' files' };
}

function stageLuacheck(root, files) {
  if (!files.length) return { stage: 'luacheck', status: 'SKIP', note: 'no addon .lua files' };
  const base = ['--formatter', 'plain', '--no-color'];
  if (fs.existsSync(path.join(root, '.luacheckrc'))) base.push('--config', '.luacheckrc');
  const found = [];
  let fatal = false;
  for (const group of chunk(files)) {
    // Files are passed explicitly: without lfs, luacheck cannot scan a folder.
    const r = run('luacheck', [...group, ...base], root);
    if (r.missing) return { stage: 'luacheck', status: 'BLOCKED', note: 'luacheck is not installed or not on the PATH' };
    if (r.status === 0) continue;
    const hits = r.lines.filter((l) => /:\d+:\d+:/.test(l));
    if (hits.length) found.push(...hits); else { fatal = true; found.push(...r.lines); }
  }
  if (!found.length) return { stage: 'luacheck', status: 'PASS', note: files.length + ' files' };
  return { stage: 'luacheck', status: 'FAIL', note: fatal ? 'luacheck did not run cleanly' : String(found.length), lines: found };
}

// Where taintlint lives differs per machine: an explicit path, a local install, npx, or a checkout
// next to this repository.
function findTaintlint(root) {
  const candidates = [process.env.BSTACK_TAINTLINT, path.join(root, 'node_modules', 'taintlint', 'dist', 'cli.js'),
    path.join(root, '..', 'taintlint', 'dist', 'cli.js')].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return { cmd: 'node', pre: [c] };
  const probe = run('npx', ['--no-install', 'taintlint', '--help'], root);
  if (!probe.missing && probe.status === 0) return { cmd: 'npx', pre: ['--no-install', 'taintlint'] };
  return null;
}

function stageTaintlint(root, addonDirs) {
  if (!addonDirs.length) return { stage: 'taintlint', status: 'SKIP', note: 'no .toc found' };
  const tool = findTaintlint(root);
  if (!tool) return { stage: 'taintlint', status: 'BLOCKED', note: 'taintlint not found; set BSTACK_TAINTLINT to its dist/cli.js or install it' };
  const out = [];
  for (const dir of addonDirs) {
    const r = run(tool.cmd, [...tool.pre, dir === '.' ? '.' : dir, '--min-severity', 'warning'], root);
    if (r.missing) return { stage: 'taintlint', status: 'BLOCKED', note: 'node is not installed or not on the PATH' };
    if (r.status !== 0) out.push(...r.lines);
  }
  return out.length ? { stage: 'taintlint', status: 'FAIL', note: addonDirs.join(', '), lines: out }
    : { stage: 'taintlint', status: 'PASS', note: addonDirs.join(', ') };
}

function stageTests(root) {
  let r, how;
  if (fs.existsSync(path.join(root, 'tests', 'run.lua'))) { how = 'lua tests/run.lua'; r = run('lua', ['tests/run.lua'], root); }
  else if (fs.existsSync(path.join(root, '.busted'))) { how = 'busted'; r = run('busted', [], root); }
  else return { stage: 'tests', status: 'SKIP', note: 'no tests/run.lua and no .busted' };
  if (r.missing) return { stage: 'tests', status: 'BLOCKED', note: how.split(' ')[0] + ' is not installed or not on the PATH' };
  const summary = r.lines[r.lines.length - 1] || '';
  if (r.status === 0) return { stage: 'tests', status: 'PASS', note: summary.slice(0, 80) || how };
  // A failing run: keep what names a failure, or the tail when nothing does.
  const fails = r.lines.filter((l) => /fail|error|not ok|assert|expected|traceback|\.lua:\d+/i.test(l));
  return { stage: 'tests', status: 'FAIL', note: how, lines: fails.length ? fails : r.lines.slice(-25) };
}

function parseArgs(argv) {
  const opts = { only: STAGES, maxLines: 25, files: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--only') opts.only = String(argv[++i] || '').split(',').map((s) => s.trim()).filter((s) => STAGES.includes(s));
    else if (argv[i] === '--max-lines') opts.maxLines = Math.max(1, parseInt(argv[++i], 10) || 25);
    else opts.files.push(argv[i].replace(/\\/g, '/'));
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  const root = top.status === 0 ? top.stdout.trim() : process.cwd();
  const all = classify(listFiles(root));
  const picked = opts.files.length ? classify(opts.files.map((f) => path.relative(root, path.resolve(f)).replace(/\\/g, '/'))) : all;

  const results = [];
  if (opts.only.includes('luac')) results.push(stageLuac(root, picked.lua));
  if (opts.only.includes('luacheck')) results.push(stageLuacheck(root, picked.addonLua));
  if (opts.only.includes('taintlint')) results.push(stageTaintlint(root, all.addonDirs));
  if (opts.only.includes('tests')) results.push(stageTests(root));
  console.log(formatReport(results, opts.maxLines));
  console.log('\n' + verdictLine(results, opts.files.length > 0 || opts.only.length < STAGES.length));
  process.exit(exitCode(results));
}

if (require.main === module) main();

module.exports = { classify, chunk, formatReport, exitCode, parseArgs, verdictLine };
