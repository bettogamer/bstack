---
name: pull
description: The procedure for asking the owner to test something in the game. Use when you are about to ask for an in-game check - after a fix, at the end of a phase, after a change the player can see - or when the owner says "pull", "let's test it" or "what do I test".
---

# Pull (ask for an in-game test)

After the ready check comes the pull. The owner's time in the game is the most expensive check
you have: one pull, prepared so that the answer is a comparison and not an opinion.

Follow the steps in order. Copy them to your task list before starting.

## 1. Decide what only the game can show

Anything code can check does not go to the owner. If the addon has a self-test command
(`/<addon> check <phase>`), extend it: it dumps to the SavedVariables and you read the result with
a reducer script. What is left for the owner is short and visual.

## 2. Ready check

Run the **ready-check** skill, whole. On a `FAIL` or `BLOCKED`, stop here and fix it: nobody pulls
on a red chain.

## 3. Deploy

Run the repository's deploy script yourself, without asking. `AGENTS.md` has the exact command
and the client it targets; it is usually
`powershell -NoProfile -ExecutionPolicy Bypass -File scripts/deploy-local.ps1 -Flavor <client>`.
Check that it succeeded. Deploy to every client the test covers.

## 4. Write the script

The script is the last thing in your message, under a heading that starts with the word **Pull**
in any language you are writing in (`## Pull: <what is being tested>`). Keep this shape:

- **Client:** which client and which character or place, when it matters.
- **Before:** what to set up, if anything.
- **Steps:** numbered. Each one says what to do and what must be seen, with the expected values
  **already computed** by the same code the UI uses. "Check that it looks right" is not a step.
- **Report back:** exactly what you need - the output of a command, what `/sack` shows, a
  screenshot of one thing.
- **End:** if you will read SavedVariables, the last step is `/reload`, because the client only
  writes them on reload or logout.

At most ten steps. A longer script goes in the milestone plan, and the message points to it.

## 5. Ask once and stop

End the turn. Do not keep coding on the assumption that it will pass.

## 6. When the owner answers

Read dumps with a reducer, never whole. Mark as verified in-game ONLY what the owner confirmed,
with the date and the client. If something failed, run the **post-wipe** skill.

## Excuses and red flags

| Excuse | Reality |
|---|---|
| "The tests pass, the pull is a formality" | Taint, load order and the real frames only exist in the client. |
| "I'll ask first and deploy if they say yes" | Then they test the old code. Deploy comes before the question. |
| "Just have a look and tell me how it feels" | An open question gets an opinion. Give values to compare. |
| "I'll send three small pulls, it is quicker" | Each pull costs the owner a trip into the game. Batch them. |
| "It is deployed, so it is verified" | Deployed, offline-green and verified in-game are three different claims. |

Red flags: a pull with no deploy since the last edit; a step with no expected value; "verified
in-game" written before the owner answered; a second pull sent while the first is unanswered.
