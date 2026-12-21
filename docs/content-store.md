# Content store

The store answers two questions quickly: *what changed?* and *have we already analyzed this?* It is a separate package,
`@bendyline/linie-store`, and knows nothing about AI or Gezel. 
## Files, trees and snapshots

- **File:** identified by the SHA-256 of its raw bytes. Nothing is normalized, because whitespace and invisible
  characters can be the attack.
- **Tree:** identified by the SHA-256 of its sorted entries. Each entry has a name, a kind (file, link or folder) and a
  hash. A fixed prefix keeps a tree hash from ever matching a file hash. A symlink is recorded by its target and never
  followed. Empty folders and the executable bit are left out ([0005](decisions/0005-no-executable-bit.md)).
- **Snapshot:** a root tree, where it came from, and the snapshot before it.

Comparing two snapshots visits only the folders whose hashes differ. It reports files added, removed, modified and
renamed (same content, new path).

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

The [wording check](scan-pipeline.md#wording) looks for the user's own name and for names they listed, so its results depend on
those too. The settings in the key hold a hash of them, never the names. What the user said is OK is not a result. It is kept
by text or word, for one corpus or for all, and stays when results are discarded.

## Scans

There is no queue on disk. Every file without a usable result is work to do, so each scan works out its plan from the
results it already has. That is what lets a scan stop, or be killed, and later continue without repeating anything.

A scan claims its corpus before it starts and refreshes that claim every few seconds. No other program using the store can
scan the same corpus at the same time. A claim that goes quiet for a minute belongs to a scan that died, and the next
one takes over.

## What is kept

| Source | Kept |
| --- | --- |
| Watched folder | Hashes, paths and short evidence quotes. Content is read from the folder and checked against its hash. Keeping full content is a setting. |
| Packages, archives, websites | Full content, compressed, in a database of its own (`contents.db`) |

The text that Linie reads from a document is not kept, whatever the source. It is read again when it is needed.

Downloaded content never exists as loose files. Antivirus software would remove hostile ones in the middle of a scan, and
someone could run them by accident. Linie's own 593 packages take 570 MB, most of it programs that come prebuilt for every
system. Projects that use the same version share it, and it is deleted with the last corpus that needs it. The file hashes and
results of packages from npm stay. A published version never changes, so the next project with it starts from what is known.

## Ignoring files

Ignore rules are Linie's own settings and live outside the scanned folder. A project's `.gitignore` lowers a file's
priority and nothing more. Every skipped file is recorded with its reason.

## Speed targets

Measured on 18 December 2026 on a Windows 11 desktop with 20 cores and an SSD, scanning a checkout of Gezel:

| What | Target | Measured |
| --- | --- | --- |
| Read and hash 100,000 files | About a minute | 93,004 files (24 GB) in 23 seconds |
| Rescan with no changes | A few seconds | 1.7 seconds |
| Run the built-in checks | Minutes | 29,546 text files in 44 seconds, with two other scans running |
| Compare snapshots | Depends on the change, not the size | Opens only folders that differ (tested) |
