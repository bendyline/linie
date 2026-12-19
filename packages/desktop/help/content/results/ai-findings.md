---
id: ai-findings
title: Findings from AI
summary: How far to trust what a model reports.
order: 24
aliases: [false positive, model]
---

A model can notice what no fixed check knows. It can also be wrong with great confidence. Linie does two things about that:

1. It checks that the code a model quotes really is in the file.
2. It asks the model to look at each finding a second time, and keeps those it confirms.

That removes many mistakes, not all. So look at the code yourself before you act on it.

A model can only add findings. It never removes or plays down what the fixed checks found, because a file could tell the
model to do exactly that.
