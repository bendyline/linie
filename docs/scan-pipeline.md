# Scan pipeline

AI review is slow. In one published test a local model needed up to 90 minutes for a project of about 150 files
([SRLabs, 2026](https://srlabs.de/blog/beyond-fable)). So Linie does cheap work first, uses it to decide where expensive
work pays off, and makes every step resumable.

## Tiers

| Tier | Work | Typical time | Runs in |
| --- | --- | --- | --- |
| 0 Inventory | Walk, hash, compare, classify | Seconds | Worker threads |
| 1 Hotspots | Built-in checks, dependency list, ranking | Seconds to minutes | Worker threads |
| 2 Static analysis | External scanners with pinned rules | Minutes | Sandboxed processes |
| 3 File review | AI report on each file, most important first | Hours to days | Gezel host |
| 4 Whole project | AI documents, investigations, verification | Hours | Gezel host |

## Profiles

- **Light:** tiers 0 and 1, plus an optional AI look at the top few hotspots. For a quick answer.
- **Standard:** adds tier 2 and AI review of the most important files.
- **Comprehensive:** everything, for as long as it takes.

## Built-in checks

Written in TypeScript, with nothing to install:

- risky code patterns and high-entropy strings
- secrets
- hidden or misleading Unicode
- text that tries to instruct an AI reviewer
- files that would switch scanners off, such as `.semgrepignore`
- manifests and lockfiles

## Priority

Each item gets a score from:

- whether it changed since the last snapshot
- what the deterministic checks found in it
- use of sensitive APIs: network, processes, cryptography, deserialization, authentication
- its distance from an entry point in the import graph
- what kind of file it is, and whether Linie has seen it before in any project
- whether the user pinned it

The planner picks the highest score per unit of estimated cost that fits the budget. The weights are versioned, and the
[benchmark](roadmap.md#the-benchmark-secbench) will tune them.

## Running in the background

- Comprehensive scans run overnight by default, and only on mains power if the user wants that.
- A scan can be paused, and resumes where it stopped.
- Hashing and built-in checks use a pool of worker threads. Scanners run side by side, up to the number of cores. AI work
  uses as many slots as the engine offers.
- Scans should give way to the user's own AI work. Gezel has no way to ask for that yet; see
  [G-4](gezel-workstream.md).

## Findings

A finding has a stable fingerprint, the file's hash, a location, severity, confidence, a CWE category, quoted evidence,
and a record of exactly what produced it.

Findings belong to file content, so comparing two snapshots shows which are new, which remain and which are gone. A
user's decision about a finding, with a note, is stored separately and survives rescans.
