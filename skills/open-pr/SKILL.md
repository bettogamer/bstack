---
name: open-pr
description: Use when the walk of a change ends in pass or notes, when the owner says "deliver", "entrega", "abre el PR" or "fusiona", or when they say a pull request was merged. The procedure for delivering a change that was built, reviewed and walked, pushing its branch, opening the pull request with a page the owner can read in minutes, watching its checks, and merging only when the owner asks.
---

# Deliver

The change works on this machine and three agents that did not write it have said so. Delivering
is getting it in front of the owner as one page they can decide on, and then into the branch
that is deployed. The owner does not read the diff: they read the page, and they merge. So the
page says first what is theirs to decide, and nothing in it is written from memory.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/pr.js" --status --repo <product repository>
```

It answers 0 only for a change that landed. Copy the steps to your task list.

**Where the project lands its changes by a local merge** (`"land": "local-merge"` in its
`.claude/bstack.json`: one person who works alone, with no one to read a pull request) the steps
are the same and nothing leaves the machine. `open` takes no `--remote`, pushes nothing and
opens no pull request: it asks the records for the same things and leaves the page, which you
tell the owner. Step 4 watches no pull request: it is the full check of this machine, the one run
of the whole product the change gets. `merge` waits for it, merges the branch into the base
branch of this machine, and `landed` records it. The base is then ahead of its remote: the push is the
owner's to ask for, as always. You never run `git merge` for this, and you never open a pull
request the project does not ask for to get a check from GitHub.

## 1. Find the recipe

The recipe is a skill of the project named `pr-<app>`: the remote and the base branch, how
a title is written, how the merge is made, what to look at after it, what is never touched.
Look for it in `.claude/skills/` of the repository you are in and of the product repository. If
there is none, write it first (last section).

## 2. Write your part of the page

A file outside the repository with two parts and nothing else, at most 25 lines:

```markdown
## What changes

<the smallest drawing that explains the change>

## Door

Door: two-way
Blast radius: <what else this can break, in a few words>
```

- **The drawing** is one of: a component tree with the new parts marked `+`, a call tree,
  pseudocode of a rule, a shallow file tree. A `diff` block when the shape already existed. Use
  the words of the spec. No prose summary: the spec is the summary.
- **The door** is `one-way` when the merge cannot be walked back by reverting it: a migration
  that drops or rewrites data, a message sent, a contract others already call. Then one more
  line says what cannot be undone and why it is safe, and a line `Way back:` says what is done
  if it goes wrong once merged and what would be lost: the backup to restore and how old it is,
  the migration that puts the data back, the step the recipe names. Not a hope: something that
  exists today. If there is none, write that and what is lost; the owner decides knowing it.
  Anything else is `two-way`.

## 3. Open

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/pr.js" open --remote <remote> --base <branch> --title "<title>" --body <your file> --repo <product repository>
```

Run it with `--dry-run` first and read the page it prints. The script pushes the branch and
opens the pull request; you never run `git push` or `gh pr create` for this. What it refuses
goes back to the step it names, not around it. Once per change:
every push starts the checks of the pull request again.

A change made on top of a pull request that has not landed is opened against the branch of that
one, with the same `--base` in the command: the script does it and says so in a `Stacked:` line.
Tell the owner which one merges first.

## 4. Watch

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/pr.js" watch --repo <product repository>
```

In the background: it waits for the checks, and nothing else does. Another change can start
meanwhile, in a copy of its own. When it ends:

- **READY**: one message to the owner with the link and the "For you" part of the page, word
  for word. Then stop. Green checks do not ask for a merge. What the owner answers to a note of
  the walk is recorded when they say it (`notes.js answer`, in the `prove-it-works` skill): "leave it" is
  `--stays` with their words; "fix it" stays open until the commit is in.
- **RED**: read the log of the failed check. If the change caused it, it goes back to `build-from-spec`
  as a slice (a test that fails for it, the fix, green), then check, walk and `open` again. If
  it is in something the change does not touch, `watch --rerun` gives it one new run; a second
  failure is the owner's to hear about, with the log.
- **WAITING**: run `watch` again.

An `Apart:` line comes when another change is under way. If this session is in the middle of that
one, what `watch` said is one message to the owner that opens with the name of the change it is
about, and you go back to the step you were in. A RED is told the same way and not taken up: ask
whether it goes now or when this step closes.

**Where the change lands by a local merge** there is no pull request, and this step is the full
check. A change closes on the quick check and the tests it wrote or edited, so this run is where a
test of another part that the change broke is seen: the place the checks of a pull request had.
When `open` prints `Full check: not green on this code yet`, start it in the background and give
the owner the page meanwhile:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.js" --full --repo <product repository>
```

You may start it as soon as the walk closes, before you write your part of the page: it is green
for the code, whenever it ran. One at a time on the machine: when another copy is running its
own, wait for that one to end. When it ends:

- **Green**: one line to the owner. The merge is theirs to ask for.
- **Red, and the change caused it** (a test of this change, or a test of another part it left
  wrong): it goes back to `build-from-spec` as a slice, then the check of the change, the walk
  and `open` again. The full check runs again on the new code.
- **Red, in something the change does not touch** (a test that fails some of the time, a machine
  that slept or was loaded): run it once more. A second failure is the owner's to hear about,
  with the name of what failed. They may ask for the merge all the same, and only then:
  `merge --owing-the-full-check "<their words>"` lands it and writes down that it is owed.

When the owner asks how their pull requests stand, read them all once, without waiting:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/pr.js" checks --repo <product repository>
```

## 5. Merge, when the owner asks

The merge is the owner's second gate. When their message asks for it by name:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/pr.js" merge --method <as the recipe says> --repo <product repository>
```

It is refused from inside a copy. In a session opened in the copy of the change, tell the owner to
ask for the merge in the folder the refusal names, where every change under way is seen, and stop.

An answer to
something the page asked ("take the shop's time zone") is not a merge: that is a change, and it
goes through `build-from-spec` first. If the owner merged it themselves, skip this step. With
more than one pull request open, be sure which one they mean before you merge. One on top of
another waits for the one below; `merge` then moves it to the base by itself. It refuses when
the one below landed with commits this change was not delivered on: its checks never saw them.
A `Stacked:` line of the one below says so as soon as it happens; the change then brings them
in, runs the check and a new walk, and is delivered again.

## 6. Land

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/pr.js" landed --repo <product repository>
```

A `Full check:` line says the change landed without the whole product checked with it in: a
pull request delivered on the check of the change alone, or a fix on the quick check. It is
written down as owed. Before the session ends, read it:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/pr.js" full-check --repo <product repository>
```

A change that landed by a local merge owes the full check when the owner asked for the merge
before it was green, or when its base had moved: no run of GitHub pays it. `check.js --full` on
the base pays it, once for every change that owes it, before anything is published. Say it is
owed; do not run it after each change unless the owner asks or the recipe says to.

A red one goes to the owner at once, with the name of what failed. One that has not ended, or
that no run pays, is said to the owner as still owed; the `whats-next` skill brings it back.

It writes a `Landed:` line into the spec. Commit that line where the spec lives, alone, now:
it is the only thing that tells another copy of the project (another machine, a new clone)
that this change is in. Never write the line by hand.

Then what the recipe says comes after a merge: look at the deploy until the new code answers,
tell the owner what is left on their side, clean the branch. After a one-way door, also look at what it changed where it is deployed, the way the
recipe says to read it (the rows a migration rewrote: how many, and two of them by eye), and
tell the owner what you saw.

When `landed` printed a `Learned:` line, the change wrote down what it found that the recipes
lack or have wrong, and now is when the recipes get it, in the folder the line names: there one
change lands at a time, so nobody else is writing them. Read the file and each recipe it has a
heading for. A line that serves any change goes into its recipe, in the part that speaks of the
matter and not at the end. A line that only describes the code of this change stays out (the
spec and the code hold it), and so does one the recipe says already. Tell the owner, in one line
each, what stayed out. Delete the file, and commit the recipes and the deletion together.

When `landed` printed a `Copy:` line, the change was built in a copy of its own. Once its lines
are committed and what you started in it is stopped, remove it, from another folder:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/worktree.js" remove --repo <the copy>
```

It keeps the records, and deletes the branch when no commit of it would be lost. When it says the
copy stays, tell the owner why; never force it. A `Stacked:` line names the pull request that
waited for this one: tell the owner it can merge now.

When `landed` printed a `Plan:` line, the owner proved this phase in the game before the
merge and its verdict is written: commit the plan, and skip the rest of this section.

Otherwise, when the spec carries a `Phase:` line, the phase is built now and not before:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" set <ID> built
```

Commit the plan. Then ask the owner
for the one thing no agent did: to look at it where it is deployed. One message with the
address, the role to enter as, the steps, and what they should see (the "Shows" of the phase,
with the values of the spec). End the turn. Their answer is a verdict, and `prove-it-works`
records it (its section on a phase of a plan, with the deployed address as `--client`). A `fail` is something broken in code
that landed: `fix`.

## When there is no recipe

Answer from the repository and ask the owner only what it cannot answer: whether a change
lands by a pull request or by a local merge (`land` in the file of the project); the remote feature
branches go to and the branch pull requests merge into (in a fork, never the upstream by
default), or the branch of this machine a local merge goes into; how a title is written; how merges are made here (merge, squash or rebase); which
branches are deployed and from where; how to see that a deploy finished and answers; how the
logs and the data of what is deployed are read, and how it goes back when it breaks; what stays
with the owner after a merge (a mirror, a production branch, a tracker); what is never touched.
Write `.claude/skills/pr-<app>/SKILL.md` from `${CLAUDE_SKILL_DIR}/recipe-template.md`,
with real names and commands, nothing left as a placeholder.
