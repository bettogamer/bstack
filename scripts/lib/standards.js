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

// ---------------------------------------------------------------- how they were used

// Decision 18 of docs/research 48: a standard no builder names and no review cites is one to
// delete, and one declined more often than not is not needed or badly written. Both are read
// from what the steps already keep: the decisions of the specs (the coordinator of a build
// writes there, as `agent`, the standard a builder says changed a choice) and the findings of
// the reviews that were closed in this copy of the product.
const ENOUGH = 10;
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };
const mentions = (text, name) => new RegExp('(^|[^a-z-])' + name + '($|[^a-z-])').test(String(text || ''));

// { changes, named: { name: n }, cited: { name: { fixed, declined, owner, open } } }. `changes`
// counts the reviews whose standards reader listed the file of the default standards as read.
function usage(home, product = home) {
  const config = require('./config.js');
  const specs = require('../spec.js');
  const checks = require('../check.js');
  const all = names();
  const out = { changes: 0, named: {}, cited: {} };
  const dir = config.project(home).values.specs;
  let files = [];
  try { files = typeof dir === 'string' && dir.trim() ? fs.readdirSync(path.resolve(home, dir)).filter((f) => f.endsWith('.md')).map((f) => path.resolve(home, dir, f)) : []; } catch (_) { files = []; }
  for (const f of files) {
    let rows = [];
    try { rows = specs.parseDecisions(fs.readFileSync(f, 'utf8')).filter((d) => d.by === 'agent'); } catch (_) { rows = []; }
    for (const name of all) out.named[name] = (out.named[name] || 0) + rows.filter((d) => mentions(d.decision + ' ' + d.answer, name)).length;
  }
  const stamp = checks.stampFile(product);
  const reviews = stamp === null ? null : path.join(path.dirname(stamp), 'review');
  let folders = [];
  try { folders = fs.readdirSync(reviews).sort(); } catch (_) { folders = []; }
  for (const d of folders) {
    const report = readJson(path.join(reviews, d, 'standards.json'));
    if (!report || !Array.isArray(report.read) || !report.read.some((r) => String(r).includes(path.basename(FILE)))) continue;
    out.changes++;
    for (const f of readJson(path.join(reviews, d, 'findings.json')) || []) {
      if (f.axis !== 'standards') continue;
      const name = all.find((n) => mentions(f.cites, n));
      if (!name) continue;
      const c = out.cited[name] || (out.cited[name] = { fixed: 0, declined: 0, owner: 0, open: 0 });
      c[['fixed', 'declined', 'owner'].includes(f.answer) ? f.answer : 'open']++;
    }
  }
  for (const name of all) if (!out.named[name]) delete out.named[name];
  return out;
}

// What the scoreboard says of them. Nothing before the first change reviewed against them.
function usageLines(u, all = names()) {
  const named = Object.keys(u.named);
  const cited = Object.keys(u.cited);
  if (!u.changes && !named.length) return [];
  const most = (bag, n) => Object.keys(bag).sort((a, b) => n(bag[b]) - n(bag[a]) || (a < b ? -1 : 1));
  const total = (c) => c.fixed + c.declined + c.owner + c.open;
  const lines = ['  Default standards, over ' + u.changes + ' change(s) reviewed against them'];
  lines.push('    named by a builder: ' + (most(u.named, (x) => x).map((k) => k + ' ' + u.named[k]).join(', ') || 'none'));
  lines.push('    cited in a review: ' + (most(u.cited, total).map((k) => k + ' ' + total(u.cited[k]) + ' (' + ['fixed', 'declined', 'owner', 'open'].filter((a) => u.cited[k][a]).map((a) => u.cited[k][a] + ' ' + a).join(', ') + ')').join(', ') || 'none'));
  const never = all.filter((n) => !named.includes(n) && !cited.includes(n));
  if (never.length) lines.push('    never named or cited: ' + never.join(', ') + (u.changes >= ENOUGH ? '. After ' + ENOUGH + ' changes, each is one to propose deleting.' : ''));
  const refused = cited.filter((n) => u.cited[n].declined * 2 > total(u.cited[n]));
  if (refused.length) lines.push('    declined more often than not: ' + refused.join(', ') + '. The rule is not needed here, or it is badly written.');
  return lines;
}

module.exports = { FILE, FEW, ENOUGH, rules, names, line, ownCode, conventionsLine, usage, usageLines };
