'use strict';
require('./lib/no-user-file.js');
// Which technology a repository is (scripts/lib/tech.js), and that the three places that used to
// ask "is it web?" now ask that one question: next.js, the rules of a pull request and setup.js.

const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GIT = require('../scripts/lib/bin.js').bin('git');
const tech = require('../scripts/lib/tech.js');
const nexts = require('../scripts/next.js');
const gate = require('./lib/gate.js');

const TOC = '## Interface: 110207\n## Title: Addon\ncore/Config.lua\n';
const sh = (root, args) => {
  const r = spawnSync(GIT, args, { cwd: root, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout.trim();
};
// A throwaway repository with one commit that holds `files` ({ path: text }).
function repo(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-tech-')));
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['config', 'user.email', 'test@example.invalid']);
  sh(root, ['config', 'user.name', 'Test']);
  sh(root, ['config', 'commit.gpgsign', 'false']);
  for (const [name, text] of Object.entries(Object.assign({ 'README.md': 'x\n' }, files))) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  sh(root, ['add', '-A']);
  sh(root, ['commit', '-q', '-m', 'feat: first']);
  return root;
}
const pkg = (scripts) => JSON.stringify({ name: 'app', scripts });

test('a package.json that declares a check is web, and one that declares none is nothing', () => {
  assert.strictEqual(tech.of(repo({ 'package.json': pkg({ 'check:full': 'x' }) })), 'web');
  assert.strictEqual(tech.of(repo({ 'package.json': pkg({ check: 'x' }) })), 'web');
  assert.strictEqual(tech.of(repo({ 'package.json': pkg({ build: 'x' }) })), null);
  assert.strictEqual(tech.of(repo({})), null);
  assert.strictEqual(tech.of(null), null);
});

test('a .toc of its own makes a repository an addon, at the root or inside the folder of the addon', () => {
  const nested = repo({ 'Addon/Addon.toc': TOC, 'Addon/Addon_Mainline.toc': TOC, 'Addon/core/Config.lua': '' });
  assert.strictEqual(tech.of(nested), 'wow');
  assert.deepStrictEqual(tech.tocs(nested), ['Addon/Addon.toc', 'Addon/Addon_Mainline.toc']);
  assert.strictEqual(tech.of(repo({ 'Addon.toc': TOC })), 'wow');
});

test('the .toc of a library, of the code of somebody else or of another tool is not its own', () => {
  assert.strictEqual(tech.of(repo({ 'Addon/libs/LibStub/LibStub.toc': TOC, 'related-addons/Other/Other.toc': TOC })), null);
  // A table of contents written by LaTeX ends in .toc and carries no directive of an addon.
  assert.strictEqual(tech.of(repo({ 'thesis.toc': '\\contentsline {section}{Intro}{1}\n' })), null);
});

test('a repository that is both is web: its package.json says what a check is', () => {
  assert.strictEqual(tech.of(repo({ 'package.json': pkg({ check: 'x' }), 'Addon/Addon.toc': TOC })), 'web');
});

test('each technology names its driver, and the words a message uses for it', () => {
  assert.deepStrictEqual(tech.DRIVERS, { web: 'browser', wow: 'pg' });
  assert.match(tech.WORDS.wow, /World of Warcraft addon/);
});

test('next.js answers in an addon as it does in a web project, and says which two it knows in any other', () => {
  const addon = repo({ 'Addon/Addon.toc': TOC });
  const r = nexts.next({ repo: addon });
  assert.strictEqual(r.code, 0);
  assert.match(r.lines[0], /^Next: NONE - no change is under way in /);
  const docs = nexts.next({ repo: repo({}) });
  assert.match(docs.lines[0], /^Next: NONE - .* is neither a web project \(its package\.json declares no check\) nor an addon \(it has no \.toc of its own\): bstack knows how to check and prove a change only in those two\./);
});

test('the rules of a pull request run in an addon that is set up, and say nothing in one that is not', () => {
  const addon = repo({ 'Addon/Addon.toc': TOC, '.claude/bstack.json': '{}\n' });
  const hit = gate.evaluate('gh pr create --title x --body y', addon);
  assert.ok(hit, 'an addon set up for bstack is held to a check');
  assert.strictEqual(hit.rule, 'check-before-pr');
  assert.strictEqual(gate.evaluate('gh pr create --title x --body y', repo({ 'Addon/Addon.toc': TOC })), null);
  assert.strictEqual(gate.evaluate('gh pr create --title x --body y', repo({ '.claude/bstack.json': '{}\n' })), null);
});

test('the driver of a proof is the one the project names, or the one of its technology', () => {
  const addon = repo({ 'Addon/Addon.toc': TOC });
  assert.strictEqual(tech.driver(addon), 'pg');
  const web = repo({ 'package.json': pkg({ check: 'x' }) });
  assert.strictEqual(tech.driver(web), 'browser');
  assert.strictEqual(tech.driver(repo({})), null);
  // The file may be in another repository than the product: the one sessions open in.
  const home = repo({ '.claude/bstack.json': JSON.stringify({ proof: { driver: 'pg' } }) });
  assert.strictEqual(tech.driver(web, home), 'pg');
});
