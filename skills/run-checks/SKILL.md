---
name: run-checks
description: Use when code was edited and before a commit, a review, a proof or a pull request, or when the owner says "check", "corre los checks", "pasa la cadena", "run the checks" or "ready check". Runs the check of the project with one script, whatever its technology, and records which code passed it.
---

# Run the checks

One script runs the check of the project: the `check:full` of a web project, the chain of an
addon (`luac -p`, luacheck, taintlint, tests), or the command the project names. Its last line,
`Verdict:`, says what the result allows. Do what that line says.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.js" --repo <product repository>
```

Run it yourself, never through a subagent. A long one runs in the background.

- `--status` runs nothing: it says whether the code as it is now already passed.
- `--quick` closes a fix (the `fix` skill) and nothing else. In an addon it is the same chain.
- In an addon, after editing a few files, add their paths (`... check.js Addon/core/Engine.lua`):
  luac and luacheck look at those alone. `--only luac,luacheck` runs only those stages. A part
  of the chain leaves no record, so it runs whole before a commit, a proof and a pull request.

In a project that says what the check of one change is (`check.change` in `.claude/bstack.json`),
the script runs that and not the full check: what always runs (the quick check), and the tests
the change wrote or edited, each kind by the command the project gives it. That is what closes a
change, the way a person runs the tests they have just written. The whole product runs once for
each change, when it is delivered (`open-pr`), and not each time its code moves.

- Outside a copy made by `worktree.js`, add `--base <remote>/<base branch>`: what the change
  departs from. Without it nothing says what the change touches, and the full check runs.
- `Change:` says which files it read, or why the full check ran all the same: no base, or a file
  the project calls shared.
- `Ran:` and `Not run:` say what ran and what was left out. When you report, say what was not run.
- `Tests not run:` names tests of the change that no rule says how to run. Tell the owner: one
  rule for that kind of test is theirs to write. You do not write it, and you do not write a rule
  that maps folders of the product to tests: the project names its tests, never its code.
- `--full` runs the full check whatever the project says. It is not what closes a change: it runs
  once at its delivery, in the background (`open-pr`, step 4), on the base branch to pay what
  landed without it, and before anything is published. When you think a change reaches further
  than its own tests show (a rule every screen reads, a shared component), say so to the owner
  and run it before the review: it is green for the code, whenever it ran.

In a project that lists its ports (`ports` in `.claude/bstack.json`) the script gives what it
runs the ports of the copy it runs in: write no port in front of the command. When a `Ports:`
line says a program holds one, the full check did not run. Stop that program only when this
session started it, by its pid; otherwise wait for it, or tell the owner which program it is.

When you report, name every stage that was blocked or skipped: neither one ran.

A `Missing:` line says the machine lacks taintlint, the stage of an addon that looks for secret
values and taint. The check passes without it. Tell the owner once in the session, with the
command the line gives, and go on: you do not install it, and you do not ask again when they
say no. Every report of that check says "without taintlint".

A `Warnings:` line says taintlint gave warnings: lines that may break in the game when the value
they read is secret. The check passes with them, and they are listed under `--- taintlint`. When
you report, say how many there are and name the ones in files this change edited.
`taintlint explain <rule>` says what a rule means.

A green check says the code passes what a machine can run. It does not say the change works:
that is `prove-it-works`. Report "check green" and "proven" as two claims.
