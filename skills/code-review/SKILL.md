---
name: code-review
description: Use when a change is built, when the owner says "review", "revisa", "revisa el diff" or "revisa la rama", or when the pull request gate asks for a review. The procedure for having a change read by reviewers that did not write it, before it is walked and goes to a pull request. Three agents read the change apart, on standards, on the spec and on bugs, and every finding gets an answer.
---

# Review

The owner merges without reading the diff, so the diff is read here. Three reviewers read it,
each on one question and each in a clean context: **standards** (is it written the way this
project writes code?), **spec** (does it do what was asked, and does a test say so?) and
**bugs** (does it break?). They are kept apart because the axis that passes hides the one that
fails. You coordinate: you do not review code you wrote or fixed, and you do not merge or
rerank what the reviewers say.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.js" --status --repo <product repository>
```

Copy the steps to your task list.

## 1. Find the recipe, the base and the criteria

- **Recipe**: a skill of the project named `review-<app>`: which files are its standards, what
  its tooling already enforces, which rules hurt most when broken. Look in `.claude/skills/` of
  the repository you are in and of the product repository. If there is none, write it first
  (last section).
- **Base**: the branch, tag or commit the change departs from. Take it from what the owner said
  or from the branch the pull request will target. If you cannot tell, ask; do not guess. In a
  copy `worktree.js` made, leave `--base` out: `start` reads what the change departs from, which
  for one on top of another pull request is the branch of that one.
- **Criteria**: the spec the owner approved (the `write-spec` skill writes it), the same file the
  walk will use. What `start` refuses about the spec is not worked around. If the
  change has no spec, say so to the owner and go on without `--criteria`: the spec axis will
  not run and the record will say it. Do not write criteria from the diff.

## 2. Open the review

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.js" start --base <ref> --criteria <file.md> --project <the repository the session is in> --repo <product repository>
```

It reviews everything since the base: commits, uncommitted edits and new files. Unrelated edits
in the working tree get reviewed too, so put them away first.

## 3. Send the three reviewers, in one message

Launch `bstack:standards-reviewer`, `bstack:spec-reviewer` and `bstack:bug-hunter`
together. Give each one the path of the product repository, the path of the recipe, and the
output of `start` as it is. Give them nothing else: no summary of the change, no account of how
it was built, no "this part is fine". Skip the spec reviewer when `start` said the spec axis
does not run.
When `start` printed a `Launch:` line for a reviewer, launch that one on the model it names.

## 4. Record

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.js" record --repo <product repository>
```

Do not edit the reports. **NOT RECORDED**: do what it says and record again. **CLOSED**: go to
step 6. **OPEN**: step 5.

## 5. Answer every finding, once

A finding is a lead, not a fact. Open the file and line it cites before you act on it. Then
give it one answer in the findings file:

- `fixed`: for a broken written rule (`violation`), a criterion that is `missing`, `partial`,
  `wrong` or `untested`, and a bug you can make fail. Write the test that fails first, fix, see
  it green, commit. The note names what changed and the test.
- `declined`: you checked and it is not a problem. The note says what you checked. "Out of
  scope" and "minor" are not checks.
- `owner`: a `judgement`, an `unasked` behaviour, anything where the right answer depends on
  what the owner or the client wants. The note is the question, with your recommendation. Do
  not fix these.

One round. Do not send the reviewers again after fixing: a second reading always finds
something new and never comes back clean. What you fixed is covered by the check and the walk
that follow.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.js" close --repo <product repository>
```

## 6. Report

To the owner, axis by axis and never as one list: the closing line; what is theirs to answer,
each with your recommendation; what was fixed; what was declined and why; what each reviewer
left unread. If a reviewer named gaps in the recipe, write them now in the file the first
`Learned:` line of `start` names, one line each under `## review-<app>`, commit it alone and say
so: the recipe is edited when the change lands (the `open-pr` skill). If the same
kind of finding came up that tooling could catch, say which lint rule or check would end it.

## When there is no recipe

Read what the repository documents about how code is written (`CLAUDE.md`, `AGENTS.md`,
`CONTRIBUTING.md`, architecture decisions, the lint and check configuration) and write
`.claude/skills/review-<app>/SKILL.md` from `${CLAUDE_SKILL_DIR}/recipe-template.md`, with real
paths and real rules, nothing left as a placeholder. Ask the owner only which rules would cost
most if broken. A project that documents nothing gets a recipe that says so: the standards
reviewer then holds the code to the default standards alone, the file the `Standards:` line of
`start` names.
