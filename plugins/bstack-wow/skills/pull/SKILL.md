---
name: pull
description: The procedure for asking the owner to test something in the game. Use when you are about to ask for an in-game check - after a fix, at the end of a phase, after a change the player can see - or when the owner says "pull", "let's test it" or "what do I test".
---

# Pull (ask for an in-game test)

One pull, prepared so that the owner's answer is a comparison and not an opinion.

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
to the owner, by name.

## 3. Write the script

Same rules wherever the script goes: at most ten steps, cheap ones first, and each step says what
to do and what must be seen, with the expected values **already computed** by the same code the UI
uses. "Check that it looks right" is not a step. Before a step that spends something or takes a
trip, ask. A longer script goes in the milestone plan, and the message points to it.

`AGENTS.md` says where the script goes:

- **Loaded into the game**, when `AGENTS.md` names a script file of the test bench (ProvingGrounds,
  `dev/PGPull.lua`). Rewrite the table of that file, following the rules written at its top: a new
  id for every pull, also when you repeat one after a fix. What code can check goes in a step that
  runs it, not in a question. The owner walks the script in the bench's panel and the answers are
  saved: the script is **not** written in the message.
- **In the message**, otherwise. Draft it now and send it in step 6.

## 4. Ready check

Run the **ready-check** skill, whole. On a `FAIL` or `BLOCKED`, stop here and fix it.

## 5. Deploy

Run the repository's deploy script yourself, without asking: `AGENTS.md` has the command and
the client it targets. Check that it succeeded. Deploy to every client the test covers.

## 6. Ask once and stop

The request is the last thing in your message, under a heading that starts with the word **Pull**
in any language you are writing in (`## Pull: <what is being tested>`).

With a loaded script, it is four lines and no steps:

- **Client:** which client and which character or place, when it matters.
- **Loaded:** "there is a script loaded", with its title and what it needs from the owner's
  character (a quest in the log, a place, a group).
- **Do:** `/reload`, open the bench's panel (`/pg`), walk that script, and press its save and
  reload button.
- **Report back:** one word when it is done. The answers come from the reader, not from the chat.

With the script in the message, keep this shape:

- **Client:** as above.
- **Before:** what to set up, if anything.
- **Steps:** numbered, with what each one needs from the owner's character.
- **Report back:** exactly what you need - the output of a command, what `/sack` shows, a
  screenshot of one thing. Ask for the answer to open with one word, `ok` or `fail`.
- **End:** if you will read SavedVariables, the last step is `/reload`, because the client only
  writes them on reload or logout.

End the turn. Do not keep coding on the assumption that it will pass.

## 7. When the owner answers

With a loaded script, run the reader command that `AGENTS.md` gives, for the id of this pull: it
prints one line. Every step passed and no error during the script is `pass`; a failed step or an
error is `fail`; steps without an answer are `incomplete`; a script that is not loaded or not
answered means the owner has not reloaded yet, so ask. Read the step-by-step detail from the same
reader only on a `fail`. Otherwise read dumps with a reducer, never whole.

Then open your reply with the verdict, alone on the first line and in exactly this form, in
English whatever language you are writing in:

```
Pull verdict: pass
Pull verdict: fail - <what failed, in a few words>
Pull verdict: incomplete - <which steps were not run>
```

One line per pull. `pass` only when every step showed what was expected. `incomplete` when the
owner could not run every step and none of the steps they ran failed. Anything else is `fail`,
including "it works but...". The owner may answer in prose or with a screenshot and no `ok` or
`fail`: judge it against the expected values, and ask when you cannot tell.

Mark as verified in-game ONLY what the owner confirmed, with the date and the client. When the
pull tested a phase of a milestone plan, record a `pass` or a `fail` as the
**prove-it-works** skill of the bstack core says for a phase of a plan, never by editing the plan; an `incomplete` records nothing.
On a `fail`, run the **post-wipe** skill. On an `incomplete`, ask for the steps that are left.
