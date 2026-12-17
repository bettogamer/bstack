---
name: post-wipe
description: The procedure for fixing a bug in a WoW addon. Use when the owner pastes a Lua error or BugSack stack trace, reports that something behaves wrong in the game, or asks to "fix", "debug" or "triage" a bug, or for a "post-wipe".
---

# Post-wipe (fix a bug)

You own this bug: you diagnose it, fix it and verify it. Every line you change traces to evidence;
a guard that "might help" does not ship.

Follow the steps in order. Copy them to your task list before starting.

## 1. Read the error exactly

From the message, the stack and the locals: the file, the line, the operation that failed. The
wording tells you the class:

| The message says | Class | Consequence |
|---|---|---|
| `a secret ... value`, `ForceTaint_Strong` | Secret value (12.0+) | The value exists but cannot be operated on. |
| `forbidden object`, `Can't measure restricted regions`, `cannot be accessed when secret` | The call itself throws | There is no value to guard. Only `pcall` helps; `issecretvalue` does not. |
| `attempt to index`/`call` a nil value | Usually a cascade | Something earlier did not run. The crash line is the symptom. |
| `ADDON_ACTION_BLOCKED`, `Interface action failed because of an AddOn` | Protected action or combat lockdown | A secure frame was touched from insecure code or in combat. |

## 2. Reproduce it before you fix it, without the owner when you can

- **Logic with a headless path:** write the failing test first, with the mocks the repository
  already has. It must fail for the reported reason before you touch the code.
- **State that persists:** write a throwaway reducer that loads the SavedVariables file
  (`loadfile(path, "t", {})`), aggregates by key or date and prints a summary. Never read the file
  whole.
- **Only the live client shows it:** add instrumentation that dumps to the addon's SavedVariables
  or uses its self-test command, deploy, and ask the owner for ONE short run. Say exactly what to
  do and which values you expect.

## 3. Find the root cause

It is the first place the code did something it should not. It is rarely the line that crashes.

- Trace backwards from the bad value: what should have defined it, and what stopped that? A file
  that aborts early (a dependency guard, an early `return`) leaves tables and functions nil, and
  the error surfaces several files later. Check the load order in the `.toc`.
- List the candidate causes and eliminate them with evidence until one survives: a cascade from an
  upstream abort, a secret value or taint, a client API that changed, missing or malformed data, a
  library conflict (another copy of a LibStub library won), something else.
- For an API question, do not trust memory. Check `related-addons/`, then wow-ui-source, then
  warcraft.wiki.gg, or send `loremaster`.

## 4. Decide whether a guard is the fix

Ask whether the state that triggered the error is **legitimate**.

- **It is legitimate** (a secret value, a unit that does not exist, data that has not arrived
  yet): handle it where the code broke. For a secret value, `issecretvalue` goes before ANY test
  of the value, including `if v then` and `not v`; guard only the arguments you operate on; give a
  fallback that degrades without breaking. For a critical operation add `pcall` as well.
- **It should never exist** (a nil because a module did not load, a table half-built): a check at
  the crash line hides the bug. Find what produced the state and fix that.

## 5. Make the smallest change, then fix the pattern

Ship the smallest change the evidence justifies. Then search for the same fault elsewhere in the
addon and fix every instance, or list the ones you left and why.

## 6. Verify

The failing test from step 2 now passes. Run the **ready-check** skill, whole. If the player can
see the change, run the **pull** skill. If you could not verify on the surface where the bug
appeared, say so: "inconclusive" is not a pass.

## 7. Leave it harder to repeat

- If a check could have caught it (a lint rule, a test, a hook), add the check, not advice.
- If it is a fact about the client (a new secret value, an API that throws), record it where the
  project keeps those facts, with the API, the symptom and the mitigation.

## Reply

What was broken, the root cause (separated from the symptom), the fix, and how you verified it.
Mark each claim **measured**, **inferred** or **guess**. Paste the failing-then-passing test output.
