---
name: phase
description: The procedure for working one phase of a milestone plan, from opening it to recording the verdict of its test. Use when the owner says to start, continue or close a phase ("start P3", "arranca P3", "sigue con P2"), asks where the milestone stands, or when a test of a phase has just been answered and its verdict must be recorded.
---

# Phase

A phase ends in something the owner can watch working. Its state lives in the plan and only
`phase.js` writes it: never edit the state column or the verdicts table by hand.

Run the script from the repository. Every command below is this one with different words:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" status
```

If it finds no plan, this repository does not work by phases: say so and work without this
skill. Writing a plan is the **plan** skill.

One phase per session. Follow the steps in order and copy them to your task list.

When the platform has its own procedure for building a change (in a web project, `write-spec` and
then `build-from-spec` to `open-pr` of bstack), step 3 is that procedure and takes the sessions it
says. The phase is built when its change landed, not when the code was written.

## 1. See where the milestone stands

`phase.js status`. Do not rebuild the state from the plan, the commits or memory. If the owner
named no phase, propose the one the script names.

## 2. Open the phase

`phase.js open P3`. If it fails, stop and report the list it printed, as it is. Do not go
around a blocker.

If it passes, work from the contract it prints. Read `AGENTS.md`, and another section of the
plan only when the contract points to it by name.

## 3. Build

- **The uncertain part goes first.** If the contract names a doubt, settle it before the rest,
  with the smallest code that answers it.
- **The "out" list is a wall.** Something useful that is not in the contract goes to the owner
  as a note at the end, not into the code.
- **The phase grows past its contract:** stop and propose splitting it into two phases, each
  with something to watch. Do not widen the contract yourself.
- The phase is built when what the fourth column of the table says can be seen.

## 4. Mark it built

1. Run the repository's own verification, whole, until it is green (in a WoW addon, the
   **ready-check** skill; in a web project the delivery already asked for it).
2. `phase.js set P3 built`.
3. Commit the code and the plan together.

## 5. Get it tested

Ask for the real test now, in this session, with the procedure of the platform (in a WoW
addon, the **pull** skill; in a web project, the owner looks at it deployed, as the last step
of **deliver** says). End the turn after asking.

## 6. Record the verdict

When the owner answers, and after the verdict line the test procedure asks for:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" verdict P3 pass --client "<client and version tested>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" verdict P3 fail --client "<client and version tested>" --note "<what failed>"
```

- `pass` only when every step showed what was expected.
- After a `fail`, fix it in this session with the repository's bug procedure (in a WoW addon,
  **post-wipe**; in a web project, **fix**), commit, ask for the test again, and record the new verdict as a new row.
- `waived` is the owner's word, never yours: `verdict P3 waived --note "<their reason>"`.

Commit the plan with the new row. End the session with one line: the phase `verdict` names,
and in a web project the step and model from the `next` script of bstack ("Next session:
P5, write-spec, on fable"); the owner picks the model before opening it. Do not open it here.
