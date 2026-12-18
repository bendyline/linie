# Roadmap

Linie tracks code over time, analyzes it with deterministic checks and local AI, and reports what needs
defending. It never changes the code it scans.

## Milestones

| # | Milestone | Delivers | Needs from [Gezel](gezel-workstream.md) |
| --- | --- | --- | --- |
| **M0** | Foundations | Design, package structure, CI, an empty desktop window | — |
| **M1** | Content store | Folder snapshots and diffs; CLI `corpus`, `snapshot`, `diff` | — |
| **M2** | Light scan | Built-in checks, findings, first reports, the scan queue; CLI `scan`, `findings`, `report` | G-2 helps |
| **M3** | Desktop app | Add and watch a folder, findings, diffs, report viewer, trust panel, installers | — |
| **M4** | AI file review | Per-file review in priority order, resumable over days; first benchmark | G-4, G-5 help |
| **M5** | External scanners | Opengrep, Gitleaks and zizmor in a sandbox; offline advisories; pull request against main | **G-1** |
| **M6** | Whole-project analysis | Architecture, data flow, authentication review, threat model, investigations; MCP server | G-3, G-5 help |
| **M7** | npm bill of health | A verdict on every package in a lockfile, and on what changed between versions | — |
| **M8** | Release files | zip, tgz, deb, exe and msi, including files nested inside them | **G-1**, G-2 |
| **M9** | Websites | Download and analyze a site; detect changes; probe known paths on sites you prove you own | G-9 |

Later candidates: opt-in cloud models, signed scan results to ship with a release, an audit of a developer's own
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
- **M7:** A lockfile produces a bill of health that states its coverage. A known malicious version is flagged
  without AI.

M1 starts with two short spikes: `node:sqlite` in an Electron utility process, and Gezel's private host started
from both the CLI and the desktop app.

## The benchmark (secbench)

`packages/bench` will hold security review tasks with known answers. Gezel's evaluation harness runs models on
them and scores precision, recall and F1.

- **First version (M4):** single files with planted flaws, safe look-alikes, and text that tries to talk the
  reviewer out of a finding.
- **Second version (M6):** flaws that span files, comparisons of AI strategies, and findings per hour, which is
  used to tune [scan priorities](scan-pipeline.md#priority).

## Known risks

- **Local models may not be precise enough.** That is why the benchmark arrives before the whole-project analysis.
- **Gezel's `runTurn` API is a preview.** The engine reaches it through one interface, so a change stays in one file.
- **Linux has no filesystem sandbox until G-1.** External scanners stay off there until it lands.
- **The CLI and the desktop app may each start a Gezel host.** The scan queue prevents duplicate work. Whether
  Gezel shares memory well between two hosts still needs testing.
