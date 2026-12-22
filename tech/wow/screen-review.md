# Reading screens in World of Warcraft

What a World of Warcraft addon adds to the `screen-reviewer` agent. Read by that agent, whoever launches it.

## Three more questions, for each screen

- `escape`, **what Escape closes.** With this screen open, what does Escape close: only this,
  the window behind it too, or nothing? What typed or unsaved work goes with it? Does the
  screen keep keys the player needs to move or fight?
- `combat`, **in combat.** What happens when it is open, or its button is pressed, in combat?
  An action the game blocks must say so on the screen; silence reads as a broken button. What
  shows when the game hides a value (a secret value)?
- `backdrop`, **over the world.** What is drawn with no panel behind it sits on snow, on fire
  and on a dark cave. Which text has neither panel, outline nor shadow? Which is the smallest
  and palest?

## The common questions, here

- `accident`: a click meant for the world lands on a frame that takes the mouse; dragging a
  window presses what is under the cursor.
- `answer`: an error printed only in the chat is out of sight of the window that caused it.
- `extremes`: the narrowest the window can get, in the longest language of the locale file. A
  text with no right anchor runs under the control beside it; one with word wrap off is cut.
  Add up the widths, and say which words are lost. Also the longest boss, item and player name.

## Captures

- Only the owner can take them. A state none shows (hover, combat, another language) is `unseen`.
- The capture is the whole game. Judge only the frames of this addon; another addon on top of
  them makes that part not usable.
- Sizes on an image depend on the interface scale of the player and on how the file was sent.
  Compare proportions inside one image, never its pixels with those of the design. A 1 px line
  is judged in the code.
- A demo or preview draws sample data: it shows the layout, not that the real state works.
- The game may be in another language than the design. Compare the texts through the locale file.
- Check that the capture is of the code you were given: its date, or a text only one version has.

## Limits, for the verdict `platform`

- No letter spacing.
- No weight without its own font file: two weights that share a file look the same.
- A font size sets the height of the line, not of the em as in CSS: the same number draws the
  text at another size. A project may scale its geometry to compensate; its recipe says so.
- A symbol the font does not carry cannot be written.
- No rounded corner, blur or pattern without a texture. With one it can be done, so what is
  missing is `different`, and its fix is the texture.
- Interface units are not pixels: a size that is off by the scale is not a difference.

What a component of the UI library does not allow is **not** a limit of the game: it is
`different`, and the fix names the component. The project can draw its own.

## Not a finding here

The missing focus ring and Tab order of buttons: addon windows are used with the mouse. Text
boxes do show their focus.
