'use strict';
// bstack · the record of what the client said, as a source a spec is held against.
//
// A source is a place that already holds answers a spec leans on. spec.js knows no source by
// name: lib/tech.js says which ones a spec has, and each is a module of this folder with these:
//
//   name                   the source
//   problems(text, file)   what the decisions of the spec owe it, as a list of sentences that
//                          keep the spec from being approved. Empty when the project does not
//                          have the source.
//
// This one: a `client` row cites the question it waits on, and that question is not answered
// yet; an `owner` row that cites a question finds it no longer open. The record is read with the
// reader of client.js, which is also the only one that writes it.

const path = require('path');
const config = require('../lib/config.js');
const client = require('../client.js');
const specs = require('../spec.js');

// The questions of the record in the repository that holds this file: { rel, states } with a
// state per id. null when the project has no client: its file does not name one (the `client` key
// of .claude/bstack.json) and it keeps no record. One that is named and has no record yet has no
// question to cite, so its first `client` row has to open one.
function record(file) {
  const repo = config.repoOf(path.dirname(path.resolve(file)));
  if (!repo) return null;
  const { questions } = client.read(repo);
  if (!questions.exists && !config.hasClient(repo)) return null;
  return { rel: questions.rel, states: new Map(questions.blocks.map((b) => [b.id, String(b.fields.State || '').split(/\s/)[0].toLowerCase()])) };
}

function problems(text, file) {
  const book = record(file);
  if (!book) return [];
  const bad = [];
  for (const d of specs.parseDecisions(text)) {
    const ids = [...new Set([d.decision, d.answer, d.criteria].join(' ').match(client.CITE) || [])].filter((id) => book.states.has(id));
    if (d.by === 'client') {
      if (!ids.length) bad.push('decision ' + d.id + ' waits on the client and cites no question of ' + book.rel + ': find it there, or open it with what this spec takes meanwhile, and write its id in the row');
      for (const id of ids.filter((x) => book.states.get(x) === 'answered')) bad.push('decision ' + d.id + ' waits on ' + id + ', which the client already answered: it is a fact now, not something to wait on. Write their answer and take `client` off the row');
    }
    if (d.by === 'owner') {
      for (const id of ids.filter((x) => book.states.get(x) === 'open')) bad.push('decision ' + d.id + ' is the owner\'s answer to ' + id + ', which ' + book.rel + ' still has open: record the owner\'s answer there with `decide`');
    }
  }
  return bad;
}

module.exports = { name: 'client', problems };
