# 0020 — A model may look at pictures, once Linie has redrawn them

Status: Accepted (2026-12), approved by the maintainer on 2026-12-21. Adds [Pictures](../security-model.md#pictures) to the security
model. Its rules keep their words.

## Context

A screenshot can show a customer list, a token or a home folder, and no check that reads text sees it. The
[wording check](0019-wording-apart-from-findings.md) reads only what a picture's file says about itself, such as where a photo
was taken. Some of the models that Linie can use also take pictures, and Gezel passes them on.

Until now, every file reached a model as text that Linie had decoded. A picture is different: the program that runs the model
has to decode it, with Pillow or the decoder in llama.cpp. Both are written in C, where a crafted file can turn a mistake into
code that runs. That program is not in a sandbox yet ([G-3](../gezel-workstream.md)). It runs as the user, with their files and
network. So a hostile picture could do what the rules exist to prevent.

A picture is also harder to check afterwards. Linie compares each quotation with the file, and a picture has no text to
compare with.

## Decision

**Linie redraws a picture before a model sees it.** A process of its own decodes the file to plain pixels with code written in
JavaScript, where a mistake cannot overwrite memory. The process cannot write files or start programs. It makes the picture
smaller if it is large, and makes a new PNG from the pixels. The engine decodes only files that Linie made. No byte of the scanned file reaches it, only colors.

- PNG and JPEG, at most 8 MB and 20 megapixels. Linie reads the size before it decodes anything.
- The process has a limit on time and memory, and is stopped when it reaches one.
- PNG needs little code beyond the decompression that Node has. JPEG needs the package `jpeg-js` 0.4.4: BSD license, no
  dependencies, nothing that runs when it is installed. Its two known flaws let a file use up time or memory. Both are fixed in
  this version, and the limits above are there for the next one.

**Only where the user wants it.** A setting of its own, `reviewPictures`, off by default.

**Only a model on this computer.** Linie hides secrets and names from a model elsewhere, and in a picture it cannot. A model in
the user's own Gezel counts only if it runs on this computer. The part of Linie that hands questions to Gezel checks this again for
each picture.

**Only a model that Gezel says can see.** Some engines leave out a picture that their model cannot take, and the model then answers
about a picture that it never saw. Linie could not tell such an answer from a real one, so it does not try.

**Only pictures in folders that the user added.** Never those of a pull request, a website or a package, which strangers supply.
Nor those of a release, a branch or staged work, which can come from anyone. If the same picture is in the folder, what the
model said about it shows there too.

**What a model says about a picture is a remark, never a finding.** It is asked for the text it can read, and whether the
picture shows something private or offensive. Linie runs its fixed checks for private details, words and secrets on that text,
masks what they find, and keeps nothing else of it. A likely key in a screenshot is listed under Pictures. It is not in the
findings, because Linie cannot compare it with the file.

**Each picture is accounted for**: looked at, or not, and why.

## Alternatives considered

- **Hand over the file as it is.** Least work, and the reason for this record.
- **Hand over a copy with only the parts that are needed to show it.** That was the first plan. It removes metadata and odd
  chunks. The compressed data, where decoders have had most of their flaws, stays as the stranger wrote it.
- **Wait for the sandbox** ([G-3](../gezel-workstream.md)). The best protection, and it would help every model that Linie runs.
  Redrawing is worth having even then. When it comes is open.
- **Text recognition instead of a model.** That is one more engine that decodes pictures, and it would miss what has no text.
- **Let the desktop app decode them**, in Chromium's sandbox. The command line has none.

## Consequences

- **Nothing is looked at until Gezel says which models can see** ([G-29](../gezel-workstream.md)). Its list says of every model that
  it cannot. Until then the setting is there, and each picture is counted as left out, with that reason.
- The pictures of a project can be many, and each takes a question. On an Apple computer, Qwen 3.8 27B took 10 to
  15 seconds for a plain picture, about 20 for a screenshot of a whole window, and up to a minute for one with much to copy.
- Other formats, such as WebP, GIF and HEIC, are counted as not looked at. SVG files are text, and are read as such.
- A large picture loses detail when it is made smaller, so small print can be missed.
- A photo that is only marked as turned, as phones do, is shown to the model unturned.
- A changed list of names has the model look at every picture again, because Linie does not keep the text it read.
