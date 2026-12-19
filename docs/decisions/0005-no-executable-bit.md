# 0005 — Tree hashes leave out the executable bit

Status: Accepted (2026-12)

## Context

The same files must give the same tree hash on every system, so that a scan on Windows can be compared with one on
Linux, and results can be shared. Git records whether a file is executable. Windows has no such bit, so a folder
scanned there could never match the same folder scanned on Linux.

## Decision

A tree entry has a name, a kind (file, link or folder) and a hash. It does not record the executable bit. Empty folders
are left out too, because git and most archives do not carry them.

## Alternatives considered

- **Record the bit and guess it on Windows**, for example from a `#!` line. A guess would sometimes be wrong, and the
  hashes would then differ for no real reason.
- **Two hashes**, one with the bit and one without. Every comparison would have to choose between them.

## Consequences

- A file that becomes executable without changing its content is not reported as a change.
- File modes inside archives, such as setuid, are the job of the archive analyzers (M8), which read them from the
  archive itself.
