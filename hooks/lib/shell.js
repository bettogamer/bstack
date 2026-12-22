'use strict';
// Helpers for reading a shell command (bash or PowerShell) without running it.

// One argument: quoted, or a bare word.
const ARG = String.raw`(?:"[^"]*"|'[^']*'|\S+)`;

// `git [global options] <subcommand>`: the subcommand is the first word that is not an option,
// so `git stash push` is `stash`, not `push`.
function gitSub(subcommands) {
  return new RegExp(
    String.raw`\bgit(?:\.exe)?(?:\s+(?:-[Cc]\s+${ARG}|--?[\w-]+(?:=${ARG})?))*\s+(?:${subcommands})\b`, 'i');
}

// Replaces everything that is TEXT rather than command with placeholders: heredoc bodies,
// PowerShell here-strings and quoted strings. "git push" inside a commit message does not count.
function neutralize(command) {
  return heredocs(command).replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, 'Q');
}

// The same, leaving quoted strings as they are: a path after `cd` is read from them.
function heredocs(command) {
  return command
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n[ \t]*\2\b/g, ' H ')
    .replace(/@(['"])[\s\S]*?\n\1@/g, ' Q ')
    ;
}

module.exports = { ARG, gitSub, neutralize, heredocs };
