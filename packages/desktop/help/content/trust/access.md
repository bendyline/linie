---
id: access
title: What Linie can access
summary: Your files, the network, AI models and other programs.
order: 51
aliases: [privacy, network, permissions]
---

## Your files

Linie reads the folders you add. It never changes them, never runs anything in them, and never sends them anywhere.

## The network

Three things use it, and only after you ask:

- Checking npm packages sends their names and versions to npm and to OSV, then downloads the packages.
- Checking a website reads its pages and the code they load from other servers. It sends nothing but the addresses it asks for.
- Choosing an AI model downloads it through Gezel.

Linie repeats the first two every day, unless you turn that off under **General**. **Settings…** shows the last requests,
under **Network**. The download of a model is one line there, because Gezel does the work.

## AI models

None until you choose one. Models run on this computer. They see the text of the files under review and answer with text. They
cannot open files, use the network or run anything.

## Other programs

Only Gezel's model engine, when you use AI review.
