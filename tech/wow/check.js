'use strict';
// bstack · how the check of a World of Warcraft addon runs: `luac -p`, luacheck, taintlint and
// the tests, one stage after the other. scripts/check.js calls it, prints what it reports and
// stamps the code when every stage ran green. The verbose output of the tools never reaches the
// caller: a line per stage, and only the lines that fail.
//
// The game runs Lua 5.1. The stages that compile and run Lua use `luac5.1` and `lua5.1` when the
// machine has them, and say which version they ran on: a newer Lua refuses code that is legal in
// the game (5.5 does not let a `for` variable be assigned) and accepts code the game refuses
// (more than 60 upvalues in a function).
// A tool that is not installed is BLOCKED, never a silent pass. taintlint is the one a machine
// can do without: its stage is NOT INSTALLED, the line says how to add it, and the chain goes on.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const STAGES = ['luac', 'luacheck', 'taintlint', 'tests'];
const MAX_LINES = 25;
const GAME_LUA = '5.1';
// A stage whose tool the machine may lack: the chain is green without it, and says so.
const NOT_INSTALLED = 'NOT INSTALLED';
const TAINTLINT_INSTALL = 'npm install -g taintlint';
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

// A line per stage, then the lines that fail of each, capped.
function report(results, maxLines = MAX_LINES) {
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

// What the stages add up to: { failed, blocked: ['luac -p did not run (...)'], skipped: ['tests'],
// absent: [{ stage: 'taintlint', install }] }. An absent stage did not run because the machine
// lacks a tool it can work without; `install` is the command that adds it.
function summary(results) {
  const of = (status) => results.filter((r) => r.status === status);
  return {
    failed: of('FAIL').map((r) => r.stage),
    blocked: of('BLOCKED').map((r) => r.stage + ' did not run (' + r.note + ')'),
    skipped: of('SKIP').map((r) => r.stage),
    absent: of(NOT_INSTALLED).map((r) => ({ stage: r.stage, install: r.install })),
  };
}

// ---- running tools -------------------------------------------------------------------------

const quote = (a) => (/[\s&()^|<>"]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a);

// Runs a tool: { status, missing, lines }. On Windows it goes through the shell so that .bat and
// .cmd shims resolve.
function spawn(cmd, args, cwd) {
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

// The first of `names` this machine has, and the version of Lua it is: { cmd, version } or null.
function lua(run, root, names) {
  for (const cmd of names) {
    const r = run(cmd, ['-v'], root);
    if (r.missing || r.status !== 0) continue;
    return { cmd, version: (r.lines.join(' ').match(/\bLua (\d+\.\d+)/) || [])[1] || null };
  }
  return null;
}
const withLua = (tool) => (tool.version === GAME_LUA ? 'Lua ' + GAME_LUA : 'with Lua ' + (tool.version || 'of an unknown version') + ', not the ' + GAME_LUA + ' of the game');

function stageLuac(root, files, run) {
  if (!files.length) return { stage: 'luac -p', status: 'SKIP', note: 'no .lua files' };
  const tool = lua(run, root, ['luac' + GAME_LUA, 'luac']);
  if (!tool) return { stage: 'luac -p', status: 'BLOCKED', note: 'luac is not installed or not on the PATH' };
  const bad = [];
  for (const f of files) {
    const r = run(tool.cmd, ['-p', f], root);
    if (r.missing) return { stage: 'luac -p', status: 'BLOCKED', note: 'luac is not installed or not on the PATH' };
    if (r.status !== 0) bad.push(...r.lines);
  }
  return bad.length
    ? { stage: 'luac -p', status: 'FAIL', note: bad.length + ' of ' + files.length + ' files, ' + withLua(tool) + (tool.version === GAME_LUA ? '' : ': what fails here may be legal there'), lines: bad }
    : { stage: 'luac -p', status: 'PASS', note: files.length + ' files, ' + withLua(tool) };
}

function stageLuacheck(root, files, run) {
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

// Where taintlint lives differs per machine: an explicit path, a local install, a checkout next
// to this repository, the PATH (a global install) or npx. The probe asks it to explain a rule,
// because that exits clean: `--help` exits with 2.
function findTaintlint(root, run) {
  const candidates = [process.env.BSTACK_TAINTLINT, path.join(root, 'node_modules', 'taintlint', 'dist', 'cli.js'),
    path.join(root, '..', 'taintlint', 'dist', 'cli.js')].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return { cmd: 'node', pre: [c] };
  for (const [cmd, pre] of [['taintlint', []], ['npx', ['--no-install', 'taintlint']]]) {
    const probe = run(cmd, [...pre, 'explain', 'SV001'], root);
    if (!probe.missing && probe.status === 0) return { cmd, pre };
  }
  return null;
}

function stageTaintlint(root, addonDirs, run) {
  if (!addonDirs.length) return { stage: 'taintlint', status: 'SKIP', note: 'no .toc found' };
  const tool = findTaintlint(root, run);
  if (!tool) return { stage: 'taintlint', status: NOT_INSTALLED, install: TAINTLINT_INSTALL, note: 'nothing looked for secret values or taint; `' + TAINTLINT_INSTALL + '` adds it, or BSTACK_TAINTLINT names its dist/cli.js' };
  const out = [];
  for (const dir of addonDirs) {
    const r = run(tool.cmd, [...tool.pre, dir === '.' ? '.' : dir, '--min-severity', 'warning'], root);
    if (r.missing) return { stage: 'taintlint', status: 'BLOCKED', note: 'node is not installed or not on the PATH' };
    if (r.status !== 0) out.push(...r.lines);
  }
  return out.length ? { stage: 'taintlint', status: 'FAIL', note: addonDirs.join(', '), lines: out }
    : { stage: 'taintlint', status: 'PASS', note: addonDirs.join(', ') };
}

function stageTests(root, run) {
  let r, how;
  if (fs.existsSync(path.join(root, 'tests', 'run.lua'))) {
    const tool = lua(run, root, ['lua' + GAME_LUA, 'lua']);
    if (!tool) return { stage: 'tests', status: 'BLOCKED', note: 'lua is not installed or not on the PATH' };
    how = tool.cmd + ' tests/run.lua';
    r = run(tool.cmd, ['tests/run.lua'], root);
  } else if (fs.existsSync(path.join(root, '.busted'))) { how = 'busted'; r = run('busted', [], root); }
  else return { stage: 'tests', status: 'SKIP', note: 'no tests/run.lua and no .busted' };
  if (r.missing) return { stage: 'tests', status: 'BLOCKED', note: how.split(' ')[0] + ' is not installed or not on the PATH' };
  const last = r.lines[r.lines.length - 1] || '';
  if (r.status === 0) return { stage: 'tests', status: 'PASS', note: last.slice(0, 80) || how };
  // A failing run: keep what names a failure, or the tail when nothing does.
  const fails = r.lines.filter((l) => /fail|error|not ok|assert|expected|traceback|\.lua:\d+/i.test(l));
  return { stage: 'tests', status: 'FAIL', note: how, lines: fails.length ? fails : r.lines.slice(-25) };
}

// Runs the chain on the addon in `root`: { results, partial }. `only` names the stages to run,
// and with `files` luac and luacheck look at those files alone; either one makes the run a part
// of the check. `tools` is injectable so that a test needs neither Lua nor git.
function chain(root, o = {}, tools = {}) {
  const run = tools.run || spawn;
  const only = Array.isArray(o.only) && o.only.length ? o.only.filter((s) => STAGES.includes(s)) : STAGES;
  const files = (o.files || []).map((f) => path.relative(root, path.resolve(root, f)).replace(/\\/g, '/'));
  const all = classify((tools.list || listFiles)(root));
  const picked = files.length ? classify(files) : all;
  const results = [];
  if (only.includes('luac')) results.push(stageLuac(root, picked.lua, run));
  if (only.includes('luacheck')) results.push(stageLuacheck(root, picked.addonLua, run));
  if (only.includes('taintlint')) results.push(stageTaintlint(root, all.addonDirs, run));
  if (only.includes('tests')) results.push(stageTests(root, run));
  return { results, partial: files.length > 0 || only.length < STAGES.length };
}

module.exports = { STAGES, MAX_LINES, NOT_INSTALLED, TAINTLINT_INSTALL, classify, chunk, report, summary, chain, spawn, lua };
