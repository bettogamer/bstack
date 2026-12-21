'use strict';
// Finds a program on the PATH once and gives its full path, so that it is started by path and
// not by name. Started by name, node tries the program in every folder of the PATH until one
// has it, and on macOS 26 each folder that does not have it leaves work queued in the system
// policy daemon that the NEXT node to start waits for: with a PATH of 42 folders, one `git`
// by name cost the next `node` 85 ms, and a hook is a `node` that starts. Looking with `stat`
// costs nothing. On Windows the name is returned as it came: the wait does not exist there, and
// a `.cmd` cannot be started by path without a shell.

const fs = require('fs');
const path = require('path');

const found = new Map();

function lookup(name) {
  if (process.platform === 'win32' || /[\\/]/.test(name)) return name;
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const full = path.join(dir, name);
    try {
      if (!fs.statSync(full).isFile()) continue;
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch (_) { /* not in this folder */ }
  }
  return name;
}

// The full path of `name`, or `name` itself when the PATH does not have it.
function bin(name) {
  if (!found.has(name)) found.set(name, lookup(name));
  return found.get(name);
}

module.exports = { bin };
