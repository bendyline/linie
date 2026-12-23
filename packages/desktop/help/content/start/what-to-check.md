---
id: what-to-check
title: What you can check
summary: A folder, a lockfile, a release file or a website.
order: 12
aliases: [add, folder]
---

Choose **Add…** on the left. Linie checks what you add at once.

| What | What Linie does |
| --- | --- |
| A folder | Reads the files in it, and the npm packages it depends on when you ask for that. On Windows and Mac it checks again by itself when something changes. In a git repository it can also check a branch, work not committed yet and pull requests. See [Branches and pull requests](../checks/git.md). |
| A lockfile on its own | Reads every npm package that it names, without installing any. See [npm packages](../checks/npm-packages.md). |
| A release file | Looks inside archives such as zip, tgz and asar. See [Release files](../checks/release-files.md). |
| A website | Reads what the site sends to every visitor. See [Websites](../checks/websites.md). |

**Remove** makes Linie forget one of these and its history. Nothing outside Linie is touched.
