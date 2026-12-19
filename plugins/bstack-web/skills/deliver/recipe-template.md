---
name: deliver-<app>
description: How a change of <app> is delivered, the remote and the base of its pull request, how the title is written, how it is merged, what to look at after the merge and what stays with the owner. Read by the deliver skill of bstack-web.
---

# Deliver <app>

Written for an agent that has never seen this application and reads this in the middle of a task.

## Where it goes

The remote feature branches are pushed to and the branch pull requests merge into, as the exact
`--remote` and `--base` of `deliver.js open`. If the repository is a fork, which repository the
pull request belongs to and which one it must never be opened on.

## The title

How a title is written here, with a real example.

## The merge

The method (`merge`, `squash` or `rebase`) and why. Who may ask for it.

## After the merge

Which branch deploys where. How to see that the deploy of the merged commit finished and that
the application answers: the exact command or tool, and how long it usually takes. What to do
with the local branch.

## What stays with the owner

What the agent reports and does not do: a mirror to bring up to date, a production branch, a
tracker, a notice to a client. For each, what to tell the owner.

## Never

Branches, remotes and commands a delivery does not touch.
