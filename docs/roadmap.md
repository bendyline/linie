# Roadmap

Linie tracks code over time, analyzes it with deterministic checks and local AI, and reports what needs
defending. It never changes the code it scans.

## Milestones

Everything is built except the parts of M5 and M8 that run other programs. Those wait for a sandbox from Gezel (G-1).

| Status | Milestones |
| --- | --- |
| Built | M0 to M4, M6, M7, M9 |
| Partly built | M5: comparing branches works, scanners do not exist yet. M8: archives open, installers do not. |

| # | Milestone | Delivers | Needs from [Gezel](gezel-workstream.md) |
| --- | --- | --- | --- |
| **M0** | Foundations | Design, package structure, CI, an empty desktop window | — |
| **M1** | Content store | Folder snapshots and diffs; CLI `corpus`, `snapshot`, `diff` | — |
| **M2** | Light scan | Built-in checks, findings, first reports; CLI `scan`, `findings`, `dismiss`, `report` | — |
| **M3** | Desktop app | Add and watch a folder, findings, diffs, report viewer, a page on what Linie can access | — |
| **M4** | AI file review | Per-file review in priority order, resumable over days; first benchmark | G-4, G-5 help |
| **M5** | External scanners | Compare a branch with main; Opengrep, Gitleaks and zizmor in a sandbox | **G-1** |
| **M6** | Whole-project analysis | Architecture, data flow, authentication review, threat model, investigations; hand-off reports; MCP server | G-3, G-5 help |
| **M7** | npm bill of health | A verdict on every package in a lockfile, and on what changed between versions | — |
| **M8** | [Release files](releases.md) | zip, tgz, deb and asar, also nested; later exe, msi and others | **G-1** |
| **M9** | [Websites](websites.md) | Read and analyze a site; detect changes; look for exposed files on sites you prove you own | — |

Installers wait for signing certificates. An unsigned installer is the wrong start for a security tool.

Later candidates: a branch compared with main and a project's GitHub releases as parts of the project, as its dependencies
are now; models of a cloud provider or a server in the network, signed scan results to ship with a release, an audit of a developer's own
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
  fetch and work through findings over MCP.
- **M8:** An archive made to fill the disk or to write outside its folder does neither. A file Linie cannot open is listed.
- **M9:** Checking a site sends nothing but GET requests. It asks for hidden files only with proof and only on that site, and
  other servers get requests only for the code its pages load.
- **M7:** A project lists what it depends on without a network request. A lockfile produces a bill of health that states its coverage. A known malicious version is flagged
  without AI.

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
- **Linux has no filesystem sandbox until G-1.** External scanners stay off there until it lands.
- **Only one program at a time can use Linie's models.** Gezel allows one host for each data folder, so the CLI and the
  desktop app cannot both review. The second one says so.
