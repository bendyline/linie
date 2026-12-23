# 0016 — Scanners of others, added by the user and run on copies

Status: Proposed (2026-12). Carries out rule 4 of the [security model](../security-model.md) and changes none.

## Context

Linie's own checks know a few kinds of secrets, workflows and risky code. Others maintain scanners that know many more.
Such a scanner is a program from the internet that reads hostile files. In March 2026 attackers replaced releases of one,
Trivy, to steal credentials. So rule 4 has always said: no sandbox, no scanner. Gezel now has that sandbox, as
`@bendyline/gezel-sandbox` ([G-1](../gezel-workstream.md)).

A sandbox keeps a scanner from doing harm. It does not make its answer right. Reading the source of Gitleaks 8.30.1 showed
how a scanned folder can make it look away:

- It reads `.gitleaksignore` in the folder, whatever its options say, and `.gitleaks.toml` there unless it is given settings.
- A comment, `gitleaks:allow`, hides a secret on the same line.
- Its standard settings skip files by name, such as `jquery-x.js`, and everything below `vendor` or `node_modules`.
- It skips a file whose first bytes look like a PDF or an archive, even if the rest is text. It does not say so.

## Decision

**The user adds each scanner.** The app asks in a dialog of the system, which the page cannot draw or answer. The command
line has `linie scanners add`. Linie downloads it then, and from then on it checks every project, until the user removes it.
A scan never downloads one. After an update of Linie that comes with another version, Linie says to add it again.

**Linie knows one version of each**, with the SHA-256 of the archive and of the program in it. It refuses anything else, and
compares the program again before each scan. A new version comes with a release of Linie, after someone tried it.

**It runs only in the sandbox**, without network, and starts no other program. If the sandbox cannot be had, the scanner
does not run, and Linie says why.

**It never sees the scanned folder.** Linie writes what it recorded into a folder of its own, under names that it chose, and
deletes that folder after each run. So neither an ignore file, a path nor a file that changes meanwhile has any effect. Its
settings are Linie's. Each copy starts with a line of Linie's, so what the file starts with does not matter either.

**A file counts as checked only with proof.** Linie adds a line with a random mark to the end of each copy, and a rule that
finds only that mark. If the mark is missing in the report, the file was not read to its end, and is counted as skipped.

**A file that breaks a scanner is found and named.** When a run fails, Linie halves the batch until one file is left, marks
that one as skipped, and checks the others. A problem with a scanner never stops a scan. What it did not check is in the
summary and in the report.

**What it reports is hostile input.** The report is parsed, and its words are not used: titles and advice are Linie's.
Secrets are cut down to four characters before anything is stored.

**Its findings are fixed ones**, as those of Linie's own checks: a model cannot remove them. If both found the same secret on
the same line, Linie shows its own, unless the scanner's is more severe.

**Gitleaks comes first, on macOS.** It is one program without anything it needs, and its license is MIT.

## Alternatives considered

- **Ship the scanners with Linie.** Nothing to download, but a larger app for everyone, and Linie would hand out programs
  of others to people who never asked for them.
- **Use the one that is installed**, as for `git` and `gh` ([0015](0015-git-and-github.md)). Any version could be there, with
  other options and other gaps. Linie could not say what a clean result means.
- **Let the scanner read the project's folder.** Faster, as nothing is copied. Every trick listed above would work, and each
  new version could bring another one.
- **Run it on one file at a time.** Simpler than halving. Starting a program for each of 10,000 files takes many minutes.

## Consequences

- Copies of the files, secrets included, are in Linie's data folder while a scanner runs. A Linie that is killed leaves
  them there until the next scan with a scanner.
- Neutral names cost the rules that go by a path. Gitleaks has a few, for PHP, Terraform, YAML and NuGet, and their endings
  are kept. The rule for `.p12` and `.pfx` files does not apply, because only text is handed over.
- On macOS the sandbox hides the folders of users, other volumes and temporary files. Programs and settings of the system can be
  read, but not sent anywhere.
- A scanner that was taken over could still leave out findings, or make some up. The hashes are what guards against that.
- What Gitleaks finds is not yet hidden from [models elsewhere](0012-models-outside-this-computer.md). That covers only what
  Linie's own checks know.
- Linux waits for Gezel's helper in a release and for the app to ship it. Windows waits for its part of the sandbox.
- Opengrep and zizmor come next. Opengrep needs rules that Linie may ship, and both need a way to prove that a file was read.
