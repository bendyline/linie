# Style guide

How Linie looks, and why. "Linie" is Dutch for a line of defense, so the app should feel like a good wall: solid, simple
and robust. If a detail adds none of that, leave it out.

The values are tokens at the top of [`styles.css`](../packages/react/src/styles.css). Use a token instead of repeating a
value, and change the look there.

## Shape

**Linie is blocky.** It is built from rectangles, like the wall in its progress bar and the letters of its name.

- **No rounded corners.** Buttons and text boxes are plain rectangles. So are lists to choose from, dialogs, panels, menus,
  labels and counts.
- **Parts from elsewhere follow the same rule.** Set the tokens of Gezel's app kit and squisq. Where a part has no token for
  its corners, as with the search box in the file viewer, override it.
- **Few things are round:** what the system draws, such as radio buttons and scroll bars, a status light, a spinner, and the
  app icon on a Mac. A pill is not one of them.
- **Flat, with thin lines.** A line of one pixel separates things. Only what lies on top of the page, such as a dialog or
  the search results, has a shadow.

## Color

Stone and water: warm grays, and the deep blue of a moat. Light and dark mode get equal care, so give every new color a
value for both with `light-dark()`.

| Color | Means |
| --- | --- |
| Blue | Linie itself: the title bar, the main button, what is chosen or has the focus, finished work |
| Red | A serious finding, or something that failed |
| Amber | A medium finding |
| Gray | Everything else, including low findings |

- **Red and amber only ever mean a problem.** Never use them as decoration.
- **Nothing is green.** Linie never says that something is safe, and green would say it.
- **Color never stands alone.** Words say the same thing next to it.

## Type

Hanken Grotesk for everything, as in other Bendyline apps. Code, and only code, uses the system's monospace font. Quiet text,
such as a date or a path under a name, is smaller and gray.

## Progress

Work on files is a brick wall that Linie builds while it checks. It must never look better than it is: finished work rounds
down, and a single gap or failure still gets a block. Text next to it says the same. A download has a plain bar.

## Name and icon

- The wordmark is LINIE in blocks. The N is a gate that stands above the rest, and the I's are towers beside it. Draw it
  with the [`Wordmark`](../packages/react/src/wordmark.tsx) component.
- Below about 56 pixels wide, write "Linie" as plain text instead.
- The app icon is the INI from the middle of the wordmark. [`make-icons.mjs`](../packages/desktop/scripts/make-icons.mjs)
  draws it in whole pixels, so that its edges stay sharp.
- On Windows and Linux the icon is a plain square. Only on a Mac does it have round corners and space around it, because
  every other app there does.

## Motion

Motion shows that work goes on, and nothing else. Nothing on the page may move out of its place because work starts or ends.
Everything stands still for people who ask their system for less motion.
