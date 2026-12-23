---
name: questionnaire
description: The procedure for writing what goes out to ask the client, ten closed questions at most, each with the answer recommended and why, chosen from what the record still does not know, and marked as asked only once the owner has sent it. Use when the owner says "cuestionario", "prepara las preguntas", "qué le pregunto al cliente", "arma el formulario" or "pregúntale", or when a change waits on something only the client can answer. Not for what comes back (that is `client-said`), and not for deciding what gets built.
---

# Questionnaire

Something has to be asked of the client. The work is one sentence: **the client can answer
it in one sitting, by marking, and every mark closes something in the record.** No spec is
written here and no code changes.

Every command below is this one with a different word, run from the repository:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/client.js" check
```

Never open the two files of the record (`said.md`, `questions.md`) and never write in them.
`find`, `show` and `list` read them; the script writes.

**Ten questions at most in one send.** A client who marks ten answers the same day; one who
receives forty-seven leaves it for later and does not come back. A grid counts as one; the
closing «¿algo más?» does not count.

Copy the steps to your task list.

## 1. Before anything, `check`

Run `check` and keep what it says. At the end only the new lines are yours to fix.

## 2. The send, before the questions

Three things, from the conversation and the record before asking the owner:

- **Who it goes to, and what they know.** Two people who know different things (the one who
  decides and the one who does the work) get a questionnaire each. `find` the subject: who
  answered the earlier questions about it.
- **How it goes**: a file, a form, a message, read aloud in a call. A message holds three
  questions, not ten.
- **What is needed back first**: what a change in progress is waiting for.

Ask the owner only what you could not tell, all of it in one message.

## 3. Choose

```
client.js list --waiting
client.js list --unasked
client.js list --decided
client.js list --built
```

`--waiting` is what was sent and is still not answered, the longest waiting first. It is not
sent again unless the owner says so; what has waited more than a week goes in the closing
message. A question asked in something else that went out (a demo notice, a message) and
never marked shows as never asked: search what was sent for its id, and offer the owner the
`asked` line that marks it.

Order the rest, and take from the top:

1. What a change in progress waits for: `show` names the specs whose decisions cite a
   question; search the plans for the ids.
2. What a request depends on, open and never asked.
3. What was decided without the client, or taken meanwhile, and is already in the product the
   client uses: it goes in a grid, to confirm. `--built` lists the ones a change that landed
   was built on; landed is not yet published, so look at the product the client uses. What is
   still being built waits for the send after it is published: a row cannot say it works that
   way yet.

`show` each one and what it is about. Then look at the product and its documents: what they
already answer is not asked; tell the owner which question it closes and where you read it.
What this person cannot know goes to whoever can. Two questions that would always be
answered together are one. One id that holds several ideas can be split into several
questions with the same id; a part of it no question covers goes in the closing message.

Ten at most. What does not fit is named in the closing message with why it waits.

## 4. Write

When earlier questionnaires exist, write this one in the same shape as the last one that
went out (sections, how a grid is written, the head): a project may turn them into forms with
a script of its own, and that script reads that shape. What follows is the shape when there
is none.

One new file per send, named `YYYY-MM-DD-<who>-<subject>.md` with the day it is written, in
the folder where the earlier questionnaires are (the `Asked` lines of `list --waiting` name
them), or `docs/questionnaires/` when there are none. A file that went out is never edited:
a correction is a new file.

Everything the client reads is in the client's language and words: no ids, no names from the
code, no word they have never used. What follows is in Spanish because the first client was;
write it in theirs.

The head, in three lines: who it is for, why now, how many questions, and that each one is
answered by marking. Then the questions, grouped in numbered sections (`## 1. <subject>`),
the one that matters most first.

**A question that is open:**

```
### P01. <one question, one idea>
<!-- Q-012 -->
- [ ] ⭐ <the answer taken meanwhile, said as the client would say it>
- [ ] <another answer they could give>
- [ ] Otro: ____________

*Recomendamos «…» porque <why, in one line>.*
```

- ⭐ is the `Meanwhile` of the question: what is built if they do not answer. If you would
  recommend something else today, tell the owner in the closing message; do not change it
  here.
- Two to four options and «Otro». Each option is one the client can choose alone, and each
  one leads to something different being built.
- The comment carries every id the question closes. It is how the answer finds its way back.

**What was decided or taken meanwhile and is already built, in a grid** (each row is
answered «⭐ Está bien así» or «Cambiar», with room to say what):

```
### P07. <the function, as the client calls it>: ¿está bien así?
<!-- Q-031 Q-034 -->
- fila: <one part, as the product does it today> <!-- Q-031 -->
- fila: <another part> <!-- Q-031 Q-034 -->

*Recomendamos «Está bien así» porque así ya funciona; marquen «Cambiar» solo en lo que no les sirva.*
```

- One row per part the client can confirm alone, each with its ids: a row they confirm closes
  that part and nothing else.
- A row says what the product **does**, read in the product (or, when the product lives in
  another repository, in what was published to the client), not what the decision says. When
  the two differ, the row is not written: it goes in the closing message.

**The end**, always, numbered after the last question: «¿Hay algo más que quieran
contarnos sobre esto?» with room to write.

## 5. Read it as the client

Go through it as the client would, and fix what fails:

- Each question can be answered without the others, and without opening the product.
- Each option is a different thing to build. A recommendation that only says «es mejor» is
  not a reason.
- No word the client never used.
- Ten questions or fewer, and every question and row carries its ids.

## 6. Close

`check` again: fix every line that was not there in step 1. Then tell the owner, short:

1. Who it is for, how it goes, how many questions; the file.
2. What you found and did not ask: a question the product already answers, a decision that
   differs from what the product does, a recommendation you would change.
3. What waits for the next send, and what was sent before and has waited more than a week.

The owner sends it, never you. If the project turns the file into a form, that runs after
the owner approves it.

## 7. When the owner says it was sent

Mark every id in it, with the day it went out:

```
client.js asked <id> <id>... --in <the file> --date <the day it was sent>
```

Take the ids from the comments of the file, not from memory, and `check`. What comes back
goes through `client-said`.
