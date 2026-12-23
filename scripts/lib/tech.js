'use strict';
// bstack · which technology a repository is. The one place that asks.
//
// A step is the same in every project. A technology gives it three things and nothing else: how
// the full check runs, how a change is proven (the driver of `proof.js`), and which readers look
// at what a proof captured before it counts (scripts/readers/).
//
//   web   the package.json at its root declares a check    its `check:full` script                  `browser`: an agent walks the application
//   wow   it has a .toc of its own (an addon)              luac, luacheck, taintlint and the tests  `pg`: the owner walks a script in the game
//
// Both have one reader, `screen-review`; on a proof in the game it answers that it does not read.
// Both hold a spec against one source, `client` (scripts/sources/): the record of what the client
// said, which answers nothing in a project that has no client.
//
// The project can say the check and the driver itself in `.claude/bstack.json` (lib/config.js):
// `check.command` and `proof.driver`. A repository that is neither web nor an addon has no route: `next.js` says
// so, and the rules of a pull request say nothing there.

const fs = require('fs');
const path = require('path');
const config = require('./config.js');

const WEB = 'web';
const WOW = 'wow';
const FULL = 'check:full';
const QUICK = 'check';
const DRIVERS = { [WEB]: 'browser', [WOW]: 'pg' };
const READERS = { [WEB]: ['screen-review'], [WOW]: ['screen-review'] };
const SOURCES = ['client'];
const WORDS = { [WEB]: 'a web project', [WOW]: 'a World of Warcraft addon' };
const NEITHER = 'neither a web project (its package.json declares no check) nor an addon (it has no .toc of its own)';
const NO_ROUTE = 'bstack knows how to check and prove a change only in those two';
// Folders whose .toc is not of this repository, or is not an addon that ships.
const NOT_OURS = new Set(['libs', 'lib', 'vendor', 'related-addons', 'related-addon', 'dist', 'build', 'node_modules', 'tests', 'test', 'spec', 'scripts', 'tools', 'docs']);
const DEPTH = 2;

// The scripts of the package.json at the repository root, or null when there is none.
function scripts(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    return pkg && typeof pkg.scripts === 'object' && pkg.scripts ? pkg.scripts : {};
  } catch (_) { return null; }
}

function isWeb(root) {
  const s = root ? scripts(root) : null;
  return !!s && (typeof s[FULL] === 'string' || typeof s[QUICK] === 'string');
}

// A table of contents of an addon carries directives (`## Interface: 110207`). A file of another
// tool that happens to end in .toc does not.
function isToc(file) {
  try { return /^##\s*[A-Za-z][\w-]*\s*:/m.test(fs.readFileSync(file, 'utf8').slice(0, 4096)); } catch (_) { return false; }
}

// The .toc files of the addons this repository ships, as paths from its root: at the root or up
// to two folders down, and never inside a library or the code of somebody else.
function tocs(root) {
  const found = [];
  const walk = (dir, left) => {
    let entries;
    try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      const rel = dir ? dir + '/' + e.name : e.name;
      if (e.isFile()) { if (/\.toc$/i.test(e.name) && isToc(path.join(root, rel))) found.push(rel); }
      else if (e.isDirectory() && left > 0 && !e.name.startsWith('.') && !NOT_OURS.has(e.name.toLowerCase())) walk(rel, left - 1);
    }
  };
  walk('', DEPTH);
  return found.sort();
}

// 'web', 'wow' or null. A repository that is both is web: its package.json says what a check is.
function of(root) {
  if (!root) return null;
  if (isWeb(root)) return WEB;
  return tocs(root).length ? WOW : null;
}

// How a change of the product in `root` is proven: what the project wrote in `home` (the
// repository that holds its file), or what its technology says. null when neither says it.
function driver(root, home) {
  return config.proof(home || root).driver || DRIVERS[of(root)] || null;
}

// The names of the readers of a proof of the product in `root`. One that is neither web nor an
// addon and is walked all the same has those of the web.
const readers = (root) => READERS[of(root)] || READERS[WEB];

module.exports = { WEB, WOW, FULL, QUICK, DRIVERS, READERS, SOURCES, WORDS, NEITHER, NO_ROUTE, scripts, isWeb, tocs, of, driver, readers };
