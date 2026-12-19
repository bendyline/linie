# The npm bill of health

`linie npm <project>` checks every package a lockfile installs. `linie npm <name>@<version>` checks one. The desktop app
does the same from a lockfile you choose, and repeats it once a day, because advisories appear while your files stay the
same. You can turn that off in its settings.

## As a part of a project

Once Linie tracks a folder, it finds the lockfiles in it and says how many packages they install. That needs no network. With
**Check dependencies** in the app, `linie scan <folder> --dependencies`, or a [full scan](scan-pipeline.md#profiles), it also
checks them. From then on the app keeps up with them, every day and when a lockfile changes.

- **All lockfiles of a folder count together**, and each package once. Lockfiles in tests and examples do not count, because
  nothing installs them.
- **Two lockfiles can expect different content of one version.** Then Linie checks what the first one expects, and names the
  other.
- **Linie names the lists that it cannot use**, such as a `uv.lock`, or a `package.json` without a lockfile.
- **The packages come from npm and not from `node_modules`**
  ([0013](decisions/0013-dependencies-belong-to-a-project.md)).

## How it works

1. Read the lockfile from npm (version 7 or newer), pnpm or Yarn 1. The exact versions and hashes matter, so there is no
   check without one.
2. Ask [OSV](https://osv.dev), a public database, which of those versions are known to be vulnerable or malicious. This
   happens in every check.
3. Ask the npm registry about each package. These facts are kept for twelve hours.
4. Download each package, check it against its hash, and unpack it in memory.
5. Run the [built-in checks](scan-pipeline.md#built-in-checks) on every file.
6. For a version less than 45 days old, do the same with the version before it and compare what the two can do.

Nothing is installed or run. Each version is downloaded once and kept compressed in Linie's data folder, so the next check
of any project that uses it is quick. What the checks and models found in it stays known even when no project uses it any
more, so Linie knows more packages over time. All packages together form one snapshot, with a folder for each package. That is why
comparing snapshots, reviewing with AI and writing reports work on them like on any other folder.

## Verdicts

| Verdict | Means |
| --- | --- |
| Danger | Known malware, or content that differs from what npm serves |
| Needs attention | Something serious: a severe vulnerability, code that looks like it steals keys, a removed version |
| Could not be checked | Not from the npm registry, or the download failed. This is not an all-clear. |
| Worth a look | Something unusual, such as a release only days old |
| Nothing found | What it says. New malware that looks ordinary can still pass. |

## Signals about a package

| Signal | Why it matters |
| --- | --- |
| Known malicious or vulnerable | Someone already found it |
| Lockfile hash differs from npm's | A published version never changes |
| Version gone from npm | npm removes malware |
| Published less than a week ago | Most malicious releases are caught within days |
| Package less than a month old | Look-alike names are usually new |
| Proof of origin missing, although earlier versions had it | A stolen account publishing by hand |
| First release by this account | The same |
| Install script that earlier versions did not have | The most common way in |
| New abilities since the version before | Network, processes, credentials, code from text, native code |
| Odd archive: duplicate files, paths that escape, links | Made to look different to different tools |

Linie leaves out weak spots in a package's own code, its project settings and its tests. They are the authors' concern, and
would bury what matters to you.

## What is sent

The names and versions of packages from the npm registry go to `registry.npmjs.org` and `api.osv.dev`. Packages from other
places are listed as not checked, and their names are not sent. `linie network` shows every request.

## In CI

```sh
linie npm . --fail-on high
```

It exits with 1 when a package has a finding that serious. Linie checks itself this way every day
(`.github/workflows/dependencies.yml`).

## Not there yet

- Comparing a package with its source repository
- Comparing `node_modules` with what npm serves, to find changes made after the download
- Yarn 2 and newer
- Other ecosystems, such as PyPI
