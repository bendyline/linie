---
id: access
title: What Linie can access
summary: Your files, the network, AI models and other programs.
order: 51
aliases: [privacy, network, permissions]
---

## Your files

Linie reads the folders you add. It never changes them and never runs anything in them. It sends nothing in them anywhere, unless
you choose an AI model that is not on this computer.

## The network

Four things use it, and only after you ask:

- Checking npm packages sends their names and versions to npm and to OSV, then downloads the packages.
- Checking a website reads its pages and the code they load from other servers. It sends nothing but the addresses it asks for.
- Adding an AI model downloads it through Gezel.
- A model of [Claude Code or Codex](../models/choose-a-model.md) gets the content of the files it reads. Each question is one line
  in the list of requests.

Linie repeats the first two every day, unless you turn that off under **General**. **Settings…** shows the last requests,
under **Network**. The download of a model is one line there, because Gezel does the work.

## AI models

None until you choose one. They run on this computer, unless you choose one that does not. They see the text of the files
under review and answer with text. They cannot open files, use the network or run anything.

## Other programs

Gezel's model engine, when you use AI review. Claude Code or Codex, when you look for them or use one of their models. Linie starts
them in an empty folder, without their tools.
