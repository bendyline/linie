---
id: files-and-the-wall
title: Files and the wall
summary: What was checked, what was not, and how to see it.
order: 23
aliases: [wall, coverage, foundation, ground, light]
---

## Files

Shows every file with its findings marked in the code, and everything Linie knows about it. Click a marked line to read about
it. Characters that are normally invisible are shown, because they can hide code from a reader.

A light beside each name shows how closely Linie has looked, as the wall does:

- hollow: not checked yet,
- half full: read by the built-in checks,
- full: also read by an AI model.

A folder is only as far as the file furthest behind in it, so one unchecked file leaves its light hollow, and it is never
fuller than a folder inside it. Files that AI does not read, such as Markdown, stay half full but do not hold their folder
back, unless the folder holds nothing else. Files that Linie cannot look into, such as pictures, have no light, and a dash says
why. Point at a light to read what it means.

A file opens as plain text. Nothing in it can run, and there are no links to click.

## The wall

The wall at the top of Findings stands for all files, and gets more solid the closer Linie has looked at them:

- a hollow block: not checked yet,
- a rough, pale block: read by the built-in checks,
- a smooth, strong block: also read by an AI model.

A review with AI reads only files in which code can do harm. Once it starts, the wall sets the other files apart: their
blocks stay rough but turn gray, because AI does not need to read them. Markdown is one such kind. The rough, pale blocks that
are left are the files that AI has yet to read.

Files that Linie cannot look into are at the right end:

- a gray block: not text, so there is nothing to read and the file is only recorded,
- a striped block: too large to check,
- a block with a red edge: checking failed, and Linie tries again next time.

The labels below the wall have the numbers. A few files out of thousands can be too few for a block of their own.

## The ground

When a project depends on npm packages, its wall stands on a row of small tan squares, like the ground it is built on. They
stand for those packages and look the same way as the blocks: hollow until Linie checked them. A package counts as checked
once all its files are. The Dependencies tab shows the same row above its list, and has the button to check them. See
[npm packages](../checks/npm-packages.md).

## While Linie works

While Linie works, the line below the buttons at the top says what it does now, for the project and for what it depends on.
The small wall in the list on the left shows how far the current step is.
