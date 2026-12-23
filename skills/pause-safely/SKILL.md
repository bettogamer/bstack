---
name: pause-safely
description: Use when the owner says "cerremos", "pausa", "sigo mañana", "relevo", "handoff" or "wrap up", or when the notice of a large session says to stop. Leaves one note the next session picks up from, on this machine or another, with only what no record of the change already holds.
---

# Pause safely

The session stops before its work is done. The one that goes on starts from the records, which
`next.js` reads to it, and from one note. The note holds what the records cannot: what was said
and never written, what waits for the owner, what nobody verified, what to know before touching.

## 1. Stop where nothing is half done

Finish the step in progress, or leave it where its script can see it: a slice ends in its
commit, a review in its `record`, a proof in its verdict. Start nothing that cannot be undone
(a migration, a deploy, a merge) and launch no other agent.

## 2. Ask what is already known

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/pause.js" start --repo <the repository the session is in>
```

When the change is in a copy of its own, give the copy as `--repo`, here and in step 4: the note
is named after the branch that folder is on. With two changes under way, one note for each.

What it prints under "The records already say this" stays out of the note. Each loose end says
what to do with it: do that now. Work that is half done is not committed to leave the tree
clean; its files are named in the note with what is missing. If the owner goes on at another
machine, ask whether they want it in a commit.

## 3. Go back over the conversation, once for each part

| Part | It is in the conversation as |
|---|---|
| Said and not written | The owner chose between options, corrected you, said how they want something or what not to do, and no spec, commit, decision record or memory holds it. The test: would the next session ask them again, or do the opposite? |
| Waiting for the owner | A question you asked and they did not answer; something you proposed and they did not say yes to; a finding answered `owner`; a note of a walk they have to decide. Each with what you recommend. What has an ID goes by its ID alone |
| Not verified | What you said works and did not run; what a builder saw alone and nobody else did; what was only read in the code; a test that failed once and passed when run again; a criterion that needed no code because an earlier commit already met it. Work no criterion asks for and nobody did goes here too, written as what nobody has checked today |
| Before touching | What is true outside the repository and the next session cannot see: a migration applied or not, something deployed, a variable set by hand, a server left running, a file put away. And the traps: the command that looks right and breaks something |

A decision that has a record of its own goes there, not here: one of this change in its spec
(`write-spec`), one that outlives the change in a decision record (`record-decision`). The note
then only says it is there.

## 4. Write the note, check it, commit it

Write it at the path `start` gave: the first line as given, then the four titles as given, in
English; under them, the owner's language. One line per thing, with the file, the commit or the
ID where the rest is. A part with nothing to say says "nothing".

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/pause.js" check --repo <the repository the session is in>
```

What it refuses, fix in the note or in the working tree; do not write around it. When it
passes, commit the note alone and end your answer with the line it gives, and nothing after.

No summary of what was done goes in the note or in your answer: the owner reads the line, and
the next session reads the records.
