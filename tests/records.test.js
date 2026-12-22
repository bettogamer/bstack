'use strict';
require('./lib/no-user-file.js');
// A change under way was recorded by the version of bstack that was installed when it began. The
// version that is installed next has to find those records: a project is not asked to finish its
// change before it updates. So the folder and the name of each record are pinned here, and a
// rename of a step, of a script or of a skill does not reach them.
// Found the hard way on 2026-12-22: renaming walk.js to proof.js took walk.json with it, and
// next.js told Briefly that nobody had walked a change that had a verdict.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const checks = require('../scripts/check.js');
const builds = require('../scripts/build.js');
const reviews = require('../scripts/review.js');
const proofs = require('../scripts/proof.js');
const prs = require('../scripts/pr.js');
const notes = require('../scripts/notes.js');

test('the records of a change are where the version before left them', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bstack-records-')));
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  const at = (file) => path.relative(root, file).split(path.sep).join('/');
  assert.deepStrictEqual([
    checks.stampFile(root), builds.file(root), reviews.runFile(root), reviews.stampFile(root),
    proofs.runFile(root), proofs.stampFile(root), prs.file(root), notes.file(root),
  ].map(at).sort(), [
    '.git/bstack-web/build.json',
    '.git/bstack-web/check.json',
    '.git/bstack-web/deliver.json',
    '.git/bstack-web/notes.json',
    '.git/bstack-web/review-run.json',
    '.git/bstack-web/review.json',
    '.git/bstack-web/walk-run.json',
    '.git/bstack-web/walk.json',
  ]);
});
