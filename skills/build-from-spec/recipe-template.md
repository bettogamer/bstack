---
name: build-<app>
description: How a change of <app> is built, the branch, the commands that run one test at each level, where tests go, the order inside a slice and what must not be touched. Read by the build-from-spec skill of bstack and by each builder before a slice.
---

# Build <app>

Written for an agent that has never seen this application and reads this in the middle of a task.

## Branch and commits

What a feature branch is called and what it starts from. How a commit message is written here,
with a real example. Who pushes and when.

## A copy of its own

A copy made with `git worktree` holds only what git tracks. What makes it ready, in order and
with the exact commands: the install; each file git ignores that the application needs, and
where it is copied from (never its content here); the database and any other thing two copies
would share, and how this one gets its own. How long it takes, how to see it is ready, and what
to stop or drop before the copy is removed.

No port number is written here. The project lists its ports in `.claude/bstack.json` (`ports`),
each copy is given its own, and the scripts set them for what they run; `worktree.js --status`
says them to whoever starts the application by hand. Say here only which variable reaches which
command when it is started by hand, and which port is written in the code and no variable
changes: while one is, two copies cannot run what takes it at the same time.

## Running one test

For each level the specs of this project name (unit, integration, contract, browser): the exact
command that runs a single file or a single test, what it needs running first, and how long it
takes. The quick check to run before each commit, and what it does not cover.

## Where tests go

For each level: the folder, how the file is named, and an existing test to copy the shape from.
How test data is made (factories, seeds) and what a test must never depend on.

## Inside a slice

The order this project needs when a slice crosses layers (for example: the contract and its
generated client before the handler; a migration before the query that needs it). What is
generated and never edited by hand, and the command that regenerates it.

## Rules a builder breaks by not knowing them

The few rules of this project that code written from a spec alone gets wrong: how money is
typed, where text shown to the user lives, which layer may import which. One line each, with
the file that says more. The rest is the review's business.

## The browser test

Where the one browser test of a feature goes, how it is named, which viewports it runs on, and
the command that runs only that file.

## Never

What a builder does not touch or run: production data, deploy commands, files owned by another
process.

## Gotchas

What has wasted a build before.
