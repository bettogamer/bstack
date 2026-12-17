---
name: phase
description: The procedure for working one phase of a milestone plan, from opening it to recording the verdict of its test. Use when the owner says to start, continue or close a phase ("start P3", "arranca P3", "sigue con P2"), asks where the milestone stands, or when a test of a phase has just been answered and its verdict must be recorded.
---

# Phase

A phase is a vertical slice of a milestone: it ends in something the owner can watch working.
Its state lives in the plan and only `phase.js` writes it. You never edit the state column or
the verdicts table by hand, and you never sign the plan here: the signature is the owner's
yes, and the **plan** skill records it.

Run the script from the repository. Every command below is this one with different words:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" status
```

If it finds no plan with a phases table, this repository does not work by phases: say so and work
without this skill. Do not add the tables on your own: writing a plan is the **plan** skill.

One phase per session. Follow the steps in order and copy them to your task list.

## 1. See where the milestone stands

`phase.js status`. It lists the phases, how many are built and not tested, which to test and
which to open next. This is the whole answer to "where were we?": do not rebuild it from the
plan, the commits or memory. If the owner named no phase, propose the one the script names.

## 2. Open the phase

`phase.js open P3`. It fails unless the plan is signed, the working tree is clean, the phase is
planned and has a contract, and fewer than two phases are built and not tested.

- **It fails:** stop. Report the list it printed, as it is. Do not fix a blocker by going
  around it: a missing signature is asked for (and a plan that changed is re-signed through
  the **plan** skill), two untested phases are tested first, a dirty
  tree is the owner's work until they say otherwise.
- **It passes:** it prints the contract of the phase: what shows, what is in, what is out, what
  is uncertain. Work from that. Do not load the rest of the plan; read another section only
  when the contract points to it by name.

Then read what the repository tells agents (`AGENTS.md`) and nothing else until the code needs it.

## 3. Build

- **The uncertain part goes first.** If the contract names a doubt, settle it before the rest,
  with the smallest code that answers it.
- **The "out" list is a wall.** Something useful that is not in the contract goes to the owner
  as a note at the end, not into the code.
- **The phase grows past its contract:** stop and propose splitting it into two phases, each
  with something to watch. Do not widen the contract yourself, and do not finish "the easy
  half" silently.
- The phase is built when what the fourth column of the table says can be seen, not when the
  code is written.

## 4. Mark it built

In this order:

1. Run the repository's own verification, whole, until it is green (in a WoW addon, the
   **ready-check** skill).
2. `phase.js set P3 built`.
3. Commit the code and the plan together. The verdict will record this commit.

## 5. Get it tested

Ask for the real test now, in this session, with the procedure of the platform (in a WoW
addon, the **pull** skill). Built and not tested is a debt: the third phase will not open over
two of them. End the turn after asking.

## 6. Record the verdict

When the owner answers, and after the verdict line the test procedure asks for:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" verdict P3 pass --client "<client and version tested>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" verdict P3 fail --client "<client and version tested>" --note "<what failed>"
```

- `pass` only when every step showed what was expected. The phase becomes `verified`.
- `fail` leaves it `built`, so it still counts against the cap. Fix it in this session with
  the repository's bug procedure (in a WoW addon, **post-wipe**), ask for the test again, and
  record the new verdict as a new row.
- `waived` is the owner's word, never yours: `verdict P3 waived --note "<their reason>"`.

If the fix after a `fail` changed code, commit it before recording the next verdict. Then
commit the plan with the new row, and tell the owner what `phase.js status` says is next. Do
not open the next phase in this session.

## Excuses and red flags

| Excuse | Reality |
|---|---|
| "I know where we were, I'll skip status" | Memory and handoffs go stale. The table is the state. |
| "Open failed on a detail, I'll start anyway" | Each check is there because skipping it cost a milestone. Report it. |
| "I'll read the whole plan for context" | The contract is the context. The plan in every session is what filled them. |
| "While I'm here, I'll also do the next bit" | That bit has no contract and nothing to watch. Note it for the owner. |
| "I'll fix the state in the table by hand" | Then nothing the script says can be trusted. Use the command. |
| "It is built, the test can wait for the next phase" | Two untested phases stop the third. Ask now. |
| "The owner will not mind, I'll waive it" | A waiver without the owner's reason is a skipped test with a nicer name. |

Red flags: code written before `open` passed; a state or a verdict row typed by hand; a
`Signed:` line you wrote; a phase marked built on a red verification; a session that ends with
a phase built and no test asked for; a verdict reply with no row recorded.
