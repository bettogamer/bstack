---
name: client-said
description: Use when the owner passes a message, a capture, an audio, a file or an answer of the client, tells what the client said in a call or a visit, or says "el cliente dijo", "me escribió", "llegó esto del cliente", "respondieron" or "registra esto". The procedure for when something arrives from the client, so that nothing they said is lost and nothing they did not say is taken as true. Not for writing the questions that go out to the client, and not for deciding what gets built from it.
---

# What the client said

Something arrived from the client. The work is one sentence: **nothing the client said is
lost, and nothing they did not say is taken as true.** No spec is written here and no code
changes.

Every command below is this one with a different word, run from the repository:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/client.js" check
```

Never open the two files of the record (`said.md`, `questions.md`) and never write in them.
`find <word>...` gives the entries that have **every** word, accents or not, so start with
one or two words and add one when there are too many; `show <id>...` gives an entry whole;
`list` gives what still depends on the client. The script writes. Entries and notes are
written in the language the record is already in, the fixed words below included ("day not
confirmed", "Reading:"): they are translated, never copied in English into a record that is
not.

Copy the steps to your task list.

## 1. Before anything, `check`

Run `check` and keep what it says. A record that already had things that do not agree keeps
them: they are not yours to fix now, and at the end only the new lines are.

One thing is fixed first: when `check` says a merge left its marks in the record, two copies took
the same id and nothing can be written until it is settled. Do not pick a side and do not give a
number by hand: run the `renumber --base <branch>` it names, then `check` again, and tell the
owner which ids changed.

## 2. Keep what arrived, as it arrived

Copy each file into the evidence folder (`docs/client/` unless `client` in `.claude/bstack.json`
says otherwise) and never edit it afterwards. Its name starts with the day the client sent
it, `YYYY-MM-DD`, not today, and goes on as the newest files there do: the hour of the first
message of the client that says something, the channel, who, what it is about.

The day is, in this order: a date written in the file; the day the owner says; a day header
of a chat ("Ayer", "Viernes"), which counts back from the day the capture was taken, so it
holds only when the owner passes it the day they took it: use it and say so in the note. A
day you worked out from what the file shows (a date on a screen in the photo) is a reading:
use it and say in the note how you got it. When none gives it, ask the
owner. If they cannot answer now, name the file with the day it was passed to you, write
"day not confirmed" in the note of each entry, and put the question first in the closing
message. The file keeps that name afterwards; the note is what gets corrected.

What the owner tells you the client said (a call, a visit) is saved as a text file with the
words as the owner gave them, the day, and that it comes through the owner.

## 3. Read it whole, and sort who said what

Open every file. In a conversation only the words of the client are the client's. What the
owner wrote there is context: it goes in the note of the entry it surrounds, marked as the
owner's, and never as something the client said. For each message note who wrote it, the
day and the hour, and what it points at (a photo, a screen, an earlier message).

## 4. What the client said

One entry for each thing the client **asks for**, **states** or **asks about**, in their
words exactly as written, typos and all:

```
client.js said --from <file> "<literal>" --note "<who, day and hours; what it points at; the owner's words around it; Reading: yours, in one line>"
```

- Each quoted literal is one entry. Messages that together make one request are **one
  literal with one message per line**; the hours go in the note, never inside the words. Two
  requests in one message are two entries.
- A conversation that runs over two files is one entry per file, and each note names the
  other.
- When the client agrees with what the owner explained **about what the product does or will
  do**, their agreement is an entry: it is the proof of it later. It does not become a
  request.
- Everything else that is nothing by itself goes in the note of the entry next to it: a
  greeting, "por favor", a sticker, a deleted message, an "ok" to a notice.
- The owner's messages between two of the client's do not split an entry: they go in the
  note.
- The words are never corrected. Your reading is in the note and says it is yours.

`said` gives back the words it wrote. **Open the file again and compare them letter by
letter**, enlarging the part of a capture that has the text: a typo of the client gets fixed
without noticing while it is copied. One that differs is put right with
`client.js correct <id> "<the whole literal as the file has it>"`, which keeps what it said
before. It is only for words copied wrong: what the client says later is a new entry.

## 5. What it touches of what is already known

For each new entry, look for what the record already has on its subject, then `show` the
ones that matter. Then search the project's documents (the specification, the decisions, the
plans) for the same words: a decision that rules a request out is often written there and
not in the record.

When it is the answer to a questionnaire, open the questionnaire that was sent (`show` names
it in the `Asked` line): every question and every row of a grid carries its ids in a
comment. A marked option answers its question; a row marked «Está bien así» confirms its
part; a row with «Cambiar», or an «Otro» with words, is something the client said: an entry of
step 4 first, and, when it goes against what was taken or decided, the closing message.

Five cases:

- **It answers a question whole** (open or decided; the client saying yes to what the owner
  had decided for them is an answer too): `client.js answer <id> "<what they
  answered>" --source <file> --date <the day they said it>`. Read what the script says back
  (what was taken meanwhile, or what the owner had decided) and the lines under the entry,
  where a later decision may be, and the specs it names as citing the question: one that
  landed is code built on what the question had. Keep for the closing message every one
  where the client says otherwise.
- **It confirms part of one** (a row of a grid, a yes to one piece of what was taken or
  decided): `client.js confirm <id> "<the part>" --source <file> --date <the day>`. When
  every part is confirmed, close it with `answer` and the same file.
- **It adds to one, or settles part of it otherwise**: `client.js note <id> "<what it settles
  and what it leaves, and the entry it comes from>"`. The state does not change, and no
  second question is opened for the same doubt.
- **It asks for something a decision had ruled out**, even one the client was never asked
  about: `note` on that decision, and it opens the closing message. A decision that has no
  entry in the record (it lives in a document) is named in the note of the new entry, with
  where it is written. The decision is the owner's and stays as it is. The request still
  gets its questions in step 7: they are what has to be known if the owner changes it.
- **It contradicts what the client said before**: a `note` under each of the two entries,
  naming the other, and it goes in the closing message. The earlier entry is never edited.

## 6. What they take for granted, and what they were told

When the client speaks as if the product did something ("eso no cambia", "ya sale en el
reporte"), look at the product, then at its documents. If it does, say where you read it in
the note. If it does not, or you could not find out, it goes in the closing message as
something to verify before anyone tells them yes. It is not a question for the client.

Look at the product **as it was when they wrote**, not as it is today: what was published
after their message is not what they were looking at. Take the day and hour from where the
project keeps its releases (the history of the production branch, the log of deploys). When
you cannot find it out, say so in the note instead of giving a date.

The same for what the owner told the client in the conversation: when the documents say
otherwise, it goes in the closing message, with the two, and in a `note` on the entry it
surrounds (the owner's words and where the document says otherwise), so it is still there
after this session.

## 7. What they did not say

For each request, the ones that go against a decision included, go down this list and ask
about every line the client left out and nothing already answers: **who** does it; **which ones** it applies to and how many; **from
where** it is reached; **what happens to what exists** (what is already stored, what is half
done, and each other record tied to it, one by one); **who finds out**; **what happens when
it cannot be done**.

```
client.js ask "<what they did not say>" --meanwhile "<the answer you would build with today, and why>" --about <id>,<id>
```

- One question per decision the client can take alone. Two that would always be answered
  together are one.
- Look at the product and its documents first. What they already answer is a fact, written
  inside the question with where you read it, and not asked.
- `--meanwhile` is yours, not the client's: what you would build with today, and why in a
  few words.
- `--about` names the entries it comes from and the questions it is related to, separated by
  commas.
- How to build it (a table, a library) is not for the client.

A question the owner asked the client in the conversation about what the product does, that
the client left unanswered, is already asked: `find` it, or open it with `ask` in the owner's
words, and then `client.js asked <id> --in <file> --date <the day the owner asked>`, so it
counts as waiting from that day.

## 8. Close

`check` again: fix every line that was not there in step 1. Then tell the owner, short. If
they asked something when they passed it ("¿ya te lo había enviado?"), answer that first, in
a line or two. Then, in this order:

1. What you could not know and need from them (a day, who someone is).
2. **Every place where the client went against something**: an answer different from what
   was taken meanwhile or decided, a request that a decision had ruled out (also when it is
   only one of the ways to read what they wrote), something they said before. When a spec that landed cites the question, name it and its row: what was
   built on it is a new change, and the owner decides.
3. What the client takes for granted and has to be verified.
4. Each file saved; each thing said, with its id and one line; each question answered or
   noted; each question opened, with what is taken meanwhile.
5. For each request, what it looks like: a small change to what exists, a new change that
   has to be defined, a change that reverses a decision (whatever its size), one that cannot
   be told until a question is answered, or nothing to build. The owner chooses the route.

Do not commit unless the project says who commits the record.
