# When there is no `build-<app>` recipe

Answer from the repository and ask the owner only what it cannot answer: how branches are named
and what they start from; the command that runs a single test file at each level (unit,
integration, browser) and how long each takes; where tests live and how they are named; what
comes first inside a slice when the project has an order (a contract before its code, a
migration before its query); the quick check to run before a commit; how commits are written;
what a builder must never touch; how a second copy of the repository is made ready to run (the
install, the files git ignores, data of its own; its ports are given by `worktree.js add`, from
the ones the project lists). Write `.claude/skills/build-<app>/SKILL.md` from
`recipe-template.md`, the file beside this one, with real commands and paths, nothing left as a
placeholder. The standards of the project stay where the review recipe points: name here only
the few a builder breaks by not knowing them.
