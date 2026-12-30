---
name: fix
description: Use when the owner reports something broken in code that already landed ("no funciona", "sale mal", "falla al", "arregla", "corrige", "fix"), or asks for a small change to what exists (a text, an order, a size). The short route for a fix or a change small enough that the owner's sentence is its whole contract. No spec and no approval. A reproduction seen failing, the cause, the least code, one reader, and a pull request the owner merges. Not for what a review or a walk finds in a change still being built: that goes back to `build-from-spec` as a slice.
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
start from, the command that runs one test at each level), `proof-<app>` and `pr-<app>`.
On a branch of its own, from the base the recipe names. When the project says
`"worktree": "always"` in `.claude/bstack.json`, or another change is under way in the checkout,
the fix gets a copy of its own first, and the copy makes the branch:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/worktree.js" add --branch <branch> --base <base> --remote <remote> --project <the repository the session is in> --repo <product repository>
```

The base and the remote are the ones of the recipe `pr-<app>`. Make the copy ready as the recipe
`build-<app>` says (its section on a copy) before the first test. The folder it printed is
`<product repository>` from here to the merge, in every command and in what you give each agent.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" fix --asked "<the owner's words>" \
  --expect "<what must happen instead, with their values>" --proof <unit|integration|e2e|walk|owner> \
  --project <the repository the session is in> --repo <product repository>
```

- `--asked` is what they wrote, not your summary of it.
- One `--expect` for each thing that must be true afterwards, up to three. `--proof` is the
  level of the test that can reproduce it. What the owner saw in the running product adds its
  word (`walk + e2e`): `walk` where an agent can walk it, `owner` in an addon, where only they
  can. That word alone when only the screen can show it (a size, a colour).
- Say to the owner, in one line, what you wrote in `--expect`, and go on without waiting for
  an answer.
- `fix` prints a `Knowledge:` line: the file of what this technology adds to a fix. Read it now.
- `fix` prints `Learned:` lines: what this change and the others found that the recipes do not
  say yet. Read those files after the recipe. What you find the recipe lacks goes in the first
  one, one line under the name of its recipe, and not in the recipe.
- If what must happen is a choice (an error or a fallback, which of two texts), ask the owner
  that one question before opening. If their answer changes what users were promised and not
  only what was broken, it is a change: say so, and it goes through `write-spec`.
- When the script says another change is under way in this checkout, never move or remove that
  change's work to make room: the fix goes in a copy of its own, or waits where the project says
  `never`. If that change looks dead, say why and ask the owner: dropping it is theirs to say.
- A fix the owner says to drop (the fault was not there, they changed their mind) is closed with
  `build.js drop`, as the `whats-next` skill says in its section on a change the owner drops.
- When the script lists changes that landed in the last days and users are hitting the fault
  now, ask the owner one question before the reproduction: revert first, or fix forward? Say
  which change you think brought it and why, what the page of that pull request said about its
  door, and what a revert would take away from users. A revert is theirs to make or to ask for
  by name, the way `pr-<app>` says; you do not push one. Either way the fix goes on: a
  revert stops the harm, it does not find the cause.

## 2. Reproduce it

Write the test that fails the way the owner saw it fail, with their data and their steps, at
the lowest level that still reaches the fault:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" red --criterion F1 --repo <product repository> -- <command that runs only it>
```

Read the failure: it has to be the symptom they described, not another one nearby. A test
that passes here does not say the fault is gone where the owner saw it.

When it will not fail here, find what is different where it failed before you stop: the
`Knowledge:` file says where to look, in order.

Each of those ends in a reproduction or is ruled out by what you ran, and you say which. If
none reproduces it, stop. Tell the owner what you ruled out and the one thing that would show
it next time (a line of log to add, the file, the account): adding that line is a change of
its own, and they decide. The fix stays open until they say to go on or to drop it. Do not read code to build a theory in place of a reproduction, and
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
- If a check could have caught it (a lint rule, a test, a rule of bstack), add the check in
  this fix, not a sentence of advice.
- After two fixes that did not hold, stop before the third: write down what both took for
  true, and test each of those before you touch the code again.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" green --criterion F1 --repo <product repository>
```

Commit the test and the fix; the commit message states the cause.

## 4. Close

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.js" --quick --repo <product repository>
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" close --repo <product repository>
```

The quick check is enough here: the whole product runs once, at the delivery. The pull request
runs the checks the project set for it, and nothing is merged before they are green; where the
project lands by a local merge, the full check of this machine runs then, in the background, and
the merge waits for it (`open-pr`, step 4). When `close` says the fix outgrew the route, do not trim the change to fit.

## 5. One reader

The `code-review` skill from its step 2, with `--axes bugs --criteria <the file `fix` printed>`, and
only `bstack:bug-hunter` in step 3. Answer every finding as that skill says. A finding you
fix gets its own failing test; then the quick check and `close` again.

## 6. Prove the reported case

Only when a criterion names `walk` or `owner`: the `prove-it-works` skill from its step 3, with
the same criteria file and `check.js --quick` in place of the full check. What gets proven is
the case the owner reported: an acceptance-tester walks it, or in an addon the owner walks a
script of the bench. A FAIL means what they saw is still there: back to step 3, to the cause.

## 7. Deliver

The `open-pr` skill from its step 2. The page it writes opens with what the owner asked and
what you understood. From there the fix is any other pull request: watch its checks in the
background, and merge only when the owner asks.
