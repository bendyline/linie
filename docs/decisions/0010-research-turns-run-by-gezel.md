# 0010 — Models look into a project in turns that Gezel runs, with Linie's tools

Status: Proposed (2026-12). Amends [0003](0003-models-get-read-only-tools.md).

## Context

An assessment shows a model the files that a threat names, as Linie chose them. A flaw that spans files often depends on
code that Linie did not choose: the middleware that runs before a route, or the caller that should have checked an
argument. A model that can look things up could follow the data itself, search the security reference, and connect what
earlier reviews of single files found.

[0003](0003-models-get-read-only-tools.md) allows only Linie's read-only tools, and one more that submits a result. Linie
must not drive an inference engine itself. Gezel already runs a model's tool loop for apps: `runTurn` in its app SDK, served
as `/v1/turns`. The app supplies the tools and runs their handlers. Gezel adds no tools of its own to such a turn, and
reserves the names of its built-in ones.

## Decision

- A strategy with `"investigate": "tools"` looks into each threat in a turn with tools, and writes the report in one more
  turn. Questions stay the default until [Liniebench](../liniebench.md) shows that tools help.
- Gezel runs the loop, on Linie's private host, which offers only models on this computer. The handlers run in Linie and
  read only Linie's store: the files of the snapshot, what the fixed checks and earlier reviews found, and the security
  reference.
- Tools that read: `list_files`, `grep`, `read_lines`, `file_info`, `list_findings`, `search_reference`,
  `read_reference`. Tools that record, into the memory of the turn only: `note`, `log_issue`, `write_report`, `finish`.
  Linie checks each record when it is made. A problem must quote a line that is in the file and a line where data from
  outside enters, and a report cites only lines it can find.
- No tool takes a URL, a path on disk or a command. A path names a file of the snapshot. A regular expression runs in a
  worker that is stopped after two seconds.
- What a model logs is only a candidate. It becomes a finding after a second look: a fresh question that shows the code
  around its lines and none of the turn. A turn can add findings and never remove or lower one
  ([0004](0004-ai-cannot-clear-findings.md)). It does not see what an earlier assessment of the project concluded.
- A finished turn is kept with each call it made and a digest of each result. It is repeated without the model only when
  every tool returns the same as before, so a change asks again only in the turns that read what changed.

## Alternatives considered

- **Linie runs the loop itself, against an engine's chat API.** It would repeat Gezel's work, and Linie would talk to
  engines directly.
- **Gezel's built-in tools** (`read_file`, `search_code`, `grep_files`). They read the folder on disk instead of the
  snapshot, and some reach the web. Linie's tools use other names, such as `read_lines`, because Gezel reserves these.
- **Larger questions.** The `bundles` and `links` arms show more files at once. They are limited by the window, and Linie
  still chooses what the model sees.
- **One tool that submits a result, as 0003 says.** A turn logs several problems, notes and sections of a report. Each is
  still checked.

## Consequences

- A hijacked model chooses what to read, but only within the snapshot, and logs only problems whose quotations are there.
  The judge never sees what persuaded it. It can still write a misleading report, which Linie shows as the model's, with
  its words quoted.
- Text from the project and from the model sits between marks made from its own hash, so the same turn asks the same and
  can be repeated.
- A turn needs an engine that runs Gezel's tool loop. The others refuse with `tool_loop_not_supported`, which Linie
  explains.
- Gezel does not run turns on cloud models, so Liniebench cannot compare a cloud model with tools yet (G-14 in the
  [Gezel workstream](../gezel-workstream.md)).
- The engine is still not sandboxed (G-3), as before.
