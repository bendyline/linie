# 0011 — A person can investigate a project with a model, and attach files

Status: Proposed (2026-12). Builds on [0003](0003-models-get-read-only-tools.md),
[0004](0004-ai-cannot-clear-findings.md) and [0010](0010-research-turns-run-by-gezel.md).

## Context

[0010](0010-research-turns-run-by-gezel.md) lets a model look into a project with Linie's read-only tools, in turns that
Gezel runs. Only an assessment used them, with no person in the loop.

People also need to ask their own questions, often with evidence from outside the project: a log of a request that looked
wrong, the output of another tool. They want the model to connect that evidence to the code, and to write down what to do
about it. That brings three new things into Linie: a conversation that lasts across turns, files that a person brings in
from anywhere on the disk, and a page that names such files.

## Decision

- **An investigation is a conversation about one project**, in the Investigate tab and with `linie investigate`. The
  engine keeps it in the store: each turn's question, answer, tool calls and Gezel's transcript, which is the history of the
  next turn. The page sends only the person's words and the ids of what they attached. It never holds a tool handler, the
  history with its tool results, or the content of an attached file.
- **The model gets the tools of 0010, and nothing more.** Attached files are a second set of files for the same tools:
  `list_files`, `grep`, `read_lines` and `file_info` take `in: "attached"`. No tool takes a path on disk. In a conversation,
  `list_findings` also shows what earlier assessments found, since a person asks about them.
- **A person attaches a file in a system dialog, or by dropping it on the page.** A drop names files, which the page could
  never do before. The preload reads where they are with Electron's `webUtils.getPathForFile` and sends the paths to the
  main process, which names each one in a system dialog. Only if the person agrees does the engine read them, after it
  checks each path again. A page that was taken over can name a file, but cannot attach it.
- **An attached file is hostile input**, like a scanned file. It is copied into the content store, compressed, and the
  original is never read again. It is text, or an archive that Linie opens in memory with the guards of the scan pipeline.
  Everything else is refused, with the reason (rule 7). Each attached file runs through the checks for secrets and for text
  aimed at an AI reviewer, so the page can warn about it.
- **A problem the model logs becomes a finding only after the second look of 0010**, which sees the code around its lines
  and nothing of the conversation, so a log cannot argue a finding into the project. Such a finding is kept by the content
  of its file, under the analyzer `ai-investigation`. It stays when the conversation is deleted, and a person dismisses it
  as any other. A conversation can add findings and never remove or lower one ([0004](0004-ai-cannot-clear-findings.md)).
- **A remediation report** has seven sections that the model writes with `write_report`, each citing lines that Linie finds
  in the project or in an attached file. Linie adds who wrote it, when, from which snapshot, the attachments with their
  SHA-256, and that cited lines were checked and conclusions were not. Secrets in cited lines are hidden. It is saved only
  where the person chooses.
- **Reviews yield to a conversation.** While a turn of one runs, a background review asks the model nothing new.
- A model that cannot run tool turns is refused before the turn.

## Alternatives considered

- **Put attachments in the question.** A turn's messages are text, and a log is often larger than the window. The tools page
  through it, and keep it fenced as data.
- **Let the page read dropped files and send their content.** The page would have to be trusted with what it sends, and a
  page that was taken over could send anything as if it were a log. Paths through the preload, and a system dialog, keep
  the decision with the person.
- **Run the turns in the page with app-kit's chat as it was.** Its tool handlers would run in the page, which must not read
  the store or the disk. Gezel's app kit gained a `ChatRunner` instead (Gezel decision 0044): the page shows a turn that
  runs elsewhere.
- **Keep findings from a conversation apart from the others.** They would be easy to miss. They pass the same second look as
  any other finding a model reports, and say where they came from.

## Consequences

- A hijacked model, or a log written to mislead, can steer a conversation and its report. It cannot read outside the
  snapshot and the attachments, reach the network, change a finding, or add one that the code does not show. The report says
  who wrote it and what was checked.
- Attached files take room in the content store until their conversation is deleted, or their project is removed.
- The tab needs Gezel's app kit with the chat runner (G-16 in the [Gezel workstream](../gezel-workstream.md)). Until it is
  released, Linie builds with `pnpm link:gezel app-kit`.
- `linie investigate` has no security reference yet, so the model cannot search it there.
