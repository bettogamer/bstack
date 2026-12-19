---
name: fix
description: The short route for a fix or a change small enough that the owner's sentence is its whole contract. No spec and no approval. A reproduction seen failing, the cause, the least code, one reader, and a pull request the owner merges. Use when the owner reports something broken in code that already landed ("no funciona", "sale mal", "falla al", "arregla", "corrige", "fix"), or asks for a small change to what exists (a text, an order, a size). Not for what a review or a walk finds in a change still being built: that goes back to `build` as a slice.
---

# Fix

What the owner said is the request, and the reproduction is the contract: it failed like this,
it no longer does. Nobody approves anything before the code, so the page of the pull request
opens with their words and how you understood them, and the merge is the one gate. One session,
and you write the code yourself: a fix is small or it is not a fix.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" --status --repo <product repository>
```

Copy the steps to your task list.

## 1. Open, before any code

The recipes are the ones of the project: `build-<app>` (how branches are named and what they
start from, the command that runs one test at each level), `verify-<app>` and `deliver-<app>`.
On a branch of its own, from the base the recipe names:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" fix --asked "<the owner's words>" \
  --expect "<what must happen instead, with their values>" --proof <unit|integration|e2e|walk> \
  --project <the repository the session is in> --repo <product repository>
```

- `--asked` is what they wrote, not your summary of it.
- One `--expect` for each thing that must be true afterwards, up to three. `--proof` is the
  level of the test that can reproduce it; add `walk` (`walk + e2e`) when the owner saw it in
  the application, and `walk` alone when only the screen can show it (a size, a colour).
- If what must happen is a choice (an error or a fallback, which of two texts), ask the owner
  that one question before opening. If their answer changes what users were promised and not
  only what was broken, it is a change: say so, and it goes through `define`.
- When the script says another change is under way in this checkout, make the fix in a worktree
  as it tells you. Never move or remove the other change's work to make room.
- When the script lists changes that landed in the last days and users are hitting the fault
  now, ask the owner one question before the reproduction: revert first, or fix forward? Say
  which change you think brought it and why, what the page of that pull request said about its
  door, and what a revert would take away from users. A revert is theirs to make or to ask for
  by name, the way `deliver-<app>` says; you do not push one. Either way the fix goes on: a
  revert stops the harm, it does not find the cause.

## 2. Reproduce it

Write the test that fails the way the owner saw it fail, with their data and their steps, at
the lowest level that still reaches the fault:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" red --criterion F1 --repo <product repository> -- <command that runs only it>
```

Read the failure: it has to be the symptom they described, not another one nearby. A test
that passes here does not say the fault is gone where the owner saw it.

When it will not fail here, find what is different there before you stop, in this order:

1. **Their data.** Read the rows and the files of the case where it happened, the way
   `deliver-<app>` says the deployed application is read. Most faults that "only happen in
   production" are a value no test has: an empty one, an old one, two that should be one.
2. **Their path.** The role, the device and size, the order of the steps, what was open in
   another tab, the version that is deployed (it may not be the code you are reading).
3. **Their logs**, at the time it happened.
4. **Time and company.** Two requests at once, a retry, a job that runs meanwhile, a clock in
   another zone. Make it fail by forcing the order, not by waiting for it.

Each of these ends in a reproduction or is ruled out by what you ran, and you say which. If
none reproduces it, stop. Tell the owner what you ruled out and the one thing that would show
it next time (a line of log to add, the file, the account): adding that line is a change of
its own, and they decide. Do not read code to build a theory in place of a reproduction, and
do not fix something nearby because it looks wrong.

## 3. The cause, then the least code

- Say the cause in one sentence before you edit: the first place the system did something it
  should not, which is rarely the line where it showed. If the reproduction does not point to
  it, write down three candidates with what each predicts, and rule them out by running, not
  by reading.
- A guard, a retry, a default or a caught error is a fix only when the state it handles can
  legitimately exist. If that state should never exist, find what produced it.
- Search for the same fault elsewhere, and fix every place or name the ones you leave.
- The smallest change the reproduction justifies. Nothing "while I am here".

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" green --criterion F1 --repo <product repository>
```

Commit the test and the fix; the commit message states the cause.

## 4. Close

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.js" --quick --repo <product repository>
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" close --repo <product repository>
```

The quick check is enough here: the full one runs in the pull request, and nothing is merged
before it is green. `close` refuses a fix that outgrew the route (its size, or a path the
project says a fix never touches). Then stop and tell the owner how big it is and why. Do not
trim the change to fit, and do not split it yourself.

## 5. One reader

The `review` skill from its step 2, with `--axes bugs --criteria <the file `fix` printed>`, and
only `bstack-web:bug-hunter` in step 3. Answer every finding as that skill says. A finding you
fix gets its own failing test; then the quick check and `close` again.

## 6. Walk the reported case

Only when a criterion names `walk`: the `verify` skill from its step 3, with the same criteria
file and `check.js --quick` in place of the full check. The verifier walks the case the owner
reported. A FAIL means what they saw is still there: back to step 3, to the cause.

## 7. Deliver

The `deliver` skill from its step 2. The page it writes opens with what the owner asked and
what you understood. From there the fix is any other pull request: watch its checks in the
background, and merge only when the owner asks.
