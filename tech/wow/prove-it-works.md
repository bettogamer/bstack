# Proving a change of a World of Warcraft addon

What an addon adds to the `prove-it-works` skill. `proof.js start` prints the path of this
file: read it before you write the script.

## What goes to the owner

Only what the game alone can show. What code can check is never a question: it goes in a `run`
step of the script, or in the self-test command of the addon when it has one
(`/<addon> check <phase>`, which dumps to the SavedVariables for a reducer to read). What is
left for the owner is short and visual.

## The script

The file says at its top which kinds of step there are and what each one saves. `deploy`
checks what a machine can: the id, the number of steps, a step for each criterion, the lengths.
The rest is yours:

- A question says what to do and what must be seen, with the expected values **already
  computed** by the same code the UI uses, and it is answered with yes or no: "C2: ¿El botón
  dice 3/5?". "Does it look right?" is not a question.
- Cheap steps first. What the owner has to have ready (a quest in the log, a place, a group)
  is a `wait` step, before the step that needs it. Before a step that spends something or
  takes a trip, a question asks.
- The texts are in the language the owner plays in.

## Clients

A proof runs on the first client the project names. Ask for another with `--clients` only
when the change touches what differs there (an API of that client, its interface version).

## The screen against its design, when the owner asks for it

For a change that puts a screen or a control in front of the player. One row for each control
added or changed, before the deploy:

| Control | Built with | Design says | Same? |
|---|---|---|---|

- **Built with:** the component of the project's UI library, by name. A control made by hand
  (`CreateFrame` and your own textures) needs its reason here, and "the library has none"
  counts only after you looked in its catalogue.
- **Design says:** what the design source shows for that control (canvas, spec, screenshot of
  the mock-up), read now and not from memory. With no design for it, "none".
- **Same?** yes, or the difference in a few words.

Fix every difference you can. Each one you leave is a question of the script, by name. It
costs a reading of the design source: offer it in one line when the change draws a new
screen, and do it when the owner says so.
