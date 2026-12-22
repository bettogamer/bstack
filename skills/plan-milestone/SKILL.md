---
name: plan-milestone
description: Use when the owner wants to think about what to build next, brings an idea or a feature that needs more than one session, asks to plan or scope a milestone, or when an existing plan must be re-cut or changed after it was signed. The procedure for turning an idea into a signed milestone plan, cut into phases the owner can watch working.
---

# Plan

A plan holds what was decided, what is left out and the phases. `phase.js` checks it and
writes the signature.

Every command below is this one with a different word, run from the repository:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" status
```

Follow the steps in order and copy them to your task list. Write no product code in this
session, except a prototype (step 4).

## 1. Read before asking

Read `AGENTS.md`, the code the idea touches, `phase.js status` and the decisions on record
(`adr.js list`, same folder). Never ask the owner what these, the docs or a search can answer.

## 2. Attack the premise

An idea that fits in one session needs no plan: say so and stop.

The first question is the scope, also when you re-cut a plan that exists: **what is the
smallest cut of this that is worth releasing?** Name it and make it the recommended answer.
Recommend "all of it" only with a reason why nothing smaller is worth shipping.

## 3. Interview in rounds

Ask related questions together, with the question tool when there is one (`AskUserQuestion`).
Put your recommended answer first, with the reason in a line. After each round, write what is
now decided in three or four lines.

Ask only what changes the cut, the order or the scope. Stop when you can write the four
contract lines of every phase without guessing. What is still unknown goes to step 4.

## 4. Sort what is left unknown

Each open doubt is one of four kinds, and each has one way out:

| Kind | Way out |
|---|---|
| A fact (what an API returns, what the code does) | You find it: read, search, or measure it with a probe. |
| A fact only the real application can show (it costs the owner a test) | Gather them all into **one** probe test, before the signature. |
| A decision that is the owner's (scope, behaviour, wording) | Ask. Never close it yourself. |
| How it will look or feel in use | A throwaway prototype in the real application, on its own branch. |

The prototype answers one doubt with the least code that shows it. Never merge it: only the
decision reaches the plan.

## 5. Cut into phases

- **Vertical.** Each phase crosses every layer it needs and ends in something the owner can
  watch. "The data model", "the core", "the settings page" with nothing behind it are layers.
- **The first phase is the thinnest path end to end**: ugly, incomplete, and real.
- **Then the most uncertain.**
- **One session each.** Split a phase whose name needs an "and", that touches more than
  about five files, or whose "shows" lists two unrelated things. In a web project a phase is
  one change, with one spec: split the one that would need two.

Show the owner the cut before writing the document: a table of ID, name and what shows, then
which phase is the largest and why it is not split, and every doubt that stays open with the
phase it waits in. Iterate until they agree.

## 6. Write the plan

Copy the shape of `${CLAUDE_SKILL_DIR}/template.md` into a file under `docs/` or `docs/plan/`,
in the language the repository writes its docs in.

Re-cutting an existing plan: write a new file from the decisions and the scope the old one
holds. Leave its logs and test scripts behind.

## 7. Check, and ask for the signature

`phase.js check`. Fix what it lists and run it again until it passes. A decision without an
answer is the owner's: ask, and leave the row empty until they answer. A decision that will
outlive this milestone gets its record, by the `record-decision` skill: most rows do not pass its bar. Then
commit the plan, show the owner the phases table, the out-of-scope list and the records you
wrote, ask them to sign, and end the turn.

When the owner says they sign: `phase.js sign`, and commit. Do not open the first phase in
this session.

## 8. Changing a signed plan

Change only `planned` phases. Rewrite the rows and contracts that changed, say in one line
what moved and why, run `check`, and ask for the signature again. Never widen a phase that
is open: add a new phase.
