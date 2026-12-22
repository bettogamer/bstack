# Reading screens on the web

What the web adds to the `screen-reviewer` agent of the core. Read by that agent, whoever launches it.

## Three more questions, for each screen

- `focus`, **where focus goes.** When the screen replaces its content (a step, a result, a
  dialog) the control just pressed disappears. What receives focus, and is the change
  announced? Was a status message's live region there before its text?
- `back`, **back.** What do the browser's back and the arrow of the header do at each step,
  and what typed work is lost with them?
- `contrast`, **seeing the focus.** Work out, from the tokens, the contrast of the focus
  indicator of each kind of control against what is behind it. Under 3:1 is a finding.

## The common questions, here

- `accident`: Enter in any field submits the form it is in, and so does the go key of a phone
  keyboard. Look at every field of a form whose submit cannot be undone, not only at the button.
- `answer`: on a phone, in a page longer than the screen, an error drawn at the top of the form
  is out of view of the button at the bottom.
- `extremes`: a row of buttons that does not wrap leaves its column. Add up the widths when no
  capture shows it.

## Captures

- A control drawn pale or half-ringed while the markup says otherwise was captured in the middle
  of a transition. That is not a finding.
- The sizes are the ones the walk names, a phone and a computer unless the project says more.

## Not a finding here

A sticky bar, or another place for the main action: that is thought about before building, in
`write-spec`.
