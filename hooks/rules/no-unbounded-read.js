'use strict';
// Rule: never pull a data dump whole into the conversation. Reduce it with a script, hand it to
// a cheap subagent, or read a slice.

const path = require('path');

const DATA_EXT = new Set(['.json', '.jsonl', '.ndjson', '.csv', '.tsv', '.log', '.xml']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.tga', '.blp', '.pdf', '.ipynb']);

const DATA_MAX_LINES = 200;   // data files: dumps, logs, SavedVariables
const ANY_MAX_LINES = 2000;   // any other text file
const MAX_SLICE = 2000;       // a `limit` above this is not a slice

function isData(file) {
  const ext = path.extname(file).toLowerCase();
  if (DATA_EXT.has(ext)) return true;
  // WoW SavedVariables and API dumps are Lua tables: data, not code.
  return ext === '.lua' && /[\\/](?:SavedVariables|dumps?)[\\/]/i.test(file);
}

// Returns null to allow, or the reason for blocking.
function check(toolInput, ctx) {
  const file = toolInput && toolInput.file_path;
  if (typeof file !== 'string' || file === '') return null;
  if (BINARY_EXT.has(path.extname(file).toLowerCase())) return null;

  const limit = toolInput.limit;
  if (typeof limit === 'number' && limit > 0 && limit <= MAX_SLICE) return null;

  const data = isData(file);
  const max = data ? DATA_MAX_LINES : ANY_MAX_LINES;
  const lines = ctx.countLines(file, max + 1);
  if (lines <= max) return null;

  return path.basename(file) + ' has more than ' + max + ' lines' +
    (data ? ' and is a data file' : '') + ', and this Read has no `limit`' +
    (typeof limit === 'number' ? ' small enough to be a slice (max ' + MAX_SLICE + ')' : '') + '. ' +
    'Owner rule: never load a large file whole into the conversation; it burns the context of ' +
    'the entire session. Do one of these instead: (1) write a throwaway script in the scratchpad ' +
    'that counts, groups, deduplicates or extracts the schema and prints only the summary; ' +
    '(2) hand it to a cheap subagent that writes its own report to docs/ and returns at most 20 ' +
    'lines; (3) if you only need one part, Read it again with `offset` and `limit`, or use Grep.';
}

module.exports = { name: 'no-unbounded-read', tools: ['Read'], check, DATA_MAX_LINES, ANY_MAX_LINES, MAX_SLICE };
