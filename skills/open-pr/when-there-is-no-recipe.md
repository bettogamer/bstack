# When there is no `pr-<app>` recipe

Answer from the repository and ask the owner only what it cannot answer: whether a change
lands by a pull request or by a local merge (`land` in the file of the project); the remote feature
branches go to and the branch pull requests merge into (in a fork, never the upstream by
default), or the branch of this machine a local merge goes into; how a title is written; how merges are made here (merge, squash or rebase); which
branches are deployed and from where; how to see that a deploy finished and answers; how the
logs and the data of what is deployed are read, and how it goes back when it breaks; what stays
with the owner after a merge (a mirror, a production branch, a tracker); what is never touched.
Write `.claude/skills/pr-<app>/SKILL.md` from `recipe-template.md`, the file beside this one,
with real names and commands, nothing left as a placeholder.
