---
id: the-buttons
title: Scan and assess
summary: What the buttons do, and how long they take.
order: 13
aliases: [scan, core, full, checks only, check now, review with AI, assess, discard, start over]
---

## Scan

Runs the fixed checks on every file that is new or changed, and then has the [model you chose](../models/choose-a-model.md)
read files, the most important ones first. A model finds problems that fixed checks miss, such as a missing permission check.

The button does what you chose last for this project. Use the arrow next to it to choose something else:

| Choice | The model reads |
| --- | --- |
| Checks only | Nothing. This takes seconds to minutes, and works without a model. |
| Core | The 40 most important files, for a first impression |
| Project | Every file in which code can do harm. A large project can take hours. |
| Full | The project, and then every npm package it depends on. That can take days. |

- You can stop at any time, and it continues where it was. What a model read for one choice counts for the others.
- **Full** is there when the project depends on packages. **Checks only** includes them once you had Linie check the
  [dependencies](../checks/npm-packages.md).
- For anything but a folder, **All files** takes the place of **Project**.

## Start over

**Discard previous scan results**, at the bottom of the same list, makes Linie forget what it found and worked out about the
files of this project, also in its history, so that the next scan does it all again. Until then, its files count as not
checked. Your decisions about findings stay, and so do answers that you kept and what conversations found.

Linie keeps results by the content of a file, so another project with exactly the same file loses that file's results too.

## Assess as a whole

Has the model describe the project, list ways to attack it, and look for proof in the code. It works better after a scan with a model.
The result is in the [report](../results/reports.md). This is not there for npm packages.
