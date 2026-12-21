---
id: connect-to-gezel
title: Connecting to Gezel
summary: Use the models of the Gezel app, including ones in the cloud with your own keys.
order: 43
aliases: [Gezel, cloud, API key, OpenAI, Anthropic, Ollama, frontier models, memory]
---

Gezel is an app of its own that runs AI models. Linie brings along the part of it that runs a model on this computer, so you do not
need the app. If you have it, Linie can use the models that you set up there. Open **Settings…**, then **AI**, and check
**Connect to Gezel**.

## What you get

- **Models in the cloud that need a key**, such as those of OpenAI and Anthropic. You enter the key in Gezel. Linie never sees it.
- **Models that Gezel reaches in other ways**, such as Ollama.
- **One place that shares out the memory.** Two large models at once can be too much for a computer. Gezel knows what it runs
  itself and what Linie asks for, and has one wait for the other. Between Gezel and the models that Linie runs by itself, that
  also works without the connection.

Linie offers only models that can answer in the form it needs. So some that you see in Gezel are not in Linie's list.

## Allow it once

Linie shows a code, and Gezel asks you to type it in. That proves that the request came from the Linie in front of you. After that
the two connect by themselves. Linie keeps the permission in its data folder, in a file that only your account can read.

To end it, uncheck **Connect to Gezel**, or disconnect Linie in Gezel's settings.

## When Gezel is closed

Linie looks for Gezel whenever it needs a model, and works without it when it is not there:

- **If you chose a model on this computer,** Linie runs it by itself, as it does without the connection.
- **If you chose a model that only Gezel has,** no model reads files. A scan with a model tells you to open Gezel. The fixed
  checks work as always.
- **If Gezel closes during a scan that uses it,** the scan stops. Scan again, and it goes on where it stopped.

Linie never changes to another model by itself. To use a different one while Gezel is closed, choose it in **Settings…**.

## What leaves this computer

Connecting sends no files anywhere. Gezel runs on this computer too, and Linie reaches it only here.

A model in the cloud is something else. When you choose **Use**, Linie asks you first, because from then on the content of the
files it reads goes through Gezel to that company, and each question can cost money. The same holds as for
[Claude Code and Codex](choose-a-model.md): Linie hides the passwords and keys that its fixed checks know, the title bar
says where files go, and each question is a line in the list of requests.

- The company can keep what it gets, by its own rules. OpenAI stores the questions of an app for a while by default.
- Gezel notes that Linie asked, which model, and how much text it was. It does not note the text.
- A model of Ollama can run on another computer. Gezel cannot always tell, so look in Ollama if that matters.
