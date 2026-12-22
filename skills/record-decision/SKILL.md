---
name: record-decision
description: The procedure for recording why a decision was made, in a short architecture decision record, and for replacing one when the decision changes. Use when a decision is taken that will outlive the change it was taken in and that someone would later want to undo, when the owner says "ADR", "registra esta decisión" or "deja escrito por qué", when a decision on record is being reversed, or when `plan-milestone` or `write-spec` send a row of their decisions table here. Not for a rule of how to work, and not for asking why something is the way it is (that is `investigate`).
---

# ADR

The code says what the application does. A decisions table says everything that was decided in
one change. A record says **why**, for the few decisions that outlive their change. Most
decisions get none.

Every command below is this one with a different word, run from the repository:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/adr.js" list
```

## 1. The bar

Write a record only when all three are true:

1. **Hard to reverse**: changing it later costs real work.
2. **Surprising without context**: someone reading the code would wonder why, or would "fix" it.
3. **A real trade-off**: there was another way that a reasonable person would have taken.

And never for these, whatever the three say:

- A rule of how to work (language, commits, who pushes). It goes in `AGENTS.md`, where every
  session reads it.
- A decision that only matters inside its change. It stays in the decisions table of its plan
  or spec.
- A choice with no alternative worth naming. "We did the obvious thing" is not a record.

One decision per record. Two decisions are two records.

## 2. Whose decision it is

A record writes down a decision that was already taken: a row of a plan or a spec with its
answer, or something the owner said in this conversation. It needs no approval of its own.
Name each record you wrote in the message that asks for the signature or the approval, in a
line, so the owner can say no there.

A decision nobody has taken is not recorded: ask it first.

## 3. Write it

`adr.js list` first: the decision may be on record, or reverse one that is (step 4).

`adr.js new "<title>" --by <owner|agent> --from "<plan or spec, and the row>" --date <the day it
was decided>`. The title is the decision, not the topic: "Own accounts and sessions, no Supabase Auth", not "Authentication".

Under the `Decided:` line, one to three sentences: the context, what was decided, and why.
The why is the one that was given. When nobody wrote it down, ask the owner; a reason you
suppose is not a record.
Add "Considered options" only when a rejected one would be proposed again, and "Consequences"
only when one is not obvious. No status field.

A repository that already keeps records keeps its own shape: `new` says which record to copy
the sections from, and whether an index needs its row.

In `AGENTS.md`, the line that states the rule cites the record (`ADR-0003`). Then `adr.js check`,
and commit the record with the plan or the spec it comes from.

## 4. When a decision changes

Write the new record first; it names what is dropped and why ("we did X, and dropped it
because..."). Then `adr.js supersede <old> --by <new>`: the old one stays, marked, and the
script lists every place that cites it. Point each at the new one or remove it, until
`adr.js check` passes.

A decision that changes in part is rewritten whole in the new record, and the old one is
superseded whole. Never mark a section or a row of a record as no longer valid.

Never edit what a record decided. Fix a typo; a different decision is a new record.

When the repository is cited from another one (a product kept apart from its documents), add
`--also <that repository>` to `supersede` and `check`.
