---
name: setup-project
description: Use when the owner types this skill's name to say a project uses bstack, or to see or change the models its sessions and agents run on. It writes `.claude/bstack.json` from what the project already has and asks only what cannot be seen.
disable-model-invocation: true
---

# Set up a project

`.claude/bstack.json` is how a project says it uses bstack. Without it, bstack says nothing when
a session opens there and holds none of its pull requests to a check, a review and a proof.
`setup.js` writes the file. You answer what it could not see, and nothing else.

## 1. Look

In the repository sessions open in:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.js"
```

It writes nothing. Give the owner what it printed as it is: what it saw, the file it would
write, and the files it would remove.

## 2. Answer what it did not see

Each `NOT SEEN` line names the flag that answers it. Run the script again with those flags.

- The code is in another repository (`--product`): the recipe `build-<app>` names it. With no
  recipe, ask.
- The language of the code (`--code-language`): read the names the line lists and say the
  language they are written in. Do not ask the owner what the names already say.
- The languages of the screens (`--screen-languages`): ask the owner.
- Whether there is a client (`--client`), when the `Client:` line says none: ask the owner. A
  client is someone else who says what the product must do. With one, what they say is kept in
  `docs/client/` (`--client <folder>` for another place) and a spec cites the questions they
  have not answered.
- How an addon is proven in the game (`--proof-script`, `--proof-clients`, `--proof-deploy`,
  `--proof-reader`): its `AGENTS.md` and its `scripts/` folder say most of it. What they do not
  say, ask the owner. An addon the test bench does not know is registered there first, and
  that is theirs to do.

The `Worktree:` line says when a change is built in a copy of the product of its own. Do not ask
about it: it has a usual answer. Tell the owner the other two in one line, and pass `--worktree`
when they choose: `always` suits a project whose pull requests wait many minutes for their
checks, `never` one where two copies cannot run or a copy costs too much disk.

The `Version:` line says the oldest bstack the project works with. Do not ask about it: a run
that changes the file raises it to the bstack on this machine, because an older one may not read
what this one writes. Tell the owner in one line when it was raised: their other machine needs
that bstack before it delivers anything. `--minimum-version` is only for when they say another.

The `Land:` line says how a change reaches its base branch: by a pull request, or merged on
this machine when the owner asks. Ask the owner this one: `--land local-merge` is for one person
who works alone, with no one to read a pull request, where every push would spend minutes of the
checks of GitHub; `pull-request` is for a team, or where the checks of the pull request are the
ones the project trusts.

The `Ports:` lines list the ports the check and the proof take, as the script saw them in the
tests. Read them against the recipes: add with `--ports` one the proof starts the application on
and the script left out, and say which number is right for a name it saw with two. Tell the
owner in one line each `FIXED` port (two copies cannot run at once until it is a variable: a
change of the product, theirs to ask for) and each port a folder of another project also holds.

Ask in one message everything that is theirs to answer. When the owner says something the
script saw is wrong, their word goes in with the flag.

## 3. Models

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.js" models
```

Show the table and the lines under it as they are. Change a model only when the owner names
one: `models --user <name>=<model>` when they mean all their projects (a quota ran out),
`models --project <name>=<model>` when they mean this one.

## 4. Write

When the owner says so, run the script of step 1 with `--write` and the flags of step 2. It
commits nothing: say what changed in the working tree and leave the commit to them.
When it removed a file of before, say this too: a machine whose bstack is older than 0.20.0
reads only that file, so it is updated before it pulls this commit.
