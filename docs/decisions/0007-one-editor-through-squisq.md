# 0007 — One editor, hosted by squisq, and inline styles for it

Status: Accepted (2026-12)

## Context

The app shows the source of scanned files with the findings marked in it. The best editor for that is Monaco. DocBlocks and
Gezel already use it through squisq. The files are hostile, so showing one must not do anything else.

## Decision

- Monaco comes only through `@bendyline/squisq-editor-react`, with squisq's `EditorProvider` and `RawEditor`. Linie never
  creates an editor of its own and never loads another version. `monaco-editor` is pinned to the version squisq asks for.
- Every file opens as plain text. Then only the colors of its language are turned on. Squisq would otherwise open Markdown as
  a document, which hides comments and markup, and would start language services for code.
- Only Monaco's basic worker is built. It finds hidden characters. Links, hovers and suggestions are off.
- The window's content policy now allows inline styles, because Monaco is built on them. Scripts stay as strict as before.

## Alternatives considered

- **A list of highlighted lines made by Linie.** No new packages, but also no search, folding or quick scrolling in large
  files, and one more highlighter for hostile input.
- **Monaco without squisq.** One package instead of 93 in the lockfile, but a second way to host it next to the other two apps.
- **A nonce or hash for styles.** Monaco writes styles as it runs, and has no way to pass one.

## Consequences

- Whoever can put markup into the page could now change how it looks. They still cannot load anything: no server can be
  reached through a style, and a test checks that.
- The lockfile has 93 more packages, and the app carries fonts for exports that this view never uses. A smaller entry in
  squisq, with only the source editor, would fix the second.
