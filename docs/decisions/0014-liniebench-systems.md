# 0014 — Liniebench: system cases, a funnel, and arms that are handed answers

Status: Accepted (2026-12)

## Context

Liniebench could no longer tell ways of reviewing apart. Models found nearly every planted flaw, also those that span files,
because the projects that held them had at most nine files. The ladder of [the AI pipeline](../ai-pipeline.md#the-ladder) could
only lose there, so nothing showed whether a view of the project as a whole is worth building.

A result also said only whether a flaw was found. When one was missed, it did not say where.

## Decision

- **System cases.** A case may change a larger project, a host, that several cases share. The host is the fixed version.
  The flaw passes at least three files, the host has at least 40, and the change touches at most three. They form the family
  Systems.
- **New weights:** Files 25%, Flows 20%, Systems 25%, Architecture 20% and Reports 10%, the last two once they exist. This
  is version 0.4 of the pack, and its scores do not compare with earlier ones.
- **Claims about the host stand beside the score.** A claim in both versions of a system case, about a file that the case
  does not change, is about the host. Counted in each case, one such claim would cost all of them.
- **A funnel for each case with an assessment:** whether a threat was aimed at the flaw, how much of its way was seen
  together, and whether the assessment found it. It goes in the metrics of a result, which Gezel's contract leaves free.
- **Oracle arms** are handed part of the answer from the key: the true threat, the files it passes, or how the host is
  built. They stay in the benchmark. The harness never sees them, and they never get a score of their own.
- **An assessment can start from given steps.** Linie gains this for the oracle arms, and later for a person's own notes.
  What it is handed is checked as any other input, shown to a model as data, and kept apart from what a model was asked for.

## Alternatives considered

- **Larger cases of the old kind**, each with its own project. Several times the work for each case, and each new project
  costs a model a full reading.
- **Measuring only the end result**, and trying ideas until one wins. With answers this noisy, that takes many runs, and a
  win does not say why.
- **Oracle arms in the harness.** They would look like the best ways to review, which no user can have.

## Consequences

- A host is long to write, and must have no flaw of its own. Each one is read by another reviewer before it counts.
- Scores of version 0.4 cannot be put next to those of 0.3.
- `given` is a way into an assessment that is not a model's answer. It is parsed with a strict schema, and only paths that
  exist are kept, as with a model's answer.
