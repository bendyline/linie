---
id: npm-packages
title: npm packages
summary: What Linie says about the packages a project installs.
order: 32
aliases: [lockfile, vulnerability, OSV, dependencies]
---

A project with a lockfile has a tab **Dependencies**, which says how many packages it installs. Select **Check dependencies**, and
Linie downloads and reads every one, without installing any. After that they are listed below the project on the left. Remove
them there to stop checking them.

Linie reads lockfiles from npm 7 or newer, pnpm and Yarn 1. The tab also names lists that it cannot use. To check a lockfile
without its project, choose **Add…**.

A package that Linie read for one project counts for every other project that installs the same version.

| Verdict | Means |
| --- | --- |
| Danger: do not use | Known malware, or content that differs from what npm serves |
| Needs attention | Something serious, such as a severe vulnerability or code that looks like it steals keys |
| Could not be checked | Not from the npm registry, or the download failed. This is not an all-clear. |
| Worth a look | Something unusual, such as a release only days old |
| Nothing found | What it says. New malware that looks ordinary can still pass. |

The names and versions go to npm, and to OSV, a public database of vulnerabilities. Linie repeats the check every day, because
new vulnerabilities become known while your files stay the same. You can turn that off in the settings, under **General**.
