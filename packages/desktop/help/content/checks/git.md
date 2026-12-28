---
id: git
title: Branches and pull requests
summary: Check what a branch, your work not committed yet, or a pull request changes.
order: 31
aliases: [git, GitHub, gh, branch, pull request, commit, staged]
---

A folder in a git repository has a tab **Git**. What you check there is listed below the project on the left, as its
dependencies are. Its findings are the ones that the change brings or removes, and Linie checks it again when your files
change. Remove it there to stop.

## A branch

**Compare with main**, or with the branch yours started from, checks the files that your branch changes. Linie reads the
repository itself, without running git. Under **Other branches** you can compare any two.

## Work not committed yet

**Check all changes** compares the files that git tracks with the last commit. **Check staged changes** takes only what is
staged for the next commit. Files that git does not track are part of the check of the project itself. Linie does not read
`.gitignore` to sort them, because it never follows settings found in a folder it checks.

## Pull requests

Linie reads pull requests through gh, the command line program of GitHub. Install it from cli.github.com, sign in with
`gh auth login`, and choose **Connect GitHub…**. A dialog names the gh that Linie found, and your answer counts for every
project.

The tab then lists the open pull requests of the repository that the project's remote names. **Check** fetches the files
that one changes, as they were and as they are, into Linie's own store. Nothing is checked out or changed in your
repository. Linie asks gh only to read, and each request is a line in the settings under **Network**. A pull request you
checked is asked about again every 15 minutes while it is open. To stop all of it, choose **Disconnect GitHub** in the
settings under **General**.

A pull request that changes more than 1,000 files is better fetched with git and compared under **Other branches**.

## The commit behind a finding

A finding in a comparison names the commit that brought it, under **Introduced in**. In a long history the search takes a
moment. When its line was there before all of the commits, Linie names none.

## Repositories Linie cannot read

Linie cannot read repositories that name their objects with SHA-256 or keep their branches in a reftable yet. For those, the
tab offers **Let git read it…**. Git then runs with a fixed list of commands that only read, without your git settings, hooks
or the network. It does not run in a repository whose own settings would start a program. The tab names those settings
instead.

## What models see

Only the files. A model never gets the title of a pull request, the names of branches or authors, or commit messages, and it
cannot use git or GitHub.
