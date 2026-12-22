---
name: prove-it-works
description: The procedure for proving that a web change works before it goes to a pull request, by having an agent that did not write the code walk the running application against the acceptance criteria. Use when a change is built and its checks are green, when the owner says "walk", "verify", "verifica", "recorre la feature" or "prove it works", or when the pull request gate asks for a walk. Also when the owner has just said how a phase of a plan went and that verdict must be recorded.
---

# Walk

Green tests say the code does what its author thought of. A walk says the application does what
was agreed. The walk is done by the **acceptance-tester** agent, in a clean context, and its verdict is
written by a script from what the walk left on disk. A walk that stops nothing is then read
for design by the **screen-reviewer** agent of the core, from the screens the acceptance-tester captured and their code,
and what it finds counts for the verdict. You coordinate: you never walk the
application yourself in a session that wrote or fixed the code, and you never choose the verdict.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/proof.js" --status --repo <product repository>
```

Copy the steps to your task list.

## 1. Find the recipe

The recipe is a skill of the project named `proof-<app>` (`walk-<app>` in a project set up before the step was renamed): how to launch this application, how
to tell the instance is fit to drive, how to drive it, where evidence goes, how to clean up.
Look for it in `.claude/skills/` of the repository you are in and of the product repository.
If there is none, write it first (last section).

## 2. Find the criteria

The acceptance criteria are in the spec the owner approved (the `write-spec` skill writes it).
What `start` refuses about the spec is not worked around.

A change from before there were specs may have a written list instead: add the
`<!-- bstack:criteria -->` marker above it and an ID to each line. If there is no list, stop
and ask the owner where the criteria are. Do not write them from the diff: that verifies the
code against itself.

## 3. Open the walk

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.js" --repo <product repository>
node "${CLAUDE_PLUGIN_ROOT}/scripts/proof.js" start --criteria <file.md> --project <the repository the session is in> --repo <product repository>
```

Skip the check when `check.js --status` is already green; it is long, run it in the
background. Add `--viewports` only when the recipe names
other viewports than phone and desktop.

`start` says when the screens will not be read for design, and why: a fix, a change that touches
none of the screens the project lists, or a project that turned the reading off. Those two live
under `design` in `.claude/bstack-web.json` of the project:

```json
{ "design": { "screens": ["apps/web/src/**", "packages/ui/**"] } }
{ "design": { "off": "<the owner's reason>" } }
```

`screens` names every folder that draws something, shared components included; without it, every
change is read. `off` is the owner's to ask for, never yours to propose so that a walk ends sooner.

## 4. Send the acceptance-tester

Launch the `bstack:acceptance-tester` agent. Give it the path of the product repository, the path of
the recipe, and the output of `start` as it is (criteria, evidence folder, report). Give it
nothing else: no summary of the change, no diff, no "this should work".
When `.claude/bstack-web.json` of the project names a model for `acceptance-tester` under `models`, pass that
model in the launch; otherwise the agent runs on the one it names itself.

## 5. Record

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/proof.js" record --repo <product repository>
```

Do not edit the report. What the script answers decides what you do:

- **NOT RECORDED**, holes in the report: send the list to the same acceptance-tester and record again.
- **NOT RECORDED**, nobody has read the screens for design: the walk is whole. Launch the
  `bstack:screen-reviewer` agent with the paths the script names and nothing else, then record
  again. When that agent does not exist here, the core of bstack is missing or older than 0.18.0:
  tell the owner, and do not read the screens yourself. Holes in its reading go back to the same
  reader. Its model follows the same rule as the acceptance-tester's.
- **BLOCKED**: the environment, not the change. Tell the owner what blocks and stop.
- **FAIL**: do what it says, from step 3. After two rounds of fixes, a third FAIL stops the
  work: report it.
- **PASS** or **NOTES**: go on.

Every `design` and `decision` finding is kept as a note with an ID (`N3`), also those of a walk
that failed, until it is answered. A new walk replaces the record of the last one, not its notes:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/notes.js" --repo <product repository>
node "${CLAUDE_PLUGIN_ROOT}/scripts/notes.js" answer <ID> --fixed <commit> | --stays "<reason>" | --same <ID> --repo <product repository>
```

When `record` lists notes of earlier walks, compare them with the new ones: one that says the
same as an older note is `--same`, and one a commit of this change fixed is `--fixed`. That a
reader did not repeat a note does not mean it was fixed: look at the code. `--stays` is the
owner's answer and never yours.

## 6. Report

To the owner, in this order: the verdict line; decisions that are theirs (the `decision`
findings), each with your recommendation; the other notes, with their IDs, those of earlier
walks included; what was not run; the screens
read only in the code, or that nobody read them for design and why; the evidence folder. If the
acceptance-tester named gaps in the recipe, fix the recipe now and say so.

## When the owner judged a phase of a plan

A phase of a milestone plan ends with the owner looking at it working. Their answer goes into
the plan through `phase.js`, never by editing the plan:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" verdict P3 pass --client "<client and version tested>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" verdict P3 fail --client "<client and version tested>" --note "<what failed>"
```

- `pass` only when every step showed what was expected.
- After a `fail`, fix it in this session with the bug procedure of the project (`fix`), commit,
  ask for the test again, and record the new verdict as a new row.
- `waived` is the owner's word, never yours: `verdict P3 waived --note "<their reason>"`.

Commit the plan with the new row. End the session with one line: the phase `verdict` names, and
the step and model the `next` script gives ("Next session: P5, write-spec, on fable"); the owner
picks the model before opening it. Do not open it here.

## When there is no recipe

Answer these from the repository and ask the owner only what it cannot answer: what a user
touches; how the application starts locally, with which ports, data and users; what already
drives it (its own end-to-end harness before anything new); what can be captured; whether two
instances can run side by side. Write `.claude/skills/proof-<app>/SKILL.md` from
`${CLAUDE_SKILL_DIR}/recipe-template.md`, with real commands, ports and selectors, nothing left
as a placeholder. Rules that belong to this project (roles to try, sizes, what to never touch)
go in the recipe. A recipe is a draft until one walk has followed it from launch to cleanup and
the evidence was still there afterwards: the first walk is that proof.
