---
id: nothing-found
title: Nothing found is not the same as safe
summary: What an empty list does and does not tell you.
order: 22
aliases: [no findings, safe]
---

When Linie finds nothing, its checks did not find anything *they know*. That is not proof that there is nothing:

- New ways to attack look like ordinary code until someone describes them.
- A weakness in how a program is meant to work leaves no suspicious line.
- Some files could not be checked. Linie always says how many. See [Files and the wall](files-and-the-wall.md).

So Linie never calls anything safe, and nothing in it turns green. A [review with AI](../start/the-buttons.md) finds more. For
code that has to withstand an attack, ask a person who knows about security as well.
