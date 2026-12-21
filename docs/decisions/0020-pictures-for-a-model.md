# 0020 — A model may look at pictures, once Linie has redrawn them

Status: Proposed (2026-12), **not approved and not built**. No picture reaches a model before the maintainer agrees. It would
add to the [security model](../security-model.md) what is under [Changes to the security model](#changes-to-the-security-model).

## Context

A screenshot can show a customer list, a token or a home folder, and no check that reads text sees it. The
[wording check](0019-wording-apart-from-findings.md) reads only what a picture's file says about itself, such as where a photo
was taken. Several of the models that Linie can use also take pictures, and Gezel passes them on.

Until now, every file reached a model as text that Linie had decoded. A picture is different: the program that runs the model
has to decode it, with Pillow or the decoder in llama.cpp. Both are written in C, where a crafted file can turn a mistake into
code that runs. That program is not in a sandbox yet ([G-3](../gezel-workstream.md)). It runs as the user, with their files and
network. So a hostile picture could do what the rules exist to prevent.

A picture is also harder to check afterwards. Linie compares each quotation with the file, and a picture has no text to
compare with.

## Decision

**Linie redraws a picture before a model sees it.** A worker thread decodes the file to plain pixels with code written in
JavaScript, where a mistake cannot overwrite memory. It makes the picture smaller if it is large, and writes a new PNG from the
pixels. The engine decodes only files that Linie wrote. No byte of the scanned file reaches it, only colors.

- PNG and JPEG, at most 8 MB and 20 megapixels. Linie reads the size before it decodes anything.
- The worker has a time limit, like the other checks, and is stopped when it is up.
- PNG needs little code beyond the decompression that Node has. JPEG needs the package `jpeg-js` 0.4.4: BSD license, no
  dependencies, nothing that runs when it is installed. Its two known flaws let a file use up time or memory. Both are fixed in
  this version, and the limits above are there for the next one.

**Only where the user wants it.** A setting of its own, `reviewPictures`, off by default.

**Only a model on this computer.** Linie hides secrets and names from a model elsewhere, and in a picture it cannot. A model in
the user's own Gezel counts only if it runs on this computer.

**Only pictures of the user's own.** Never those of a pull request, a website or a package, which strangers supply.

**What a model says about a picture is a remark, never a finding.** It is asked for the text it can read, and whether the
picture shows something private or offensive. Linie runs its fixed checks for private details, words and secrets on that text,
and masks what they find. A likely key in a screenshot is listed first under Pictures, with the note that a model read it there.
It is not in the findings, because Linie cannot compare it with the file.

**Each picture is accounted for**: looked at, or not, and why.

## Changes to the security model

A new section, after *Conversations about a project*:

> ## Pictures
>
> With **Have the model look at pictures**, a model on this computer sees the PNG and JPEG files of your own projects
> (0020). Linie decodes each one in a worker with a time limit and hands the engine a new file with the same colors, so the
> engine never opens a scanned picture. Pictures of pull requests, websites and packages are not shown to a model, and none go
> to a model elsewhere. A picture can hold text that speaks to the model. It has no tools, and all it can do is say less
> about that picture.

Under *Not covered*, *The inference engine is not sandboxed* gets one more sentence:

> It decodes pictures too, though only ones that Linie has redrawn.

The rules keep their words.

## Alternatives considered

- **Hand over the file as it is.** Least work, and the reason for this record.
- **Hand over a copy with only the parts that are needed to show it.** That was the first plan. It removes metadata and odd
  chunks. The compressed data, where decoders have had most of their flaws, stays as the stranger wrote it.
- **Wait for the sandbox** ([G-3](../gezel-workstream.md)). The best protection, and it would help every model that Linie runs.
  Redrawing is worth having even then. When it comes is open.
- **Text recognition instead of a model.** That is one more engine that decodes pictures, and it would miss what has no text.
- **Let the desktop app decode them**, in Chromium's sandbox. The command line has none.

## Consequences

- The pictures of a project can be many, and each takes a question. How long that takes has to be measured.
- Other formats, such as WebP, GIF and HEIC, are counted as not looked at. SVG files are text, and are read as such.
- A large picture loses detail when it is made smaller, so small print can be missed.
- Gezel's local models have to be tried with real screenshots before anything is built on this, as only Gezel's types say
  so far that they take pictures.
