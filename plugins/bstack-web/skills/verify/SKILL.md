---
name: verify
description: The procedure for proving that a web change works before it goes to a pull request, by having an agent that did not write the code walk the running application against the acceptance criteria. Use when a change is built and its checks are green, when the owner says "verify", "verifica", "recorre la feature" or "prove it works", or when the pull request gate asks for a walk.
---

# Verify

Green tests say the code does what its author thought of. A walk says the application does what
was agreed. The walk is done by the **verifier** agent, in a clean context, and its verdict is
written by a script from what the walk left on disk. You coordinate: you never walk the
application yourself in a session that wrote or fixed the code, and you never choose the verdict.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/verify.js" --status --repo <product repository>
```

Copy the steps to your task list.

## 1. Find the recipe

The recipe is a skill of the project named `verify-<app>`: how to launch this application, how
to tell the instance is fit to drive, how to drive it, where evidence goes, how to clean up.
Look for it in `.claude/skills/` of the repository you are in and of the product repository.
If there is none, write it first (last section).

## 2. Find the criteria

The acceptance criteria are in the spec the owner approved (the `define` skill writes it).
`start` refuses a spec that is a draft or whose criteria were edited after the approval: that
goes back to the owner through `define`, it is not worked around. Only the criteria the spec
says are proven by a walk are walked.

A change from before there were specs may have a written list instead: add the
`<!-- bstack:criteria -->` marker above it and an ID to each line. If there is no list, stop
and ask the owner where the criteria are. Do not write them from the diff: that verifies the
code against itself.

## 3. Open the walk

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.js" --repo <product repository>
node "${CLAUDE_PLUGIN_ROOT}/scripts/verify.js" start --criteria <file.md> --repo <product repository>
```

`start` refuses code without a green full check, so run the check when `check.js --status` is
not green; it is long, run it in the background. Add `--viewports` only when the recipe names
other viewports than phone and desktop.

## 4. Send the verifier

Launch the `bstack-web:verifier` agent. Give it the path of the product repository, the path of
the recipe, and the output of `start` as it is (criteria, evidence folder, report). Give it
nothing else: no summary of the change, no diff, no "this should work".
When `.claude/bstack-web.json` of the project names a model for `verifier` under `models`, pass that
model in the launch; otherwise the agent runs on the one it names itself.

## 5. Record

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/verify.js" record --repo <product repository>
```

Do not edit the report. What the script answers decides what you do:

- **NOT RECORDED**: send the list of holes to the same verifier and record again.
- **BLOCKED**: the environment, not the change. Tell the owner what blocks and stop.
- **FAIL**: for each criterion not met and each defect, write a test that fails, fix, see it
  green, commit. Then back to step 3 with a **new** verifier: the one that saw the failure does
  not judge the fix. After two rounds of fixes, a third FAIL stops the work: report it.
- **PASS** or **NOTES**: go on.

## 6. Report

To the owner, in this order: the verdict line; decisions that are theirs (the `decision`
findings), each with your recommendation; the other notes; what was not run; the evidence
folder. If the verifier named gaps in the recipe, fix the recipe now and say so.

## When there is no recipe

Answer these from the repository and ask the owner only what it cannot answer: what a user
touches; how the application starts locally, with which ports, data and users; what already
drives it (its own end-to-end harness before anything new); what can be captured; whether two
instances can run side by side. Write `.claude/skills/verify-<app>/SKILL.md` from
`${CLAUDE_SKILL_DIR}/recipe-template.md`, with real commands, ports and selectors, nothing left
as a placeholder. Rules that belong to this project (roles to try, sizes, what to never touch)
go in the recipe. A recipe is a draft until one walk has followed it from launch to cleanup and
the evidence was still there afterwards: the first walk is that proof.
