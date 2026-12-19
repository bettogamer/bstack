---
name: next
description: Says which step of the web ritual comes next and opens it, from the records of the change and not from memory, and says which route a new piece of work takes. Use when the owner says "continua", "sigamos", "retomemos", "go on" or "next" without naming a step, asks where things stand or what comes next ("en qué nos quedamos", "qué sigue", "cuál es el estado"), or brings work without saying how to do it.
---

# Next

Nobody has to remember where a change stands: every step leaves a record, and a script reads
them. You do not work out the step from the conversation, from a note of an earlier session or
from what the owner last said.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/next.js" --repo <the repository the session is in>
```

## A change is under way

The last line starting with `Next:` names a skill and why. Open that skill and follow it; do
not redo the steps the lines above it show as done. When it says nothing is next until the
owner asks, say where the change stands in two lines and stop. When what the script says and
what the owner asks differ, tell them what the records say before doing either.

## A branch nobody here built

The records of a change stay in the copy of the repository that built it; only what landed
travels, as a `Landed:` line in the spec. When the script says the branch carries commits that
no record of this copy explains, it may be a change built on another machine. Do not open a
build on it, and do not rebuild its records by running the steps again: tell the owner what
the script says and ask what the branch is.

## New work

`Next: NONE` means nothing is under way. Match what the owner brought:

| It is | Route |
|---|---|
| A feature, or a change a user will notice | `define`. When the owner has approved the spec, in a new session: `build`, then `review`, `verify` and `deliver` in that same session |
| An idea that needs more than one change: several specs, weeks of work, an iteration | `plan`, of the core. It cuts the idea into phases the owner signs; each phase is then one change, opened with `define` (next section) |
| The owner says a pull request was merged, or asks to merge | `deliver` |
| A question, or something to find out | `investigate`, of the core. No branch, no records, no pull request |
| Something broken in code that already landed, or a change so small that the owner's sentence is its whole contract (a text, an order, a size) | `fix`, in this session. Its script refuses what outgrows it; never write a spec after the code to get a change through |
| Something a review or a walk found in a change still being built | `build`, as one more slice of that change. Not `fix` |
| Something that works and is too slow | `define`, after telling the owner that this ritual has no route of its own for it. Measure before defining, with `investigate`: today's figure, the data it was taken with and how go into the spec, and the criterion carries the figure to reach ("with 5,000 rows the list shows in under a second"). No step of the ritual times anything: after the build, measure again the same way and give the owner both figures before `deliver`. Not `fix`, however small the cure: it has nowhere to keep the first figure and a test of time is not an honest red |
| A change no user should notice: a refactor, a dependency raised | `define`, after telling the owner the same. The criteria are what must stay as it is: the main paths through what moves, as a user sees them today, each proven by a walk (a test that passes before the change has no red for `build.js`). The spec names what moves by what it does, not by file. Tests that pin today's behaviour are written and seen green before anything moves. Not `fix`: its size limit refuses it |
| Anything that is not code of the product (material from a client, a tracker, a message to send) | The project's own skills. This ritual does not apply |

When it fits two rows, or none, ask the owner which; do not pick the lighter one. What stores
new data, changes a contract others call, or needs the owner to choose between designs is a
feature, however few lines it takes.

## When the project has a plan

A line starting with `Plan:` says how far the plan is, which phases wait for the owner's verdict
and which one is the next to define. It is the answer to "what is left?" and "what can we work
on meanwhile?": read it out, do not rebuild it from the plan or from memory.

- `Next: define - P3 ...`: open the phase with the `phase` skill of the core (its step 2,
  `phase.js open P3`), then `define` from the contract it prints.
- `Next: phase - P3 landed ...`: the change is in and the plan does not know. The `phase` skill
  of the core from its step 4, before anything else.
- `Next: nothing until the owner says how it went`: phases wait for the owner to look at them
  deployed. Say which, and what each one should show. Do not open another to keep busy.
- `Next: plan - ... is not signed`: the signature is the owner's.

Only `phase.js` writes the state of a phase. A cell of the plan is never edited to match what
the records say.

## Sessions

- Defining and building happen in different sessions: the one that interviewed the owner is
  full of what was discarded.
- A fix is one session, from the report to the pull request.
- A phase of a plan is defined in the session that opened it, and built in another.
- From `build` to `deliver` the session stays the same. If it grows past the size the core
  warns about, open a new one: this script tells it where to go on.

## Models

The five agents of this layer name their own model. When `.claude/bstack-web.json` of the
project names another under `models` for an agent (`builder`, `verifier`, `standards-reviewer`,
`spec-reviewer`, `bug-hunter`), pass that one when you launch it. The model of the session is
the owner's: when the script prints a `Model:` line and the session runs on another, say so
once, before starting.

## When the project has no `.claude/bstack-web.json`

It is needed when the product is another repository than the one sessions open in, or to see
specs nobody has built yet. Three keys, all optional, paths relative to the repository that
holds the file:

```json
{ "product": "../shop", "specs": "docs/specs", "models": { "define": "fable", "build": "opus" } }
```

Take `product` and `specs` from the recipes `build-<app>` and `define-<app>`; do not guess them.
