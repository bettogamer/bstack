# bstack

A development process for Claude Code, packaged as a plugin. The core idea: a rule you keep repeating stops being prose and becomes a check that enforces itself.

## Layers

bstack is one plugin with the same steps in any project:

| Plugin | Scope | Status |
|---|---|---|
| `bstack` | The workflow, the same in any project: a short spec the owner approves, each criterion built test first, a review and a proof by agents that did not write the code, and a pull request the owner merges. Around it, the tools: a plan in phases, decision records, the reading of screens, the record of what a client said, a retrospective and a scoreboard. What a technology adds is under `tech/`: a web project (`tech/web/`) and a World of Warcraft addon (`tech/wow/`). | v0.27.0 (one hook with eleven rules, the rule about deploying before a proof in the game, a session size notice, a notice of the next step, a notice of the errors the test bench saved, seventeen skills, eight agents) |
| `bstack-<platform>` | Other platforms (Flutter, iOS, Android...). | Added when a real project needs one |

What a technology needs is an adapter and what it knows, under `tech/`, never a step of its own. World of Warcraft came in that way, and so did what a client says: both were plugins of their own once, and whoever still has one of those installed uninstalls it (with both installed, its rules would run twice).

A tool comes in through a slot with a name, and no script of a step knows it: a reader of a proof is a module of `scripts/readers/`, a source a spec is held against is a module of `scripts/sources/`, and `scripts/lib/tech.js` says which ones there are. Today there is one of each, `screen-review` and `client`. The contract is written at the top of each file.

bstack is written in English, but it does not change the language you work in: Claude keeps answering in the language you write to it.

## Setting up a project

The plugin is installed for a person, so it is there in every folder they open. A project says it uses bstack with one file, `.claude/bstack.json`. In a project that has none, the rules that are the owner's everywhere still run (`no-push`, `no-ai-attribution`, `no-hook-bypass`, `no-unbounded-read`, the four `no-unasked-*`, and the notice of the size of a session); the three rules of a pull request say nothing, and so do the rule about deploying before a proof in the game, the notice of a session that opens and the notice of the errors the test bench saved. `next.js` still answers when someone runs it, with a `Setup:` line that says the project is not set up. The list of skills and agents stays: a plugin cannot hide it per project.

`/bstack:setup-project` writes the file, and only the owner opens it. Its script, `scripts/setup.js`, looks before it asks:

| It says | From |
|---|---|
| The product, when it is another repository | The file the project already has, or `--product` |
| The folder of specs | The file the project already has, or a `docs/specs` that holds a spec |
| Where the note of a pause is kept (`handoff`) | `docs/handoff`, unless the file or `--handoff <folder>` names another. The key is written only then |
| The language of the code | The names of its files and folders. English unless they say another; one that is not English is noted as it is |
| The languages of the screens | `<html lang>`, files of texts (`es.json`), the `## Notes-esES` of a `.toc` |
| That there is a client, and where what they said is kept | A record in `docs/client/` (`said.md` or `questions.md`), or `--client [<folder>]` when there is none yet |
| How an addon is proven in the game (`proof`) | The script file of ProvingGrounds (`PGPull.lua`), the script that copies the addon into the game (`scripts/deploy-local.ps1` and the values its `-Flavor` takes) and the line of `AGENTS.md` that names the reader of the bench |
| When a change is built in a copy of its own (`worktree`) | The file, or `--worktree never\|when-needed\|always`. The key is written only then |
| The ports its check and its proof take (`ports`) | The tests and the configuration of the test runner: a variable with a number to fall back on (`process.env.E2E_PORT ?? 3100`, `${API_PORT:-43100}`) and, as `fixed`, a constant no variable changes (`const DB_PORT = 54329`). A port seen only outside the tests is listed and not written, and a file that already lists its ports is the list: what is seen and not in it is named, never added. `--ports NAME=port,...` and `--fixed-ports` say them |
| `check`, `fix`, `design` | Only what the owner wrote |

Run with no flag it writes nothing: it prints what it saw, the file it would write and what it could not see, each with the flag that answers it. `--write` writes the file. It can be run again: what the file says wins over what is seen.

```json
{
  "product": "../shop",
  "specs": "docs/specs",
  "language": { "code": "en", "screens": ["es"] },
  "client": { "evidence": "docs/client", "said": "docs/client/said.md", "questions": "docs/client/questions.md" },
  "fix": { "maxLines": 60, "never": ["**/migrations/**"] },
  "design": { "screens": ["apps/web/src/**"] },
  "worktree": "always",
  "ports": { "E2E_API_PORT": 43100, "E2E_WEB_PORT": 45174, "fixed": { "DB_PORT": 54329 } },
  "models": { "builder": "sonnet" }
}
```

**Technologies.** `scripts/lib/tech.js` is the one place that says which technology a repository is: `web` when the `package.json` at its root declares a `check` or a `check:full` script, `wow` when it has a `.toc` of its own (not the one of a library under `libs/` or of the code of somebody else). A technology gives the steps three things and nothing else: how the full check runs, how a change is proven, and which readers look at what a proof captured. The project can say the first two itself: `check.command` names another command for its check, and `proof.driver` names who proves (`browser`, an agent walks the application; `pg`, the owner walks a script in the game). A repository that is neither has no route: `next.js` says so and the rules of a pull request say nothing there.

The file of an addon, as `setup.js` writes it for one that is registered in ProvingGrounds. Paths and commands are from the root of the product; a proof runs on the first client unless `--clients` names another:

```json
{
  "language": { "code": "en", "screens": ["en", "es"] },
  "proof": {
    "driver": "pg",
    "script": "Addon/dev/PGPull.lua",
    "clients": ["forever", "retail"],
    "deploy": "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/deploy-local.ps1 -Flavor {client}",
    "reader": "powershell -NoProfile -ExecutionPolicy Bypass -File ../ProvingGrounds/scripts/read-pg.ps1 -Flavor {client} -Brief -Addon Addon -Script {script}"
  }
}
```

**Copies.** `worktree` says when a change is built in a copy of the product made with `git worktree`: `never`, one change at a time in the main checkout; `when-needed`, only while another change is under way there (what a project that names nothing gets); `always`, every change in a copy of its own, and the main checkout stays on its base branch. It exists because a pull request can wait a long time for its checks (11 minutes each in the project it was measured on, 25 pull requests in three days) and nothing unrelated should wait with it. Every script takes the copy as `--repo`, and the session stays where it is, so one session can carry two changes; what `pr.js watch` and `pr.js checks` print names the change it is about. A change that needs the code of a pull request that has not landed starts from its branch (`--on`) and is opened against it.

**Ports.** Two copies that run their tests at the same time ask for the same ports, and so do two projects whose numbers meet. `ports` lists the ones the check and the proof of the project take, each under the environment variable that changes it, with the number the code uses when nobody sets it; `fixed` lists the ones written in the code. The main checkout keeps those numbers. Every other copy is given a number, the lowest one free, and its ports are the ones of the project plus 10 times that number (43100, 43110, 43120: 10 apart, because a project often takes two neighbours). What each folder holds is written in one file of the machine, `~/.claude/bstack-ports.json`, so a copy of one project never gets a port a folder of another holds; a folder that is no longer there holds nothing. That file is changed by one script at a time: whoever gives or frees ports holds a lock next to it (`bstack-ports.json.lock`) from the reading to the writing and the others wait, so two `worktree.js add` at the same time never give the same number, and a lock left by a script that ended is taken away by the next one. A product that keeps its own file in git has one in every copy: a copy whose file lists no port yet (the line has not reached its branch) takes the list of the main checkout, and the scripts say so. `worktree.js add` gives a copy its ports and `remove` frees them; a copy made by hand gets them the first time a script runs there. `check.js` and `build.js` set those variables for what they run, `proof.js start` says them to whoever starts the application, and `worktree.js --status` says them again. A file only knows what bstack starts, so before a run the system is also asked who listens on those ports: the full check does not run while a program holds one, and the line names the program, its pid and the folder it was started in. Nothing stops a program it did not start. A `fixed` port cannot be moved: two copies cannot run what takes it at the same time until the product makes it a variable, and `setup.js` says so, as it says a port a folder of another project also holds and one in the range the system hands out to any program (49152 and up).

**Languages.** `build.js start` and `review.js start` print one `Language:` line from the file, for the builder and the readers. In the first project built from nothing with bstack the code came out in Spanish, because nothing said otherwise, and moving it to English took two phases. The line is not a check: nothing refuses code in another language yet.

**Models.** Three layers, and the last one that names a model wins: the default (`fable` for the session of `write-spec`, `opus` for the session of `build-from-spec`, and the model each agent names in its own file), the file of the person (`~/.claude/bstack.json`, for all their projects) and the file of the project. `setup.js models` prints the table of who names each one; `models --user spec=opus` and `models --project builder=sonnet` write, and an empty value removes. The `Model:` line of `next.js` names a second model, the next one down of `fable`, `opus`, `sonnet`, `haiku`, for the day the first is not available: bstack cannot see a quota, so it tells the person what to change to. An agent takes `inherit` to run on the model of the session. When somebody changed the model of an agent, the `start` of its step prints a `Launch:` line and the agent that hands out the work passes that model. Only the defaults are tested: no measurement compares what a reader finds or a builder builds on another model.

## The tools (v0.27.0)

| Piece | Kind | What it does |
|---|---|---|
| `hooks/guard.js` | `PreToolUse` hook (Bash, PowerShell, Read, Edit, Write) | Runs every matching tool call through the rules in `hooks/rules/`. The first rule that fires blocks the call and tells the agent why. |
| `hooks/rules/no-push.js` | Rule | The agent pushes only when the owner asks: blocks `git push` (branches and tags) and `gh repo create --push` unless the prompt being answered asks for a push (and does not forbid it). `gh pr create` and `gh release create` follow the same rule with their own words: the prompt must ask for a pull request or a release with a verb ("abre un PR", "create the release"); asking for a push does not allow them, and naming a release is not asking for one. `gh pr merge` runs only when the prompt asks for a merge by name ("fusiona el PR", "merge it"). Does not fire on `git stash push` or on text inside a commit message. |
| `hooks/rules/no-unasked-sign.js` | Rule | The owner signs a plan: blocks `phase.js sign` unless the prompt being answered says so by name ("firmo", "sign it") and does not forbid it. Also blocks an `Edit` or `Write` that adds a `Signed:` line by hand to a Markdown plan (a file with the phases marker), whatever the prompt says: `sign` checks the plan first. |
| `hooks/rules/no-ai-attribution.js` | Rule | Blocks commits, tags, PRs and releases whose message carries AI co-authorship (`Co-Authored-By: Claude ...`) or tool attribution (`Generated with ...`). Checks the command and the file passed with `-F` / `--file`. Human co-authors are allowed. |
| `hooks/rules/no-unbounded-read.js` | Rule | Blocks a `Read` with no `limit` on a data file over 200 lines (`.json`, `.jsonl`, `.csv`, `.tsv`, `.log`, `.xml`, and Lua under `SavedVariables/` or `dumps/`) or on any text file over 2000 lines. Tells the agent to write a reducer script, delegate to a cheap subagent, or read a slice. A `limit` above 2000 does not count as a slice. Images and PDFs pass. |
| `hooks/rules/no-hook-bypass.js` | Rule | The agent does not go around a repository's git hooks: blocks `--no-verify` on `git commit`, `push` and `merge`, `git commit -n`, `core.hooksPath` pointed outside the repository or unset, and `HUSKY=0`, unless the prompt being answered asks for it ("con --no-verify", "skip the hooks"). Reading the setting and pointing it at a folder of the repository (`.githooks`) are allowed. Does not fire on the same words inside a commit message or a heredoc. |
| `hooks/session-size.js` | `UserPromptSubmit` hook, and `PostToolUse` of `Agent` | Tells the agent when the context of the session passes 150k tokens, and again every 50k: finish the step in progress, start nothing else and open the `pause-safely` skill, which leaves the handoff and gives the line with the step and the model the new session opens on. In a project that is not set up for bstack the notice stays short and names no skill. The owner sees one short line of their own apart from the answer (`⚠ bstack: sesión en 182k (umbral 150k) · …`). It looks on every prompt and each time the session launches an agent, so a build that hands out one slice after another is told between slices: the agent just launched is the last one of that session. It measures the context of the last model call, not the tokens spent in total. Once per step; it never blocks a prompt. `BSTACK_SESSION_BIG` changes the threshold (`0` turns it off). |
| `hooks/deploy-before-proof.js` | `PostToolUse` + `Stop` hook | The rule `deploy-before-proof`: the agent deploys before asking the owner for anything in the game. Inside a proof it cannot be skipped, because `proof.js deploy` runs the deploy itself and nothing is asked before it. This hook is for the rest (a probe during a fix, a look asked for outside a proof): when a deploy script runs (`deploy.ps1`, `deploy-local.ps1`, `.bat`, `.sh`...) or `proof.js deploy` does, the time is recorded for that repository; when the agent ends a turn asking for something in the game and a `.lua`, `.toc` or `.xml` file is newer than the last recorded deploy, the turn does not end and the agent is told to deploy first, with the command the project names. A turn asks when its message carries the heading of a proof (`## Proof: ...`), when the `prove-it-works` skill was opened in it and the message names the game, or when a sentence of the message is an instruction to the owner ("haz /reload y mira..."); naming the game or `/reload` while reporting status is not asking. Only in an addon whose project is set up. |
| `hooks/session-errors.js` | `SessionStart` hook | The owner no longer reports that the addon failed. When a session opens in a project whose `proof.reader` names the reader of the ProvingGrounds test bench (`-File <path>/read-pg.ps1 ... -Addon <Name>`), it reads the errors and blocked actions of that addon saved since the last notice, on the clients the project names, and puts them in front of the agent, who names them in one line. Each error is told once: the mark moves to the time of the save it was read from. Nothing new, no save or no reader: it says nothing. |

The hook fails open: if it receives something it does not understand, or a rule throws, the command goes through.

To add a rule, create a file in `hooks/rules/` that exports `name`, `tools` (the tool names it applies to) and `check(toolInput, ctx)` (returns `null` to allow, or the reason for blocking), and add it to the `RULES` list in `guard.js`.

### Removing the attribution at the source

The hook catches attribution lines; Claude Code can also stop generating them. A plugin cannot set this, so add it to your own `~/.claude/settings.json`:

```json
{
  "attribution": { "commit": "", "pr": "", "sessionUrl": false }
}
```

### Scoreboard

`scripts/scoreboard.js` prints a few figures about how the work went, so a change to the process can be judged by what it moved. It only reads: git history, and the Claude Code transcripts of the repository under `~/.claude/projects/`.

```
node scripts/scoreboard.js --repo ../MyAddon --repo ../OtherRepo --days 30
```

Each figure is shown for the window and for the window just before it:

| Figure | Source | What it watches |
|---|---|---|
| Commits (active days) | git | Volume, to read the other figures against. |
| Fix commits, share of all | git | Rework: how much of the work is repairing earlier work. |
| Tags with a fix within 48 h | git | Releases that shipped something broken. |
| Commits with AI attribution | git | Should be 0 once `no-ai-attribution` is installed. |
| Sessions (owner prompts) | transcripts | Volume. |
| Context at first call, median session | transcripts | The fixed load: what a session carries before any work (system prompt, tools, skills, connectors, memory, the project's instructions). It is paid again on every model call. |
| Peak context, median session | transcripts | How full sessions get. |
| Sessions over 150k tokens | transcripts | Sessions that grew past the point where a fresh one is cheaper (`--big` changes the threshold). |
| Tool results over 20k chars, per session | transcripts | Large data loaded into the main thread. |
| In-game tests failed, share of answered | transcripts | Rounds of testing that came back broken. Counts the verdict `proof.js record` prints for a change the owner proved in the game (`Verdict: PASS` or `FAIL ... proven by the owner in the game`); empty in a project with no proofs in the game. A script the owner walked halfway is shown next to the share and does not count as failed. |
| Hook blocks | transcripts | How often each bstack rule had to step in. |

Under the table it says what filled the context in the current window: the share of tool result text by tool, the calls that returned the results over 20k characters (grouped by file, program, agent or skill), and the number of images in owner prompts and in tool results. Read it before proposing a fix for sessions that grow too large.

It also says how the default standards (`tech/default-standards.md`) were used, read from the decisions of the specs and the findings of the reviews, and not of a window: which one a builder named, which one a review cited and with which answers, which one nobody named or cited (after ten changes reviewed against them, one to propose deleting) and which one was declined more often than not.

`--until YYYY-MM-DD` moves the window back, and `--json` prints the raw figures. Claude Code deletes transcripts after 30 days by default (`cleanupPeriodDays`), so a baseline has to be saved while its transcripts still exist.

### Retro

`/bstack:learn-from-mistakes` is a retrospective on one repository that ends in checks instead of more prose. Only the owner can open it. It starts by reading the last entry of its own log and saying, change by change, whether the figure that change was meant to move did move. Then it groups what went wrong into classes (a class counts once it happened twice), fixes each at the highest level that works (remove the cause, then a check that blocks, a script, a skill edit, and a line in `AGENTS.md` only for a judgment call), proposes what to remove, and waits for approval before editing anything.

It never opens a transcript. `scripts/retro-evidence.js` reduces the sessions since the last retro to a digest of about 200 lines: the owner's prompts (cut short, bare go-aheads left out), hook blocks, failed in-game tests, corrections saved to memory, and which bstack skills, agents and rules were used or never used.

```
node scripts/retro-evidence.js --repo ../MyAddon
node scripts/retro-evidence.js --repo ../MyAddon --entry
node scripts/retro-evidence.js --repo ../MyAddon --check-log
```

The log is one file per repository under `~/.claude/bstack/retros/`, outside any repository because it describes how you work. Set `BSTACK_RETRO_DIR` to keep it elsewhere. `--entry` prints the entry a retro appends, with the window, the sessions and the scoreboard line filled in. `--check-log` reads the last entry and marks every figure that is not one the scoreboard prints and brings no command of its own: the next retro could not measure it. `BSTACK_PROJECTS_DIR` points both scripts at another transcripts folder.

### Phases

`scripts/phase.js` keeps the state of a milestone in its plan, so "where were we?" has one answer and nobody writes a state by hand. A phase is a vertical slice: it ends in something the owner can watch working. The plan carries two tables, found by their markers, with header text in any language:

```markdown
Signed: 2026-12-18

<!-- bstack:phases -->
| ID | Phase | State | Shows |
|----|-------|-------|-------|
| P1 | Add a quest from the menu | verified | Right click, "Add": the section appears |
| P2 | Counter per objective | built | The button reads 3/8 and goes up on a kill |

<!-- bstack:verdicts -->
| Date | Phase | Client | Verdict | Commit |
|------|-------|--------|---------|--------|
| 2026-12-19 | P1 | Forever 1.60.1 | pass | a1b2c3d |
```

The state is one of `planned`, `built`, `verified`, `waived`; anything else is a plan error, and so is a phase whose fourth column does not say what will be seen. Each phase has its contract under a `## P2` heading: what shows, what is in, what is out, what is uncertain.

| Command | What it does |
|---|---|
| `phase.js status` | Lists the phases, how many are built and not tested, which to test and which to open next, and the last verdict. |
| `phase.js check` | Says whether the plan is fit to be signed, and writes nothing. It is not when the tables are malformed, an open phase lacks its contract of four lines (`- Label: text`), a row of the decisions table (the optional `<!-- bstack:decisions -->` marker; the last column is the answer) has no answer, or the plan is over 200 lines, verdict rows aside. A decision without an answer that no contract mentions by its ID is called out, so the phases built on it do not read as settled. |
| `phase.js sign` | Writes `Signed: <today>` above the phases table when `check` passes, or replaces the date of a plan that was signed before. The `no-unasked-sign` rule lets it run only when the owner's prompt says they sign. |
| `phase.js open P3` | Fails, naming what is missing and what to do about it (uncommitted files that are not the agent's are the owner's: ask, never stash), unless the plan is signed, the working tree is clean, P3 is planned and has a contract, and fewer than two phases are built and not tested. On success it prints the contract of P3 and nothing else of the plan. |
| `phase.js set P3 built` | Writes `planned` or `built` into the table. |
| `phase.js verdict P3 pass --client "Forever 1.60.1"` | Adds a row with the date and the current commit. Refuses while files other than the plan are not committed: the row records the commit that was tested. `pass` makes the phase `verified`; `fail` leaves it `built`, so it still counts against the cap; `waived` needs `--note` with the owner's reason. |

`--repo` and `--plan` choose the repository and the plan; without `--plan` it takes the one plan under `docs/`, `docs/plan/` or the root that still has open phases. The procedure around these commands is in three steps, one phase per session (`whats-next` opens a phase when you say "start P3", `open-pr` marks it built, `prove-it-works` records your verdict): `status`, `open`, build from the contract with the uncertain part first and the "out" list as a wall, verify, `set built`, commit, ask for the real test, and record the verdict when you answer. A phase the owner proved in the game before its merge gets its verdict from `pr.js landed`, with no second look. No hook forces any of this yet: it holds as far as the skill is followed.

The `plan-milestone` skill (`/bstack:plan-milestone`) is how a plan gets written. It reads before asking, attacks the premise ("what is the smallest cut that is worth releasing?", and that cut is the recommended scope), interviews in rounds of up to four questions with a recommended answer each, and sorts every doubt that is left into a fact (the agent finds it), a fact only the real application can show (all of them in one probe test before the signature, on every target the project ships to), a decision of the owner (asked, never closed by the agent) or a matter of look and feel (a throwaway prototype on its own branch; only the decision reaches the plan). Then it cuts the work into vertical phases, the thinnest end-to-end path first and the most uncertain next, writes the plan from `skills/plan-milestone/template.md` with no test scripts or logs in it, runs `check`, and stops to ask for the signature. It runs `sign` only after the owner says yes, and it never opens a phase in the planning session. The same skill re-cuts an existing plan and changes a signed one, which needs signing again.

In a web project a phase is one change of bstack: `write-spec` starts from the contract `open` prints and writes `Phase: P3` in the spec, the phase is `built` when the change landed, and the verdict is the owner's after looking at it deployed. `next.js` reads the plan to say which phase comes next; it never writes in it.

### Investigate

The `investigate` skill (`/bstack:investigate`, and Claude reaches for it when you ask how something works, why it is the way it is, or to find something out) is the procedure for answering a question without changing anything. It sends each kind of question where its answer is kept: how it works today, to the code and the code running; why, to the commits, specs and decisions; what is in the data, to the data; something outside, to the source that owns the fact. The answer comes first, every claim says where it comes from, and each is marked `read`, `ran` or `inferred`. It writes no file unless asked, and when the answer turns up a bug or a change it names the route and does not start it. It has no script: nothing here can be checked by one.

### Screens

The `screen-review` skill (`/bstack:screen-review`, and Claude reaches for it when you ask to look at a screen, a screenshot or a canvas) has screens read by an agent that did not build them, in any kind of project. It does one of three jobs: `use` (does something stop or mislead the person?), `fidelity` (is what was built what was designed?, each difference being the same, a limit of the platform, a decision in force with its citation, different, missing or not seen) and `design` (is the design ready to be built?). Up to three ideas to improve the screen come only when you ask for them, apart from the findings, and stop nothing. Nothing is fixed there: each finding goes to the route of the project.

The agent, `agents/screen-reviewer.md`, holds what is true everywhere: the method, the classes, the evidence and five questions put to every screen (what fires an action that cannot be undone, where the answer of an action shows, whether a signal means two things, whether the person is corrected too early or cut in silence, and what happens with no data or a lot of it). A technology adds its own in `tech/<technology>/screen-review.md`; the web and World of Warcraft have one. A project says where its design is and which source rules in a local skill `screen-review-<app>`, written from `skills/screen-review/recipe-template.md`. No script checks a reading asked for this way; the one of a web walk is checked by `proof.js`.

### Decision records

The `record-decision` skill (`/bstack:record-decision`, and Claude reaches for it when a decision that will last is taken, or when `plan-milestone` or `write-spec` send it a row of their decisions table) records **why**, for the few decisions that outlive the change they were taken in. A plan and a spec already hold everything decided in one change, and `AGENTS.md` holds the rule in force; the record holds the reason someone would otherwise have to guess. The bar is three conditions at once: hard to reverse, surprising without context, and a real trade-off. A rule of how to work is not a record, and neither is a decision that only matters inside its change. It needs no approval of its own, because it writes down a decision already taken: the message that asks for the signature or the approval names the records written.

A record is a title, one line and a paragraph:

```md
# 0003 - Own accounts and sessions, no Supabase Auth

Decided: 2026-12-19 · owner · h1 D5

We use the Postgres of Supabase and not its Auth: <one to three sentences with the context and the why>.
```

`scripts/adr.js` does what can be done by a machine:

```
node scripts/adr.js list                         # the decisions that hold, one line each
node scripts/adr.js new "<title>" --from "h1 D5" # the next number, in the folder the repository uses
node scripts/adr.js supersede 3 --by 7           # marks the old one and lists every place that cites it
node scripts/adr.js check                        # exit 1 when something does not agree
```

A repository that already keeps records keeps its folder (`docs/adr`, `docs/decisions`, what `.adr-dir` says), its numbering and its own shape: `new` writes the title the way the last record does and says which record to copy the sections from. When a decision changes, the new record names what is dropped and the old one stays, opened by a `Superseded by` line the script writes, so a citation by number still resolves; a decision that changes in part is rewritten whole. `check` fails a title whose number is not the file's, a repeated number, a record with nothing under its title, a dead link between records, an index that misses a record, and every `ADR-NNNN` cited anywhere in the repository that does not exist or was superseded, naming the one that holds. `--also <dir>` reads the citations of another repository, as a product kept apart from its documents needs. `plan-milestone` reads `list` before asking, so a milestone does not decide again what is on record.

## What World of Warcraft adds (`tech/wow/`)

An addon runs inside the game, where no agent can go. The steps are the same as in any project; what changes is how the check runs and who proves, and that is all `tech/wow/` holds.

| Piece | Read or run by | What it is |
|---|---|---|
| `tech/wow/check.js` | `scripts/check.js` | The check of an addon, one stage after the other: `luac -p`, luacheck, taintlint and the tests (`tests/run.lua`, or busted). A line per stage (`PASS`, `FAIL`, `BLOCKED`, `SKIP`, `NOT INSTALLED`) and only the lines that fail. A missing tool is `BLOCKED`, never a pass. taintlint is the one a machine can do without: its stage is `NOT INSTALLED`, a `Missing:` line says the command that adds it (`npm install -g taintlint`) for the owner to hear once, the chain passes without it, and the verdict and the stamp say `without taintlint`. It is looked for in `BSTACK_TAINTLINT`, in the `node_modules` of the addon, in a checkout next to it, on the PATH and through npx. The stages that compile and run Lua use `luac5.1` and `lua5.1` when the machine has them, because the game runs Lua 5.1, and say which version ran: a newer Lua refuses code that is legal in the game and accepts code the game refuses. It finds the files itself (no vendored `libs/`, no `related-addons/`). |
| `tech/wow/proof.js`, `tech/wow/pg-script.lua` | `scripts/proof.js` | What the `pg` driver knows about ProvingGrounds, the test bench the owner walks a script on. The loader runs the script file of the addon with Lua, outside the game, and says what it registers. The problems of a script are said before the deploy (it does not load, another id, more than ten steps, a criterion with no step, a text the bench would cut), because after it each mistake costs the owner a trip into the game. The reader of the bench prints one line per script, in Spanish; its forms are pinned in the tests, and a line that is not understood is `BLOCKED`, never a guess. |
| `tech/wow/prove-it-works.md` | Whoever writes the script of a proof | What goes to the owner (only what the game alone can show; what code can check is a `run` step), how a question is written (the expected values already computed, answered with yes or no), when another client is asked for, and the table of a screen against its design, done when the owner asks for it. |
| `tech/wow/fix.md` | Whoever makes a fix | How the errors of the game read (a secret value, a call that throws, a cascade from a file that aborted, a protected action), how a fault is reproduced without the owner (a test with the mocks of the repository, a reducer of the SavedVariables, instrumentation and one short run), where the cause hides (the load order of the `.toc`) and when a guard is the fix. |
| `tech/wow/screen-review.md` | The `screen-reviewer` agent | What the game adds to the reading of a screen: three questions that only exist here (what Escape closes, what happens in combat, what is read over the world), what the common ones look like in an addon, what a capture of the game can get wrong, and which differences with a design are limits of the game. What a component of the UI library does not allow is not one of them. |

Two agents came with it. They carry no project context of their own: each reads `AGENTS.md` at the repository root (`CLAUDE.md` if there is none) before acting.

| Agent | Model | Use it when |
|---|---|---|
| `report-writer` (was `scribe`) | Sonnet | The result is a document: an inventory of a reference addon, a parity checklist, the analysis of a large dump. Writes under `docs/` and returns at most 20 lines plus the path. |
| `wow-api-researcher` (was `loremaster`) | Sonnet | You need a fact you must not guess: the real behaviour of a client API, whether a value can be secret, how a reference addon solves something. Read-only; every claim is cited and marked measured, inferred or guess. |

`inspect` is gone: a screen of an addon is read by `screen-reviewer`, on `opus` unless `setup.js models` names another. An addon the test bench does not know keeps the check, the two agents and `fix`; a proof in the game needs it registered in ProvingGrounds.

## The steps of a change (v0.27.0)

The steps act in a git repository of a technology bstack knows (`scripts/lib/tech.js`): a web project, whose root `package.json` declares a `check` or a `check:full` script, or a World of Warcraft addon, which has a `.toc` of its own.

A change starts as one short spec the owner approves: what the user gets and the criteria that will say whether it works, with nothing about files or modules. Those criteria are then frozen. They are what the build takes one at a time, each written test first by an agent that starts clean, what the review reads the code against and what the walk looks for in the running application.

In a web project the agent can run the product, so the checks stop being something to remember and become a gate. The project says what a full check is: the `check:full` script of its `package.json`, everything it can run without a person (lint, types, unit tests, build, integration, end-to-end). The layer adds nothing to that chain. In an addon nobody but the owner can run the product: the check is what a machine can run without the game, and the proof is theirs, prepared so that it costs them one trip.

| Piece | Type | What it does |
|---|---|---|
| `scripts/spec.js` | Script | Checks and approves the spec of a change: one short Markdown file with a `Spec: draft` line, the acceptance criteria as a table under `<!-- bstack:criteria -->` (`ID \| criterion \| proven by`, where "proven by" is the level of the test, or who proves it in the running product: `walk` where an agent can walk it, `owner` in an addon, and the word the project does not use is refused), what stays out under `<!-- bstack:out -->`, and optionally the decisions under `<!-- bstack:decisions -->` (`ID \| decision \| answer \| by \| criteria`). `check` refuses a criterion that does not say how it is proven, a decision without an answer, without an author (`owner`, `agent`, `client`) or without the criteria it gave rise to (or `internal`), a missing "out" list, the name of a source file anywhere in the spec, and more than 80 lines (`--max-lines`). `approve` runs the same check and turns the line into `Spec: approved <date> · criteria <fingerprint>`. From then on `--status`, `review.js start` and `proof.js start` tell an approved spec from a draft and from one whose criteria were edited afterwards, and the last two refuse both. A file with criteria and no `Spec:` line is still accepted, with a note that nobody approved it. When the project has a client (the `client` key of `.claude/bstack.json`, or a record that is already there), `check` and `approve` also refuse a `client` decision that cites no question of it, one that waits on a question the client already answered, and an `owner` decision that cites a question the record still has open; that is the source `scripts/sources/client.js`, which reads the record with the reader of `client.js`. |
| `skills/write-spec/` | Skill (`/bstack:write-spec`) | The procedure around the script: find the project's recipe (a local skill `spec-<app>`: where specs live, which sources to read, who decides what, the words of the domain; written from `recipe-template.md` when there is none), read before asking, walk the screen before it exists when the change touches one (the screen of today at the sizes of the recipe, then the new flow through six moments: where the new thing lands, the action that cannot be undone, saving and its failure, the focus when the step changes, "back" half way, a colour or word that already means something; what a user can tell becomes a criterion, what was already wrong goes to "Out" as a fix), sort every open point (a fact is looked up, a cheap choice no user can tell is the agent's, what the user gets or is costly to undo is asked, what only a client knows is marked, a question of looks gets a prototype: the question first, three variants that differ in structure on the real screen for the owner or what the recipe says is sent to a client, a `proto-<name>` branch that is never merged, one round, and the answer as a row of the decisions of the spec), with a record of the client, cite its question in every `client` row and record with `decide` what the owner answered of one that was open, ask the owner in rounds of up to four independent questions, write the spec from `spec-template.md`, show the criteria and the decisions taken alone, and stop until the owner approves. |
| `hooks/rules/no-unasked-approval.js` | Rule | `no-unasked-approval`: `spec.js approve` runs only when the prompt being answered approves ("apruebo", "aprobado", "approved"; not a bare "sí"), and a `Spec: approved` line is never written into a Markdown file by hand. |
| `scripts/build.js` | Script | Keeps the record of building a change from its approved spec, one criterion at a time. `start --spec <file.md>` opens a build on a branch of its own (never on `main`), refuses when the records of another change still live in the checkout (a build on another branch that exists and did not land, or a pull request that did not land: the records are one per checkout, so that change goes in a copy of its own, or waits where `worktree` is `never`), refuses a new change in the main checkout where `worktree` is `always`, and refuses a spec that is a draft, whose criteria were edited after the approval, or that nobody approved through `spec.js`. For each criterion the spec says a test proves, `red --criterion <ID> -- <command>` runs the test and records it only if it fails, printing the tail of the failure; `green --criterion <ID>` runs it again and records it only if it passes. A criterion whose test passes at once because an earlier slice already made it true has no honest red: `covered --criterion <ID> --by <ID> -- <command>` records that, only when the other criterion has its own red and green and the test passes, and the spec reviewer is told to read that test harder. `close` asks for a red and a green run of each of those criteria (or `covered`), everything committed and the full check green. A criterion proven only by a walk needs no test here. Opening again keeps what was seen for the criteria that did not change. It reads exit codes: it cannot tell a test that fails for the wrong reason. |
| `skills/build-from-spec/` | Skill (`/bstack:build-from-spec`) | The procedure around the script: find the project's recipe (a local skill `build-<app>`: the branch, the command that runs one test at each level, where tests go, the order inside a slice, what is never touched; written from `recipe-template.md` when there is none), open the build, cut the work into slices of one criterion (the main path first, end to end; then the least certain), send a new builder for each slice, one at a time, and decide on what comes back; one browser test of the main path at the end; close, then review and walk without waiting for the owner. The session that coordinates writes no product code. |
| `agents/builder.md` | Agent | Builds one slice in a clean context: reads the spec, the recipe and the commits before its own, writes the test of its criterion with the values of the spec, sees it fail through `build.js red`, writes the least code that passes, checks what else it could break, and commits. It stops on a criterion it cannot build as written, on a test that will not pass after two attempts, and before anything that cannot be undone. It never edits the spec and never weakens a test. |
| `tech/default-standards.md`, `scripts/lib/standards.js` | Reference, library | The standards a project gets when it wrote none of its own: eight rules on the shape of code (`data-shape-first`, `domain-in-one-place`, `validate-at-boundary`, `types-reject-impossible`, `safe-to-run-twice`, `separate-shared-state`, `easy-to-trace`, `code-in-english`), each with a name to cite and the question that checks it against the code, in under 2.6 KB. `build.js start` and `review.js start` print its path in a `Standards:` line, the review only when its standards axis reads. The builder reads it before it writes and names in its report the rule that changed a choice, or says none did; the coordinator writes that in the decisions of the spec, as `agent`. The standards reviewer may cite one by its name, and only with a case of the change that answers its question. A rule of the project wins over them. While the product has fewer than ten files of code of its own, `build.js start` also prints a `Conventions:` line: each builder lists the conventions it set that nobody told it, and they reach the owner in the pull request. |
| `scripts/readers/screen-review.js` | Reader of a proof | The reading of the screens by the `screen-reviewer` agent: when a proof is not read, what the agent is handed, the eight questions each screen answers and what keeps a reading from counting. `proof.js` waits for every reader of the proof and knows none by name. |
| `scripts/sources/client.js` | Source of a spec | What the decisions of a spec owe the record of the client. `spec.js` asks every source and knows none by name. |
| `scripts/lib/tech.js` | Library | Says which technology a repository is, `web` or `wow`, the driver of its proofs, their readers and the sources of a spec. The one place that asks: `next.js`, the rules of a pull request, `setup.js`, `check.js`, `proof.js` and `spec.js` ask it. |
| `scripts/check.js` | Script | Runs the check of the project: `check:full` with the package manager of a web project, the chain of `tech/wow/check.js` in an addon (where `--quick` is the same chain, files or `--only` run a part of it that leaves no stamp), or the command the project names under `check.command`. When it fails it prints only the tail of the output. When it is green it writes a stamp in `bstack/` of the git directory, where every record of a change is kept (the check, the build, the review, the proof and the pull request; what a version before v0.24.0 left under another name is moved there by the first script that runs, once per copy, and nothing of today is written over). The stamp says which code was checked: the tree git would write for the files as they are, so a check that ran before `git commit` still stands after it and any later edit needs a new run. It ends with one line: `Verdict: PASS`, `FAIL`, `PARTIAL` (only `check` ran, or the project has no `check:full`) or `BLOCKED`. `--status` runs nothing and says whether the code as it is now carries a stamp. |
| `hooks/rules/check-before-pr.js` | Rule | `check-before-pr`: a command that opens a pull request (`gh pr create`) is blocked unless the commit it would publish carries a green stamp of the full check. It follows a `cd` to another repository in the same command. |
| `skills/run-checks/` | Skill (`/bstack:run-checks`) | The short skill of the check: one script for any technology, when a part of an addon's chain is enough and when it is not, and that a green check is not a proof. |
| `scripts/review.js` | Script | Keeps the record of a review of a change, read on three axes that never mix: standards, spec and bugs. `start --base <ref> [--criteria <file.md>]` pins what is under review (everything since the base, uncommitted and new files included), refuses a base that is not a commit or an empty change, and leaves the diff and one report per axis in `.bstack/review/` of the working tree, a folder it tells this clone of git to ignore (agents cannot write inside the git directory); when the review closes the folder moves into the git directory. `record` refuses a report whose findings cannot be checked (no file and line of the change, no rule cited, a criterion without a state, a bug said to be run without its command), gives each finding an ID and turns a criterion with no test into a finding. `close` closes the review only when every finding has an answer (`fixed`, `declined` or `owner`) and a note, and none was removed. There is no pass or fail: the record says whether every lead was answered. Without criteria the spec axis does not run, and every line of the record says so. |
| `skills/code-review/` | Skill (`/bstack:code-review`) | The procedure around the script: find the project's recipe (a local skill `review-<app>`: where the standards are written, what tooling already enforces, which rules cost most when broken; written from `recipe-template.md` when there is none), the base and the criteria; send the three reviewers together with nothing but the recipe and the output of `start`; answer each finding once. A broken written rule, an unmet or untested criterion and a bug are fixed with a test that fails first; a judgement goes to the owner as a question. One round: the reviewers are not sent again after the fixes. |
| `agents/standards-reviewer.md`, `agents/spec-reviewer.md`, `agents/bug-hunter.md` | Agents | One question each, in a clean context. The first holds the change to the rules the project wrote down and cites the rule in every finding. The second says, for each criterion, where the code does it and which test proves it, and what the change does that nobody asked for. The third looks for what breaks, names the input that triggers it, and says whether it ran it or only read it. None edits product code, launches agents or records anything. |
| `hooks/rules/review-before-pr.js` | Rule | `review-before-pr`: a pull request also needs a closed review of the work on its branch (same branch, same point of departure from the base). The review does not have to be of the exact commit: fixes come after it, and the check and the walk cover those. |
| `scripts/proof.js` | Script | Records the verdict of a walk through the running application. `start --criteria <file.md>` opens a walk on code that carries a green check: it reads the acceptance criteria (the list or table under the `<!-- bstack:criteria -->` marker, each with an ID; of an approved spec, only the ones proven by a walk), creates an evidence folder inside the git directory and leaves a report to fill. `record` reads the report and refuses it when a criterion has no result or no evidence file on one of the viewports, when a file is missing, older than the walk or outside the evidence folder, when nothing was run, or when the code is no longer the code that was walked (so a walk cannot leave the product changed). The verdict is derived, never chosen: `FAIL` if a criterion is not met or a finding is a defect, `NOTES` if anything else was noted, `PASS` otherwise; a walk the environment blocked records nothing. `waive --note` is the owner's way out, and `--status` says whether the code as it is now was walked. A walk that would end in `pass` or `notes` is not recorded until the design reader left its reading next to the report: `record` answers `NOT RECORDED` with the paths to hand it, checks that the reading names every image of the walk and the source it read, that it answers the eight questions of the reader for each screen it lists and says where it looked, and that each finding has a class, a text and its evidence, and adds its findings to the acceptance-tester's before deriving the verdict. The screens no capture shows are listed as read only in the code. The reading is not asked for on a fix, on a change that touches none of the screens the project lists, or on a project that turned it off with a reason (`design.screens` and `design.off` in `.claude/bstack.json`); the record and the page of the pull request say which. With the `pg` driver, the one of an addon, the owner proves the change in the game and there is one command more: `start` opens the proof on the first client the project names (`--clients` for another) and gives the script its id; `deploy` loads the script file with Lua, refuses one the bench or the reading would trip on, runs the deploy command of the project and leaves the proof waiting for the owner, with the four lines to say to them; `record` asks the reader of the bench for the line of that script and answers `WAITING` (not loaded, not answered, walked halfway: nothing is recorded), `FAIL` with the step, its criterion and the owner's note, or `PASS`. It refuses code that changed after the deploy. The script file is not code of the product: rewriting it leaves the check standing. |
| `scripts/notes.js` | Script | Keeps what the walks saw that does not stop the change (`design` and `decision` findings, of the acceptance-tester and of the design reader), each with an ID, until someone answers it. `proof.js record` adds them, also those of a walk that failed; the next walk replaces the record and not the notes. `answer <ID>` takes `--fixed <commit>` (a commit that exists), `--stays "<the owner's reason>"` or `--same <ID>` for one that repeats another. The page of the pull request carries the open notes of every walk of its branch, and `next.js` counts the open ones of every change. They live in the git directory all the worktrees share, so they stay on the machine that walked. |
| `skills/prove-it-works/` | Skill (`/bstack:prove-it-works`) | One procedure for the two ways a change is proven. Where the owner proves it in the game: read what `tech/wow/prove-it-works.md` says, rewrite the script file, `deploy`, say what it printed and end the turn; the verdict is the line of the reader, never what is written in the chat. Where an agent walks it: find the project's recipe (a local skill `proof-<app>`: launch, doctor, drive, evidence, cleanup; written from `recipe-template.md` when there is none), find the criteria, open the walk, send the acceptance-tester with nothing but the criteria and the recipe, record. A `FAIL` goes back to be fixed with a test that fails first and is walked again by a new acceptance-tester, twice at most. When the script says nobody has read the screens for design, the skill launches the design reader with the paths the script names and records again. |
| `agents/acceptance-tester.md` | Agent | Walks every criterion on every viewport through the path a user takes, saves a screenshot and an accessibility snapshot of each, classifies what else it sees (`defect`, `design`, `decision`), fills the report and cleans up. It never edits product code and never states a verdict. |
| `tech/web/screen-review.md` | Reference | What the web adds to the `screen-reviewer` agent: three questions that only exist here (where focus goes, what back loses, the contrast of the focus indicator), what the common ones look like in a browser, and what a capture can get wrong. |
| `hooks/rules/proof-before-pr.js` | Rule | `proof-before-pr`: a pull request also needs a `pass`, `notes` or `waived` verdict on the commit it would publish. `no-unasked-waiver`: `proof.js waive` runs only when the prompt being answered asks for it by name ("dispensa el recorrido", "sin verificar", "waive it"). |
| `scripts/pr.js` | Script | Delivers a change: the one way the agent publishes without being asked. `open --remote <name> --base <branch> --title <text> --body <file.md>` refuses a branch that is deployed or merged into (`main`, `master`, `production`, the base) and code whose build is not closed, or whose full check, review or walk is not green on the commit it would push; then it pushes the branch, never forced, and opens the pull request on the repository of that remote (or updates the one already open). The body is written from the records, with what waits for the owner on top: the decisions the agent took alone, the review findings left for the owner, the notes of the walk, the criteria whose test nobody saw fail. The agent adds two parts in a file of at most 25 lines: a drawing of the change and the door (`Door: one-way` or `two-way`, `Blast radius:`). `watch` waits for the checks of the pull request and ends in READY, RED or WAITING; `watch --rerun` starts failed runs again, once per commit; `watch --once` reads them one time and comes back, and `checks` does that for the pull request of every copy of the product. Both name the change and its copy, and an `Apart:` line says when another change is under way, so that the news of one does not take the place of the other. A change made on top of a pull request that has not landed is opened against the branch of that one; `merge` refuses it until that one lands, then moves it to the base. The delivery keeps the commit the one below was at, because the checks ran on top of it: if that one lands with commits this change's branch does not hold, `merge` refuses before it moves anything, and the one below says so in a `Stacked:` line when it is delivered again or lands. `merge` merges only the commit that was delivered, with green checks. `landed` confirms the merge commit is in the base, writes a `Landed: <date> · <pull request>` line under the `Spec:` line of the spec (to be committed where the spec lives, so every copy of the project knows the change is in) and, with `--mirror <remote>`, says how far behind a mirror is. A change the owner proved in the game lands with its phase verified: `landed` writes that proof as the verdict of the phase its spec builds, on the commit that was delivered, and they are not asked to look again. |
| `skills/open-pr/` | Skill (`/bstack:open-pr`) | A one-way door carries a `Way back:` line (`pr.js` refuses the page without it) and is looked at where it is deployed after the merge. The procedure around the script: find the project's recipe (a local skill `pr-<app>`: the remote and the base, the title, the merge method, what to look at after the merge, what stays with the owner; written from `recipe-template.md` when there is none), write the drawing and the door, open once, watch in the background, tell the owner when it is green and stop, merge when they ask, and look at the deploy before calling it delivered. |
| `hooks/rules/no-unasked-merge.js` | Rule | `no-unasked-merge`: `pr.js merge` runs only when the prompt being answered asks for a merge by name ("fusiona el PR", "merge it"; not a bare "sí"), and never in a session no person typed into. |
| `scripts/worktree.js`, `scripts/lib/copies.js`, `scripts/lib/ports.js` | Script, libraries | Makes, lists and removes the copies a change is built in. `add --branch <name> --base <branch> --remote <name>` makes the branch from the base as the remote has it now, in `<product>-worktrees/<branch>` next to the main checkout, and names what git ignores there and the copy lacks; the recipe `build-<app>` says how a copy is made ready. In a project that lists its ports it gives the copy its own and says them (`scripts/lib/ports.js`; see "Setting up a project"), `--status` says them again and `remove` frees them. `--on <branch>` starts from a pull request that has not landed. `list` says what each copy holds, from its records. `remove` takes the copy of a change that landed with nothing uncommitted, keeps its records in the git directory and deletes its branch when no commit of it would be lost; `--landed` does it for all of them. A branch another copy departs from (a change built on it with `--on`) stays while that copy is there, because the review of that change reads what it adds from it, and goes with the last copy that departs from it. It never forces: what stays, it says why. Where `worktree` is `never`, `add` makes none. |
| `scripts/next.js` | Script | Says where a change stands and which step comes next, from the records the other scripts left and nothing else: the state of the spec, the build, the review, the walk and the delivery for the code as it is, and one `Next:` line that names the skill to open (a draft goes to `write-spec`; an approved spec nobody built goes to `build-from-spec` in another session; a fix after the review sends the change back to close; a green pull request waits for the owner; a merged one asks for `landed`). It runs nothing and never asks the network. It reads the records of every copy of the product (`git worktree list`), so a change built in a worktree is announced from the main checkout with a `Worktree:` line that names its folder, and a `Copies:` line counts the ones of changes that landed and are still on disk; a branch that carries its approved spec and nothing else goes to `build-from-spec`; a build left on another branch becomes an `Also:` line that waits when the signed plan puts a phase still planned before the one it builds. A `Model:` line names the model of a session of `write-spec` (`fable`) or of `build-from-spec` (`opus`), which `models` in the configuration changes. When the product is another repository than the one sessions open in, or to see specs nobody built yet, the project says where in `.claude/bstack.json` (`product`, `specs`; see "Setting up a project"). `pr.js landed` writes a `Landed:` line into the spec of the change it closes, so a spec already delivered is not offered again, on this copy of the project or on any other. The records of a change under way stay in the copy that built it: on a branch that carries commits no main branch has and no record explains, the script says so, and with an approved spec waiting it sends nobody to build. |
| `scripts/lib/plan.js` | Library | Reads the milestone plan (under `docs/`, `docs/plan/` or the root) so `next.js` can print a `Plan:` line (how many phases are verified, which wait for the owner's verdict, which is the next to define) and, when no change is under way, name what the plan asks for: record a phase that landed and still reads `planned`, wait for the signature, wait for the owner with two phases untested, or define the next phase. A spec names its phase with a `Phase: P3` line, which `spec.js check` validates. It only reads; a test holds its rules equal to those of `phase.js`. |
| `hooks/session-next.js` | Hook (`SessionStart`) | When a session opens in a project with a change under way, or with a plan that has a phase to open or one waiting for the owner, puts those lines (twelve at most) in front of the agent, so the owner no longer carries "next, in a new session: ..." from one session to the other by hand. Silent when nothing is under way, in a project of no technology bstack knows and in one that is not set up. While a proof in the game waits for the owner, the line says which script, on which client and since when. |
| `skills/whats-next/` | Skill (`/bstack:whats-next`) | The entry for work that names no step. A change under way: run the script and open the skill it names. New work: a table by kind (a feature goes to `write-spec` and then, in another session, `build-from-spec` through `open-pr`; a question is answered by reading; something broken in code that already landed, or a change whose whole contract is the owner's sentence, goes to `fix`; what a review or a walk finds in a change still being built goes back to `build-from-spec`; something too slow, a refactor or a dependency raised goes to `write-spec` with the owner told there is no route of its own, a figure measured first for the one and criteria of what must stay the same for the other; what is not product code belongs to the project's own skills), the two rules about sessions, and how a project names a model for an agent. A test fails if the table names a skill that does not exist or leaves one out. |
| `skills/fix/` | Skill (`/bstack:fix`) | One procedure in any technology: what only the web or only an addon needs (`tech/web/fix.md`, `tech/wow/fix.md`) is read from the `Knowledge:` line `build.js fix` prints. The owner is told in one line what was understood; a check that could have caught the fault is added; after two fixes that did not hold, what both took for true is tested before the third. When specs of the project say their change landed in the last seven days the script names them as the fix opens, and the owner is asked whether to revert first; a fault that will not fail locally goes through their data, their path, their logs and timing before the agent stops. The short route, in one session and with no spec or approval: the owner's words are the request and the reproduction is the contract. `build.js fix --asked "<their words>" --expect "<what must happen>" --proof <level or walk>` opens it before any code, with up to three criteria; `red` has to fail the way the owner saw it; the cause is named before the edit and the same fault is searched elsewhere; it closes on `check.js --quick` and only while it is still a fix (60 lines of product code, tests apart, and no path the project lists under `fix.never` in `.claude/bstack.json`); `review.js --axes bugs` gives it one reader, who also answers whether the change hides the cause; the acceptance-tester walks the reported case only when a criterion names `walk`; `pr.js` opens the pull request with a page that starts with what the owner asked and how it was understood. The full check runs in the pull request, and the merge is the one gate. A fix is not opened on a branch that is building a spec, nor in a checkout where another change is under way: that one goes in a worktree, which keeps its own records. |
| `scripts/pause.js`, `scripts/lib/handoff.js` | Script, library | The note a session leaves when it stops before its work is done. `start` prints what the records already say (the lines of `next.js`), the loose ends a script can see (files not committed, commits not pushed, a proof deployed that waits, findings and notes without an answer by their ID), the note before and where the new one goes. `check` refuses a note without its first line (the step the next session opens and the model it runs on), without one of its four parts (`Said and not written`, `Waiting for the owner`, `Not verified`, `Before touching`; each may say "nothing"), with a part of its own, past 40 lines, or silent about a file that is not committed; each refusal says what to do. One note per change, named after the branch of the product, in `docs/handoff/` of the repository the session is in or the folder the `handoff` key names; it is replaced at every pause and committed, so that it reaches another machine. `next.js` says it is there in a `Handoff:` line right after the step, with its date, and names the notes whose branch is gone. |
| `skills/pause-safely/` | Skill (`/bstack:pause-safely`) | Opened by the owner ("cerremos", "pausa", "sigo mañana", "relevo") and by the notice of a large session. Stop where nothing is half done, run `pause.js start`, go back over the conversation once for each of the four parts (how each one shows in a conversation is what the skill holds), write the note, `pause.js check`, commit it alone and end with the line the script gives. The note carries only what no record holds: of the 16 handoffs Briefly wrote by hand, 45 % of the bytes repeated the records by the titles of their sections. |
| `agents/*.md` (the eight) | Agents | Each names its model (`opus` for the six that do a step of the route, `sonnet` for `report-writer` and `wow-api-researcher`) instead of inheriting the one of the session, so a session opened on a costlier model does not launch five builders on it. The owner changes it for all their projects or for one (`setup.js models`), and the `start` of each step says the model to launch on when somebody did. |

```
node scripts/spec.js check | approve | --status  --spec <file.md> [--max-lines 80]
node scripts/build.js start --spec <file.md> [--repo <dir>]
node scripts/build.js fix --asked "<the owner's words>" --expect "<what must happen>" --proof <level|walk|owner> [--project <dir>] [--repo <dir>]
node scripts/build.js red --criterion <ID> -- <test command> | green --criterion <ID> | covered --criterion <ID> --by <ID> -- <test command> | close | --status
node scripts/check.js [--repo <dir>] [--script check] [--quick] [--max-lines 40] [--status]
node scripts/check.js [--only luac,luacheck,taintlint,tests] [file.lua ...]        # an addon: a part of its chain
node scripts/review.js start --base <ref> [--criteria <file.md>] [--axes bugs] [--repo <dir>]
node scripts/review.js record | close | --status
node scripts/proof.js start --criteria <file.md> [--project <dir>] [--repo <dir>] [--viewports phone,desktop]
node scripts/proof.js start --criteria <file.md> [--clients retail] [--project <dir>] [--repo <dir>]   # an addon: the owner proves it
node scripts/proof.js deploy                                                      # an addon: load the script, deploy, wait for the owner
node scripts/proof.js record | waive --note "<reason>" | --status
node scripts/notes.js [--all] | answer <ID> --fixed <commit> | --stays "<reason>" | --same <ID>  [--repo <dir>]
node scripts/pr.js open --remote <name> --base <branch> --title <text> --body <file.md> [--dry-run] [--repo <dir>]
node scripts/pr.js watch [--rerun] [--once] | checks | merge [--method merge|squash|rebase] | landed [--mirror <remote>] | --status
node scripts/worktree.js add --branch <name> --base <branch> [--remote <name>] | add --branch <name> --on <branch>  [--project <dir>] [--repo <dir>]
node scripts/worktree.js list | remove [--landed] | --status  [--repo <dir>]   # --status says the ports of the copy
node scripts/next.js [--repo <dir>]
```

## A project with a client

Someone outside who says what they want in messages, calls and files, and who answers late. The `client` key of `.claude/bstack.json` says the project has one: without it, and with no record written yet, `client.js` writes nothing and says how it is turned on (`setup.js --client --write`). A record that exists keeps working without the key, and `check` says the file does not name it. It is the record, the script that keeps it, a skill for when something arrives from the client, and one for asking them.

Three things are kept apart. **Evidence** is what the client sent, saved as it came in a folder (`docs/client/`), with the day in its name, and never edited. **Said** is a sentence of the client, word for word, with the file it comes from. A **question** is something the client did not say and that has to be known; it carries the answer taken meanwhile, and one of three states: `open`, `answered` (the client did, and a file proves it) or `decided` (the owner closed it without the client, who may still say otherwise).

```
## Q-014
State: decided
About: SAID-031
Question: Is a transfer rejected whole, or product by product?
Meanwhile: Whole
Answer: Whole
Source: owner · 2026-12-20
Asked: docs/client/questionnaire-3.md

- 2026-12-21: the client said by phone they would answer after the demo
```

No entry is written by hand and nothing is counted by hand: `scripts/client.js` gives the next id, writes the entry, and counts from the entries every time it is asked.

| Command | What it does |
|---|---|
| `client.js said --from <file> "<literal>"...` | Writes each sentence of the client as it was written, with the next id; messages that make one request are one literal, a line each. Refuses a file that is not in the evidence folder, gives the words back whole to compare them with the file, and says when its name does not start with a day. |
| `client.js correct <id> "<literal>"` | Puts right words that were copied wrong from the file, and keeps under the entry the ones it had. Refuses a question, and an entry whose file is not there. |
| `client.js ask "<question>" --meanwhile "<answer>" [--about <ids>]` | Opens a question. Refuses one with no answer taken meanwhile. |
| `client.js answer <id> "<answer>" --source <file>` | Closes a question with what the client answered. Refuses without a file of the evidence folder, and says what had been taken meanwhile or decided, so that a different answer is seen as a new change. |
| `client.js decide <id> ["<answer>"]` | The owner closes it without the client. It stays in the list. Refuses over an answer of the client. |
| `client.js note <id> "<text>"` | Adds a dated line under an entry: what happened later goes under it, not inside it. |
| `client.js confirm <id> "<part>" --source <file>` | The client confirmed one part of a question, with the file that shows it. The question keeps its state until every part is confirmed and it is answered. |
| `client.js asked <id>... --in <file> [--date <day>]` | Marks the questions that went out in a file sent to the client, and the day it went. |
| `client.js list [--open\|--decided\|--unasked\|--waiting\|--built\|--all]` | One line per question that still depends on the client, and the counts: open, never asked, decided without the client, answered. Each says how many days ago it was sent and how many of its parts were confirmed; `--waiting` gives what was sent and not answered, the longest waiting first; `--built` gives what a change that landed was built on without the client's word. |
| `client.js show <id>...` / `find <word>...` | One entry whole, with the specs whose decisions cite it and whether each landed, or the entries that have every word, without opening the files. |
| `client.js check [--also <dir>]` | Exit 1 when an id is defined twice, a state is not one of the three, an answer or a sentence points at a file that is not there, or a file of the repository (or of another one, with `--also`) cites an id that does not exist. |

**`client-said`** is the procedure for when something arrives: a message, a capture, an audio, an answer, or what the owner heard in a call. It runs in the session, with no agent, because the owner usually tells in the conversation what the capture does not show. The file is saved as it came; each thing the client asks for, states or asks about is written in their words; what it answers is closed with its file, and what it only touches is noted; what they left unsaid becomes a question with the answer taken meanwhile. The closing message opens with every place where the client went against something: an answer different from what had been decided, a request that a decision had ruled out, or something they said before. The agent never opens the two files of the record: the script finds, shows and writes.

**`ask-client`** writes what goes out to ask the client: ten closed questions at most, because a short one comes back the same day and a long one does not come back. It first settles who it goes to and what they know, then takes from the record what a change waits for, what was never asked, and what was decided without the client. An open question is closed options with the answer taken meanwhile marked ⭐ and why in one line, and always «Otro»; what was decided goes in a grid, one row per part as the product does it today, so that the client confirms parts. Every question and row carries its ids in a comment, so the answer finds its way back through `client-said`. The owner sends it; only then are its questions marked as asked, with the day.

**The bridge with `write-spec`** closes the loop a spec used to break. A decision of a spec that waits on the client cites its question, and one the owner answered in the interview is recorded with `decide`; `spec.js` refuses the spec otherwise. Once the change lands, the question shows in `list --built` for the demo, and when the client answers, `answer` names each spec and row built on what the question had, so a different answer opens the message to the owner. The specs are read from the folder `specs` names in `.claude/bstack.json`.

A project says where its files live under `client` in `.claude/bstack.json` (`evidence`, `said`, `questions`); what it does not name stays in `docs/client/`, `docs/client/said.md` and `docs/client/questions.md`. A file that already keeps ids of its own (`REQ-CLI-275`, `AMB-259`) keeps them: the next id follows the last entry.

## Install locally

Requires Node on the PATH.

```
claude plugin marketplace add <path-to-this-folder>
claude plugin install bstack@bstack-local
```

bstack was three plugins once. Whoever still has one of the other two installed uninstalls it (`claude plugin list` names them, `claude plugin uninstall <name>@bstack-local` removes one): what they did is in `bstack` now.

Inside a session these are `/plugin marketplace add <path>` and `/plugin install bstack@bstack-local`. Changes to the plugin are picked up when a session starts, or with `/reload-plugins`.

## Tests

```
npm test
```

## Background

bstack borrows ideas from [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan, [mattpocock/skills](https://github.com/mattpocock/skills) and [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills), and started from what none of them cover: the parts of addon development that only exist in World of Warcraft, which live under `tech/wow/`.

## License

All rights reserved. You may install and use bstack; see [LICENSE](LICENSE).
