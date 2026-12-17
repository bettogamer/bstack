---
name: ready-check
description: Runs the offline verification chain of a WoW addon (luac -p, luacheck, taintlint, tests) with one script and returns a short verdict. Use before every commit, after editing Lua, before asking for an in-game test, and when asked to "verify", "run the chain", "check the addon" or for a "ready check".
---

# Ready check (offline chain)

One script runs the whole chain. It prints a line per stage, only the lines that fail, and a last
line, `Verdict:`, that says what the result allows. Do what that line says.

```
node "${CLAUDE_SKILL_DIR}/scripts/ready-check.js"
```

Run it yourself, from anywhere inside the addon repository. Do not delegate it to a subagent.

- After editing a few files, check just those: add the paths as arguments
  (`... ready-check.js Addon/core/Engine.lua`). luac and luacheck then run on those files only.
- One or more stages: `--only luac,luacheck` (stages: `luac`, `luacheck`, `taintlint`, `tests`).
- Before a commit, run it whole, with no arguments.

When you report the result, name every stage that is `BLOCKED` or `SKIP`: neither one ran.

Green means the code parses, lints clean and passes its headless tests. It does not mean the addon
works in the game. A change the player can see still needs the **pull** skill; report "offline
chain green" and "verified in-game" as two separate claims.
