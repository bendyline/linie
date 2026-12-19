---
id: the-buttons
title: Check, review and assess
summary: What the three buttons do, and how long they take.
order: 13
aliases: [check now, review with AI, assess]
---

## Check now

Runs the fixed checks on everything that is new or changed. This takes seconds to minutes. Files that did not change keep
their last result.

## Review with AI

Has a [model on this computer](../models/choose-a-model.md) read the files, the most important ones first. It finds problems
that fixed checks miss, such as a missing permission check. A large project can take hours. You can stop at any time, and it
continues where it was.

## Assess as a whole

Has the model describe the project, list ways to attack it, and look for proof in the code. It works better after a review.
The result is in the [report](../results/reports.md). This is not there for npm packages.
