'use strict';
// The names of before. bstack was three plugins and its steps had other names; what is left of
// that is listed here, with the only files where each name may still be written and the day it
// stops being allowed there. A name of before that comes back anywhere else fails this test, and
// so does a reader of history that outlived its day: the cure is to delete the reader, not to
// move the date.
//
// A reader of history is code that reads what a session of before wrote (a transcript, a plan, a
// folder of records). It stays while what it reads is still inside a window somebody looks at.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SELF = 'tests/names.test.js';
const TEXT = /\.(js|json|md|lua)$/;
// The scoreboard compares a window of 30 days with the one before it: what a session wrote on
// 2026-12-22, the last day of the names of before, leaves both on this day.
const WINDOWS = '2027-02-20';

// name: what it was. re: how it is written. only: the files that may still write it, each with
// the day it stops (null: it has none, and `why` says what ends it).
const NAMES = [
  {
    name: 'the plugins bstack-web, bstack-wow and bstack-client, and the files `.claude/bstack-web.json` and `.claude/bstack-client.json`',
    re: /bstack-(web|wow|client)(?![-\w]*-\$\{|-')/,
    only: {
      'scripts/check.js': [WINDOWS, 'moves the records a version of before left in `bstack-web/` of the git directory'],
      'scripts/review.js': [WINDOWS, 'removes the work folder `.bstack-web` a review of before left in the working tree'],
      'scripts/scoreboard.js': [WINDOWS, 'counts the verdicts and the rules a transcript of bstack-wow holds'],
      'tests/records.test.js': [WINDOWS, 'proves the move of the records'],
      'tests/retro.test.js': [WINDOWS, 'a transcript of before, as it was written'],
      'tests/scoreboard.test.js': [WINDOWS, 'a transcript of before, as it was written'],
    },
  },
  {
    name: 'the records `walk.json`, `walk-run.json`, `walk/`, `deliver.json` and `deliver-body.md`',
    re: /\bwalk(-run)?\.json|\bdeliver\.json|deliver-body\.md|'walk', stampName/,
    only: {
      'scripts/check.js': [WINDOWS, 'renames the records a version of before left'],
      'tests/records.test.js': [WINDOWS, 'proves the move of the records'],
    },
  },
  {
    name: 'the key `models.define` and the recipes `define-<app>`, `walk-<app>` and `deliver-<app>`',
    re: /models\.define|\bdefine: |'define'|'deliver'|\b(define|walk|deliver)-<app>|\['proof', 'walk'\]/,
    only: {},
  },
  {
    name: 'the line `Pull verdict:` the `pull` skill of bstack-wow made the agent write',
    re: /Pull verdict:/,
    only: {
      'scripts/scoreboard.js': [WINDOWS, 'the series of tests in the game does not break where one form gives way to the other'],
      'scripts/retro-evidence.js': [WINDOWS, 'the same line, quoted as evidence'],
      'tests/scoreboard.test.js': [WINDOWS, 'a transcript of before'],
      'tests/retro.test.js': [WINDOWS, 'a transcript of before'],
    },
  },
  {
    name: 'the rule `deploy-before-test`',
    re: /deploy-before-test/,
    only: {
      'scripts/scoreboard.js': [WINDOWS, 'a rule that changed its name keeps its count'],
      'tests/scoreboard.test.js': [WINDOWS, 'a transcript of before'],
      'tests/retro.test.js': [WINDOWS, 'a transcript of before'],
    },
  },
  {
    name: 'the heading `## Pull:` of a proof in the game',
    re: /## Pull:|\|pull\)/,
    only: {
      'hooks/deploy-before-proof.js': [null, 'plans written on the PC before 0.21.0 carry it (Quests of Spotter, plan-m1 of ProvingGrounds): it goes when they close or change the heading'],
      'tests/deploy-before-proof.test.js': [null, 'the same heading'],
      'tests/scoreboard.test.js': [WINDOWS, 'a transcript of before'],
    },
  },
  {
    name: 'the skills define, build, review, walk, deliver, next, plan, adr, retro, screens and phase, by the name they had',
    re: /^name: (define|build|review|walk|deliver|next|plan|adr|retro|screens|phase|pull)$|skills\/(define|build|review|walk|deliver|next|plan|adr|retro|screens|phase)\/|Next: (define|build|review|walk|deliver|next|plan|adr|retro|screens|phase)\b(?!-)|(?<=skill `)(define|build|review|walk|deliver|next|plan|adr|retro|screens|phase)(?=`)|`(define|review|walk|deliver|next|adr|retro|screens|phase)`(?= skill)/,
    only: {},
  },
  {
    name: 'the scripts walk.js and deliver.js, the rule walk-before-pr, the hook pr-gate.js, the agents walker and design-reader, and the recipe screens-<app>',
    re: /\bwalk\.js(?!on)|\bdeliver\.js(?!on)|walk-before-pr|pr-gate|\bwalker\b|\bdesign-reader\b|screens-<app>|tech\/web\/screens\.md/,
    only: {},
  },
  {
    name: 'the folder `migration/`, which moved the three plugins into one',
    re: /\bmigration\/(lib|move|verify|names)\b|names\.json|verify\.js/,
    only: {},
  },
];

function tracked() {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', 'ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.strictEqual(r.status, 0, 'git ls-files');
  return r.stdout.split('\n').filter((f) => f && TEXT.test(f) && f !== SELF && fs.existsSync(path.join(ROOT, f)));
}

// Every line that writes a name of before where it has no place, or after its day.
function left(files, today) {
  const bad = [];
  for (const n of NAMES) {
    for (const f of files) {
      const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
      const place = n.only[f];
      for (let i = 0; i < lines.length; i++) {
        if (!n.re.test(lines[i])) continue;
        if (!place) bad.push(f + ':' + (i + 1) + ' writes ' + n.name + ': ' + lines[i].trim().slice(0, 110));
        else if (place[0] !== null && today >= place[0]) bad.push(f + ':' + (i + 1) + ' still reads ' + n.name + ', and since ' + place[0] + ' nothing it reads is looked at (' + place[1] + '). Delete the reader and its line in ' + SELF + '.');
      }
    }
  }
  return bad;
}

test('no name of before is written outside the readers of history, and no reader outlives its day', () => {
  const bad = left(tracked(), new Date().toISOString().slice(0, 10));
  assert.deepStrictEqual(bad, [], '\n' + bad.join('\n') + '\n' + bad.length + ' line(s)');
});

test('every place a name of before is still allowed in writes it: a line of this list nobody needs is deleted', () => {
  const files = new Set(tracked());
  const idle = [];
  for (const n of NAMES) {
    for (const f of Object.keys(n.only)) {
      if (!files.has(f) || !n.re.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))) idle.push(f + ' no longer writes ' + n.name);
    }
  }
  assert.deepStrictEqual(idle, []);
});

test('the folder that moved the three plugins into one is gone', () => {
  assert.strictEqual(fs.existsSync(path.join(ROOT, 'migration')), false);
});
