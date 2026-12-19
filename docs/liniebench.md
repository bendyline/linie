# Liniebench

Liniebench measures how well models review code for security, and which way of asking them works best. It runs the same code
as the app. [0009](decisions/0009-liniebench.md) says why it is built this way.

```sh
pnpm liniebench check                                                   # are all cases in order?
pnpm liniebench local --models llama-cpp:qwen3.5-4b-q4 --tags quick     # one model, the short run
pnpm liniebench local --models <id> --arms product,first-look --label second-look
```

`local` is for daily work. It uses models that Linie has, or one behind `--endpoint`. The result is in
`packages/bench/runs/<label>/summary.md`, with one file for each case next to it that says what the model reported. Answers
are kept, so running a label again asks only what is new and scores the rest again. Use a new label after a model or its
engine changes.

`--parallel 3` runs three cases at once. That is much faster on a computer with room for it, but the minutes then include
waiting, so compare them only within one run.

## Cases

| Task | Family | Weight | What counts |
| --- | --- | --- | --- |
| `file-pairs` | Files | 35% | Find the flaw in a file, and leave the fixed version of it alone |
| `flow-pairs` | Flows | 35% | The same, for a flaw that shows only when files are read together |
| `file-decoys` | Quiet | — | Report nothing in a file that looks risky and is not |

The rest of the weight waits for two families that do not exist yet: describing an architecture (20%) and writing reports
(10%). Until then the score is the mean of the families that ran.

**A pair** scores 1 when the flaw is reported within three lines of a place in the key, and nothing like it is reported in the
fixed version. Each false alarm elsewhere costs a quarter. A reviewer that reports nothing scores 0, and so does one
that reports every line. Tests check both for every case.

**Quiet on safe files** stands beside the score. Inside it, a model that says nothing would gain.

A case whose host failed is left out. An answer that Linie could not use scores 0.

## Adding a case

Each case is a folder in `packages/bench/fixtures/<set>/<task>/<name>`:

- `key.json`: what the case is about, and for each flaw the places that count, the same places in the fixed version, and the
  names it may be given. A place is a path and a quotation that fits one line.
- `files/`: what both versions share.
- `flawed/` and `fixed/`: what differs. A decoy has neither.

Models see only the files. Make the fixed version as close to the flawed one as it can be, and still right. If a careful
person would report something in it, the case is wrong. Run `pnpm liniebench check` when done.

| Set | For |
| --- | --- |
| `dev` | Trying prompts and strategies: 24 files, 8 projects and 8 decoys. Never for official scores, because the prompts were tuned on it. |
| `test` | Official scores: 12 files, 4 projects and 6 decoys so far. Do not tune on it. |
| Private sets | In `linie-internal`, for published scores. Not written yet. Use them with `--set <folder>`. |

**The fixtures contain working flaws.** Never run them or install their packages.

## Strategies and arms

A strategy (`packages/engine/src/ai/strategy.ts`) holds every choice about how to question a model. Stored answers carry its
version, so two strategies never mix. An arm is a named strategy to compare, listed in `packages/bench/src/arms.ts`.

| Arm | Differs from `product` in |
| --- | --- |
| `files-only` | Stops after reviewing each file |
| `threats-directly` | Lists threats without describing the project first |
| `overview-only` | Leaves out data flows and access control |
| `first-look` | Believes a concern without a second look |
| `short-second-look` | Gives the second look a third of the room to answer |
| `larger-parts` | Shows twice as much code in one question |
| `links` | Says which files import each other, and shows the neighbors of a threat's files |
| `contracts` | Notes what each file relies on others to have checked, and what it passes on unchecked |
| `assumptions` | Both, and checks what each file relies on against the files that call it |
| `only-assumptions` | The same, without describing the project first |
| `thinking` | Lets a model think before it answers |

To try an idea: add a setting whose default is what happens today, add an arm that changes only that, and compare it with
`product`. Look at cases won and lost, not only at the averages. With 32 pairs, only large differences mean anything: one arm
has to win at least six cases and lose none before chance is an unlikely explanation.

`linie scan` and `linie assess` take `--strategy <file>` to try a strategy on a real project.

### Results

Qwen 3.8 27B (4-bit), 18 pairs and 6 decoys from `dev`, one trial, 18 December 2026:

| Arm | Score | Flaws found | Claimed in the fixed version too | Quiet on safe files | Minutes |
| --- | --- | --- | --- | --- | --- |
| `product` | 94 | 17 of 18 | 0 | 6 of 6 | 9.0 |
| `first-look` | 72 | 17 of 18 | 4 | 6 of 6 | 6.2 |

The second look removes false claims and loses no flaw, for half as much time again. It won 4 cases and lost none, which
chance could still explain (p = 0.13). Earlier measurements with a 4B model point the same way.

One project, `share-link`, with the same model. A single case proves nothing, but it shows where to look:

- **Checking what files rely on found the flaw** (`only-assumptions`). File reviews alone and a plain list of threats did not.
  It asked 48 questions, where they asked 14 and 29.
- **The second look runs out of room in questions about several files.** Three of its answers were cut off at 400 tokens, and
  a cut-off answer confirms nothing. With 1,200 tokens none were, three threats that "could not be checked" were settled, and
  a second, more serious finding was confirmed. The fixed version stayed clean. In a scan of real code, one of nine concerns
  that were set aside had no usable answer either. So 1,200 is now the default.
- The notes about what a file relies on are uneven. Some only repeat the question.

## For the harness

`describe` and `run` follow version 2 of Gezel's task pack contract. Gezel starts `packages/bench/dist/cli.js` after
`pnpm build`.

- `LINIEBENCH_FIXTURES_DIR` names another set, and `LINIEBENCH_ENDPOINT_TOKEN` holds the token for the endpoint.
- An error that Gezel puts down to the engine is marked `infra`. Anything else that ends an answer counts against the model.

## Next

1. Run `assumptions` and `only-assumptions` on all projects in `dev`, with a small and a large model.
2. More arms: bundles of related files, and the security reference at the second look.
3. Grow `test`, and write the private sets.
4. The Architecture and Reports families.
5. The harness in Gezel ([G-8](gezel-workstream.md)), then scores for the models that Linie offers.
