# 0003 — Models get only Linie's read-only tools

Status: Accepted (2026-12). Amended by [0010](0010-research-turns-run-by-gezel.md), which lets several tools record results
and has Gezel run the model's loop, and by [0012](0012-models-outside-this-computer.md), which allows models outside this
computer once the user chooses one.

## Context

Linie shows hostile files to AI models. Any text a model reads may be an attempt to control it, and no prompt
reliably prevents that. What a hijacked model can do depends only on the tools it has.

## Decision

- A model can call only tools that Linie defines. They read from Linie's store. One more submits a result, which
  Linie validates.
- No tool takes a URL, a path on disk or a command.
- Linie runs its own private Gezel host in inference-only mode. That mode offers only models on this computer and
  has none of Gezel's own tools.
- The app does all downloading, before a model is involved.

## Alternatives considered

- **Gezel's project sessions.** They come with built-in tools, some of which reach the web, and their lockdown level
  applies to the whole Gezel installation.
- **Asking the model to avoid certain actions.** An instruction is not a boundary.

## Consequences

- A hijacked model can still write a misleading report. [0004](0004-ai-cannot-clear-findings.md) limits that damage.
- The inference engine itself is not sandboxed yet. That is item G-3 in the
  [Gezel workstream](../gezel-workstream.md).
- Cloud models needed their own decision, which is [0012](0012-models-outside-this-computer.md).
