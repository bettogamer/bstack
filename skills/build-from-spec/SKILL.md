---
name: build-from-spec
description: Use when a spec is approved and the owner says "build", "construye", "implementa" or "empecemos el código", or when a review or a walk sends work back to be fixed. The procedure for building a change from its approved spec, one acceptance criterion at a time, each slice written test first by an agent with a clean context.
---

# Build

The spec says what the user gets. Building is making each criterion true, one at a time, with
the test that proves it written before the code. Every slice is written by a **builder** agent
that starts clean; you cut the work, hand out the slices, read what comes back and decide. You
do not write product code in this session: a session that holds the whole feature is the one
that fills up and starts guessing.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" --status --repo <product repository>
```

It answers 0 only for a build closed on the code as it stands; an open build is 1, not an error.
Copy the steps to your task list. Build in a session other than the one that defined the change.

## 1. Find the recipe

The recipe is a skill of the project named `build-<app>`: the branch, the commands that run one
test at each level, where tests go, the order inside a slice, what must never be touched. Look
for it in `.claude/skills/` of the repository you are in and of the product repository. If
there is none, write it first (last section).

## 2. Open the build

On a branch of its own, named as the recipe says. The change gets a copy of the product of its
own when the project says `"worktree": "always"` in `.claude/bstack.json`, or when another change
is under way in the checkout. Then the copy comes first, and it makes the branch:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/worktree.js" add --branch <branch> --base <base> --remote <remote> --project <the repository the session is in> --repo <product repository>
```

- The base and the remote are the ones of the recipe `pr-<app>`. Only when the change needs the
  code of a pull request that has not landed, `--on <its branch>` goes in their place.
- A name that is already a branch is not started again: the copy takes it as it is, and the
  line `Existing:` says what it holds and what it lacks. A new change gets a name no branch has.
- Make the copy ready as the recipe says (its section on a copy) before the first test.
- From here to the merge, the folder it printed is `<product repository>` in every command, in
  every skill and in what you give each agent. The session stays where it is.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" start --spec <spec file> --project <the repository the session is in> --repo <product repository>
```

When it answers that another change is under way in this checkout, do not delete or edit its
records: make the copy, and tell the owner there are two changes open and where each one lives.
A change is dropped only when the owner says so, with `build.js drop` (the `whats-next` skill,
its section on a change the owner drops).
In a project that says `never`, the change waits for the other to land. How one session carries
two changes is in the `whats-next` skill.

## 3. Cut the slices

A slice is one criterion, or two that cannot be told apart in the code. Order them:

1. First the main path, from the stored data to the screen, as thin as it can be and still
   work. It proves the parts fit before anything is built on them.
2. Then what you are least sure can be done.
3. Then the rest. The role that must not be able to do it is a slice like any other.

Not layer by layer: a server finished before any screen exists hides the misfit until the end.
What several slices share (a contract, a migration) is built by the first slice that needs it.

## 4. Build each slice

One at a time. Launch a new `bstack:builder` for each, and give it: the path of the product
repository, the path of the recipe, the path of the spec, the ID of its criterion, the full
path of `build.js` (`${CLAUDE_PLUGIN_ROOT}/scripts/build.js`, resolved), and the output of
`git log --oneline <base>..HEAD`. Nothing else: no code pasted, no summary of the
design. What the earlier slices decided is in their commits.
When `start` printed a `Launch:` line, launch the builder on the model it names. Give the
builder the `Standards:` line too, as it is, and the `Language:`, `Conventions:` and `Learned:`
lines when `start` printed them.

When it comes back, read its report and `git show --stat HEAD`, and run `--status`:

- **It committed**: copy the choices it made alone into the decisions table of the spec, as
  `agent` (that table is not frozen; if the spec has none, add it at the end as the spec
  template of `write-spec` shows it), and go to the next slice. A standard its `Standards:` line
  names goes in the same row as the choice it changed, by its name; the conventions it set are
  rows too.
- **It recorded `covered`**: the test of its criterion passed at once because an earlier slice
  of this build already made it true. Check that the criterion it named is the one that did
  it, and go on. If the behaviour was there before the build, no slice made it: that is a
  criterion that asks for nothing, and it is the owner's.
- **It stopped on the spec** (ambiguous, contradictory, impossible as written): that is the
  owner's. Tell them which criterion, what was found and what you propose; the change goes
  through `write-spec` and a new approval. Go on with the slices it does not touch.
- **It stopped on a test that will not pass**: send a new builder with the first one's report.
  If the second stops too, stop and tell the owner; do not send a third.
- **It stopped before something that cannot be undone**: ask the owner.

When the core says the session is past its size (`session-size`), the slice in progress is the
last one here: read it, record it, and stop before the next launch, even with criteria missing.
The build stays open and its record says which ones; the `pause-safely` skill leaves the note
for the session that goes on, which starts with the `whats-next` skill.

A recipe gap a builder names is written now, before the next slice reads it, in the file the
first `Learned:` line of `start` names: one line, under the name of its recipe
(`## build-<app>`). Not in the recipe: another change may be writing there, and what this one
found reaches the recipes when it lands (the `open-pr` skill). Commit the file alone, where it
lives.

## 5. One browser test, at the end

When every slice is in, one builder writes one browser test of the main path, as the recipe
says. It is the net for the next change, not the proof of this one: the walk proves what is
seen. Not one per criterion, and never before the behaviour works.

## 6. Close

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.js" --repo <product repository>
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" close --repo <product repository>
```

Where the project says what the check of one change is, add `--base <remote>/<base branch>`
unless the change is in a copy made by `worktree.js`, as the `run-checks` skill says.
The check is long: run it in the background. What `close` names as missing goes back to a
builder; you do not record a red or a green for work you did not see.

Then the `code-review` skill, the `prove-it-works` skill and the `open-pr` skill, in that order, without
waiting for the owner: nobody has read this code or used the application yet. What they find
comes back here as slices: a test that fails for the finding, the fix, green, commit, and
`close` again, because the delivery asks for a build closed on the code it pushes.
When `close` says no criterion is seen in the application, there is nothing to walk: the
`code-review` skill and then the `open-pr` skill.

## When there is no recipe

Answer from the repository and ask the owner only what it cannot answer: how branches are named
and what they start from; the command that runs a single test file at each level (unit,
integration, browser) and how long each takes; where tests live and how they are named; what
comes first inside a slice when the project has an order (a contract before its code, a
migration before its query); the quick check to run before a commit; how commits are written;
what a builder must never touch; how a second copy of the repository is made ready to run (the
install, the files git ignores, data of its own; its ports are given by `worktree.js add`, from
the ones the project lists). Write `.claude/skills/build-<app>/SKILL.md` from
`${CLAUDE_SKILL_DIR}/recipe-template.md`, with real commands and paths, nothing left as a
placeholder. The standards of the project stay where the review recipe points: name here only
the few a builder breaks by not knowing them.
