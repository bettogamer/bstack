'use strict';
// A second reader of a proof, for the tests alone: the contract of scripts/readers/ with nothing
// of the screen review in it.
const fs = require('node:fs');
module.exports = {
  name: 'other', agent: 'other-agent',
  keys: { file: 'other.json', at: 'other', skipped: 'noOther', done: 'otherRead' },
  says: { reader: 'other reader', reading: 'other reading', missing: 'nobody did the other thing yet', willNot: 'The other thing will not be done', didNot: 'The other thing was not done' },
  skip: (proof) => (proof.fix ? { why: 'it is a fix' } : null),
  ask: (proof) => 'Launch the other reader and have it write ' + proof.file + '.',
  holes: (reading) => (reading && reading.ok ? [] : ['it is not ok']),
  findings: (reading) => reading.findings || [],
  unseen: () => [],
  write: (file, value) => fs.writeFileSync(file, JSON.stringify(value)),
};
