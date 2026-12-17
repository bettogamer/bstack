---
name: plan
description: The procedure for turning an idea into a signed milestone plan, cut into phases the owner can watch working. Use when the owner wants to think about what to build next, brings an idea or a feature that needs more than one session, asks to plan or scope a milestone, or when an existing plan must be re-cut or changed after it was signed.
---

# Plan

A plan is what was decided, what is left out and the phases, nothing else. It is short enough
to be read whole, and a script checks it before the owner signs. What was done lives in git;
test scripts, logs and handoffs do not go in it.

Every command below is this one with a different word, run from the repository:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" status
```

Follow the steps in order and copy them to your task list. No product code in this session,
except a prototype (step 4).

## 1. Read before asking

Read what the repository tells agents (`AGENTS.md`), the code the idea touches, and what
`phase.js status` says about a plan that is already open. Never ask the owner something the
code, the docs or a search can answer. Two plans open at once is a question for the owner
before anything else.

## 2. Attack the premise

The first question is always the same, also when you re-cut a plan that exists: **what is the
smallest cut of this that is worth releasing?** Name it, and make it the recommended answer
of the scope question. "All of it" is an option the owner may pick; you recommend it only with
a reason why nothing smaller is worth shipping. The owner tends to take the recommended
answer, so a lazy recommendation becomes the plan.

An idea that fits in one session is a single change and needs no plan: say so and stop.

## 3. Interview in rounds

Ask in rounds of up to four related questions, with the question tool when there is one
(`AskUserQuestion`). Every question carries your recommended answer first and the reason in
a line. After each round, write what is now decided in three or four lines, so a wrong
reading is caught at once.

Ask only what changes the cut, the order or the scope. Stop when you can write the four
contract lines of every phase without guessing. What is still unknown then is not a question
any more: it goes to step 4.

## 4. Sort what is left unknown

Each open doubt is one of three kinds, and each has one way out:

| Kind | Way out |
|---|---|
| A fact (what an API returns, what the code does) | You find it: read, search, or measure it with a probe. |
| A fact only the real application can show (it costs the owner a test) | Gather them all into **one** probe test, before the signature. |
| A decision that is the owner's (scope, behaviour, wording) | Ask. Never close it yourself. |
| How it will look or feel in use | A throwaway prototype in the real application, on its own branch. |

A measurable fact is never offered to the owner as a preference ("when do we measure it?").
It is put off into a phase only when it cannot be measured without the code of that phase,
and the contract says so. When the project ships to more than one target (two clients, two
platforms), the probe runs on each of them now: the second target is not a last phase.

The prototype answers one doubt with the least code that shows it, and the owner looks at it.
It is never merged and never grown into the feature: only the decision reaches the plan. A
design source the project keeps (a canvas, a mock-up) is not replaced by this; it is what the
prototype is compared with.

## 5. Cut into phases

- **Vertical.** Each phase crosses every layer it needs and ends in something the owner can
  watch. "The data model", "the core", "the settings page" with nothing behind it are layers.
- **The first phase is the thinnest path end to end**: ugly, incomplete, and real.
- **Then the most uncertain**, so a wrong assumption costs one phase and not the milestone.
- **One session each.** Split a phase whose name needs an "and", that touches more than
  about five files, or whose "shows" lists two unrelated things.
- IDs are `P1`, `P2`... in the order they will be built.

Show the owner the cut before writing the document: a table of ID, name and what shows, then
which phase is the largest and why it is not split, and every doubt that stays open with the
phase it waits in. Iterate until they agree. A list of names is not the cut.

## 6. Write the plan

Copy the shape of `${CLAUDE_SKILL_DIR}/template.md`, in the language the repository writes
its docs in. Keep the three markers and the state words as they are; header text is free.
The file goes under `docs/`.

- **Decisions:** one row each, with who decides and the answer with its date. An unanswered
  row is allowed while you work and blocks the signature; name it (`D7`) in the "uncertain"
  line of every phase that depends on it, so the phase does not read as settled.
- **Out of scope:** what a reader would expect and will not find.
- **Phases:** every state is `planned`. The fourth column is what the owner will see.
- **A contract per phase**, under `## P1`: four list lines for what shows, what is in, what
  is out and what is uncertain. "Nothing" is a valid answer; an empty line is not.

Re-cutting an existing plan: write the new file from the decisions and scope the old one
holds, and leave its logs and test scripts behind (they stay in git). Do not edit the old
plan into shape section by section.

## 7. Check, and ask for the signature

`phase.js check`. Fix what it lists and run it again until it passes. Then commit the plan,
show the owner the phases table and the out-of-scope list, ask them to sign, and end the turn.

When the owner says yes in their own words, and only then: `phase.js sign`, and commit. Do
not open the first phase in this session.

## 8. Changing a signed plan

A plan turns out wrong mid-milestone more often than not. Only `planned` phases change;
`built` and `verified` ones are history. Rewrite the rows and contracts that changed, say in
one line what moved and why, run `check`, and ask for the signature again: `sign` replaces
the date. Never widen a phase that is open; that is a new phase.

## Excuses and red flags

| Excuse | Reality |
|---|---|
| "I have enough to start, the rest will come up" | What comes up mid-phase costs a phase. Ask or prototype now. |
| "The first phase sets up the foundations" | Foundations show nothing. Build the thinnest thing that runs and grow it. |
| "The first phase does not depend on it, we can measure later" | A plan signed over a measurable doubt gets rewritten when the doubt lands. One probe test now. |
| "Everything in the old plan goes in" | That is the scope nobody questioned. Recommend the smallest release. |
| "This doubt is small, I'll pick the sensible option" | If it is the owner's decision, the sensible option is a recommendation, not an answer. |
| "I'll put the test steps in the plan so they are not lost" | The plan loaded in every session is what filled them. Steps belong to the test. |
| "They said it looks good, that is a signature" | Looking good is not signing. Ask for it by name. |

Red flags: a scope question whose recommended answer is "all"; an "uncertain" line a probe
could close today; a second target left for the end; a phase with nothing to watch; a question the code could answer; a decision row
you answered for the owner; prototype code on the main branch; a `Signed:` line written by
hand or before the owner said yes; a plan that grew past its ceiling; a phase opened in the
planning session.
