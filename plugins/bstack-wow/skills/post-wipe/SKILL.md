---
name: post-wipe
description: The procedure for fixing a bug in a WoW addon. Use when the owner pastes a Lua error or BugSack stack trace, reports that something behaves wrong in the game, or asks to "fix", "debug" or "triage" a bug, or for a "post-wipe".
---

# Post-wipe (fix a bug)

After a wipe nobody pulls again blind: you find what killed the raid first.

You own this bug: you diagnose it, fix it and verify it. Every line you change traces to evidence.
A guard that "might help" is a hypothesis, not a fix, and it does not ship. Mark each claim in
your reasoning and in your reply as **measured**, **inferred** or **guess**.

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

## 2. Reproduce it without the owner when you can

- **Logic with a headless path:** write the failing test first, with the mocks the repository
  already has. It must fail for the reported reason before you touch the code.
- **State that persists:** do not theorize about SavedVariables. Write a throwaway reducer that
  loads the file (`loadfile(path, "t", {})`), aggregates by key or date and prints a summary, and
  look at the real state. Never read the file whole.
- **Only the live client shows it:** add instrumentation that dumps to the addon's SavedVariables
  or uses its self-test command, deploy, and ask the owner for ONE short run. Say exactly what to
  do and which values you expect, so the answer is a comparison and not an opinion.

Ask the owner to reproduce only when the first two cannot reach it, and say why.

## 3. Find the root cause

The root cause is the first place the code did something it should not, or failed to handle a
state it should handle. It is rarely the line that crashes.

- Trace backwards from the bad value: what should have defined it, and what stopped that? A file
  that aborts early (a dependency guard, an early `return`) leaves tables and functions nil, and
  the error surfaces several files later. Check the load order in the `.toc`.
- List the candidate causes, then eliminate them with evidence until one survives: (a) cascade
  from an upstream abort, (b) secret value or taint, (c) client API changed or removed, (d)
  missing or malformed data, (e) library conflict (another copy of a LibStub library, older or
  newer, won), (f) something else.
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

Guards, retries, swallowed errors and clamped values are the usual ways to hide a bug.

## 5. Make the smallest change, then fix the pattern

Ship the smallest change the evidence justifies. Then search for the same fault elsewhere in the
addon and fix every instance, or list the ones you left and why.

## 6. Verify

1. The failing test from step 2 now passes.
2. Run the **ready-check** skill, whole.
3. If the player can see the change, run the **pull** skill to ask for the in-game check. An "it compiles" or a green offline chain is not that check. If you could not verify
   on the surface where the bug appeared, say so: "inconclusive" is not a pass.

## 7. Leave it harder to repeat

- If a check could have caught it (a lint rule, a test, a hook), add the check instead of a
  paragraph of advice.
- If it is a fact about the client (a new secret value, an API that throws), record it where the
  project keeps those facts, with the API, the symptom and the mitigation.

## Excuses and red flags

| Excuse | Reality |
|---|---|
| "I can see the bug, I'll just fix it" | Reproduce first. A fix with no failing case is a guess. |
| "A nil check here stops the error" | It stops the message. If the state should never exist, the bug is still there. |
| "It is probably taint" | The message says so or it does not. Read it exactly. |
| "I'll add a guard everywhere to be safe" | Guard only what you operate on; a broad guard drops events that work. |

Red flags: a fix before a reproduction; a claim with no mark (measured, inferred, guess); "fixed"
reported from a green offline chain when the bug only shows in the game.

## Reply

What was broken, the root cause (separated from the symptom), the fix, and how you verified it,
with each claim marked measured, inferred or guess. Paste the failing-then-passing test output.
