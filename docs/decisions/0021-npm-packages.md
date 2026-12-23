# 0021 — Each npm package has its own version, and the job that publishes installs nothing

Status: Accepted (2026-12). The maintainer chose versions for each package on 2026-12-23.

## Context

Linie's command line and libraries go to npm. Whoever can publish them can reach everyone who installs them, and Linie warns
others about exactly that. Gezel, Squisq and Molen already publish with `multi-semantic-release`, started by hand, and with
npm's trusted publishing instead of a token.

## Decision

**Each package has its own version, tag and changelog**, worked out by `multi-semantic-release` from Conventional Commits, as in
the sibling projects. Versions stay below 1.0 for now: a breaking change raises the middle number.

**Versioning and publishing are separate jobs.** `multi-semantic-release` and its more than 300 packages run in a job that can
write to the repository but not publish. The job that can publish gets finished files, installs nothing, and runs only Node.js, npm
and a script of ours. It publishes whatever npm lacks, so another run finishes one that failed halfway.

**No token exists.** npm accepts only the workflow `publish-npm.yml` in its environment `npm`, and records where each package was built.
The first version of a package has to be published by hand, so it lacks that record.

**The packages are tried before anything is tagged.** CI installs them outside the repository, uses them, and has Linie check them.

**The app is not part of this.** It will have a workflow and versions of its own.

## Alternatives considered

- **One version for all five packages**, from a small script without dependencies. It fits packages that pin each other exactly,
  and most changes release all five anyway. The maintainer prefers one way of working in all projects.
- **Let semantic-release publish.** Its npm plugin would leave `workspace:*` in the packages, which nobody can install. It would also
  have to run in the job that can publish.

## Consequences

- The development dependencies grow from 599 packages to 963. None of them ship.
- `linie --version` names the version of the command line only. The engine beside it can have another one.
- A mistake in a commit's type gives a wrong version, or none.
- The workflow writes one commit to `main` for each release. A rule that protects `main` has to let it.
