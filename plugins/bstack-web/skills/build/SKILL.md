---
name: build
description: The procedure for building a web change from its approved spec, one acceptance criterion at a time, each slice written test first by an agent with a clean context. Use when a spec is approved and the owner says "build", "construye", "implementa" or "empecemos el código", or when a review or a walk sends work back to be fixed.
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

On a branch of its own, named as the recipe says:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" start --spec <spec file> --repo <product repository>
```

When it answers that another change is under way in this checkout, do not delete or edit its
records: the records are one per checkout. Build this change in a git worktree of its own, as
the answer says, and tell the owner there are two changes open and where each one lives.


It refuses a spec that is a draft, whose criteria were edited after the approval, or that has
no `Spec:` line at all: that goes back to the owner through `define`. It lists the criteria and
how each is proven.

## 3. Cut the slices

A slice is one criterion, or two that cannot be told apart in the code. Order them:

1. First the main path, from the stored data to the screen, as thin as it can be and still
   work. It proves the parts fit before anything is built on them.
2. Then what you are least sure can be done.
3. Then the rest. The role that must not be able to do it is a slice like any other.

Not layer by layer: a server finished before any screen exists hides the misfit until the end.
What several slices share (a contract, a migration) is built by the first slice that needs it.

## 4. Build each slice

One at a time. Launch a new `bstack-web:builder` for each, and give it: the path of the product
repository, the path of the recipe, the path of the spec, the ID of its criterion, the full
path of `build.js` (`${CLAUDE_PLUGIN_ROOT}/scripts/build.js`, resolved), and the output of
`git log --oneline <base>..HEAD`. Nothing else: no code pasted, no summary of the
design. What the earlier slices decided is in their commits.
When `.claude/bstack-web.json` of the project names a model for `builder` under `models`, pass that
model in the launch; otherwise the agent runs on the one it names itself.

When it comes back, read its report and `git show --stat HEAD`, and run `--status`:

- **It committed**: copy the choices it made alone into the decisions table of the spec, as
  `agent` (that table is not frozen; if the spec has none, add it at the end as the spec
  template of `define` shows it), and go to the next slice.
- **It recorded `covered`**: the test of its criterion passed at once because an earlier slice
  of this build already made it true. Check that the criterion it named is the one that did
  it, and go on. If the behaviour was there before the build, no slice made it: that is a
  criterion that asks for nothing, and it is the owner's.
- **It stopped on the spec** (ambiguous, contradictory, impossible as written): that is the
  owner's. Tell them which criterion, what was found and what you propose; the change goes
  through `define` and a new approval. Go on with the slices it does not touch.
- **It stopped on a test that will not pass**: send a new builder with the first one's report.
  If the second stops too, stop and tell the owner; do not send a third.
- **It stopped before something that cannot be undone**: ask the owner.

A recipe gap a builder names is fixed in the recipe now, before the next slice reads it.

## 5. One browser test, at the end

When every slice is in, one builder writes one browser test of the main path, as the recipe
says. It is the net for the next change, not the proof of this one: the walk proves what is
seen. Not one per criterion, and never before the behaviour works.

## 6. Close

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.js" --repo <product repository>
node "${CLAUDE_PLUGIN_ROOT}/scripts/build.js" close --repo <product repository>
```

The check is long: run it in the background. `close` asks for a red and a green run of every
criterion the spec says a test proves (or `covered`), everything committed, and the full check
green. What it names as missing goes back to a builder; you do not record a red or a green for work you did
not see.

Then the `review` skill, the `verify` skill and the `deliver` skill, in that order, without
waiting for the owner: nobody has read this code or used the application yet. What they find
comes back here as slices: a test that fails for the finding, the fix, green, commit, and
`close` again, because the delivery asks for a build closed on the code it pushes.

## When there is no recipe

Answer from the repository and ask the owner only what it cannot answer: how branches are named
and what they start from; the command that runs a single test file at each level (unit,
integration, browser) and how long each takes; where tests live and how they are named; what
comes first inside a slice when the project has an order (a contract before its code, a
migration before its query); the quick check to run before a commit; how commits are written;
what a builder must never touch. Write `.claude/skills/build-<app>/SKILL.md` from
`${CLAUDE_SKILL_DIR}/recipe-template.md`, with real commands and paths, nothing left as a
placeholder. The standards of the project stay where the review recipe points: name here only
the few a builder breaks by not knowing them.
