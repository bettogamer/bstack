---
name: review-<app>
description: What a reviewer of <app> holds the code to: where its standards are written, what its tooling already enforces, and which rules cost most when broken. Read by the reviewers of bstack-web before reading a change.
---

# Review <app>

Written for an agent that has never seen this codebase and reads this in the middle of a task.

## Where things are

The product repository and, if the standards or the specs live in another one, where. From
which folder commands run.

## Standards

The files that say how code is written here, in the order to read them, each with one line on
what it rules. Only files that exist. A rule that is written nowhere is not a standard.

## Already enforced

What the lint, the type check and the check script catch on their own, and the one command that
runs them. A reviewer runs that command once and does not repeat its work by hand.

## What hurts

The few rules whose breach costs most (money, permissions, data that cannot be rewritten), each
with how to look for a breach in a change: what to search, what a false alarm looks like.

## Tests

Where the tests live, how they are named, and how to run only the ones of a file or a case.
What a reviewer may run and what it may not (a suite that takes twenty minutes, anything that
writes outside its own scratch data).

## Gotchas

What has wasted a review before: generated files to ignore, folders that look like source and
are not, a rule that looks broken and is the agreed exception.
