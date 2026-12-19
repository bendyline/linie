# Scan pipeline

AI review is slow. In one published test a local model needed up to 90 minutes for a project of about 150 files
([SRLabs, 2026](https://srlabs.de/blog/beyond-fable)). So Linie does cheap work first, uses it to decide where expensive
work pays off, and makes every step resumable.

## Tiers

| Tier | Work | Typical time | Runs in |
| --- | --- | --- | --- |
| 0 Inventory | Walk, hash, compare, classify | Seconds | Worker threads |
| 1 Hotspots | Built-in checks, dependency list, ranking | Seconds to minutes | Worker threads |
| 2 Static analysis (not built yet) | External scanners with pinned rules | Minutes | Sandboxed processes |
| 3 File review | AI report on each file, most important first | Hours to days | Gezel host |
| 4 Whole project | Overview, threats and investigations, when you ask for them | Minutes | Gezel host |

## Profiles

| Profile | Built-in checks | A model reads |
| --- | --- | --- |
| `light` | Every file | Nothing. This is what runs when a file changes. |
| `core` | Every file | The 40 most important files |
| `project` | Every file | Every file worth reading, for as long as it takes |
| `full` | Every file, also of the packages that the project [depends on](npm.md#as-a-part-of-a-project) | The same for the project, then for the packages |

In the app, **Scan** offers the same four, and starts with the one that was chosen last for the project. `light` is called
**Checks only** there. On the command line, `--dependencies` adds the packages to any of the others. A scan with packages first runs the built-in checks on everything,
because they say the most for the time they take. Only then does a model read the project, and after it the packages. Without a
network, the project is still reviewed.

`linie assess` does tier 4. It is separate, because it works best after one of the last two.

## Built-in checks

Written in TypeScript, with nothing to install. They see one file at a time and run on worker threads. A file that
keeps a check busy for 30 seconds is stopped and reported as not checked, so a crafted file cannot stall a scan.

They look for:

- risky code patterns and high-entropy strings
- secrets
- hidden or misleading Unicode
- text that tries to instruct an AI reviewer
- files that would switch scanners off, such as `.semgrepignore`
- files that run code by themselves: install scripts, git settings and hooks, editor tasks, AI tool hooks, `.pth` files
- npm manifests and lockfiles that point somewhere unexpected
- GitHub workflows that give strangers access

The rules live in `packages/engine/src/analyzers`. When one changes, `version.test.ts` asks for a new version number, so
old results are never mistaken for new ones. Try a change on several real projects before keeping it: a rule that is
usually wrong teaches people to ignore the rest.

## Priority

A model reads the files that matter most first. A file's score goes up if:

- it changed since the last snapshot
- the built-in checks found something in it
- it uses sensitive abilities, such as network, processes, credentials or sign-in
- its name suggests that outside data enters there, such as `routes` or `upload`

It goes down for tests, third-party code and built files, and for length, because long files take more time. In a package, built
files count in full: they are what runs. The weights in
`packages/engine/src/ai/priority.ts` are a first guess. Distance from an entry point, followed through imports, would be a
good next signal.

## Running in the background

- The desktop app checks a folder when its files change, and npm packages and websites once a day, unless you turn
  that off.
- It can also have a model review files on its own: never (the default), at night, or whenever there are files left. It never
  does so on battery. The packages that projects depend on come last, when no project has files left, and only if someone had
  Linie check them.
- A scan can be stopped at any time and continues where it was.
- Hashing and built-in checks use a pool of worker threads. A model reads up to three files at once.
- Scans should give way to the user's own AI work. Gezel has no way to ask for that yet; see
  [G-4](gezel-workstream.md).

## Findings

A finding has a stable fingerprint, the file's hash, a location, severity, confidence, a CWE category, quoted evidence,
and a record of exactly what produced it. It also says what part the file plays: source, test, third-party or generated.
Reports show the project's own source first and count the rest, because odd code is common in tests and built files, and
malware can hide there too.

The fingerprint comes from the path, the rule and the quoted code, not the line number. It survives edits elsewhere in the
file.

Findings belong to file content, so comparing two snapshots shows which are new, which remain and which are gone. A
user's decision about a finding, with a note, is stored separately and survives rescans.
