'use strict';
// bstack · what the window of a copy loads when its project is another repository. Claude Code
// loads the recipes, the memory and the `CLAUDE.md` of the folder a session opens in, and a copy
// of the product has none of the project's (DNexus, 2026-12-30). Tried in the panel of VS Code and
// in the terminal that day, each one comes by a way of its own:
//   the recipes    a window of two folders, the copy first and the project second
//   the memory     `autoMemoryDirectory` in the `.claude/settings.local.json` of the copy
//   `CLAUDE.md`    no setting of the copy brings it: the notice of the session says to read it
// worktree.js prepares a copy when it makes it, and setup.js the ones that were there already.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./bin.js');
const config = require('./config.js');

const SETTINGS = '.claude/settings.local.json';
const RULES = ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'];

const git = (root, args) => spawnSync(bin('git'), args, { cwd: root, encoding: 'utf8' });
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const slashes = (p) => p.replace(/\\/g, '/');

// The file that opens the window of the copy `dir`: next to the copy, outside every repository.
const fileFor = (dir) => dir + '.code-workspace';

// The folder Claude Code keeps the memory of the project `home` in, or null when it has kept
// nothing of that project on this machine: a folder made up here would be one nobody else reads.
function memoryOf(home, env = process.env) {
  const own = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  for (const f of [path.join(home, SETTINGS), path.join(home, '.claude', 'settings.json'), path.join(own, 'settings.json')]) {
    const v = config.readJson(f).value;
    if (isObject(v) && typeof v.autoMemoryDirectory === 'string' && v.autoMemoryDirectory.trim()) return config.expand(v.autoMemoryDirectory.trim(), home);
  }
  // Every copy of a repository shares the memory of its main checkout.
  const kept = path.join(own, 'projects', config.mainOf(home).replace(/[^a-zA-Z0-9]/g, '-'));
  return fs.existsSync(kept) ? path.join(kept, 'memory') : null;
}

// Points the memory of the copy `dir` at the one of `home`: null when it does, or why it does not.
// What the file says already stays as it is, and nothing git would see is left in the product.
function pointMemory(dir, home, env) {
  const memory = memoryOf(home, env);
  if (!memory) return 'Claude Code has kept nothing of ' + home + ' on this machine yet';
  const file = path.join(dir, SETTINGS);
  const now = config.readJson(file);
  if (now.error || (!now.missing && !isObject(now.value))) return file + ' cannot be read as settings';
  if (now.value && now.value.autoMemoryDirectory) return config.sameDir(config.expand(String(now.value.autoMemoryDirectory), dir), memory) ? null : file + ' names another folder, and it stays';
  if (git(dir, ['ls-files', '--error-unmatch', SETTINGS]).status === 0) return 'the product tracks ' + SETTINGS;
  if (git(dir, ['check-ignore', '-q', SETTINGS]).status !== 0) {
    const named = git(dir, ['rev-parse', '--git-path', 'info/exclude']);
    if (named.status !== 0) return 'git would see ' + SETTINGS;
    const exclude = path.resolve(dir, named.stdout.trim());
    let text = '';
    try { text = fs.readFileSync(exclude, 'utf8'); } catch (_) { /* no such file yet */ }
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.writeFileSync(exclude, text + (text && !text.endsWith('\n') ? '\n' : '') + '/' + SETTINGS + '\n');
    if (git(dir, ['check-ignore', '-q', SETTINGS]).status !== 0) return 'git would see ' + SETTINGS;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(Object.assign({}, now.value, { autoMemoryDirectory: memory }), null, 2) + '\n');
  return null;
}

// Leaves the copy `dir` ready to be opened in a window of its own: { file, memory }. `memory` is
// null when the session there has the memory of the project, or why it does not. A window file
// that is there stays: the person may have added to it.
function prepare(dir, home, env) {
  const file = fileFor(dir);
  if (!fs.existsSync(file)) {
    const folders = [dir, home].map((d) => ({ path: slashes(path.relative(path.dirname(file), d)) }));
    fs.writeFileSync(file, JSON.stringify({ folders }, null, 2) + '\n');
  }
  let memory;
  try { memory = pointMemory(dir, home, env); } catch (e) { memory = e.message; }
  return { file, memory };
}

// Takes away the window file of a copy that was removed.
const forget = (dir) => { try { fs.unlinkSync(fileFor(dir)); } catch (_) { /* it had none */ } };

// What a session opened in `cwd` has to be told, or null: `cwd` is in a product whose project is
// another repository, and Claude Code loaded nothing of the `CLAUDE.md` of that one.
function toRead(cwd) {
  const root = config.repoOf(cwd);
  const of = root && !config.setUp(root) ? config.linked(root) : null;
  if (!of || of.why) return null;
  const files = RULES.map((f) => path.join(of.dir, f)).filter((f) => fs.existsSync(f));
  if (!files.length) return null;
  return 'Read: this folder is the product of the project in ' + of.dir + ', and Claude Code does not load the rules of that project here. Before your first answer, read whole ' + files.join(' and ') +
    ', with the files imported there with `@`, and follow ' + (files.length === 1 ? 'it as the `CLAUDE.md`' : 'them as the `CLAUDE.md`') + ' of this session. A recipe named there that is not in your list of skills is in ' + path.join(of.dir, '.claude', 'skills') + '.';
}

module.exports = { fileFor, memoryOf, prepare, forget, toRead };
