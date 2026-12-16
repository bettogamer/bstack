# bstack

A development process for World of Warcraft addons with Claude Code, packaged as a plugin. The core idea: a rule you keep repeating stops being prose and becomes a check that enforces itself.

bstack is written in English, but it does not change the language you work in: Claude keeps answering in the language you write to it.

## What's inside (v0.1.0)

| Piece | Kind | What it does |
|---|---|---|
| `hooks/guard.js` | `PreToolUse` hook (Bash, PowerShell, Read) | Runs every matching tool call through the rules in `hooks/rules/`. The first rule that fires blocks the call and tells the agent why. |
| `hooks/rules/no-push.js` | Rule | The agent never publishes to a remote: blocks `git push` (branches and tags), `gh pr create`, `gh release create` and `gh repo create --push`. Does not fire on `git stash push` or on text inside a commit message. |
| `hooks/rules/no-ai-attribution.js` | Rule | Blocks commits, tags, PRs and releases whose message carries AI co-authorship (`Co-Authored-By: Claude ...`) or tool attribution (`Generated with ...`). Checks the command and the file passed with `-F` / `--file`. Human co-authors are allowed. |
| `hooks/rules/no-unbounded-read.js` | Rule | Blocks a `Read` with no `limit` on a data file over 200 lines (`.json`, `.jsonl`, `.csv`, `.tsv`, `.log`, `.xml`, and Lua under `SavedVariables/` or `dumps/`) or on any text file over 2000 lines. Tells the agent to write a reducer script, delegate to a cheap subagent, or read a slice. A `limit` above 2000 does not count as a slice. Images and PDFs pass. |

The hook fails open: if it receives something it does not understand, or a rule throws, the command goes through.

To add a rule, create a file in `hooks/rules/` that exports `name`, `tools` (the tool names it applies to) and `check(toolInput, ctx)` (returns `null` to allow, or the reason for blocking), and add it to the `RULES` list in `guard.js`.

### Removing the attribution at the source

The hook catches attribution lines; Claude Code can also stop generating them. A plugin cannot set this, so add it to your own `~/.claude/settings.json`:

```json
{
  "attribution": { "commit": "", "pr": "", "sessionUrl": false }
}
```

## Install locally

Requires Node on the PATH.

```
claude plugin marketplace add <path-to-this-folder>
claude plugin install bstack@bstack-local
```

Inside a session these are `/plugin marketplace add <path>` and `/plugin install bstack@bstack-local`. Changes to the plugin are picked up when a session starts, or with `/reload-plugins`.

## Tests

```
npm test
```

## Background

bstack borrows ideas from [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan, [mattpocock/skills](https://github.com/mattpocock/skills) and [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills), and adds what none of them cover: the parts of addon development that only exist in World of Warcraft.

## License

All rights reserved. You may install and use bstack; see [LICENSE](LICENSE).
