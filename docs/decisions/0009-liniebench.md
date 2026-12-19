# 0009 — Liniebench: Linie owns the tasks, Gezel runs them

Status: Accepted (2026-12)

## Context

Linie needs to know which local model reviews code best on a given computer, which models cannot do it at all, and which
way of asking works best. Gezel already runs benchmarks for DocBlocks and Molen: models and engines, cloud models to
compare with, an AI judge, statistics, and publishing scores to the model catalog that Linie reads its models from.

Models have seen popular public test code in training, so scores on it say little.

## Decision

- **Linie owns what is tested:** cases, answer keys, scoring by key, and the review pipeline itself. `packages/bench` is a
  *task pack*, a program that Gezel starts. They meet only through Gezel's contract, `@bendyline/gezel/eval`.
- **Gezel owns how it is run:** models, judging, ranges, ranks and publishing.
- **The benchmark runs the product's own code**, down to the body of each request. A way to review is a *strategy*, one
  checked object that the engine takes. What people get is the default strategy.
- **Finding a flaw counts only if the fixed version is left alone.** So neither silence nor suspicion scores.
- **Cloud models are for comparison only.** The benchmark talks only to addresses on this computer, where Gezel may stand in
  front of a cloud model, and sends only its own test code. This part lives in `packages/bench` and never ships in the app
  or the CLI. Rule 1 of the [security model](../security-model.md) stands.
- **Test code is our own**, plus real fixes from after the models were trained. One set stays private and is used only for
  published scores. A large gap between the two would show that Linie was tuned to the test.

## Alternatives considered

- **Everything in Linie.** One repository, but it repeats a lot of work that Gezel has done and checked.
- **Public datasets.** Many cases at once, and no way to tell skill from memory.
- **Precision and recall over separate flawed and safe files**, as before. A model that reports nothing did well on half
  of the files.

## Consequences

- Scores reach Linie with a Gezel release, not before.
- A change to a prompt is a change to the benchmark's subject. Scores compare only within one version of the pack.
- `packages/bench` depends on `@bendyline/gezel` for the contract. It was already installed through Gezel's app SDK.
