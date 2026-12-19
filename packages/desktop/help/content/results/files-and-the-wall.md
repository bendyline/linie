---
id: files-and-the-wall
title: Files and the wall
summary: What was checked, what was not, and how to see it.
order: 23
aliases: [wall, coverage, question mark, foundation]
---

## Files

Shows every file with its findings marked in the code, and everything Linie knows about it. Click a marked line to read about
it. Characters that are normally invisible are shown, because they can hide code from a reader. A question mark means that a
file was not checked.

A file opens as plain text. Nothing in it can run, and there are no links to click.

## The wall

The wall at the top of Findings stands for all files, and gets more solid the closer Linie has looked at them:

- a hollow block: not checked yet,
- a rough, pale block: read by the built-in checks,
- a smooth, strong block: also read by an AI model.

Files that Linie cannot look into are at the right end:

- a gray block: not text, so there is nothing to read and the file is only recorded,
- a striped block: too large to check,
- a block with a red edge: checking failed, and Linie tries again next time.

The labels below the wall have the numbers. A review with AI reads only files in which code can do harm, so some blocks stay
rough even when it is done. A few files out of thousands can be too few for a block of their own.

## The foundation

When a project depends on npm packages, its wall stands on a row of long stones. They stand for those packages and look the same
way: hollow until Linie checked them. A package counts as checked once all its files are.
[Dependencies](../checks/npm-packages.md) has the button to check them.

## While Linie works

While Linie works, the small wall in the list on the left shows how far the current step is.
