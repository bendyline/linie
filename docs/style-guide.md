# Style guide

How Linie looks, and why. "Linie" is Dutch for a line of defense, so the app should feel like a good wall: solid, simple
and robust. If a detail adds none of that, leave it out.

The values are tokens at the top of [`styles.css`](../packages/react/src/styles.css). Use a token instead of repeating a
value, and change the look there.

## Shape

**Linie is blocky.** It is built from rectangles, like the wall in its progress bar and the letters of its name.

- **No rounded corners.** Buttons and text boxes are plain rectangles. So are lists to choose from, dialogs, panels, menus,
  labels and counts.
- **A button can be quiet.** One that is always in view but rarely needed, such as Add in the sidebar, is gray text until
  the mouse, the keyboard or a press reaches it. Then it looks like any other button, and nothing moves.
- **Actions on the same thing share one bar**, such as those at the top of a project. Thin lines divide it, and the part under
  the mouse lights up. Buttons that stand apart are for separate things.
- **A button that can do one thing in several ways is split.** The main part says what it does and does it. The narrow part
  beside it opens a list of the ways, each with what it means, what it costs and what it sends. Choosing one does it at once,
  and the button keeps the choice. The chosen one has a thicker piece of line, as a tab has. Something that is not a way,
  such as starting over, comes last, below a band. It asks first, and the button does not keep it.
- **A button without a usual way only opens its list.** Save as is one. Each format has an icon, its name and what it is good for.
- **A document has a frame**, with a bar on top: on the left which one it is, on the right what to do with it. The bar stays in view
  while the document scrolls.
- **Icons are drawn like the wordmark:** straight lines, sharp corners and one color. A word always stands next to one.
- **Parts from elsewhere follow the same rule.** Set the tokens of Gezel's app kit and squisq. Where a part has no token for
  its corners, as with the search box in the file viewer, override it.
- **Few things are round:** what the system draws, such as radio buttons and scroll bars, a status light, a spinner, and the
  app icon on a Mac. A pill is not one of them.
- **Flat, with thin lines.** A line of one pixel separates things. Only what lies on top of the page, such as a dialog or
  the search results, has a shadow.

## Layout

- **One left edge.** The page and the search field in the title bar start at the same place. So does the first column of a
  page that has its own columns, such as the help. In the sidebar, names start where the logo does. Only what belongs to the
  project above it, such as its dependencies, starts a little further in.
- **Scroll bars sit at the edge** of the window, dialog or column that they belong to. The margin goes between the content
  and the scroll bar, never outside it.
- **Only content can be selected:** code, findings, reports, articles, errors, and the paths and addresses of what is checked.
  Buttons, tabs, lists to pick from and labels are the app itself, so dragging over them selects nothing. New content needs a
  place in the list near the top of the style sheet.

## Color

Stone and water: warm grays, and the deep blue of a moat. Light and dark mode get equal care, so give every new color a
value for both with `light-dark()`.

| Color | Means |
| --- | --- |
| Blue | Linie itself: the title bar, the main button, what is chosen or has the focus, finished work |
| Tan | The ground below the wall: the packages that a project depends on |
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

Work on files is a brick wall that Linie builds while it checks, at the top of the Findings tab and as wide as the page. A
line of text below it appears only for what the wall cannot show, such as a scanner that could not run or a package that needs
attention. What goes on now is said in words below the buttons at the top of the page, a line for the project and one for what
it depends on, so it shows on every tab. The closer Linie has looked at a file, the more solid its block:

| Block | Files |
| --- | --- |
| Hollow | Not checked yet |
| Rough and pale blue | Read by the built-in checks only. Once a model reads files, only those it has yet to read |
| Rough and gray | Read by the built-in checks, and of a kind that no model reads. Only once a model reads files |
| Smooth and strong blue, with an edge that catches the light | Also read by a model |
| Gray | Not text, so only recorded |
| Gray stripes | Too large to check |
| Red edge | Could not be checked |

- **The blues are one scale.** They get stronger with each phase, and texture says the same for people who cannot tell them
  apart. A new phase goes at the strong end. Files that go no further have no blue.
- **It never looks better than it is.** Finished work rounds down, and a single gap or failure still gets a block.
- **It is laid like a real wall.** It starts with the half block at the lower left. After that, a block is laid as soon
  as the two that carry it are there. The block being laid fills from left to right, and half a block stands for half as
  many files.
- **Labels stand below their blocks**, with the number of files. A label without enough room moves aside, so each one
  starts with a sample of its block.
- **A project stands on what it depends on.** Below its wall lies the ground: one course of small square clods, two below
  each block, with the same looks and labels in light tan instead of blue. It counts packages, because the number of their files is not known before they are downloaded. A package is only as
  far as its file that is furthest behind. The Dependencies tab shows the ground alone, above its list.
- **A list has a small wall** for the current step alone. A model may have to read only a few files out of thousands.
- **The file tree has a status light** beside each name, in one column. It fills with the same stones: hollow, half full of
  rough stone after the built-in checks, and full of smooth stone once a model read it too. A folder is only as far as its file
  furthest behind, and never fuller than a folder inside it. Files of a kind that no model reads do not hold back the folder
  they are in, unless it holds nothing else. Files that nothing can read have no light, and keep its place empty.

A download has a plain bar.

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

What takes a moment to load has an outline in its place: bars where the text will be, which fade in and out, and the word
"Loading…". A project's page also has the outline of its wall, in a plain gray that is none of the stages, with a wave running
through it. An outline never says how something stands, such as that it was not checked yet, and it goes away when loading
fails.

The outline of the home page is in the app and in [`index.html`](../packages/desktop/src/renderer/index.html), which shows it
before the app has started. When the layout of the window changes, change both.
