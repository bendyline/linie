---
id: access
title: What Linie can access
summary: Your files, the network, AI models, GitHub and other programs.
order: 51
aliases: [privacy, network, permissions, gh, git, gitleaks, scanners]
---

## Your files

Linie reads the folders you add. It never changes them and never runs anything in them. It sends nothing in them anywhere, unless
you choose an AI model that is not on this computer.

## The network

Six things use it, and only after you ask:

- Checking npm packages sends their names and versions to npm and to OSV, then downloads the packages.
- Checking a website reads its pages and the code they load from other servers. It sends nothing but the addresses it asks for.
- Adding an AI model downloads it through Gezel.
- Adding another scanner downloads it from GitHub.
- Once you connect GitHub, gh reads the pull requests of your projects and the files they change. Each request is one line
  in the list of requests.
- A model of [Claude Code or Codex](../models/choose-a-model.md), or one in the cloud through [your own Gezel](../models/connect-to-gezel.md),
  gets the content of the files it reads. Each question is one line in the list of requests.

Linie repeats the first two every day, unless you turn that off under **General**. **Settings…** shows the last requests,
under **Network**. The download of a model is one line there, because Gezel does the work.

## AI models

None until you choose one. They run on this computer, unless you choose one that does not. They see the text of the files
under review and answer with text. They cannot open files, use the network or run anything. In a folder you add, no model sees
what is in `.git`, because it can hold your credentials.

A model that is not on this computer never sees the passwords and keys that Linie knows. When it reads the
[wording](../results/wording.md), Linie also hides addresses, numbers and names. No model sees your commit messages. Your pictures go to a model only if you turn
that on, and only to one on this computer. Linie hands it a redrawn copy and never the file.

## Other programs

Gezel's model engine, when you use AI review. The Gezel app, once you [connect to it](../models/connect-to-gezel.md): Linie
asks it on this computer, and never starts it. Claude Code or Codex, when you look for them or use one of their models. Linie starts
them in an empty folder, without their tools.

gh and git run only after you allow each one, in a dialog that names where it is. Linie starts them in an empty folder too,
never in a project, and asks them only to read. git reads only repositories that Linie cannot read itself, and only where the
repository's own settings start no program. gh is GitHub's program and keeps your sign-in. Neither runs in a sandbox.
**Settings…** lists both under **General**, where you can stop each one.

Gitleaks finds passwords and keys of more than 200 kinds. It runs only if you add it, in **Settings…** under **General**, and so
far only on a Mac. Then it checks every project, until you remove it there. Linie downloads the one version that it knows,
and runs it in a sandbox: it reads copies of your files, and can reach neither the network nor your other files. If it could
not check a file, Linie says so.

See [Branches and pull requests](../checks/git.md).
