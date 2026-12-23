'use strict';
// The standards that hold in a project that wrote none of its own: eight rules on the shape of
// code, in `tech/default-standards.md`, each with a name to cite and the question that checks it.
// The builder reads them before it writes; the standards reviewer may cite one, with a case of
// the change that answers its question. Seven come from the principles of pstack on the shape of
// code and one from Briefly, whose code came out in Spanish (docs/research 48 §7, 53 and 58 §4).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { bin } = require('./bin.js');

const FILE = path.join(__dirname, '..', '..', 'tech', 'default-standards.md');

// [{ name, rule, ask }], in the order of the file.
function rules(file = FILE) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  return text.split(/^## /m).slice(1).map((part) => {
    const lines = part.replace(/\s+$/, '').split('\n');
    const at = lines.findIndex((l) => l.startsWith('Ask: '));
    return {
      name: lines[0].replace(/`/g, '').trim(),
      rule: (at === -1 ? lines.slice(1) : lines.slice(1, at)).join(' ').trim(),
      ask: at === -1 ? '' : lines.slice(at).join(' ').slice('Ask: '.length).trim(),
    };
  });
}

const names = (file = FILE) => rules(file).map((r) => r.name);

// The line a `start` prints for whoever builds or reads against standards.
const line = () => 'Standards: ' + FILE + ' - the rules on the shape of code that hold in any project, each with its name and the question that checks it. Where the project wrote its own rule, that one wins.';

// Below this many files of code of its own, a product has little for a builder to imitate.
const FEW = 10;
const TEST = /(?:^|\/)(?:e2e|tests?|__tests__|__mocks__|__snapshots__|fixtures)\/|\.(?:test|spec)\.[a-z]+$/i;

// The files of code a person wrote in the product, tests apart.
function ownCode(root) {
  const { CODE, NOT_OURS } = require('../setup.js');
  const r = spawnSync(bin('git'), ['-c', 'core.quotepath=off', 'ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return null;
  return r.stdout.split('\n').filter((f) => f && CODE.test(f) && !NOT_OURS.test('/' + f) && !TEST.test(f));
}

// Briefly, 2026-12-19: the first builder chose the names, the folders and the language, the
// others followed its commits, and the owner learned of it two phases later. While the product
// has little code, each builder says what it set. null when there is code to imitate.
function conventionsLine(root) {
  const own = ownCode(root);
  if (own === null || own.length >= FEW) return null;
  return 'Conventions: ' + root + ' has ' + own.length + ' file(s) of code of its own, so a builder has little to imitate. Each one lists in its report the conventions it set that nobody told it: names, folders, how an amount or a date is kept. They go to the decisions of the spec as decisions of the agent, and the owner reads them in the pull request.';
}

module.exports = { FILE, FEW, rules, names, line, ownCode, conventionsLine };
