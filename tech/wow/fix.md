# Fixing a bug in a World of Warcraft addon

What an addon adds to the `fix` skill. `build.js fix` prints the path of this file: read it
before the reproduction.

## The error, read exactly

From the message, the stack and the locals: the file, the line, the operation that failed. The
wording tells the class:

| The message says | Class | Consequence |
|---|---|---|
| `a secret ... value`, `ForceTaint_Strong` | Secret value (12.0+) | The value exists but cannot be operated on. |
| `forbidden object`, `Can't measure restricted regions`, `cannot be accessed when secret` | The call itself throws | There is no value to guard. Only `pcall` helps; `issecretvalue` does not. |
| `attempt to index`/`call` a nil value | Usually a cascade | Something earlier did not run. The crash line is the symptom. |
| `ADDON_ACTION_BLOCKED`, `Interface action failed because of an AddOn` | Protected action or combat lockdown | A secure frame was touched from insecure code or in combat. |

## The reproduction, without the owner when it can be

Their time in the game is what costs most here. In this order:

- **Logic with a headless path:** the failing test, with the mocks the repository already has.
  Its level is the `--proof` of the criterion.
- **State that persists:** a throwaway reducer that loads the SavedVariables file
  (`loadfile(path, "t", {})`), aggregates by key or date and prints a summary. Never read the
  file whole.
- **Only the live client shows it:** instrumentation that dumps to the SavedVariables of the
  addon or uses its self-test command, a deploy, and ONE short run by the owner. Say exactly
  what to do and which values you expect.

What only the game can show is a criterion proven by `owner`. It is proven like any other of
theirs, with a script of the bench (`prove-it-works`), never with a question in the chat.

## The cause

- Trace backwards from the bad value: what should have defined it, and what stopped that? A
  file that aborts early (a dependency guard, an early `return`) leaves tables and functions
  nil, and the error surfaces several files later. Check the load order in the `.toc`.
- The usual candidates: a cascade from an upstream abort, a secret value or taint, a client API
  that changed, missing or malformed data, a library conflict (another copy of a LibStub
  library won).
- For a question about the API, do not trust memory. Look in `related-addons/`, then
  wow-ui-source, then warcraft.wiki.gg, or send `bstack:wow-api-researcher`.

## When a guard is the fix

A state that can legitimately exist here: a secret value, a unit that does not exist, data
that has not arrived yet. For a secret value, `issecretvalue` goes before ANY test of the
value, including `if v then` and `not v`; guard only the arguments you operate on; give a
fallback that degrades without breaking. For a critical operation add `pcall` as well.

## After the fix

A fact about the client (a new secret value, an API that throws) is recorded where the project
keeps those facts, with the API, the symptom and the mitigation.
