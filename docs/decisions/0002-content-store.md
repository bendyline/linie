# 0002 — The content store is its own package on `node:sqlite`

Status: Accepted (2026-12). A spike at the start of M1 confirms `node:sqlite` inside an Electron utility process.

## Context

AI review is slow, so Linie must never repeat work on a file it has already seen. It also has to compare
snapshots: one release with the next, or a pull request with main. Gezel's project index skips unchanged files,
but it holds only the current state of one project.

## Decision

- Build a content store, `@bendyline/linie-store`, with no knowledge of AI or Gezel.
- Identify a file by the SHA-256 of its raw bytes, and a folder by a hash of its sorted entries, as git does.
- Key every result by what was analyzed and by exactly what analyzed it.
- Store it all in one SQLite database through Node's built-in `node:sqlite`.

## Alternatives considered

- **Git as the store.** It has the right model but no place for results, queues or findings. Running it on
  untrusted repositories is also a risk, because repository settings can execute commands.
- **Extending Gezel's index.** Snapshots and sharing across projects would reshape a schema that Gezel's own
  features depend on.
- **Hashing normalized text.** Whitespace and invisible characters are where some attacks hide, so normalizing
  would erase evidence.
- **A native SQLite package.** It would need rebuilding for every Electron version.

## Consequences

- A change of line endings counts as a change to the file, and the file is analyzed again.
- The package has no Linie-specific parts above it, so Gezel could adopt it later.
- If the spike fails, a native driver replaces `node:sqlite` behind the same interface.
