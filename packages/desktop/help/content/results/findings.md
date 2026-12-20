---
id: findings
title: Findings
summary: What severity, confidence and the filters mean.
order: 21
aliases: [severity, confidence]
---

A finding is one place in a file that may be a problem. Linie shows it next to the code it is about.

**Severity** says how bad it would be if the finding is real. **Confidence** says how likely that is. Start with critical and
high.

**Where** decides which files you see. Linie first shows findings in source code. Tests, third-party code and built files
have more false alarms, so you choose them in the list. Linie tells you when there are more findings elsewhere.

**At least** hides everything below a severity.

A finding can be one of two kinds. Fixed checks look for [known patterns](built-in-checks.md) and always give the same
answer. A model gives
[findings of its own](ai-findings.md), which can be wrong.

When you know what to do about a finding, put it in a [report](reports.md) or [dismiss](dismissing.md) it.
