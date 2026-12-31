# Scan pipeline

AI review is slow. In one published test a local model needed up to 90 minutes for a project of about 150 files
([SRLabs, 2026](https://srlabs.de/blog/beyond-fable)). So Linie does cheap work first, uses it to decide where expensive
work pays off, and makes every step resumable.

## Tiers

| Tier | Work | Typical time | Runs in |
| --- | --- | --- | --- |
| 0 Inventory | Walk, hash, compare, classify | Seconds | Worker threads |
| 1 Hotspots | Built-in checks, dependency list, ranking | Seconds to minutes | Worker threads |
| 2 [Other scanners](#other-scanners) | Scanners of others that you added, in a pinned version | Seconds to minutes | Sandboxed processes |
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
- regular expressions in JavaScript and TypeScript that [can take far too long](#slow-regular-expressions)
- secrets
- hidden or misleading Unicode
- text that tries to instruct an AI reviewer
- files that would switch scanners off, such as `.semgrepignore`
- files that run code by themselves: install scripts, git settings and hooks, editor tasks, AI tool hooks, `.pth` files
- npm manifests and lockfiles that point somewhere unexpected
- GitHub workflows that give strangers access

Of a `.git` folder, a scan reads only the settings and the hooks, because git runs programs from there. That includes those of
worktrees and submodules, in `.git/worktrees` and `.git/modules`. The rest, with git's sample hooks, counts as left out.
[No model](security-model.md#git-and-github) reads any of it.

Git also reads settings and hooks from other places, which no single file shows. So after the checks of single files, one
check looks at the snapshot as a whole (`git-places.ts`). It follows:

- files that settings include, with `include` or `includeIf`,
- a `.git` file or link that names another folder, and a `commondir` file that names a shared one,
- repositories in ordinary folders, such as a bare one. Unlike `.git`, these can come with a clone.

A program that git would start from there is a finding. So is a place that the scan left out or that is outside the folder,
because nobody checked it. Ordinary worktrees and submodules are quiet, and so are repositories with harmless settings, which
many projects have as test data. A comparison holds only the files that changed, so there this check sees a repository only
when its `HEAD` changed too.

Settings are read by git's own rules (`git-config.ts`), because an odd spelling would otherwise hide one. The same reader
decides whether [`git` may run](security-model.md#git-and-github) in a repository.

The rules live in `packages/engine/src/analyzers`. When one changes, `version.test.ts` asks for a new version number, so
old results are never mistaken for new ones. Try a change on several real projects before keeping it: a rule that is
usually wrong teaches people to ignore the rest. [Which flaws Linie looks for](finding-flaws.md) says what is covered, what is
missing and how to add a check.

### Slow regular expressions

Some patterns can read the same text in several ways, and JavaScript tries them all before it gives up. There are two rules:

| Rule | Example | What it takes |
| --- | --- | --- |
| `weakness/slow-regex` | `(a+)+$` | Each further character multiplies the time. Some 40 are enough for hours |
| `weakness/slow-regex-long-text` | `^\s*(.+?)\s*:` | Three or more parts in a row can read the same character, so the time grows at least with the cube of the length. It takes thousands of characters. A search that can start anywhere counts as one part |

`slow-regex.ts` finds them in two steps:

1. It turns the pattern into a graph and looks for such loops.
2. It writes a text for them, and counts the steps that a small matcher of our own takes on it as the text grows. Only if they
   grow as fast as the rule says is it a finding, which then shows the text.

It never runs a pattern from a scanned file. All limits are counts of steps and not times, so a file gets the same answer on
every computer.

It reads patterns between slashes and in calls of `RegExp`. There it puts texts together from their parts, such as a constant of the same
file in a template. For a part that only running the program tells, it takes a letter, and then the finding has low confidence.

Tried on 60,338 files of installed packages, it reports 50 patterns of the first kind, in 116 files, and 84 of the second, in 233 files. On
the texts that it wrote, V8 confirms all but one of the 134. The time of that one grows with the cube only up to 700 characters. A file
takes less than half a millisecond on average.

It passes over patterns:

- whose time grows with the square of the length, such as `\s+$` in a search. They are too common to list each one.
- that are not in the file, or come from a call.
- with the `v` flag, or longer than 5,000 characters.
- that are left in a file once 50 million steps are spent.
- in other languages.

### Guards that are easy to get around

A guard is a check or a cleaning step that should stop something from outside. `guards.ts` looks for those that let it through, in
JavaScript and TypeScript:

| Rule | Example | What gets past it |
| --- | --- | --- |
| `weakness/path-start` | `!file.startsWith(root)` | `/data/app-secret`, when the folder is `/data/app` |
| `weakness/incomplete-escaping` | `.replace(/"/g, '\\"')` | `\"`, because the two backslashes cancel each other out. Also escaping that stops after the first match, or undoes `&amp;` before the rest |
| `weakness/removed-once` | `.replace(/\.\.\//g, '')` | `....//a`, which becomes `../a` |
| `weakness/address-part` | `origin.endsWith('example.com')` | `other-example.com` |
| `weakness/script-address` | `/^javascript:/i.test(href)` | `java` and `script:` with a tab between them, which browsers skip |
| `weakness/wide-range` | `[A-z]` | <code>[ \ ] ^ _ `</code>, which stand between the capitals and the small letters |

Where the code says enough, the check tries it. It works out what a chain of `replace` calls makes of a tricky text, or whether a pattern
finds it, and the finding shows that text. `replacements.ts` and the matcher for slow patterns do this. Nothing from the file runs. On
41,904 texts for 1,987 chains, the result was the same as in V8.

That proves what comes out, and not that it does harm. Whether the text can come from someone else is for a model or a person to say, so
most of these findings have low confidence.

On 135,879 files of installed packages, it reports 78 different lines in 199 files. 49 of them are about escaping. A file takes a few
microseconds on average.

It passes over:

- a chain with a part that is not fixed in the same file, such as a function as the second argument.
- a path check next to anything that looks like care for the separator, such as `root + sep` or `file[root.length]`.
- a path check that lets something in instead of refusing it, unless the folder comes from a function such as `path.resolve`.
- what is left in a file once 10 million steps are spent.
- other languages.

## Documents

The text in Word files, workbooks, slide decks and PDF files is packed, so Linie reads it out first
([0018](decisions/0018-text-of-documents.md)).

- **All of the text counts**, also hidden sheets, comments, notes, deleted text that is still in the file, link addresses,
  properties, and what a PDF has outside its pages, in scripts or in attached files. Each part gets a heading, and a finding
  names it: `costs.xlsx:12 (Sheet "Old" (hidden))`.
- **The checks for any text run on it**: secrets, hidden Unicode and text that instructs an AI. Other scanners get it too.
- **Each document is read in a process of its own**, two at a time, with a limit on time and memory. One that stalls or fills the
  parser ends its process and nothing else.
- **What was not read is listed**: pictures, pages with pictures, macros, damaged parts, and parts over 16 MB or after the first
  4 MB of text. A password, damage or a format from before 2007 is given as the reason why a file was not read.
- **The text is never stored.** The Files tab and a model's tools read it again when they need it.

The code is in `document.ts`, `read-document.ts` and `document-worker.ts` in `packages/engine/src/analyzers`, and
`extractDocumentText` in squisq does the reading.

## Other scanners

`linie scanners add gitleaks`, or **Settings…** in the app, adds [Gitleaks](https://github.com/gitleaks/gitleaks), which knows
more than 200 kinds of secrets. From then on, every scan uses it, `light` ones too. So far this works only on macOS
([0016](decisions/0016-scanners-of-others.md)).

- It gets every file that the built-in checks could read, except in npm packages. A secret there is for its author to revoke.
- It gets copies under neutral names, in batches of up to 500 files, in a sandbox. Nothing in the scanned folder can
  change what it does.
- Results are kept for each content, as for the built-in checks, so it sees only what is new.
- `linie scan` and the report say how many files it checked, which ones it could not read, and why it did not run.

An adapter in `packages/engine/src/scanners` says how to ask a scanner and how to read its answer. Raise its `revision` when you
change one. A new scanner needs a way to prove that it read a file: read its source for what makes it skip one.

## Wording

Text that others should not read is no security problem, so it has a check, results and a tab of its own
([0019](decisions/0019-wording-apart-from-findings.md)). `linie wording <name>` shows the same on the command line. The check
looks for:

| Group | Examples |
| --- | --- |
| Private details | An export of customers used as a test file, card and account numbers, email addresses, your user name and home folder, internal host names, and names that you list in the settings |
| Security notes | "known insecure", "disable auth for now" |
| Language | Swear words and slurs, what an AI agent left behind, text that was to be replaced |
| Pictures | Where a photo was taken and who made it, as its file says. What a picture shows, only with a model. |

- **Only your own text.** Packages, third-party folders, generated files and git's own are left out and counted. Example
  addresses, and contact details in files meant for them, such as `LICENSE`, are counted and not listed.
- **It knows how a file is built.** A word counts in comments, texts and names, also inside `camelCase`, and not as a part of
  another word.
- **Each remark says who gets to see it**: users, readers of the documents, or developers.
- **"It's OK"** holds for a text wherever it is, or for a word in the project or in every project.
- **Comparisons** list what the change adds, and check commit messages too. `linie compare --fail-on-wording` stops a push or a
  build.
- **Words are English**, from the package `cuss`. In translations, Linie looks for private details only.

The code is in `packages/engine/src/wording`, with a version number of its own, so a new word never makes security checks run
again. Words that are ordinary in code go into `ORDINARY` in `words.ts`. Try a change on several real projects here too.

If you turn it on, a model [reads the wording as well](ai-pipeline.md#reading-the-wording), after the security review of a
`project` or `full` scan. Another setting has it [look at pictures](ai-pipeline.md#looking-at-pictures) after that.

## Priority

A model reads the files that matter most first. A file's score goes up if:

- it changed since the last snapshot
- the built-in checks found something in it
- it has a note that something is not secure
- it uses sensitive abilities, such as network, processes, credentials or sign-in
- its name suggests that outside data enters there, such as `routes` or `upload`

It goes down for tests, third-party code and built files, and for length, because long files take more time. In a package, built
files count in full: they are what runs. The weights in
`packages/engine/src/ai/priority.ts` are a first guess. Distance from an entry point, followed through imports, would be a
good next signal.

An answer counts only for the model that gave it and for what Linie asked. After you choose another model, or an update of
Linie asks in another way, a scan reads the files again. Until then they count as not read, so the wall and the progress of
the scan show the same number. What was found in them before stays in the list, and the report says how many files wait.

## Running in the background

- The desktop app checks a folder when its files change, and npm packages and websites once a day, unless you turn
  that off.
- It can also have a model review files on its own: never (the default), at night, or whenever there are files left. It never
  does so on battery. The packages that projects depend on come last, when no project has files left, and only if someone had
  Linie check them.
- Comparisons in a project's repository are parts of the project, as its dependencies are: a branch compared with its
  base, work not committed yet, and pull requests. After a check of the project, Linie takes each comparison again and
  checks it only if the files changed. A pull request that is open is asked about again every 15 minutes, with one
  request when nothing changed.
- A comparison holds the files that changed, as they were and as they are. Its findings are those that the change adds or
  removes.
- A scan can be stopped at any time and continues where it was.
- Hashing and built-in checks use a pool of worker threads. A model reads up to three files at once.
- Scans should give way to the user's own AI work. Gezel has no way to ask for that yet; see
  [G-4](gezel-workstream.md).

## Findings

A finding has a stable fingerprint, the file's hash, a location, severity, confidence, a CWE category, quoted evidence,
and a record of exactly what produced it. It also says what part the file plays: source, test, third-party or generated.
Reports show the project's own source first and count the rest, because odd code is common in tests and built files, and
malware can hide there too.

The fingerprint comes from the path, the rule, the quoted code and the three lines on each side that are not empty, not the
line number ([0024](decisions/0024-findings-known-by-the-code-around-them.md)). It survives edits elsewhere in the file. When the
code around a finding changes, it is another finding, and a decision about the one before does not hide it. Some rules quote a
line that does not show what matters, such as the first one of a scanner's settings or of a git hook. Their fingerprint covers the
whole file.

Findings belong to file content, so comparing two snapshots shows which are new, which remain and which are gone. A
user's decision about a finding, with a note, is stored separately and survives rescans.

That the same line was in the file before does not make a finding an old one. It counts as there before when its fingerprint is
the same, when the change left its line in place, or when the line moved together with the code around it. Otherwise it is new,
so a second copy of an unsafe call counts. For the rules about a whole file, any change of the file makes a new finding. This needs
both versions of the file. Linie has them for comparisons in git and for pull requests. For a folder it has only the present one,
so it counts. When there are more findings that read the same than before, it lists as new each of them that is not exactly as it
was.

A line that stays in place while the code next to it changes is not new, though the change may have made it unsafe. A dismissal of
it no longer holds, so it is among the open findings again.

A finding is gone only when what found it has looked again. When the file changed and no model has read it since, a model's
finding is neither there nor gone. It is listed as one to look at again.

What somebody answered about a finding in a [work list](architecture.md#reports) is also stored separately, once the user keeps
it. It never counts as a decision. Work on a finding changes its fingerprint, so Linie compares what it found in the file before
and after. When the problem is gone but another of the same kind is there that was not before, it says so, because the fix may only
have changed how the problem looks.
