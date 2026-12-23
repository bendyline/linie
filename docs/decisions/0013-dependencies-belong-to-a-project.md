# 0013 — What a project depends on belongs to the project

Status: Accepted (2026-12)

## Context

A folder and the npm packages of its lockfile were two separate things to add. So the page of a project said nothing about the
code that it installs, which is often a hundred times as much as its own. Linie leaves `node_modules` out of a folder.

## Decision

- **One corpus for each project holds everything its lockfiles install.** It has its own snapshots, findings and decisions, and
  goes when the project goes. The app shows it as a part of the project.
- **Linie reads packages from the npm registry, by the hash in the lockfile**, and not from `node_modules`.
- **Naming the packages needs no network, and checking them waits until someone asks.** Until then the project says how many
  there are and that Linie did not check them.
- **Once asked, Linie keeps up:** every day, and when a lockfile changes.
- **What Linie learned about a package outlives the projects that used it**: its file hashes, and the results of checks and
  models. Its content goes with the last project, because it is large and can be downloaded again.
- **A scan is one of four kinds.** `light` uses no model. With a model, `core` reads the most important files, `project`
  reads all that matter, and `full` goes on with the packages. The quick checks of everything come before the first question to
  a model.

## Alternatives considered

- **Scanning `node_modules`.** It works offline and shows what is really there. But it may be missing or out of date, install
  scripts may have changed it, and it differs between systems. The lockfile's hash names the same content everywhere, so one
  result serves every project. Comparing `node_modules` with what Linie downloaded would show tampering, and could come later
  next to this.
- **Putting the packages into the snapshot of the folder.** Every saved file would make a new snapshot of thousands of
  packages, and a lockfile that changed would leave old packages in the newest snapshot.
- **One corpus for each lockfile.** Repositories with several lockfiles install mostly the same packages, which would be
  counted and shown more than once.
- **Checking packages as soon as a folder is added.** Their names would go to npm and OSV without anyone having asked.
- **Counting the files of packages on the wall.** Their number is not known before the download, and they would leave no room
  for the project's own.

## Consequences

- Two lockfiles can expect different content of the same version. Linie checks what the first one expects and names the other.
- Removing a project leaves the names and file hashes of its public packages in the store. Nothing there says which project
  used them.
- Changes of a branch and the release files of a project could become parts of it in the same way.
- Other languages need only a reader for their lockfiles and their registry. Until then, Linie lists their lockfiles as not
  used.
