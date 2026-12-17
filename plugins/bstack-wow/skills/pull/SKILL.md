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

## 2. Check the screen against its design

Only when the change puts a screen or a control in front of the player; otherwise skip this step
and say so. Before the owner looks, go through every control you added or changed and write one
row for each:

| Control | Built with | Design says | Same? |
|---|---|---|---|

- **Built with:** the component of the project's UI library, by name. A control made by hand
  (`CreateFrame` and your own textures) needs its reason here, and "the library has none" only
  counts after you looked in its catalogue.
- **Design says:** what the design source shows for that control (canvas, spec, screenshot of the
  mock-up), read now and not from memory. If there is no design for it, write "none".
- **Same?** yes, or the difference in a few words.

Fix every difference you can before the pull. Each one you leave goes in the script as a question
to the owner, by name. The owner should never be the one who finds that a combobox became a
select or that a slider became a hand-made stepper.

## 3. Ready check

Run the **ready-check** skill, whole. On a `FAIL` or `BLOCKED`, stop here and fix it: nobody pulls
on a red chain.

## 4. Deploy

Run the repository's deploy script yourself, without asking. `AGENTS.md` has the exact command
and the client it targets; it is usually
`powershell -NoProfile -ExecutionPolicy Bypass -File scripts/deploy-local.ps1 -Flavor <client>`.
Check that it succeeded. Deploy to every client the test covers.

## 5. Write the script

The script is the last thing in your message, under a heading that starts with the word **Pull**
in any language you are writing in (`## Pull: <what is being tested>`). Keep this shape:

- **Client:** which client and which character or place, when it matters.
- **Before:** what to set up, if anything.
- **Steps:** numbered. Each one says what to do and what must be seen, with the expected values
  **already computed** by the same code the UI uses. "Check that it looks right" is not a step.
- **Report back:** exactly what you need - the output of a command, what `/sack` shows, a
  screenshot of one thing. Ask for the answer to open with one word, `ok` or `fail`.
- **End:** if you will read SavedVariables, the last step is `/reload`, because the client only
  writes them on reload or logout.

At most ten steps. A longer script goes in the milestone plan, and the message points to it.

## 6. Ask once and stop

End the turn. Do not keep coding on the assumption that it will pass.

## 7. When the owner answers

Read dumps with a reducer, never whole. Then open your reply with the verdict, alone on the first
line and in exactly this form, in English whatever language you are writing in:

```
Pull verdict: pass
Pull verdict: fail - <what failed, in a few words>
```

One line per pull. It is `pass` only when every step showed what was expected; anything else is
`fail`, including "it works but...". The owner may answer in prose or with a screenshot and no
`ok` or `fail`: judge it against the expected values, and ask when you cannot tell. The bstack
scoreboard counts these lines, so a pull with no verdict line was never counted.

Mark as verified in-game ONLY what the owner confirmed, with the date and the client. When the
pull tested a phase of a milestone plan, that mark is a row the script writes: record it with
step 6 of the **phase** skill of the bstack core, for a `pass` and for a `fail` alike, and never
by editing the plan. On a `fail`, run the **post-wipe** skill.

## Excuses and red flags

| Excuse | Reality |
|---|---|
| "The tests pass, the pull is a formality" | Taint, load order and the real frames only exist in the client. |
| "I'll ask first and deploy if they say yes" | Then they test the old code. Deploy comes before the question. |
| "Just have a look and tell me how it feels" | An open question gets an opinion. Give values to compare. |
| "I'll send three small pulls, it is quicker" | Each pull costs the owner a trip into the game. Batch them. |
| "It is deployed, so it is verified" | Deployed, offline-green and verified in-game are three different claims. |
| "It follows the design closely enough" | The owner compares it with the design anyway. Compare first, control by control. |
| "It mostly worked, I'll call it a pass" | A step that did not show its expected value is a fail. The count is only useful if it is honest. |

Red flags: a pull with no deploy since the last edit; a screen sent to the owner with no control table; a step with no expected value; "verified
in-game" written before the owner answered; a second pull sent while the first is unanswered; a
reply to a test result with no verdict line.
