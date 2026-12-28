# 0023 — An installed Linie brings every engine, and downloads only models

Status: Accepted (2026-12).

## Context

The desktop app is ready to be installed by people who do not build it. Models run in Gezel's engines, which are programs. There
is one for each kind of graphics card, and those for NVIDIA and AMD are hundreds of megabytes. Gezel can download them when they
are needed, as it does for `pnpm app` and the command line. But a security tool that fetches programs after it is installed asks
for more trust than one that comes complete and signed.

DocBlocks already releases an app with Gezel's engines, through `electron-builder`, Azure Trusted Signing and Apple's notarization.

## Decision

**All engines are in the installer.** The only thing left to download is a model.

**An installed Linie cannot fetch a program.** It uses the profile of Gezel that is meant for app stores, which downloads models and
nothing that runs. At each start it compares every file of the engines with the hash that this version of Gezel expects.

| System | File | Trust |
| --- | --- | --- |
| Mac with Apple silicon | `.dmg` | Signed with a Developer ID, notarized by Apple |
| Windows on x64 and ARM | `.exe`, made with NSIS | Signed through Azure Trusted Signing |
| Linux on x64 and ARM | `.deb` and `.rpm` | Hashes |

**Each file has a hash and a signed record of its build**, which `gh attestation verify` checks.

**Windows gets an installer for one user**, which asks for no administrator rights. It brings the few files of Microsoft's C++
runtime that the engines need, because installing the runtime itself would ask for them.

**A person publishes.** The workflow installs and uses each installer on its own kind of computer, and leaves a draft. The job that can
write to the repository installs no packages and runs no code of ours.

**Linie does not look for updates.** That would be a request nobody asked for, and an update is a program that it would fetch.

## Alternatives considered

- **AppImage for Linux**, as DocBlocks has. On Ubuntu 24.04 it starts without the sandbox of Chromium, because nothing may install
  the rule that allows it. A tool that opens hostile files should not run that way. The packages install the rule.
- **Only the small engines, and the large ones on request.** The largest installers would shrink from 1.5 GB to about 250 MB. But then
  Linie fetches programs again, and somebody with an NVIDIA card needs one more step.
- **Stores.** They would want a sandbox around the app, in which it could not read the folders that people ask it to watch.
- **Taking away Electron's ability to run as Node.** Documents and pictures are read in such processes, with almost no rights
  ([0018](0018-text-of-documents.md)). It stays on, and every other such switch is off.

## Consequences

- Installers are large, and GitHub takes no file of 2 GB or more. If the engines outgrow that, this decision has to change. In
  December 2026 they were 210 MB for a Mac, 370 MB (ARM) and 950 MB (x64) for Windows, and as `.deb` 820 MB (ARM) and 1.5 GB (x64).
- The installed app offers no MLX models, because they need Python and packages that Gezel downloads. The same models exist for
  llama.cpp, which is included. `pnpm app` still offers both.
- A new version of an engine needs a new version of Linie.
- Whoever installed an old version is not told about a new one.
- `electron-builder` adds 194 development packages. None of them ship. It asks for old versions of some, with known
  vulnerabilities, so `pnpm-workspace.yaml` raises those.
