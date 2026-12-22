---
name: investigate
description: The procedure for answering a question without changing anything, from where the answer is kept and not from memory. Use when the owner asks how something works ("cómo funciona", "tenemos X?", "cuántos", "qué pasa si"), why it is the way it is ("por qué", "de dónde sale"), what is in the data, or wants something outside the project found out ("investiga", "averigua", "qué librería"). Not for where the work stands or what comes next, and not for a request worded as a question ("puedes revisar si subió?").
---

# Investigate

The owner asked something. They get the answer, where it comes from, and how sure it is. You
change nothing: no branch, no edit, no commit, no record.

## 1. Say what is being asked

One line, when the question can be read two ways or is wider than one answer ("investiga X"):
turn it into one to three questions that have an answer, say them, and go on. Do not ask the
owner which they meant unless the readings would send you to different places for an hour.

If the question takes for granted something that is not so, say that first.

Where the work stands and what comes next is not answered here: the repository's own tracker
says it (`phase.js status`; in a web project, the `whats-next` skill).

## 2. Go where that kind of answer is kept

| The question is | The answer is in | Not in |
|---|---|---|
| How it works today, whether something exists, how many | The code, and the code running: count, list, call it with the value. Run it when that costs less than a minute | A document that describes it, or what you remember of it |
| Why it is this way | The record: the commits that introduced and changed it, the spec or plan that asked for it, the decisions written down | The code, which only says what it does |
| What is in the data | The data, read the way the project says to read it (its recipes, its scripts) | The schema, or the examples in the tests |
| Something outside the project | The source that owns the fact: the official documentation of that version, the code of the library, the provider's own page | An article about it, or an answer of a forum |

Read by search and by section. When the answer needs more than a handful of files, send one
read-only subagent with the question and take back its conclusions with their places; do not
load the files here.

Stop when the question is answered, not when the area is understood.

## 3. Answer

- **The first line is the answer**: the yes, the no, the number, the name. Then only what
  supports it.
- **Every claim says where it comes from**: file and line, commit, command, address. A claim
  with no place is marked as yours.
- **Three words, used honestly**: `read` (you opened it), `ran` (you executed it and saw the
  result), `inferred` (it follows from what you read, and you did not see it). Never write as
  run what you only read.
- **Say what you could not answer**, and what would answer it (a file, an access, a person).
- When the question is a choice between options, a table: the options, what each costs and
  gives here, and the one you would take. The decision stays with the owner.
- In the language the owner asked in, as short as the question was. No sections for a yes.

## 4. What the answer turns up

- A bug, or something that should change: say it in one line and name the route it would take
  (in a web project, `fix` or `write-spec`). Do not start it.
- A document that says the opposite of the code: say which, and which one you believe.
- Nothing is written to a file unless the owner asks. When they do, it goes where the
  repository keeps such notes, with the date and the commit it was read at: a note about the
  code is wrong the day the code changes.
