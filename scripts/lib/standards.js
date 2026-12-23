'use strict';
// The standards that hold in a project that wrote none of its own: eight rules on the shape of
// code, in `tech/default-standards.md`, each with a name to cite and the question that checks it.
// The builder reads them before it writes; the standards reviewer may cite one, with a case of
// the change that answers its question. Seven come from the principles of pstack on the shape of
// code and one from Briefly, whose code came out in Spanish (docs/research 48 §7, 53 and 58 §4).

const fs = require('fs');
const path = require('path');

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

module.exports = { FILE, rules, names };
