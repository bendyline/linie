---
id: what-to-check
title: What you can check
summary: A folder, the npm packages of a project, a release file or a website.
order: 12
aliases: [add, folder]
---

Choose **Add…** on the left. Linie checks what you add at once.

| What | What Linie does |
| --- | --- |
| A folder | Reads the files in it. On Windows and Mac it checks again by itself when something changes. |
| The npm packages of a project | Reads every package that a lockfile names, without installing any. See [npm packages](../checks/npm-packages.md). |
| A release file | Looks inside archives such as zip, tgz and asar. See [Release files](../checks/release-files.md). |
| A website | Reads what the site sends to every visitor. See [Websites](../checks/websites.md). |

**Remove** makes Linie forget one of these and its history. Nothing outside Linie is touched.
