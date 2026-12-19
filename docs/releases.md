# Checking a release file

`linie release <file>` looks inside a file you are about to ship or install. With `--previous <file>`, it also says what
changed since an earlier release. The desktop app has "Choose file" for the first of these.

## What it opens

| Format | Notes |
| --- | --- |
| zip | Also jar, apk, vsix, nupkg, whl and other names for the same format |
| tar, tgz, gz, zst | |
| deb | The control files and the data |
| asar | The code of an Electron app |

Archives inside archives are opened too. Linie reads them with its own code or a parser it pins, in memory. It writes nothing
it finds to a folder and runs nothing. Limits on size, number of files and depth stop an archive built to fill your disk.

Formats it cannot open, such as exe, msi, dmg, 7z and xz, are listed as not opened, which is not an all-clear. Opening them
needs other programs, and those wait for a [sandbox](gezel-workstream.md).

## What it checks

- **Everything inside**, with the same [built-in checks](scan-pipeline.md#built-in-checks) as a folder.
- **Files that should not ship**, such as keys, `.env` files, git history and source maps.
- **How the archive was made:** paths that point outside, two files with one name, names that disagree, links and encrypted
  files. Tools disagree about these, so a reviewer may see something other than what gets installed.

- **Windows programs:** whether they have a signature and standard memory protection.

Linie does not check whether a signature is valid or who made it, nor whether a release matches its source code.
