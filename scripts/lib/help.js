'use strict';
// bstack · what a script answers when it is asked how it is called. Every script says that at
// the top of its own file, in the lines that begin with its name: `--help` prints those lines
// and runs nothing, so there is one place where the flags are written and it cannot drift from
// what is printed. DNexus, 2026-12-23 and 24: `worktree.js --help` and `build.js --help` answered
// `unknown command "null"`, and in three sessions the agent opened the file to read its flags;
// `check.js --help` ran the check, and `worktree.js add ... --help` would have made the copy.
//
//   const help = require('./lib/help.js');
//   help.answer(__filename, process.argv.slice(2));    first line of the script run as a command
//   help.unknown(o.command, 'add, list, remove or --status')    the sentence for a command it lacks
//
// It is asked with `--help` or `-h` anywhere before a `--` (what follows that one is the command
// of another program), or with `help` as the first word. With a command of the script among the
// arguments (`build.js fix --help`), only the lines of that command are printed.

const fs = require('fs');
const path = require('path');

const ASKS = ['--help', '-h'];
const own = (argv) => { const end = argv.indexOf('--'); return end === -1 ? argv : argv.slice(0, end); };
const asked = (argv) => own(argv)[0] === 'help' || own(argv).some((a) => ASKS.includes(a));

// The lines of the header of `file` that say how it is called, in blocks: [{ word, lines }].
// A block opens at a line that begins with the name of the script, two spaces or more into the
// comment, and `word` is what follows the name (the command, or a flag). The lines under it that
// are further in belong to it. A line as far in as the one that opened it, and that does not
// begin with the name, says something of every command (`Options: ...`): its `word` is null.
function blocks(file) {
  const name = path.basename(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const opens = new RegExp('^(?:node\\s+)?(?:scripts/)?' + name + '(?:\\s+(\\S+))?');
  const out = [];
  let now = null;
  let depth = 0;
  let seen = false;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.startsWith('//')) { if (seen) break; continue; }
    seen = true;
    const text = line.slice(2).replace(/\s+$/, '');
    const indent = text.length - text.trimStart().length;
    const m = indent >= 2 ? text.trimStart().match(opens) : null;
    if (m) { depth = indent; now = { word: m[1] || null, lines: [text] }; out.push(now); }
    else if (now && text.trim() !== '' && indent > depth) now.lines.push(text);
    else if (now && text.trim() !== '' && indent === depth) { now = { word: null, lines: [text] }; out.push(now); }
    else now = null;
  }
  return out;
}

// What `--help` prints for the script `file`, or null when the arguments do not ask for it.
function text(file, argv) {
  if (!asked(argv)) return null;
  const name = path.basename(file);
  const all = blocks(file);
  if (!all.length) return 'Usage of ' + name + ' (nothing was run): the top of ' + file + ' says how it is called.';
  const word = own(argv).find((a) => a !== 'help' && !ASKS.includes(a) && all.some((b) => b.word === a));
  const shown = (word ? all.filter((b) => b.word === word || b.word === null) : all).flatMap((b) => b.lines);
  const least = Math.min(...shown.map((l) => l.length - l.trimStart().length));
  return ['Usage of ' + name + (word ? ' ' + word : '') + ' (nothing was run):']
    .concat(shown.map((l) => '  ' + l.slice(least)))
    .concat(['What each one does, and why, is said at the top of ' + file + '.' + (word ? ' `' + name + ' --help` lists every command.' : '')])
    .join('\n');
}

// Prints the answer and ends the process, when the arguments ask for it. Before anything else
// the script does: a command that also carries `--help` is not run.
function answer(file, argv) {
  const t = text(file, argv);
  if (t === null) return;
  process.stdout.write(t + '\n');
  process.exit(0);
}

// The sentence for a command the script does not have, or for none at all. `use` is the list of
// the ones it has, as words: "add, list, remove or --status".
const unknown = (command, use) => (command === null || command === undefined ? 'no command was given' : 'unknown command "' + command + '"') + '. Use ' + use + '. `--help` says what each one takes.';

module.exports = { asked, blocks, text, answer, unknown };
