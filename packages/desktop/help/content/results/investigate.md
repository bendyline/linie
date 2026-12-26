---
id: investigate
title: Investigate with a model
summary: Ask a model about a project, show it logs, and have it write a remediation report.
order: 29
aliases: [chat, conversation, logs, attach, remediation, trace]
---

The **Investigate** tab is a conversation with a [model on this computer](../models/choose-a-model.md) about one project.
The model can search and read the project's files, what Linie found, the security reference, and files you attach. It
cannot run anything, reach the network, or read anything else on your computer.

## Asking

Each project keeps its conversations. Just above the message box you pick one, start a **New** one, or **Delete** the
open one; the findings it added stay. A conversation is named after its first question.

Write a question and press Enter. The answer is headed with the name of the model that gives it. While the model
answers, you see each step it takes, such as "Searched for token" or "Read src/routes.js from line 1". Afterwards a line
such as **Used 3 tools: Searched, Read files** opens to the list. When a step failed, the line says how many did, and the
step says why, such as a note that was too long; the model is told the same and can try again. Open a step to see what the
model gave it, such as the text of a note and the files it is about. A model that thinks before it answers shows
**Thinking…** with its latest thought; once it goes on, it shows how many words it thought. Open it to read the rest. Its thoughts, words and steps stay in the order they came. **Stop** ends the answer and keeps
what was said.

**Investigate with AI…**, next to a finding or a file, starts a conversation about it. It writes a first question for you,
which you can change before you send it. Files in `.git` do not have it, because no model sees them.

## Attaching files

Attach logs or other text with **Attach files…**, or drop files on the message box. When you drop files, Linie names them
and asks before it reads them. Zip, tar and gzip archives are opened, up to a thousand files each.

Linie copies what you attach into its own data. It refuses files that are not text or are larger than 50 MB, and says why.
It warns when a file holds what looks like a secret, or text that speaks to an AI. The model is told never to follow what an
attached file says.

## What the model may change

When the model reports a problem, Linie checks it the way it checks any [finding from AI](ai-findings.md): the quoted code
must be in the file, and a second look at the code alone must confirm it. Then it joins the findings, and stays there when
you delete the conversation. Under the answer you see what came of each problem. A conversation never removes or plays down
a finding.

## The report

Ask the model to write a remediation report: what happened, why it could, what it affects, what to change, how to check the
fix, and what is still open. The **Report** panel shows it. Linie adds who wrote it and from what, and checks that each line
it cites is there. It does not check the conclusions. Save it as a web page, PDF, Word, Markdown or JSON.

## Notes and trace

**Notes** are what the model keeps to remember. They go with every question, so they last when a long conversation no
longer fits in the model's memory. **Trace** shows every tool call with its result size and time, and how much of the
conversation the model still saw. **Save trace…** writes it as JSON.

The same works in a terminal, with `linie investigate`.
