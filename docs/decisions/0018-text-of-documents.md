# 0018 — Documents are read as text, all of it

Status: Accepted (2026-12), approved by the maintainer on 2026-12-21. Built for Word, Excel, PowerPoint and PDF. Amends rule 4 of the
[security model](../security-model.md): the document reader runs in a process with fewer rights, but without an OS sandbox.

## Context

To Linie a Word file, a workbook or a slide deck is not text. It is counted as binary, and no check, scanner or model looks
inside. But people put passwords into spreadsheets, and a document can carry instructions meant for a model.

squisq, which Linie already uses for its reports, converts such files to Markdown. That gives what a reader sees, which is
the wrong half for a security check. A Word file made for this had a marker in 13 places. The Markdown had 7 of them. It lacked
the comments, deleted text that is still in the file, link addresses, document properties, custom data, and a word that turns
bold halfway, because Markdown puts `**` in the middle.

## Decision

**squisq gets a second way to read a document**, `extractDocumentText` in `@bendyline/squisq-formats/text`. It returns plain
text and leaves nothing out on purpose. It is in squisq, not in Linie, because the parsers are there and other apps can use it.

- It reads every part of the file, also parts that nothing refers to, and goes by content instead of name.
- Each piece says where it is from: `Slide 3`, `Comments`, `Sheet "Costs" (hidden)`.
- Text split by formatting is joined. A paragraph with tracked changes comes twice, as it is and as it was.
- Whatever it could not read is in a list, with the reason. So Linie can account for it, as rule 7 asks.

**Linie reads the text before its checks.** Each document becomes one text, with a heading such as `[Slide 3]` before each part. The
built-in checks for any text, the scanners of [0016](0016-scanners-of-others.md), the Files tab and the tools of models all get
that same text. A file counts as a document by its content, unless its name says that it runs as code.

**To look like a PDF switches no check off.** Readers of PDF files accept text before the header, so a README can look like one.
What cannot be read as a PDF is checked as the text it is. A PDF that is also plain text from start to end gets both.

**The text is never stored.** It can hold passwords, and Linie promises to keep only hashes and short quotations of a folder. So
it is read again each time something needs it. Only the results are kept, with the hash of the content.

**A process of its own reads each document**, with two minutes and 2 GB of memory for its objects, or 3 GB for everything. It gets none of the user's environment
variables, and Node's permission model keeps it from writing files and starting programs or threads. A thread was tried first. When a
document made it run out of memory, V8 sometimes ended all of Linie with it. The parser takes a second for every 1 to 3 MB of
markup and up to 200 times its size in memory, so 2 MB of file can be enough.

**Linie watches that memory from outside.** V8 limits only its own objects, but pdf.js unpacks a page into a buffer, and a PDF of
6 MB passed 3 GB within three seconds. Linie asks the system every 200 ms how much the process holds, and ends it above the
limit. A thread inside would be simpler, but a process that may start threads can start one without any of its limits.

**That process has no OS sandbox**, and the maintainer accepts this. People mostly check documents of their own. What remains is
a document from a stranger, in a repository or a package, that exploits a flaw in the parser. Such code could read the user's
files and reach the network. The parsers are JavaScript, so it would most likely need a flaw in V8 or Node as well.

**A finding names the place in the document**, such as `talk.pptx:5 (Slide 2)`. The line is the one in the text that Linie shows. SARIF
gets the place as a logical location, because the file itself has no such line.

**Coverage says "text only".** Pictures, macros and whatever else was in squisq's list are shown as not read. A document that
cannot be read at all is counted as not text or too large, with the reason: a password, the format from before 2007,
damage, or a limit that it reached. That is final for its content, so a hostile document costs its two minutes once.

**The Markdown converters stay for reading**, should Linie show documents one day. They never feed a check.

**A PDF is read with pdf.js**, which squisq uses already. Its text function leaves out what is outside the page and what is
invisible, so squisq also goes through the drawing commands. Notes, form fields, scripts, bookmarks, attached files and earlier
versions that are still in the file count too.

## Alternatives considered

- **Check the Markdown.** Nothing to build. Linie would call a file checked after looking at about half of the places in it.
- **Let Linie read the archive itself**, with its own zip reader. The checks could run on the raw markup, but a secret whose
  letters are in two runs is in no single place there. Joining them means knowing the formats, which is squisq's subject.
- **Hand documents to the scanners as they are.** Gitleaks skips what starts like an archive, and does not say so.
- **Convert in the sandbox** that scanners use. It would also deny the network, which Node 24 cannot. But it exists only on macOS
  so far, and documents should be read on every system. Once it exists everywhere, the reader can move into it.
- **Let models review documents like code.** A model reviews files that run, and Markdown is not among them either. Models find
  documents with their tools when they look into a project or answer a question.

## Consequences

- Linie needs a release of `@bendyline/squisq-formats` that has the function. Until then only a linked checkout has it.
- Files from strangers now reach `jszip`, `@xmldom/xmldom` and `pdfjs-dist`, which Linie installs already. A flaw in them would
  matter more than before.
- Pictures are not read, so a scanned page or a screenshot of a password goes unseen, and Linie says that it was not read. For a
  PDF it names the pages that have pictures.
- A PDF can give a replacement text for what it draws (`ActualText`). pdf.js does not tell it, so Linie neither reads it nor says so.
- The font of a PDF decides which letters its codes stand for. When they are unreadable, Linie lists the page as damaged. A font
  that gives other letters than it draws goes unnoticed.
- The app carries the character maps of pdf.js, 1.6 MB. Without them, some PDFs in Chinese, Japanese and Korean have no text.
- Workbooks give dates and percentages as the numbers that Excel stores.
- Files of Office before 2007, and Excel's binary format, stay unread.
- More text means more false alarms. In 120 public workbooks and 8 other documents, Linie's own checks had none, and Gitleaks
  had two, both the id of a data connection and both of low confidence. In 306 public PDF files, only one had any: a test file
  that lists control characters.
- The packaged app has to let Electron run as Node (the `RunAsNode` fuse). Without it, every document would fail to be read.
- Names of sheets and slides come from the document. They are untrusted text wherever Linie shows them.
