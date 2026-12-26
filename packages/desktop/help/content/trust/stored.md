---
id: stored
title: What Linie stores
summary: Where it is, what is in it, and how to get rid of it.
order: 52
aliases: [data, delete, .linie]
---

Linie keeps file names, fingerprints of their content, and short quotations from the code it reports, with secrets masked.
Packages, websites and release files are kept in full, as are your [conversations](../results/investigate.md) about a project
and the files you attached to them. Linie also remembers which findings each
[work list](../results/reports.md) was about, and the answers you kept.

Everything stays in the folder `.linie` in your home folder. Other programs that run under your name can read it.

**Remove** deletes what was stored about something Linie checked, with its conversations. Only what it learned about npm
packages stays, without the packages themselves, so that it need not read them again for another project. **Delete** in the
Investigate tab deletes one conversation and the files only it had. To delete everything, close Linie and delete the folder.
