# AI pipeline

How Linie uses models, from M4. The approach is a hypothesis: the [benchmark](roadmap.md#the-benchmark-secbench) decides
what stays.

## File review

The model gets one file with line numbers, the deterministic findings for it, and its imports and symbols. It has no
tools. It must answer in a fixed JSON shape:

- what the file does
- behaviour that matters, such as network or process use
- entry points and trust boundaries
- concerns, each quoting its evidence
- whether the file appears to address its reviewer

Large files are split into overlapping windows. A report is cached by file hash, prompt, schema and model.

## The ladder

Whole-project analysis climbs in steps. Each step reads the results of earlier ones:

1. Architecture overview
2. Data flow and trust boundaries
3. Authentication and authorization review
4. Threat model
5. Gap analysis: form hypotheses, then investigate each one
6. Verification: a separate pass tries to disprove each candidate finding

Every step is a cached analysis that records what it read. The steps form a configurable graph, so the benchmark can
remove or reorder them and compare results with a direct review. Diagrams are drawn by Linie from structured output,
never from markup a model wrote.

## Investigations

An investigation is the only time a model has tools. All of them read from Linie's store: list files, read part of a
file, search, get a file report, get findings, look up a symbol. One more submits the result, and Linie validates it.

Gezel limits one turn to 96 tool calls and 80,000 characters per result, and does not yet summarize long conversations.
So each investigation is one short turn that reads from the store and writes its answer back.

## Evidence

Linie checks every quotation against the file before accepting a finding. See
[0004](decisions/0004-ai-cannot-clear-findings.md).

## Search and knowledge

- Embeddings are cached for each chunk by file hash, chunking version and model, so unchanged files are never
  embedded twice.
- Search uses Gezel's retrieval package. Symbols and imports come from tree-sitter.
- Security knowledge (CWE, OWASP, advisories) comes from Bendyline's computer security catalog, a `.gezk` file.

## Which models

Only models on this computer, for every project. Cloud models may come later as an opt-in for each project, with their
own decision record.
