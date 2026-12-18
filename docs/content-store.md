# Content store

The store answers two questions quickly: *what changed?* and *have we already analyzed this?* It is a separate package,
`@bendyline/linie-store`, and knows nothing about AI or Gezel. Built in M1.

## Files, trees and snapshots

- **File:** identified by the SHA-256 of its raw bytes. Nothing is normalized, because whitespace and invisible
  characters can be the attack.
- **Tree:** identified by the SHA-256 of its sorted entries. Each entry has a name, a kind (file, executable, symlink
  or folder) and a hash. A fixed prefix keeps a tree hash from ever matching a file hash. Symlinks are recorded and
  never followed out of the root.
- **Snapshot:** a root tree, where it came from, and the snapshot before it.

Comparing two snapshots visits only the folders whose hashes differ. It reports files added, removed, modified and
renamed (same content, new path).

The executable bit does not exist on Windows. M1 must decide how to record it so that the same files give the same hash
everywhere.

## Fast rescans

A cache of size, modified time and file id lets a rescan skip files that did not change. A file modified in the same
instant as the last scan is hashed again, as git does, because its timestamp cannot be trusted. File system
notifications only suggest when to look; the walk decides what changed.

## Results

Each result is stored under four things:

1. the hash of what was analyzed
2. the analyzer
3. the analyzer's version
4. a hash of its settings, such as rule set, model, prompt and schema versions

The same file in ten projects is analyzed once. Updating one rule set invalidates only that analyzer's results.
An analysis of a whole project also records every result it read, and runs again only when one of them changes.

## Scan queue

The queue is a table of work items with a tier, a priority, an estimated cost and a state. A worker takes a lease on an
item. If the worker dies, the lease expires and another worker takes over. A result is saved before its item is marked
done, so repeating an item is harmless. This is what lets a scan stop and resume over days.

## What is kept

| Source | Kept |
| --- | --- |
| Watched folder | Hashes, paths and short evidence quotes. Content is read from the folder and checked against its hash. Keeping full content is a setting. |
| Packages, archives, websites | Full content, in compressed pack files (from M7) |

Pack files exist because loose copies of malicious files would be quarantined by antivirus software mid-scan, and could
be run by accident.

## Ignoring files

Ignore rules are Linie's own settings and live outside the scanned folder. A project's `.gitignore` lowers a file's
priority and nothing more. Every skipped file is recorded with its reason.

## Speed targets

To be measured in M1, not promises: 100,000 files hashed for the first time in about a minute on an SSD, an unchanged
folder rescanned in a few seconds, and a diff whose cost depends on the size of the change.
