# 0015 — Git and GitHub, through programs the user allows

Status: Proposed (2026-12). Amends rules 2 and 3 of the [security model](../security-model.md).

## Context

Linie compares a branch with main by reading git's files with its own code. That reader cannot open every repository: it
knows neither SHA-256 object names nor the reftable format, and both are to become git's defaults. It also knows nothing of
GitHub, so a pull request can be checked only after someone fetched it.

Two programs that most developers have would close both gaps: `git` and GitHub's `gh`. Each breaks a rule as it was written.
Settings inside a repository can make `git` start programs, so rule 3 forbade it in a scanned folder. `gh` sends requests that
Linie's download module neither makes nor records, which rule 2 forbade. `gh` also holds a sign-in.

On 2026-12-21 the maintainer chose to allow both for a person who asks for them, and to ask for no proof that a repository
on GitHub is theirs.

## Decision

**Linie's own reader stays first.** It lists branches, compares them, reads the index and names the commit behind a finding.
None of that needs consent, because nothing is run and nothing is sent.

**`gh` reads from GitHub, once the user has connected it.**

- Linie finds the program and names its full path in a dialog of the system. The page cannot draw or answer it. The consent
  holds for every project, as it does for [models elsewhere](0012-models-outside-this-computer.md), until the user ends it.
  The command line has `linie github connect`.
- `gh` starts in an empty folder of Linie's, never in a project. Every call names the server and the repository, so `gh`
  looks for no repository around it and starts no `git`.
- Linie asks only for `GET` requests of the REST API, built in one place. Each is a line in the network log.
- The sign-in stays with `gh`. Linie never reads a token.
- Which repository is asked comes from the remote in the project's git settings. Linie shows it, and asks nobody to prove
  that it is theirs: the sign-in decides what can be read, and reading is all that happens.
- A pull request is fetched file by file into Linie's store, as it was before and as it is. Nothing is checked out, and
  nothing is written into the repository on disk.

**`git` reads a repository that the reader cannot, once the user has allowed it.**

- Consent works as for `gh`, in a dialog of its own. The command line has `linie git allow`.
- Before each use, Linie reads the repository's git settings itself. If one of them starts a program, or includes another
  file of settings, `git` does not run there, and Linie names the setting.
- Only a fixed list of commands that read objects and names: `for-each-ref`, `rev-parse`, `symbolic-ref` (with one
  argument, which only reads), `merge-base`, `rev-list`, `diff-tree`, `ls-tree` and `cat-file`. No shell. It starts in an
  empty folder and is told where the repository is.
- The user's and the system's git settings are left out. Hooks, the file monitor, the pager, every transport, lazy fetching
  and optional locks are off. So it downloads nothing and writes nothing.

**Models learn nothing of this.** To a model, a branch or a pull request is a folder of files. It gets no tool for git or
GitHub. The title and description of a pull request, the names of branches and authors, and commit messages are written by
strangers. Linie shows them as plain text and puts none of them into a question.

Rule 2 now reads: *Only the app downloads anything, and it records every request. Once the user has connected GitHub, `gh`
reads from GitHub for the app. Linie asks it only to read, and records each request.*

Rule 3 now reads: *Never execute scanned content. Never run a package manager inside a scanned folder. `git` runs on a scanned
repository only once the user has allowed it, only to read what Linie's own reader cannot, and never where the repository's
settings start a program.*

## Alternatives considered

- **No programs: the reader for git, and the download module for GitHub.** It changes no rule. But private repositories need
  a token, and Linie does not want to keep keys ([0012](0012-models-outside-this-computer.md)). The reader would also have
  to learn every format that git adds.
- **Taking the token from `gh auth token`** and sending the requests with the download module. Rule 2 would stand as it was.
  The token would then be in a program that opens hostile files.
- **`git` for everything in a project the user connected.** Simpler, and one program less to write. The reader is built,
  costs no consent, and cannot be made to run anything, so it stays for what it can do.
- **Consent for each project.** Whether a folder's git settings are dangerous is something Linie can check and a person
  cannot be expected to know. The check decides for each folder, and the person decides once.
- **`git fetch` or `gh pr checkout` to get a pull request.** One request instead of many. It writes a stranger's files into
  the repository, or into the folder where editors and build tools run them.
- **Proof of ownership, as for [websites](0006-websites-get-only.md).** A website is asked without a sign-in, so the proof
  is all that keeps Linie from probing other people's sites. GitHub already checks who may read a repository.

## Consequences

- `gh` is a program of another company, with network access and a sign-in that can usually write. It is not in a sandbox.
  Linie asks it only to read; nothing but Linie's own code enforces that.
- A project decides which repository on GitHub Linie reads, through its remote. A hostile folder can so point Linie at any
  repository that the user may read. Its pull requests then show up as parts of that project. The Git view names the
  repository.
- The check of git settings knows the settings that start programs today. A new one in a later git would pass until the
  check learns it. The fixed commands and the switches are the second line.
- A large pull request costs two requests for each changed file. Above 1,000 files Linie says to compare the branch on this
  computer instead.
- A model that reviews a comparison reads the changed files only. It does not see the rest of the project.
- Work that is not committed is compared for the files that git tracks. Sorting the others would mean obeying `.gitignore`,
  a file in the scanned folder. The scan of the folder covers them.
- Other hosts, such as GitLab, have no pull requests in Linie. A branch that was fetched can still be compared.
