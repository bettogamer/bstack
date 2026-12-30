---
name: prove-it-works
description: Use when a change is built and its checks are green, when the owner says "walk", "verify", "verifica", "recorre la feature", "prove it works" or "qué pruebo", or when the pull request gate asks for a proof. Also when the owner says they finished a test in the game, or has just said how a phase of a plan went. The procedure for proving that a change works before it goes to a pull request, by having someone that did not write the code prove it against the acceptance criteria. An agent walks a web application; the owner walks a script in a game.
---

# Prove it works

Green tests say the code does what its author thought of. A proof says the product does what
was agreed. Whoever proves did not write the code, and the verdict is written by a script from
what the proof left behind. You coordinate: you never prove the change yourself in a session
that wrote or fixed the code, and you never choose the verdict.

Who proves is the project's, and `start` says which:

- **An agent walks it** (a web application). The **acceptance-tester** agent, in a clean
  context. A walk that stops nothing is then read for design by the **screen-reviewer** agent,
  from the screens the acceptance-tester captured and their code, and what it finds counts.
- **The owner walks it** (an addon, in the game). They walk a script you load into the test
  bench, and the reader of the bench says how it went. Their time in the game is what costs
  most here: nothing reaches them that code could check, and nothing is asked twice.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/proof.js" --status --repo <product repository>
```

Copy the steps to your task list.

## 1. Find the recipe

Where an agent walks, the recipe is a skill of the project named `proof-<app>`: how to launch
this application, how to tell the instance is fit to drive, how to drive it, where evidence
goes, how to clean up. Look for it in `.claude/skills/` of the repository you are in and of the
product repository. If there is none, write it first (last section).

Where the owner walks there is no recipe: the script file, the clients and the commands that
deploy and read are `proof` in `.claude/bstack.json`. When `start` says one is missing, that
is `/bstack:setup-project`, which the owner opens.

## 2. Find the criteria

The acceptance criteria are in the spec the owner approved (the `write-spec` skill writes it).
What `start` refuses about the spec is not worked around.
When every criterion of the spec names a test, `start` says there is nothing to walk: the change
needs no proof, and it goes on to the `open-pr` skill. Nobody waives anything.

A change from before there were specs may have a written list instead: add the
`<!-- bstack:criteria -->` marker above it and an ID to each line. If there is no list, stop
and ask the owner where the criteria are. Do not write them from the diff: that verifies the
code against itself.

## 3. Open the proof

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.js" --repo <product repository>
node "${CLAUDE_PLUGIN_ROOT}/scripts/proof.js" start --criteria <file.md> --project <the repository the session is in> --repo <product repository>
```

Skip the check when `check.js --status` is already green; a long one runs in the background.
When it does run, it takes the `--base` the `run-checks` skill names.
Add `--viewports` only when the recipe names other viewports than phone and desktop, and
`--clients` only when the change touches what differs in another client of the game.

`start` says when the screens will not be read for design, and why: a fix, a proof in the
game, a change that touches none of the screens the project lists, or a project that turned
the reading off. Those two live under `design` in `.claude/bstack.json` of the project:

```json
{ "design": { "screens": ["apps/web/src/**", "packages/ui/**"] } }
{ "design": { "off": "<the owner's reason>" } }
```

`screens` names every folder that draws something, shared components included; without it, every
change is read. `off` is the owner's to ask for, never yours to propose so that a proof ends sooner.

## 4. The proof

**When an agent walks it.** Launch the `bstack:acceptance-tester` agent. Give it the path of
the product repository, the path of the recipe, and the output of `start` as it is (criteria,
evidence folder, report). Give it nothing else: no summary of the change, no diff, no "this
should work". When the change is in a copy of its own, the copy is that repository: the
application is launched from it, with the ports `start` printed for that copy (a `Ports:` line;
the numbers of the recipe are the ones of the main checkout) and the data the recipe gives a
copy, so that the walk never lands on the code of another change. A `Ports:` line that says a
program of another folder answers there goes to the owner: that program is not stopped. When `start` printed a `Launch:` line for the acceptance tester or for the
screen reviewer, launch that one on the model it names.

**When the owner walks it.** Read the `Knowledge:` file `start` names, then rewrite the table
of the script file it names, with the id it gave. Then:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/proof.js" deploy --repo <product repository>
```

What it refuses is fixed in the script file. When it deploys, it prints what to say to the
owner: say that, as the last thing of your message, and end the turn. Do not write the steps
in the chat, and do not keep building as if it had passed. The proof stays open from one
session to the next; `whats-next` says which script waits and since when.

## 5. Record

When the walk is over, or when the owner says they are done:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/proof.js" record --repo <product repository>
```

Do not edit the report, and do not take the owner's word in the chat, or a capture, in place
of the reader. What the script answers decides what you do:

- **NOT RECORDED**, holes in the report: send the list to the same acceptance-tester and record again.
- **NOT RECORDED**, nobody has read the screens for design: the walk is whole. Launch the
  `bstack:screen-reviewer` agent with the paths the script names and nothing else, then record
  again. Holes in its reading go back to the same reader. Its model follows the same rule as
  the acceptance-tester's.
- **WAITING**: the owner has not walked the script, or not all of it. Tell them in one line
  what the script says is missing, and end the turn.
- **BLOCKED**: the environment, not the change. Tell the owner what blocks and stop.
- **FAIL**: do what it says, from step 3. After two rounds of fixes, a third FAIL stops the
  work: report it.
- **PASS** or **NOTES**: go on.

Every `design` and `decision` finding is kept as a note with an ID (`N3`), also those of a proof
that failed, until it is answered. A new proof replaces the record of the last one, not its notes:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/notes.js" --repo <product repository>
node "${CLAUDE_PLUGIN_ROOT}/scripts/notes.js" answer <ID> --fixed <commit> | --stays "<reason>" | --same <ID> --repo <product repository>
```

When `record` lists notes of earlier proofs, compare them with the new ones: one that says the
same as an older note is `--same`, and one a commit of this change fixed is `--fixed`. That a
reader did not repeat a note does not mean it was fixed: look at the code. `--stays` is the
owner's answer and never yours.

## 6. Report

To the owner, in this order: the verdict line; decisions that are theirs (the `decision`
findings), each with your recommendation; the other notes, with their IDs, those of earlier
proofs included; what was not run; the screens read only in the code, or that nobody read them
for design and why; the evidence folder. If the acceptance-tester named gaps in the recipe,
write them now in the file the first `Learned:` line of `start` names, one line each under
`## proof-<app>`, commit it alone and say so: the recipe is edited when the change lands (the
`open-pr` skill).

## When the owner judged a phase of a plan

A phase of a milestone plan ends with the owner looking at it working. A phase they proved in
the game has that verdict already: `pr.js landed` writes it in the plan, and they are not
asked again. For any other, their answer goes into the plan through `phase.js`, never by
editing the plan:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" verdict P3 pass --client "<client and version tested>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/phase.js" verdict P3 fail --client "<client and version tested>" --note "<what failed>"
```

- `pass` only when every step showed what was expected.
- After a `fail`, fix it in this session with the `fix` skill, commit, ask for the test again,
  and record the new verdict as a new row.
- `waived` is the owner's word, never yours: `verdict P3 waived --note "<their reason>"`.

Commit the plan with the new row. End the session with one line: the phase `verdict` names, and
the step and model the `next` script gives ("Next session: P5, write-spec, on fable"); the owner
picks the model before opening it. Do not open it here.

## When there is no recipe

For an application an agent walks. Answer these from the repository and ask the owner only what
it cannot answer: what a user touches; how the application starts locally, with which ports,
data and users; what already drives it (its own end-to-end harness before anything new); what
can be captured; whether two instances can run side by side. Write
`.claude/skills/proof-<app>/SKILL.md` from `${CLAUDE_SKILL_DIR}/recipe-template.md`, with real
commands, ports and selectors, nothing left as a placeholder. Rules that belong to this project
(roles to try, sizes, what to never touch) go in the recipe. A recipe is a draft until one walk
has followed it from launch to cleanup and the evidence was still there afterwards: the first
walk is that proof.
