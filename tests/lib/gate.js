'use strict';
// How the tests of a step ask the one guard about a command or about a file, without building
// the input of a hook each time.

const fs = require('fs');
const guard = require('../../hooks/guard.js');

const ctx = (cwd, prompt, projectDir) => ({
  cwd,
  projectDir: projectDir || null,
  readFile: (f) => fs.readFileSync(f, 'utf8'),
  lastOwnerPrompt: () => (prompt ? prompt() : null),
});

// The rules of the route to a pull request, in the order the guard runs them. The rules about
// what is the owner's in any project (no-push and the others) have their own tests.
const NAMES = ['no-unasked-approval', 'no-unasked-merge', 'no-unasked-waiver', 'check-before-pr', 'review-before-pr', 'proof-before-pr'];
const RULES = guard.RULES.filter((r) => NAMES.includes(r.name));

// null to allow, or { rule, reason }. `prompt()` gives the owner's last prompt; `projectDir` is
// the directory the session was opened in, when it is not `cwd`.
const evaluate = (command, cwd, prompt, projectDir) => (typeof command === 'string' ? guard.evaluate('Bash', { command }, ctx(cwd, prompt, projectDir), RULES) : null);
const evaluateFile = (toolInput) => guard.evaluate('Write', toolInput, ctx(process.cwd()), RULES);

module.exports = { NAMES, evaluate, evaluateFile };
