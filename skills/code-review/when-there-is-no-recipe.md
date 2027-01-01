# When there is no `review-<app>` recipe

Read what the repository documents about how code is written (`CLAUDE.md`, `AGENTS.md`,
`CONTRIBUTING.md`, architecture decisions, the lint and check configuration) and write
`.claude/skills/review-<app>/SKILL.md` from `recipe-template.md`, the file beside this one, with
real paths and real rules, nothing left as a placeholder. Ask the owner only which rules would
cost most if broken. A project that documents nothing gets a recipe that says so: the standards
reviewer then holds the code to the default standards alone, the file the `Standards:` line of
`start` names.
