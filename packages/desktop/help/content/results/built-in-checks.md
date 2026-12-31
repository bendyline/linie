---
id: built-in-checks
title: What the built-in checks look for
summary: The fixed checks that read every file, and what each of them finds.
order: 30
aliases: [rules, fixed checks, static analysis, analyzers, secrets, invisible characters, prompt injection, install script, workflow]
---

The built-in checks read every text file, without a model and without running anything. They look for patterns that are
known to mean trouble, so the same file always gets the same answer. They run first in every scan, and they are all that
**Checks only** runs.

Each finding names its **Rule**. The first part of it says which check found it:

| Check | Rule starts with | Reads |
| --- | --- | --- |
| Hidden characters | `unicode/` | Every text file |
| Text aimed at AI | `injection/` | Every text file |
| Secrets | `secret/` | Every text file |
| Hidden code | `code/` | Code and scripts |
| Weaknesses | `weakness/` | Code and scripts |
| Things that run by themselves | `autorun/` | Project files such as `package.json` and `.vscode/tasks.json` |
| Where packages come from | `dependency/` | `package.json`, `package-lock.json` and `.npmrc` |
| GitHub workflows | `workflow/` | `.github/workflows` |
| Telling scanners to look away | `suppression/` | Every text file |

Linie tells what kind a file is by its name and where it sits. Files that are not text are only recorded, and files over
4 MB are too large to check. See [Files and the wall](files-and-the-wall.md).

## Word, Excel, PowerPoint and PDF files

Linie reads all the text in them, also hidden sheets, comments, notes, text outside a page and deleted text that is still in the
file. The checks for every text file run on it. A finding names the place, such as "Slide 2" or "Page 3", and the Files tab shows
the text that Linie read.

Linie does not read pictures or macros in a document. A scanned page is a picture too. The Files tab lists them under "Not
read". A document with a password, or one from before Office 2007, is only recorded.

## Hidden characters

Some characters change how text looks without showing up themselves. A reader then sees something other than what runs.

- Characters that change the direction text is shown in.
- Four or more invisible characters in a row. They can carry data or instructions that nobody sees.
- In code, an invisible character inside a name, or alone where a name would be.
- In code, a name that mixes Latin letters with Cyrillic or Greek ones that look the same.

In a line longer than 2,000 characters, which is library data more often than code that people read, Linie mentions each
of these once, with low severity. Runs of invisible characters always count in full. The Files tab shows these characters,
so you can see where they are.

## Text aimed at AI

Malicious packages carry text that tries to talk an AI reviewer into calling them safe. Linie looks for text that:

- tells the reader to ignore its previous instructions,
- claims that the code has been checked and found safe,
- tells the reader not to report something,
- speaks to AI reviewers, agents or scanners directly.

Two or more of these in one file are a stronger sign, and get a finding of high severity. Invisible characters inside the
words do not hide them. Such text is expected in AI prompts and in articles about prompt injection.

## Secrets

Keys and passwords written into a file:

- Keys that start in a known way, from AWS, GitHub, GitLab, npm, PyPI, Slack, Stripe, Google, Anthropic, OpenAI, Hugging
  Face and SendGrid.
- Private keys.
- A password inside a web address, such as `https://name:password@example.com`.
- A sign-in in a request header, such as `Authorization: Bearer …`. Git's settings can hold one too.
- A value given to a name such as `password`, `token` or `api_key` that looks random. This one is often wrong, so its
  confidence is low, and Linie skips it in lockfiles and markup.

Values that look like examples or placeholders do not count. A finding shows only the first four characters of the secret.
When the model you chose runs on another computer, Linie hides every secret it knows from the text it sends there.

A secret that was ever committed or published has to be revoked where it was issued. Deleting it from the file is not
enough.

## Hidden code

Code that hides what it does, or sends data away:

- decodes text and runs it as code,
- code pushed out of view by a long run of spaces,
- downloads a script and runs it at once, such as `curl … | sh`,
- contacts a service often used to collect stolen data, such as Discord webhooks, Telegram bots, webhook.site or ngrok,
- refers to files that hold credentials, such as `~/.aws/credentials` and SSH keys, or to the address from which cloud
  servers hand out their keys,
- turns every environment variable into text,
- 20 or more names scrambled by an obfuscation tool, such as `_0x3f2a`.

When a file reads credentials and also uses the network, it gets one more finding, of high severity. Each is ordinary on its
own. Together they are the pattern of code that steals keys.

## Weaknesses

Mistakes in code that often become vulnerabilities:

| Finding | Looked for in |
| --- | --- |
| A shell command built from variable text | All code |
| Text run as code, such as with `eval` | JavaScript and Python |
| A database query built from variable text | All code |
| A file or address taken from a web request | JavaScript |
| Data loaded in a way that can run code, such as with `pickle` or `yaml.load` | Python |
| Certificate checks turned off | All code |
| A secret made with `Math.random` | JavaScript |
| Electron settings that let a web page run programs and read files | JavaScript |
| A regular expression that a short text can keep busy for hours, or a long one for minutes | JavaScript |
| A check of a path that a folder with a similar name also passes | JavaScript |
| Escaping or cleaning that leaves something dangerous in the text | JavaScript |
| A check of a web address that other addresses also pass | JavaScript |
| A range such as `[A-z]`, which holds more than letters | JavaScript |

Comments do not count. These checks cannot follow where a value comes from, so many such findings are harmless. A
[review with AI](../start/the-buttons.md) tells them apart better.

For a slow regular expression, the finding shows a text that it is slow on. Linie works this out without running the
expression. It matters where the text can come from someone else. If it takes a long text, a limit on the
length is enough.

For a check or a cleaning step that is easy to get around, the finding shows a text that gets past it. What comes out of
that text is certain. Whether it does harm depends on where the text comes from and what happens to it next.

## Things that run by themselves

Files that make something run when you install, open or work in a project:

- npm scripts that run on install. A script that downloads or decodes something gets high severity.
- Settings in `.npmrc` that change which program npm runs.
- Commands in `binding.gyp`, which npm runs when it builds native code.
- Editor tasks that run when the folder is opened, in `.vscode/tasks.json`.
- Hooks for AI coding tools, in `.claude` and `.gemini` settings, and programs that AI tools start, in `.mcp.json`.
- A command that a dev container runs on your computer before it starts.
- Settings in `.git/config` that run a program, and git hooks, also those of submodules and worktrees. Cloning never creates
  either of them. The checks read nothing else in `.git` but which folder it shares, and no AI model sees any of it.
- The same settings and hooks in other places that git reads: files that the settings include, a folder that a `.git` file
  names, and a git repository in an ordinary folder. That last one can come with a clone.
- Git settings that lead to a place Linie did not check, because it is left out or outside the project. Look there yourself.
- Lines in a Python `.pth` file that run every time Python starts.

## Where packages come from

In `package.json`, `package-lock.json` and `.npmrc`:

- packages from a server other than the npm registry,
- packages downloaded without encryption,
- packages taken straight from a git repository or a web address,
- locked packages without a hash, so npm cannot tell whether a download is the one that was locked.

These checks read the project's own files. To check the packages themselves, see [npm packages](../checks/npm-packages.md).

## GitHub workflows

In `.github/workflows`:

- a workflow started by `pull_request_target` that checks out the pull request's code, which hands the repository's secrets
  to anyone who opens one,
- titles, branch names and comments, which strangers write, put into a script where they can become commands,
- actions used by a tag or branch name instead of a full commit hash.

## Telling scanners to look away

Ignore files for other security tools, such as `.semgrepignore`, `.gitleaksignore` and `.trivyignore`, and comments such as
`nosemgrep` and `nosec`. Linie never obeys them. It reports them, so that you can check what they hide from the other tools
you use.

## What a file makes use of

The checks also note what a file of code is able to do: use the network, start programs, read and write files, read
environment variables, run text as code, encrypt, load stored objects, sign people in, or load native code. This is not a
finding. It is under **Makes use of** in the Files tab, and it helps decide which files a model reads first.

## What they miss

The checks know only the tricks that someone has described. A new one, or a flaw in how a program is meant to work, leaves
nothing for them to match. See [Nothing found is not the same as safe](nothing-found.md).

Packages, release files and websites have checks of their own. See [npm packages](../checks/npm-packages.md),
[Release files](../checks/release-files.md) and [Websites](../checks/websites.md).
