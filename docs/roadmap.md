# Roadmap

Linie tracks code over time, analyzes it with deterministic checks and local AI, and reports what needs
defending. It never changes the code it scans.

## Milestones

Everything is built except parts of M5 and M8 that run other programs, in Gezel's sandbox (G-1).

| Status | Milestones |
| --- | --- |
| Built | M0 to M4, M6, M7, M9, M11 |
| Partly built | M5: comparing branches works, and Gitleaks on macOS ([decision 0016](decisions/0016-scanners-of-others.md), proposed); Opengrep, zizmor and Linux are missing. M8: archives open, installers do not. Documents of Office and PDF files are read as text ([decision 0018](decisions/0018-text-of-documents.md)). |
| Being built | M10: [decision 0015](decisions/0015-git-and-github.md) is proposed, not yet approved. |

| # | Milestone | Delivers | Needs from [Gezel](gezel-workstream.md) |
| --- | --- | --- | --- |
| **M0** | Foundations | Design, package structure, CI, an empty desktop window | — |
| **M1** | Content store | Folder snapshots and diffs; CLI `corpus`, `snapshot`, `diff` | — |
| **M2** | Light scan | Built-in checks, findings, first reports; CLI `scan`, `findings`, `dismiss`, `report` | — |
| **M3** | Desktop app | Add and watch a folder, findings, diffs, report viewer, a page on what Linie can access | — |
| **M4** | AI file review | Per-file review in priority order, resumable over days; first benchmark | G-4, G-5 help |
| **M5** | External scanners | Compare a branch with main; Opengrep, Gitleaks and zizmor in a sandbox | **G-1** |
| **M6** | Whole-project analysis | Architecture, data flow, authentication review, threat model, investigations; reports of several kinds, and [work lists](decisions/0022-reports-by-kind-and-work-lists.md) that come back with answers; MCP server | G-3, G-5 help |
| **M7** | npm bill of health | A verdict on every package in a lockfile, and on what changed between versions | — |
| **M8** | [Release files](releases.md) | zip, tgz, deb and asar, also nested; later exe, msi and others | **G-1** |
| **M9** | [Websites](websites.md) | Read and analyze a site; detect changes; look for exposed files on sites you prove you own | — |
| **M10** | Git and GitHub | A Git view: a branch compared with its base, work not committed yet, the commit behind a finding; pull requests through `gh`; `git` for repositories the reader cannot open | — |
| **M11** | [Wording](scan-pipeline.md#wording) | Private details, security notes, language and leftovers of AI agents in the user's own files, in a tab of their own; "It's OK"; a check before a push; a model on this computer that looks at pictures ([0020](decisions/0020-pictures-for-a-model.md)) | G-3 helps |

A workflow makes and signs the [installers](decisions/0023-installers.md) of the desktop app. None is published yet.

Later candidates: a project's GitHub releases as a part of the project, as its dependencies and comparisons are now; one
tag against another; models of a server in the network without Gezel, signed scan results to ship with a release, an audit of a developer's own
machine (editor extensions, MCP servers, agent skills), a pre-publish check, and a VS Code extension.

## When a milestone is done

Each of these is an automated test.

- **M1:** The same files give the same tree hash on Windows, macOS and Linux. A scan that is killed resumes
  cleanly. The [speed targets](content-store.md#speed-targets) have been measured.
- **M2:** After one file changes, a rescan analyzes one file. Opening a report makes no network request.
- **M3:** Adding a folder, scanning it and reading the report makes no network request.
- **M4:** An interrupted scan repeats no finished work. The benchmark reports precision and recall for each model.
  A finding whose evidence cannot be verified stays out of the main report.
- **M5:** Each scanner runs with the network denied, or is disabled with a visible reason. An ignore file planted in
  a scanned folder is reported and has no effect.
- **M6:** The benchmark compares the [ladder](ai-pipeline.md#the-ladder) with a direct review. A separate tool can
  fetch and work through findings over MCP. What a filled-in work list says about a finding changes nothing about it until the
  user decides.
- **M8:** An archive made to fill the disk or to write outside its folder does neither. A file Linie cannot open is listed.
- **M9:** Checking a site sends nothing but GET requests. It asks for hidden files only with proof and only on that site, and
  other servers get requests only for the code its pages load.
- **M7:** A project lists what it depends on without a network request. A lockfile produces a bill of health that states its coverage. A known malicious version is flagged
  without AI.
- **M10:** Without the user's consent, neither `gh` nor `git` starts. A program found at another path than the one agreed to
  does not run. Every call to `gh` is a GET, starts outside the project, and has a line in `egress.log`. A file named
  `{branch}.txt` in a pull request is fetched as itself. A `.git` file that names another repository is refused. A
  repository whose settings would start a program is refused, and with that check switched off in a test, the program still
  does not run. A SHA-256 and a reftable repository are read through `git`. Comparing a branch, staged work or work not
  committed leaves `.git` as it was. A marker in a pull request's title, branch name, author or commit messages never appears
  in a question to a model.
- **M11:** A project with swear words and private details has the same findings, report and SARIF file as one without. "It's OK"
  survives a renamed file and holds in a comparison. A password in a sentence becomes one finding, and its value is nowhere in
  the store. No address, account number or listed name is in a question about wording to a model elsewhere. No picture goes to
  one, and none of a pull request goes to any. No byte of a picture's file is in what a model gets.

## The benchmark (Liniebench)

[Liniebench](liniebench.md) holds security review tasks with known answers, and compares models and ways to use them. Try
every change to a prompt on it, and on a real project. Small, tidy samples make a model look better than it is: the
first version of file review scored 80% on them, and nearly all of its findings in a real project were guesses.

What it showed about whole-project analysis is in the [AI pipeline](ai-pipeline.md#does-the-ladder-help).

- **Next:** the plan in [systemic analysis](systemic-analysis.md): larger projects with flaws that span files, a
  funnel that says where flaws are lost, an index of each project, and summaries, architecture, data flow diagrams and
  threat models as artifacts in their own right. Then scores for the models that Linie offers, and findings per hour, to
  tune [scan priorities](scan-pipeline.md#priority).

## Known risks

- **Local models may not be precise enough.** That is why the benchmark arrives before the whole-project analysis.
- **Gezel's `runTurn` API is a preview.** The engine reaches it through one interface, so a change stays in one file.
- **Linux and Windows have no sandbox for scanners yet.** Linux waits for a release of Gezel's helper, and Windows for its
  part of [G-1](gezel-workstream.md). External scanners stay off there until then.
- **Only one program at a time can use Linie's models.** Gezel allows one host for each data folder, so the CLI and the
  desktop app cannot both review. The second one says so.
