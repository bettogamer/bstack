'use strict';
// bstack · the one way a path the project wrote down is matched against a file.
// `**` crosses folders, `*` stays inside one. Paths are from the root of the repository, with `/`.

function glob(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    if (g[i] !== '*') { re += g[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&'); continue; }
    if (g[i + 1] !== '*') { re += '[^/]*'; continue; }
    i++;
    if (g[i + 1] === '/') { re += '(?:.*/)?'; i++; } else re += '.*';
  }
  return new RegExp('^' + re + '$');
}

module.exports = { glob };
