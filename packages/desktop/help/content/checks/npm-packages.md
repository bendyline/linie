---
id: npm-packages
title: npm packages
summary: What Linie says about the packages a project installs.
order: 31
aliases: [lockfile, vulnerability, OSV]
---

Choose the lockfile of a project: from npm 7 or newer, pnpm, or Yarn 1. Linie downloads and reads every package in it, without
installing any.

| Verdict | Means |
| --- | --- |
| Danger: do not use | Known malware, or content that differs from what npm serves |
| Needs attention | Something serious, such as a severe vulnerability or code that looks like it steals keys |
| Could not be checked | Not from the npm registry, or the download failed. This is not an all-clear. |
| Worth a look | Something unusual, such as a release only days old |
| Nothing found | What it says. New malware that looks ordinary can still pass. |

The names and versions go to npm, and to OSV, a public database of vulnerabilities. Linie repeats the check every day, because
new vulnerabilities become known while your files stay the same. You can turn that off in the settings, under **General**.
