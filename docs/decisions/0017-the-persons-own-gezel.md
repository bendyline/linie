# 0017 — The person's own Gezel, beside Linie's host

Status: Proposed (2026-12). The maintainer decided on 2026-12-21 that no other model steps in. Builds the part of
[0012](0012-models-outside-this-computer.md) that needs a key.

## Context

[0012](0012-models-outside-this-computer.md) decided that a model that needs a key goes through the person's own Gezel, once
connected. Until now nothing could connect. Linie only ran its private host, so people with keys in Gezel could not use them,
and two programs could load large models without one place that knows of both.

On 2026-12-21 the maintainer asked for a setting that connects Linie to the Gezel on the same computer. It had to be
opportunistic: if Linie cannot connect, it runs local models in its own process, as before.

## Decision

**A checkbox, "Connect to Gezel", under AI in the settings.** Off by default. It stays on while Gezel is closed, and says at
every moment how things stand. The checkbox and the connection are Gezel's, in its app kit and app SDK, so other apps get the
same ones.

**The person allows it in Gezel.** Linie shows a code, and they type it there. Only a click can start that; Linie never asks
for permission by itself.

- Linie adds no dialog of the system, unlike for a model elsewhere. A hijacked page could start the request, but not type
  the code into another program. And connecting sends no file anywhere.
- Linie asks only for permission to use models. It keeps that in `gezel-permission` in its data folder, readable by the
  person's account only, and never hands it to the page.
- Unchecking the box gives the permission back and deletes the file.

**Consent for a model elsewhere stays as 0012 has it.** Choosing a cloud model still opens the dialog that names the company,
its questions are lines in the network log, known secrets are hidden, and it gets no tools. The consent now also names who gets
the files: if Gezel later says that the same model belongs to another company, Linie asks again.

**Where a model runs**

| Model | Gezel is open | Gezel is closed |
| --- | --- | --- |
| In the cloud, or of Ollama | In Gezel | Nowhere |
| On this computer, and Gezel can run it with an app's tools | In Gezel | In Linie's host |
| On this computer, otherwise | In Linie's host | In Linie's host |
| Of a command line | In Linie's host | In Linie's host |

The third row keeps a model from being in memory twice, once for questions and once for turns with tools. The two hosts share
Gezel's record of reserved memory, so one waits for the other also there.

**No model changes without the person seeing it.** Which model reads files is their choice, and only they change it.

- If the chosen model is one that only Gezel has, and Gezel is closed, a scan with a model does not start. It says why.
- If Gezel closes during a scan that uses it, the scan stops, and no file counts as failed. That holds also for a model on this
  computer that Linie could run by itself: the next scan does, but not the rest of this one.
- Work without being asked waits until the chosen model is there again.
- Unchecking the box takes Gezel's models out of the list. If one was chosen, none is chosen then.

So "opportunistic" is about where a model on this computer runs, and never about which model runs.

## Alternatives considered

- **Use Gezel instead of Linie's host while it is open.** One set of engines. But Linie would lose what only its host does,
  such as tools for local models, and each start or end of Gezel would change how a scan behaves.
- **A stand-in:** the model on this computer that the person chose before reads files while Gezel is closed. It was built and taken
  out again. The person would find results of a model that they did not expect, and may trust less or more.
- **Connect without asking when Gezel is there.** Gezel would show a request that nobody made.
- **Keys in Linie.** Still no, for the reasons in 0012.

## Consequences

- Whoever closes Gezel in the evening finds nothing read in the morning, if they chose one of its models. The settings say so.
- Whoever can read `gezel-permission` can use the person's models in Gezel, and spend their keys, until they disconnect Linie.
  A permission of its own for cloud models would narrow that: [G-23](../gezel-workstream.md).
- Linie offers a cloud model only if Gezel says that it keeps to a form of answer. Copilot's do not.
- Ollama can pass a question on to another computer. Gezel cannot always tell, so reports say "in Ollama, through Gezel" and
  not "on this computer".
- Needs a Gezel with these changes, which is not released yet. An older one connects, but its models of OpenAI and Anthropic
  may fail. The check question when a model is chosen finds that out.
- The command line has no command to connect. It uses the connection made in the app.
