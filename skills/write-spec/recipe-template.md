---
name: spec-<app>
description: How a change to <app> is defined before it is built: where specs live, which sources say what the product must do, who decides what, and the words of the domain. Read by the write-spec skill of bstack before an interview.
---

# Define <app>

Written for an agent that has never seen this product and reads this in the middle of a task.

## Where specs live

The folder, how a spec file is named, the language it is written in, and how a spec is tied to
whatever tracks the work (an issue, a card). Which repository holds the code, if it is another.

## Sources

The documents that say what the product must do, in the order to consult them, each with one
line on what it settles and how to read only the part a change touches (by ID, by heading).
Which one wins when two disagree, and which one gets corrected. What must never be read or
quoted.

## Who decides

What the owner decides and what belongs to someone else (a client, a team). For a decision
that is someone else's: where it is written down, which answer is taken while theirs is
pending, and when they are asked. When they decide how something looks: what is sent to them
to choose from (a canvas, a document with screenshots), and how their answer comes back.
When the project has a client (the `client` key of `.claude/bstack.json`), say so: the questions
of its record are what a `client` row cites.

## Words

Where the glossary is. The terms that have one fixed name in the code and in the screens, and
the ones that are easy to get wrong. What to do with a term that is not in it yet.

## Every change

The rules a criterion of this product always has to cover: the roles to name, the sizes of
screen, the permissions, the language of the texts. They are not repeated as criteria; they are
how each criterion is written and walked.

## Gotchas

What has wasted a definition before: a source that looks current and is not, a question that
was asked and was already answered somewhere.
