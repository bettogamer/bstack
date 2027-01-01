'use strict';
// bstack · what a change found that the recipes of the project lack or have wrong, kept in a
// file of that change until the change lands.
//
// The skills said that a gap of a recipe is fixed in the recipe at once. With two changes under
// way, two sessions wrote the same recipe all day: 19 commits to one file, and one of them took
// lines of the other change (Importaciones, 2026-12-30, report 64). And every line stayed: the
// recipe a builder reads whole before each slice went from 96 lines to 371 in eleven days.
//
// So each change writes a file of its own, named after its branch as the note of a pause is
// (lib/handoff.js), with one heading for each recipe (`## build-<app>`) and one line for each
// thing found. Whoever builds, reviews or walks reads the recipe and then that file, and the
// files of the other changes that have not reached the recipes: what one session finds out
// serves the other the same day, and nobody waits for a file somebody else is writing. When the
// change lands, the session that merged it passes to the recipes what serves any change and
// deletes the file. That session is in the folder that is never a copy, where one change lands
// at a time, so the recipes have one writer.
//
// The file is kept where the note of a pause is: in the project when that is a repository apart
// from the product, where every change sees it at once; in the branch of the change otherwise,
// where it reaches the base branch with the merge. There a change reads the files of the others
// in their copies.

const fs = require('fs');
const path = require('path');
const config = require('./config.js');
const handoffs = require('./handoff.js');
const copies = require('./copies.js');

const WHAT = 'found that the recipes lack or have wrong';
const names = (dir) => { try { return fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort(); } catch (_) { return []; } };
// Is the project of the product in `root` a repository apart from it?
const apart = (root, home) => !config.sameDir(config.mainOf(home), config.mainOf(root));
// The folder that is never a copy, where the recipes are edited: the project, or the main checkout.
const desk = (root, home) => (apart(root, home) ? home : config.mainOf(root));

// The file of the change built in `root`, whose project is `home`. null on no branch.
function of(root, home) {
  const branch = handoffs.branchOf(root);
  return branch ? path.join(apart(root, home) ? home : root, config.learned(home), handoffs.fileName(branch)) : null;
}

// The files of the changes that are not the one of `root` and have not reached the recipes.
function others(root, home) {
  const folder = config.learned(home);
  const own = handoffs.fileName(handoffs.branchOf(root) || '');
  const found = new Map();
  if (apart(root, home)) {
    for (const n of names(path.join(home, folder))) found.set(n, path.join(home, folder, n));
  } else {
    // A file is written in the copy of its branch; the other copies hold it as it was when they
    // departed, or not at all. This copy is looked at first, for the files nobody writes any more.
    const all = copies.list(root).filter((c) => !c.gone).sort((a, b) => Number(copies.same(b.dir, root)) - Number(copies.same(a.dir, root)));
    for (const c of all) {
      for (const n of names(path.join(c.dir, folder))) {
        if ((c.branch && handoffs.fileName(c.branch) === n) || !found.has(n)) found.set(n, path.join(c.dir, folder, n));
      }
    }
  }
  return [...found.keys()].filter((n) => n !== own).sort().map((n) => found.get(n));
}

// What a `start` prints for whoever builds, reviews or walks the change of `root`. `step` is the
// recipe that start reads: build, review or proof.
//
// The line is read twice: by the session, when `start` prints it, and by each agent the session
// gives it to. So it says who writes a gap, and not "write it": an agent that wrote the file
// would leave it in the commit of its slice, or uncommitted under the walk.
function lines(root, home, step) {
  const own = of(root, home);
  if (!own) return [];
  const out = ['Learned: ' + own + (fs.existsSync(own) ? '' : ' (not written yet)') + ' - what this change ' + WHAT + '. Read it after the recipe. A gap of the recipe that an agent names in its report, or that the session finds, is written there at once, before the next agent reads it, by the session and never by an agent: one line under the name of its recipe (`## ' + (step || 'build') + '-<app>`), and the file committed alone, in the repository it is in. Not in the recipe: another change may be writing there, and a recipe is edited when a change lands. The owner is told in the report.'];
  const rest = others(root, home);
  if (rest.length) out.push('Learned: ' + rest.join(', ') + ' - what ' + (rest.length === 1 ? 'another change' : 'other changes') + ' found and the recipes do not say yet. Read ' + (rest.length === 1 ? 'it' : 'them') + ' too: ' + (rest.length === 1 ? 'it' : 'they') + ' may name code this copy does not have.');
  return out;
}

// How what a change found reaches the recipes. `deletes` says the file is in `at` and goes in the same commit.
const fold = (at, deletes) => 'Pass it to the recipes in ' + at + ', where one change at a time does it: each line that serves any change goes into the recipe its heading names, where that recipe speaks of the matter and not at its end. What only describes the code of this change stays out (the spec and the code hold it), and so does what the recipe says already. Tell the owner, in one line each, what stayed out' +
  (deletes ? ', delete the file, and commit the recipes and the deletion together.' : ', and commit the recipes.');

// The line for the change of `branch`, built in `root`, once it landed (pr.js) or was dropped
// (build.js). null when it wrote no file.
function after(root, home, branch, how) {
  const at = desk(root, home);
  const name = handoffs.fileName(branch);
  const kept = path.join(at, config.learned(home), name);
  const inCopy = path.join(root, config.learned(home), name);
  const file = fs.existsSync(kept) ? kept : !apart(root, home) && fs.existsSync(inCopy) ? inCopy : null;
  if (!file) return null;
  const said = 'Learned: ' + file + ' - what "' + branch + '" ' + WHAT + '. ';
  if (how === 'dropped') return said + 'The change was dropped, and what it found may still hold. ' + fold(at, file === kept) + (file === kept ? '' : ' The file goes with its copy.');
  return said + (file === kept ? 'The change landed. ' : 'The change landed, and the file reaches ' + at + ' with its base branch: bring that branch up to date there first. ') + fold(at, true);
}

// The line for the files kept in `here` whose branch the product no longer has: their change is
// over and nobody passed them to the recipes. null when there is none.
function left(here, product) {
  const gone = handoffs.orphans(here, product, config.learned(here));
  if (!gone.length) return null;
  return 'Learned: ' + gone.join(', ') + ' - what ' + (gone.length === 1 ? 'a change whose branch no longer exists' : 'changes whose branches no longer exist') + ' ' + WHAT + '. ' + fold(here, true);
}

module.exports = { of, others, lines, after, left };
