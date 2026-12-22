---
name: screen-review
description: The procedure for having screens read by an agent that did not build them, in any kind of project. Three jobs, whether something stops or misleads the person using a screen, whether what was built matches its design, and whether a design is ready to be built. Use when the owner asks to look at a screen, a screenshot or a canvas ("revisa esta pantalla", "mira esta captura", "compárala con el diseño", "revisa el lienzo", "qué le mejorarías a esta pantalla"), or when `write-spec` has a drawn design to read before building. Not for reading code (`review`), not for proving that a change works (`walk`, which asks for its own reading), and not for drawing a design.
---

# Screens

You wrote these screens, or you have been talking about them: you see what you meant. The
**screen-reviewer** agent of the core sees what is there. You find what it needs, send it, and
bring back what it found. You do not read the screens in its place.

## 1. Which job

| The owner wants to know | Job | It needs |
|---|---|---|
| Whether a screen that exists works for the person | `use` | The code, and captures to see what the code does not say |
| Whether what was built is what was designed | `fidelity` | The design source, and captures of what was built |
| Whether a design is ready to be built | `design` | The design source |

One job per launch. When the request is open ("look at this"), it is `use`; say so in one line and
go on. Ideas to improve the screen come only if the owner asked for them: say it in the launch.

## 2. What the agent needs

- **The recipe**: a skill of the project named `screen-review-<app>`, in `.claude/skills/`. It says
  where the design is, which source rules, the sizes, the roles and the decisions in force.
  `use` works without one. `fidelity` and `design` need to know the source: without a recipe,
  ask the owner where it is and write the recipe from
  `${CLAUDE_SKILL_DIR}/recipe-template.md` with what they answer.
- **The platform**: the file `screens.md` of the layer this project works with
  (`${CLAUDE_PLUGIN_ROOT}/tech/web/screen-review.md` for a web project; look for the one of
  any other layer in the same place). When its layer has none, the reading goes on with the
  common questions, and you say so.
- **The images**, each by its path. Use the ones the owner gave you, or take them yourself when
  the project has a way to (in a web project, the `proof-<app>` recipe). When only the owner can
  take them, as in a game, ask for all of them at once: which screen, in which state, at which
  size. Never pick up an image they did not point to.
- **The design source** in a form that can be read: the file of the canvas, an export, an image.
  A link that needs a session you do not have is asked for as a file.

## 3. Send it

Launch `bstack:screen-reviewer` with the job, the path of the repository, the recipe, the platform
file, the images, the design source and the file to write, in the scratch folder of the session
unless the owner wants to keep it. Give it nothing else: not what the screen is meant to do, not
what you think is wrong. The one exception is a worry the owner named, in their words.

## 4. Check it, then tell the owner

Look at the report before you repeat it. Every screen answers the five common questions and the
ones of the platform; every finding names its evidence; every `platform` and `decision` cites its
source. What is missing goes back to the same agent. Open the place of each `defect` yourself: one
that is not so is dropped, and you say that it was.

Then, in this order:

1. What stops or misleads the person, the most serious first, each with its place and its fix.
2. In `fidelity`: what is missing, what is different, and which side rules when nobody wrote it,
   asked once. How many are the same, as a number.
3. What nobody decided, with your recommendation.
4. The proposals, if they were asked for, apart from the rest.
5. What could not be seen, and the capture that would show it.

No findings does not mean the screen is right: an agent sees part of what a person would. Say
what was looked at, not that it is fine.

## 5. Where it goes

Nothing is fixed here. What is broken in a screen that already landed goes to the short route of
the project (`fix` in a web project), several related ones or anything that changes what the
person gets go to `write-spec` or `plan-milestone`, and what a design left open goes back to whoever draws it,
before the build. A second reading, after the fixes, answers whether each finding was fixed; it
does not start over.
