---
name: whats-next
description: Use when the owner says "continua", "sigamos", "retomemos", "go on" or "next" without naming a step, says to start or continue a phase of a plan ("start P3", "arranca P3", "sigue con P2"), asks where things stand or what comes next ("en qué nos quedamos", "qué sigue", "cuál es el estado"), says to drop a change ("suéltalo", "descártalo", "ya no va"), or brings work without saying how to do it. Says which step of the workflow comes next and opens it, from the records of the change and not from memory, and says which route a new piece of work takes.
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

## A project that asks for a newer bstack

A line starting with `Version:` says the project asks for a newer bstack than the one on this
machine (`minimumVersion` in its `.claude/bstack.json`): what the project wrote for the newer one
is not read here. Tell the owner first, with the commands the line gives; updating is theirs to
do, and takes a new session. Until then `pr.js` delivers and merges nothing from this machine. Do
not lower the key and do not deliver another way.

## A note from the session before

A line starting with `Handoff:` names the note the session before left for this branch when it
stopped (the `pause-safely` skill writes it). Read it before opening the step: it holds what no
record does. What it says waits for the owner, ask them first. When nothing is under way and
the line quotes work the owner agreed to before that session stopped, that work is the step: open
the skill it names, after seeing in the log of the product that nobody did it since. When the
line says the branch of a note no longer exists, read what in it still waits for the owner, tell them, and delete the
file in a commit.

A line starting with `Learned:` names what a change whose branch is gone found that the recipes
lack, and that nobody passed to them. Do it now, as the `open-pr` skill says in what comes after
a merge.

## Notes of the walks nobody answered

A line starting with `Notes:` counts what the walks saw that did not stop a change and that
nobody answered, of any change. It does not come before the next step. When nothing is under
way, or the owner asks what is left, list them (`scripts/notes.js`) and ask together, for each
one, whether it is fixed or stays, with your recommendation. The ones to fix that share a cause
go in one `fix`; then `notes.js answer <ID> --fixed <commit>`. The ones that stay are
`--stays "<their reason>"`.

## A change in a worktree, and a build that waits

Every copy of the product made with `git worktree` keeps its own records, and the script reads
them all. A line starting with `Worktree:` says the change it names is in another folder: that
folder is `<product repository>` in every command of the step (`--repo`) and in what you give
each agent. The session does not move.

In a session opened in a copy, the script speaks of the change of that copy and of no other. Work
on nothing else there: a new change, the merge and the removal of a copy are for a session in the
folder its lines name. A `Project:` line says where the specs, the handoffs and the record of the
client are; what you write in them is committed there. When it says `Next: NONE` and there is no
`Handoff:` line, ask the owner what the copy is for: a spec that waits may be of another change.

One session can carry two changes. Then:

- Every message about one of them opens with its name, so the owner never has to guess which.
- What ends in the background for the other (a `watch`, a check) is one message, and you go back
  to the step you were in. A red pull request of the other is told and not taken up: the owner
  says whether it goes now or when this step closes.
- A change on top of a pull request that has not landed is only for one that needs its code.

A line starting with `Copies:` counts the copies of changes that landed, or that the owner said
to drop, and are still on disk. Tell the owner in one line at the end of your first answer of
the session, whatever is under way: how many, since when, and that one command removes them. It
does not wait for a quiet moment, because there is never one. Remove them only when they say so:
what git ignores in a copy goes with it.

A line starting with `Full check:` names changes that landed without the full check: nobody has
seen the whole product pass with them in. Run the command it gives and tell the owner what it
answers, in that same line at the end of your first answer. A red one is something broken in
code that landed: `fix`, when they say so. You do not run the full check here to pay it unless
they ask.

A build left on another branch is not always what comes next. When the signed plan puts a phase
that is still planned before the one it builds, the script says the phase of the plan and names
the build in an `Also:` line that says it waits. Do not switch to its branch to keep busy: the
owner ordered the plan that way.

## A change the owner drops

A change ends when it lands or when the owner says to drop it ("suéltalo", "descártalo", "ya no
va"). Never on your own: when you think one is dead (its fault was not there, other pull
requests already delivered it), say why and ask. When they say so:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" drop --asked "<the owner's words>" --repo <product repository, or the copy the change is in>
```

It keeps what was never committed as a patch, moves the records of the change to `dropped/` in
the git directory and deletes nothing that would be lost. From then on no script counts the
change as under way. Tell the owner what it printed, in one message:

- `Kept:` the files that were never committed, and where their patch is.
- `PR:` its pull request is still open. Closing it is theirs to ask for.
- `Branch:` the commits that no other branch and no remote holds. The branch stays; deleting it
  loses them, and that is theirs to say, by its name.
- `Stacked:` a change built on this one. Ask what becomes of it.
- `Spec:` the spec is still approved and will be offered again. Ask whether they dropped what it
  asks for or only this attempt.
- `Learned:` what the change found that the recipes lack may still hold. Pass it to them as the
  `open-pr` skill says in what comes after a merge.

Then do what its `Next:` line says: remove the copy (`worktree.js remove --repo <the copy>`, from
another folder), or switch the main checkout to the branch new work starts from. To get a change
out of the way you never delete a branch, remove a copy with `git worktree remove` or edit a
record by hand.

## A branch nobody here built

The records of a change stay in the copy of the repository that built it; only what landed
travels, as a `Landed:` line in the spec. When the script says the branch carries commits that
no record of this copy explains, it may be a change built on another machine. Do not open a
build on it, and do not rebuild its records by running the steps again: tell the owner what
the script says and ask what the branch is.

## New work

`Next: NONE` means nothing is under way. Unless the `Handoff:` line names work the owner already
agreed to, match what the owner brought:

| It is | Route |
|---|---|
| A feature, or a change a user will notice | `write-spec`. When the owner has approved the spec, in a new session: `build-from-spec`, then `run-checks`, `code-review`, `prove-it-works` and `open-pr` in that same session |
| An idea that needs more than one change: several specs, weeks of work, an iteration | `plan-milestone`. It cuts the idea into phases the owner signs; each phase is then one change, opened with `write-spec` (next section) |
| The owner says a pull request was merged, or asks to merge | `open-pr` |
| A question, or something to find out | `investigate`. No branch, no records, no pull request |
| Something broken in code that already landed, or a change so small that the owner's sentence is its whole contract (a text, an order, a size) | `fix`, in this session. Its script refuses what outgrows it; never write a spec after the code to get a change through |
| Something a review or a walk found in a change still being built | `build-from-spec`, as one more slice of that change. Not `fix` |
| Something that works and is too slow | `write-spec`, after telling the owner that this ritual has no route of its own for it. Measure before defining, with `investigate`: today's figure, the data it was taken with and how go into the spec, and the criterion carries the figure to reach ("with 5,000 rows the list shows in under a second"). No step of the ritual times anything: after the build, measure again the same way and give the owner both figures before `open-pr`. Not `fix`, however small the cure: it has nowhere to keep the first figure and a test of time is not an honest red |
| A change no user should notice: a refactor, a dependency raised | `write-spec`, after telling the owner the same. The criteria are what must stay as it is: the main paths through what moves, as a user sees them today, each proven by a walk (a test that passes before the change has no red for `build.js`). The spec names what moves by what it does, not by file. Tests that pin today's behaviour are written and seen green before anything moves. Not `fix`: its size limit refuses it |
| Anything that is not code of the product (material from a client, a tracker, a message to send) | The project's own skills; in a project with a client, what arrives from them is `client-said` and what goes out to ask them is `ask-client`. This ritual does not apply |

When it fits two rows, or none, ask the owner which; do not pick the lighter one. What stores
new data, changes a contract others call, or needs the owner to choose between designs is a
feature, however few lines it takes.

## When the project has a plan

A line starting with `Plan:` says how far the plan is, which phases wait for the owner's verdict
and which one is the next to define. It is the answer to "what is left?" and "what can we work
on meanwhile?": read it out, do not rebuild it from the plan or from memory. A line starting with
`First:` names a phase that landed and that the owner has not judged: ask for that verdict in
your first answer, whatever the session was opened for.

The `Next:` line of a plan says what to open and from which step. One needs more than it says:
on `Next: nothing until the owner says how it went`, say which phases wait and what each one
should show, and do not open another to keep busy.

Only `phase.js` writes the state of a phase. A cell of the plan is never edited to match what
the records say.

### Opening a phase

One phase per session. When the owner names none, propose the one `status` names:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" status
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" open P3
```

`status` is where the milestone stands: do not rebuild it from the plan, the commits or memory.
If `open` fails, stop and report the list it printed, as it is; do not go around a blocker. If
it passes, the contract it prints is the request: read `AGENTS.md`, and another section of the
plan only when the contract points to it by name. The contract goes to `write-spec`.

- **The uncertain part goes first.** If the contract names a doubt, settle it before the rest,
  with the smallest code that answers it.
- **The "out" list is a wall.** Something useful that is not in the contract goes to the owner
  as a note at the end, not into the code.
- **The phase grows past its contract:** stop and propose splitting it into two phases, each
  with something to watch. Do not widen the contract yourself.

## Sessions

- Defining and building happen in different sessions: the one that interviewed the owner is
  full of what was discarded.
- A fix is one session, from the report to the pull request.
- A phase of a plan is defined in the session that opened it, and built in another.
- From `build-from-spec` to `open-pr` the session stays the same. If it grows past the size the core
  warns about, `pause-safely` closes it and a new one goes on: this script tells it where.

## Models

A line starting with `Model:` names the model the session of `write-spec` or of `build-from-spec`
runs on, and the one to use when that one is not available. When this session is on neither,
tell the owner before starting; they change it, you do not.
A session that stops before that step (a spec approved, a verdict recorded, a session past its
size) ends with the line the `Model:` line gives, so the owner opens the next one on that model.

The model of an agent is said by the `start` of its step, in a `Launch:` line, when somebody
changed it. `setup.js models` shows who names each one.

## When the script prints a `Setup:` line

The project has no `.claude/bstack.json`: bstack says nothing when a session opens there and
holds none of its pull requests to a check, a review and a proof. Tell the owner in one line.
`/bstack:setup-project` writes the file, and it is theirs to type.
