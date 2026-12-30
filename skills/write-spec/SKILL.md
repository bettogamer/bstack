---
name: write-spec
description: Use when the owner brings a feature, a change or a request to build, says "define", "definamos", "abre la feature" or "spec", or when a review or a walk is refused because the spec is a draft or was edited. The procedure for agreeing what a change is before anything is built. It ends in one short spec the owner approves, with the acceptance criteria that the review and the walk will hold the code to.
---

# Define

The owner approves one page they can read: what the user gets, how anyone will know it works,
what stays out, and what was decided. Not the design of the solution: files, modules and names
belong to whoever builds, and a spec that fixes them is wrong by the first commit.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/spec.js" --status --spec <spec file>
```

Copy the steps to your task list. Define in one session and build in another.

## 1. Find the recipe

The recipe is a skill of the project named `spec-<app>`: where specs live, which sources to
read and how, who decides what, the words of the domain. Look for it in `.claude/skills/` of
the repository you are in and of the product repository. If there is none, write it first
(last section).

## 1b. When the change is a phase of a plan

`next.js` names it (`Next: write-spec - P3 ...`), or the owner does. Open it as `whats-next`
says: `phase.js open P3` prints the contract of the phase, or the
list of what blocks it. A blocked phase is not defined; report the list as it is.

The contract is the request, and it was already signed:

- **Shows** is the main criterion. Write it with the role and the values; do not ask it again.
- **Out** goes to the "Out" of the spec as it is, with the plan as the place it goes.
- **Uncertain** is the first thing to settle, by the table of step 3.
- Under the `Spec:` line, write `Phase: P3`. It is how the plan finds its spec.

Ask only what the contract leaves open. If the interview shows the phase is two changes, or
that it needs something the plan left out, that is a change to the plan (the `plan-milestone` skill of
the core, its step 8) and a new signature. Not a larger spec.

## 2. Read before asking

Read what the recipe names for this change, and the code the change will touch, by search and
by section, not whole files; send a subagent for anything long and take back its conclusions.
List every point where the sources disagree with each other or with the code, and every point
nobody settled.

Then look at the real data the change will act on, when the recipe gives a way to read it:
how many rows, the range of the values, the odd cases (a price of zero, values far apart, rows
older than a rule). The questions worth asking come from what is there, not from what the
documents say is there. If you could not read it, say so when you show the spec.

Then the premise: what is the smallest cut of this that the user can see working? If it is
smaller than what was asked, that is your first question.

## 2b. Walk the screen before it exists

Only when the change adds or changes something on a screen. Nothing about a screen is decided
without having been looked at: where a button goes is not "cheap to change" until you have seen
what it sits next to.

1. Look at the screen as it is today, at the sizes the recipe names: the code that draws it and,
   when the recipe of the walk says how to start the application, one capture per size. You are
   looking for where the new thing will land and what it will sit next to. If you only read the
   code, say so when you show the spec.
2. Go through the new flow as each role of the recipe, on the phone and on the computer, and stop
   at six moments:
   - where the new thing lands at each size, and whether it fits beside what is already there;
   - the action that cannot be undone: how it is confirmed, whether a key can fire it by accident,
     and what the person sees of the thing they are about to confirm;
   - saving: what is seen while it waits, where the error appears if it fails (relative to where
     the hand is), and what is seen when it is done;
   - where the focus goes and what is announced when the screen changes its content or its step;
   - "back", or an interruption, half way: what is kept and where the person lands;
   - whether a new colour or word already means something else in the product.
3. What a moment leaves open is one more open point for the table of step 3; there is no separate
   list of design proposals. What a user can tell becomes a criterion or part of one, with the
   role, the size when it matters, and the values: fold it into a criterion that already exists
   before you add one. What changes what the user gets is asked to the owner. A choice between
   structures goes to 3b.
4. When the screen is already drawn (a canvas, a mock-up), have it read by someone who did not
   draw it: the `screen-review` skill, job `design`. Each finding you agree with is one more
   open point for step 3, under the same rule as the moments.
5. Write nothing else. A moment that leaves nothing open is not written down. Neither is a choice
   no user can tell (the name of a parameter, which component, one form or two): it belongs to
   whoever builds. And nothing enters a criterion that did not come out of one of the six moments or of that reading.
6. Something wrong on this same screen as it is today, that the change did not cause, does not
   enter the change: one line in "Out", as a fix for the `fix` route. Other screens are not yours
   to report here.

## 3. Sort every open point

| The point is | What you do |
|---|---|
| A fact the code, the data or a document can answer | Look it up. Never ask it |
| A choice that is cheap to change later and that no user could tell | Decide it. It goes in the spec as yours |
| A choice about what the user gets, or one that is costly to undo | Ask the owner |
| Something only the client or another person knows | Do not decide for them: take the answer the recipe says to take meanwhile, and mark it `client`. With a record of the client, it cites its question (section 3c) |
| Where something goes on a screen and what happens around it | Not yours until you walked it (section 2b) |
| How something should look or feel, or which of several structures | Talking will not settle it: a prototype (section 3b), and come back with the answer |

Never yours, however obvious the answer looks: what is stored and what is not, what one part
of the system promises another (the contract), the number a calculation starts from and how it
rounds, money, permissions, and what happens when two people act at the same time or the data
changed since the user last saw it. Ask them with your recommendation; the owner answering in
ten seconds costs less than building the opposite of what they would have said.

## 3b. When the open point is how it looks

A prototype is throwaway code that answers one question. Its result is a decision, never code.

1. Write the question in one line, and who answers it: the owner, or a client. No question, no
   prototype.
2. The owner answers: three variants on the screen that already exists, with its real data,
   switched by `?variant=` in the address. They differ in structure (what comes first, what is
   a list and what is a card, where the main action is), not in colour or wording. Take a
   screenshot of each at the sizes of screen the recipe names. No tests, no error handling, and
   no writing to real data.
3. A client answers: they cannot open a branch. Send what the recipe says is sent to them.
4. It lives on a branch named `proto-<name>`, cut like any other. That branch is never built,
   delivered or merged, and it stays as the source of the decision.
5. One round. Show the variants with your recommendation. "The header of B with the list of C"
   is an answer, not a reason for a second round.
6. The answer becomes a row of the decisions of the spec: what was chosen, by whom, and the
   name of the branch. `build-from-spec` writes the chosen design again, test first; nothing is copied
   from the prototype.

## 3c. When the project has a client

`.claude/bstack.json` of the repository has a `client` key, or it has
`docs/client/questions.md`. The record of what the client said is written only by this script
(`find`, `ask`, `decide`); never open its files or write in them by hand:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/client.js" find <word>...
```

- Before you mark a point `client`, `find` its question. If there is none, open it with
  `ask`, and what this spec takes meanwhile as `--meanwhile`. The row cites the id.
- A question the client already answered is a fact (the first row of the table): their
  answer goes into the spec, and the row is not `client`.
- When the owner answers here a question the record has open, the row is `owner` and cites
  the id, and `client.js decide <id> "<the owner's answer>" --date <day>` records it, with the
  day the owner answered, not the day you write. When the owner settles only part of it,
  the answer names both: the owner's part, and what is taken meanwhile for the rest. When it
  is not what the record took meanwhile, the row says so.

`spec.js` refuses a `client` row that cites no question of the record, one that waits on a
question already answered, and an `owner` row whose question is still open. Once the change
lands, the record lists the question as built on without the client's word, for the demo.

## 4. Ask in rounds

Before the first round, say in one paragraph what you understood the change to be: who gets
what, and the smallest cut of it they can see working. Then ask, in that same message; the
owner corrects the paragraph or answers the questions.

A round is every question that does not depend on the answer to another open one, up to four,
asked together with AskUserQuestion. Each one stands alone, gives a concrete example with real
values, and puts your recommended option first with its reason. A question whose options
depend on an answer you do not have yet waits for the next round.

After each round, recompute what is open. If the owner's answer contradicts a source, the source
is what gets corrected; say which. The interview is over when nothing open is the owner's.

## 5. Write the spec

Start from `${CLAUDE_SKILL_DIR}/spec-template.md`, in the place the recipe names. Its rules:

- **A criterion is something a person who never saw the code could check**: who (the role),
  what they do, what they then see, with the values. Every rule the interview settled that a
  user can tell becomes a criterion or part of one; the role that must not be able to do it gets
  its own.
- **Proven by** says who proves it. Seen in the running product: `walk` where an agent can
  walk it (a web application), `owner` where only a person can (an addon, in the game);
  `spec.js` refuses the word the project does not use. When it cannot be seen there (what
  happens when the thousandth row fails), it is the level of the test that proves it. A
  criterion of the owner costs their time: what code can check is given to a test.
- **Decisions** carry every answer of the owner and every choice you made alone. A decision
  that changed nothing a user can tell is `internal`. One that changes what is stored, what is
  refused or what a user ends up seeing is not internal: it has a criterion, and if it is on
  the "never yours" list of step 3 it is not yours either. One that will outlive this change
  gets its record, by the `record-decision` skill: it holds the bar, and most do not pass it.
- **Out** names what was asked or expected and is not in this change, and where it goes.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/spec.js" check --spec <spec file>
```

Fix what it names.

## 6. Show it and stop

In one message: the criteria as written, what stays out, the decisions you took alone and the
decision records you wrote, each in a line. Nothing about how you will build it. When `check`
noted that no criterion is proven by a walk, say that too, in a line of its own: nobody will see
this change in the running product, and it will be delivered with no proof there. Ask the owner to approve or to change it, and
end the turn. Do not build, do not open a branch, do not commit the draft or anything else, do
not start the next step.

## 7. Record the approval

When the owner approves:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/spec.js" approve --spec <spec file>
```

Now commit the spec, and with it whatever the interview made you correct in the sources.

The build goes in another session. Run the `next` script (the `whats-next` skill says how) and end
with the one line its `Model:` line gives for the owner, such as "Next session: build, on
opus": they change the model before they open it.

## When the spec has to change after approval

Building teaches things. A criterion that turns out wrong or impossible is not edited to fit
the code: tell the owner which criterion, what you found and what you propose, change it when
they agree, and run `approve` again. A choice of yours that changed and that no user can tell
needs no approval: the decisions table is not frozen.

## When there is no recipe

Answer from the repository and ask the owner only what it cannot answer: where specs are kept
and how they are named; which documents say what the product must do, and how to read them
without loading them whole; who decides what (the owner, a client) and what to do while a
client's answer is pending; the words of the domain and the language specs are written in; the
rules every change of this product must meet (roles, sizes, permissions). Write
`.claude/skills/spec-<app>/SKILL.md` from `${CLAUDE_SKILL_DIR}/recipe-template.md`, with real
paths and names, nothing left as a placeholder. In a project that has `.claude/bstack.json`,
`node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.js" --specs <folder> --write` adds the folder of specs
to it: the router reads it to see a spec that waits to be built. In one that has no such file,
tell the owner that `/bstack:setup-project` writes it; whether this project uses bstack is theirs
to say.
