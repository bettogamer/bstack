---
name: proof-<app>
description: How to launch, drive and clean up <app> to prove a change works in the running application. Read by the acceptance-tester of bstack before a walk.
---

# Walk <app>

Written for an agent that has never seen this application and reads this in the middle of a task.

## Launch

The exact command that brings the application up for a walk, from empty data: migrations, seed
and users included. How to tell it is usable, not only that a process answers. What it needs
running first (Docker, a tunnel). How long it takes.

## Doctor

One read-only check that answers "is this instance fit to drive?": what must be up, which ports
must be free or ours (by the name of its variable: a copy has other numbers, and `proof.js
start` prints them), which build is served. What each failure means. Whether a second instance
can run beside this one; if it cannot, say so.

## Drive

How to walk a criterion with what the project already has: the harness, where a temporary test
goes and how it is named, how to run only that one, the viewports and their names. The seeded
users with their roles, and the stable handles to prefer (roles, labels, routes). Rules of this
project for every walk (for example: also try the role that must not see the screen).

## Evidence

What to save for each criterion and viewport, and how: the screenshot after the action, the
accessibility snapshot, a second view of a value that was written. Images are saved, not all
opened: how to shrink one before reading it.

## Cleanup

What the walk created and how to remove it: the temporary test, processes started by this run
(by what you started, never by name), scratch data. The evidence folder stays. `git status` must
read as it did before the walk.

## Gotchas

What has wasted a walk before.
