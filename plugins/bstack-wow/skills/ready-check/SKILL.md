---
name: ready-check
description: Runs the offline verification chain of a WoW addon (luac -p, luacheck, taintlint, tests) with one script and returns a short verdict. Use before every commit, after editing Lua, before asking for an in-game test, and when asked to "verify", "run the chain", "check the addon" or for a "ready check".
---

# Ready check (offline chain)

One script runs the whole chain and prints a line per stage plus only the lines that fail. Run it
yourself: it is deterministic and takes seconds, so do not delegate it to a subagent.

```
node "${CLAUDE_SKILL_DIR}/scripts/ready-check.js"
```

Run it from anywhere inside the addon repository.

- After editing a few files, check just those: add the paths as arguments
  (`... ready-check.js Addon/core/Engine.lua`). luac and luacheck then run on those files only.
- One or more stages: `--only luac,luacheck` (stages: `luac`, `luacheck`, `taintlint`, `tests`).
- Before a commit, run it whole, with no arguments.

## Reading the verdict

| Status | Meaning | What you do |
|---|---|---|
| `PASS` | The stage ran and found nothing. | Nothing. |
| `FAIL` | The stage found problems; they are listed below the table. | Fix them, then run again. Do not commit on a `FAIL`. |
| `BLOCKED` | A tool is missing, so the stage did NOT run. | Tell the owner which tool is missing. Never report it as a pass. |
| `SKIP` | The repository has nothing for this stage (for example, no tests). | Say so in one line. |

What each stage looks at: `luac -p` checks the syntax of every `.lua` that is not vendored;
luacheck lints the addon's own source (not `libs/`, not tests), with the repository's
`.luacheckrc`; taintlint checks each folder that holds a `.toc` for secret-value mistakes; tests
run `lua tests/run.lua`, or `busted` when the repository has a `.busted` file.

taintlint is looked for in this order: the `BSTACK_TAINTLINT` environment variable (the path of
its `dist/cli.js`), `node_modules/`, `npx`, and a `taintlint` checkout next to the repository.

## What this does not prove

Green here means the code parses, lints clean and passes its headless tests. It does **not** mean
the addon works in the game: the local Lua is usually 5.4 and the client runs 5.1, frames and
events are mocked, and taint only shows up in the live client. A change the player can see still
needs the in-game check: that is the **pull** skill. Report the two separately: "offline chain green" and "verified in-game"
are different claims.

## Excuses and red flags

| Excuse | Reality |
|---|---|
| "It is a one-line change" | One line is enough for a syntax error that stops the whole addon from loading. |
| "taintlint is not installed here, the rest is green" | `BLOCKED` is not green. Say which tool is missing. |
| "Those warnings were already there" | Then they are in the output of the last run too. Compare; do not assume. |

Red flags: a commit after a `FAIL`; "all green" reported with a stage `BLOCKED` or `SKIP` left
unmentioned; the chain run through a subagent that summarizes it.
