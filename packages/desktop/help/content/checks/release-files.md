---
id: release-files
title: Release files
summary: Look inside a file before you ship or install it.
order: 33
aliases: [zip, archive, installer]
---

Linie opens zip and its relatives, such as jar, apk, vsix and whl, and also tar, tgz, gz, zst, deb and asar. Archives inside
archives are opened too. This happens in memory, and nothing in them is run.

It looks for:

- the same problems as in a folder,
- files that should not be shipped, such as keys, `.env` files and source maps,
- tricks in the archive itself, such as two files with one name, or a path that points outside.

Linie cannot open installers for Windows and Mac yet, or 7z and xz files. It lists them as not opened, which is not an
all-clear. It also does not check who signed a file.
