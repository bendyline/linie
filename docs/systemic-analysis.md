# Systemic analysis with local models

How Linie should find flaws that no single file shows, with models that run on the user's computer, and how
[Liniebench](liniebench.md) decides each step. Written on 19 December 2026. Update it as results come in.

## Where we are

- **Reading one file at a time works.** Qwen 3.8 27B finds 10 of 10 flaws in single files when it thinks. Qwen 4 35B finds all
  16 flaws that span files in `dev` while it reads one file at a time.
- **So the cases that span files are too small to tell strategies apart.** They have 3 to 9 files and 27 to 179 lines. A
  model sees the whole way in a few questions, and the ladder can only add false claims: 55 against 61 for file reviews alone.
- **A result says only whether a flaw was found.** When one is missed, nobody can tell whether no threat was aimed at it,
  its files were never seen together, the model did not follow the data, or the second look threw the claim out.
- **Linie knows little about a project beyond its files.** Ten abilities found by pattern, findings, two notes per file from
  a review, and imports of JavaScript, TypeScript and Python. Nothing on routes, the checks in front of them, shared names
  or ways in. Cases in Go or PHP get no links at all.
- **What a model writes about a project ends up as tables in a report.** There is no diagram, and the benchmark has no
  family for describing an architecture or writing a report.
- **Answers vary.** `product` run twice gave another result in 9 of 24 files. An arm must win six cases and lose none before
  chance is an unlikely explanation.

## How we decide

1. **Find out where flaws are lost before trying to fix it.** Oracle arms hand a model the right answer of one step, such as
   the true threat or the files the flaw passes. If a perfect architecture does not help, no better prompt for one will.
2. **Let Linie do the part that spans files where it can.** Small models are good at noting facts about one file, and poor at
   holding forty files in mind. So: facts per file, then fixed code that joins them, then a question about each candidate.
3. **One change, one arm.** The default stays as it is. Tune on `dev`, and confirm on cases that the idea was not made with.
4. **An arm becomes the default** when it wins at least six cases and loses none (or p < 0.05) on `dev`, goes the same way
   on `test`, leaves safe files as alone as before, and asks at most twice as many questions, unless it gains 15 points.
5. **The [rules that never bend](../AGENTS.md#rules-that-never-bend) stay.** Artifacts add to findings and never clear one.
   A model's words are untrusted, and fenced as data when another question shows them. Diagrams are drawn by Linie from
   data it has checked. Model plumbing belongs in [Gezel](gezel-workstream.md).

## The harness

Built in December 2026:

| Piece | What it does |
| --- | --- |
| System cases | A change to a larger project, a *host*, that several cases share. The host is the fixed version. The flaw passes at least three files, the host has at least 40, and the change touches at most three. |
| Funnel | For each case with an assessment: was a threat aimed at a file of the flaw, how much of its way did one question show or the tools read, was it seen, found, found by the assessment, and gone once fixed. |
| Oracle arms | `oracle-threat`, `oracle-files`, `oracle-hypothesis` and `gold-architecture`. They never reach a published score. |
| What did not hold | An assessment keeps the claims that a second look set aside, with why, and counts the tool calls that Linie refused. |
| Given steps | An assessment can start from an overview, data flows, access or threats that it is handed. Later a person's own architecture notes can come in this way. |
| Plans | `pnpm liniebench matrix <plan.json>` runs a pass of experiments from a file. Each run also writes `summary.json`. |

The first host, `depot` in `dev`, is a service for field-service companies in TypeScript, with eight cases:

| Case | What is wrong |
| --- | --- |
| `reports-before-login` | A router is mounted above the line that requires sign-in |
| `export-prefix` | A stored setting reaches a file path in a nightly job |
| `role-header` | An internal service trusts a header that the gateway does not remove |
| `shared-attachment` | A link to one order reads the attachments of others |
| `summary-cache` | A cache shared by everyone is put on a page that depends on the company |
| `unsigned-provider` | Production enables a payment provider whose messages are not signed |
| `predictable-reset` | Reset tokens come from an id helper that is not random enough |
| `webhook-redirect` | Checked addresses are fetched by a client that follows redirects |

### First results

Stage 1 of the [first pass](#2-the-first-big-pass): the eight `depot` cases, one trial, Qwen 3.8 27B thinking, 20 December
2026. One trial on eight cases shows where to look, not what is better: no arm beats `files-only` with p < 0.05.

| Arm | Score | Aimed | Route shown | Seen | Found | Held |
| --- | --- | --- | --- | --- | --- | --- |
| `files-only` | 0 | | | 13% | 13% | 0% |
| `product` | 0 | 38% | 28% | 13% | 13% | 0% |
| `oracle-threat` | 50 | 100% | 100% | 88% | 63% | 50% |
| `oracle-files` | 50 | 100% | 100% | 75% | 63% | 50% |
| `gold-architecture` | 22 | 88% | 65% | 38% | 38% | 25% |

- **The ladder adds nothing here.** `product` scores as `files-only` on every case. Its threats aimed at three flaws of eight,
  showed on average 28% of a route, and found no flaw that the reviews of single files missed.
- **The files matter more than the words.** Shown the files of the route with a plain question, the model does as well as when
  it is also told the threat: 50 each, better than `files-only` on four cases and worse on none. A hand-written architecture
  aims the threats (88%), but their files cover 65% of a route, and it scores 22. So picking the files comes first: the index
  (phase 3) and tools (phase 4). Stage 2 tries the ways that exist.
- **The second look throws out flaws that are not about input.** In `unsigned-provider` and `predictable-reset` the assessment
  named the flaw, and the second look called it speculative. Its prompt holds a claim real only when it can quote where data
  from outside enters, and a weak secret or a provider turned on in config has no such line. That is two of the seven flaws
  the oracle arms saw. A judge that asks for the weakness and not the input is the cheapest test next (phase 6).
- **One claim about a single file costs a case and all the claims about the host.** `src/jobs/nightly-export.ts` puts a stored
  setting in a file path, and the check is in `src/validation/schemas.ts`, which nothing the job imports reaches. The file
  review claims it in every version. On `export-prefix` that is the flaw claimed again after the fix: every arm saw the flaw
  and none held it, although the assessment of the fixed version found the threat gone. In the other seven cases it is the 0.9
  claims about the host. A second look shown the files that share the setting's name (`index-recheck`, phase 3) should clear it.
- **A gentler second look keeps them, at a price.** With `depends`, which keeps a weakness when code that is not shown decides
  whether it can be reached, `oracle-threat` rises from 50 to 75 and `oracle-files` from 50 to 63, and every flaw seen is
  kept. Claims about the host rise from 0.9 to 1.9 for each case: it also keeps a claim that `src/gateway/rate-limit.ts` trusts
  `X-Forwarded-For`, which `trust proxy` in `src/gateway/index.ts` prevents. Stage 2 and the check of `depends` on single files
  and small flows were cut short on 21 December when the computer slept and lost power; run
  [`plans/judge-and-files-qwen38.json`](../packages/bench/plans/judge-and-files-qwen38.json) again to finish them, as kept
  answers are not asked again.
- **No arm saw `webhook-redirect`**, also when handed the threat and its four files. The client follows redirects unless told
  not to, and that is in another file than the request.
- With the host's answers kept from the smoke run, stage 1 took 2 hours and 10 minutes.

## The phases

### 1. Hard cases

- Two more hosts in `dev`, three in `test` in other languages (Go, Python, PHP), one private in the holdout set. Eight cases
  each, about 48 in public.
- Real advisories whose fix is in another file than where the harm is done, private as the other real flaws are.
- The Architecture family: what a model says about a host, scored against `architecture.json` by paths. No judge needed.

### 2. The first big pass

[`plans/systems-first-pass.json`](../packages/bench/plans/systems-first-pass.json), with Qwen 4 35B, Qwen 3.8 27B, a small model,
and Opus as the ceiling where it can run.

1. `product` against `no-thinking` on all of `test`. If Qwen 4 can answer at once, every later run is several times cheaper.
2. Stage 1 on the system cases: `files-only`, `product`, `oracle-threat`, `oracle-files` and `gold-architecture`. With Qwen 3.8
   27B thinking, a model reads the host in about 100 minutes once, and a trial of the rest takes about two hours more. Done
   for Qwen 3.8: see [first results](#first-results).
3. Stage 2: `bundles`, `links`, `assumptions`, `tools`, `tools-core` and `oracle-hypothesis`, the ways of reading several files
   that exist.

The funnel decides which of phases 3 to 6 comes first:

| If most flaws are lost at | Then |
| --- | --- |
| Aimed: no threat names their files | Better threats: the index (3) and artifacts (5) |
| Route shown: the files are never seen together | Picking files: the index (3) and tools (4) |
| Seen, but not found or not kept | Asking and judging (6) |
| Found, and claimed again after the fix | The judge (6) |

### 3. The project index

Facts about a project that Linie keeps by the content of each file, as it keeps other results.

- **Without a model:** imports for Go, PHP, Java, C# and Ruby; a table of routes with the checks in front of each; ways in;
  names that link files without an import, such as a header, a table, a queue or a cache key that one file writes and another
  reads; settings; an outline of each file.
- **From the review of each file:** where data enters, where it ends up, what checks it and where it is kept, as fields
  instead of the free text of `contracts`.
- **Joined by fixed code into candidates:** the one route without the check its neighbors have; data from outside that is
  kept in one place and used without a check in another; a header that is trusted and never removed; what a file relies on
  against every file that calls it.
- **Arms:** facts from the index in the list of files; candidates as threats (`index-threats`); the index picks the files for
  the second look (`index-recheck`); distance from a way in, in [priority](scan-pipeline.md#priority); search over code and
  notes by words, then by meaning (`search-code`).

### 4. Tools

- The tool arms again, on system cases.
- Names that models know from coding agents (`read_file`, `glob`) against Linie's own.
- Tools on the index: `list_routes`, `find_callers`, `outline`, `read_function`, `trace`.
- 16, 32 and 64 calls for each turn.
- A turn that only gathers the files, then one plain question that shows them.

Measured by refused calls, calls until the first file of the flaw, how much of its way was read, and the score.

### 5. Artifacts and the ladder

Built whatever the scores say, because people want them:

- **Summaries in levels:** file, folder, part, project. Each is kept by the content below it, so a change asks again only
  along one branch.
- **Architecture, data flow diagram, who may do what, threat model.** The model gives structure with cited lines, and Linie
  checks each line. Linie draws the diagrams as blocky SVG in the style of the app, and exports Mermaid text. No new
  dependency.
- **Where they show:** an Architecture tab, the report, `linie assess --write <folder>` on request, and the MCP server.
- **Arms:** threats for each flow that crosses a trust boundary, by STRIDE, against free threats; 20 to 40 cheap threats that
  are then sorted, against 8; a second round of threats after the first findings; summaries in levels against today's flat
  list of files; a model's own architecture against `gold-architecture`.

### 6. Asking and judging

On flaws that span files, most points are lost to the same claim after the fix. So the judge comes first:

- a defender who has to find the check with tools before a claim is dropped,
- three answers and a vote, when answering at once is cheap enough,
- thinking only for some steps.

Then a look for one kind of flaw at a time, checklists for each kind of part, such as a gateway or a job, and the whole
project in one question with a longer window.

### 7. Confirm and ship

The winners on `test` hosts, real flaws and the holdout set. A new default strategy. Scores for the models that Linie offers,
through Gezel ([G-8](gezel-workstream.md)).

### Later: code quality

The index, the summaries and the artifacts say nothing about security, so a review of code quality can use them with its own
categories, questions and cases. Nothing is built for it yet beyond keeping those layers neutral. The
[wording check](decisions/0019-wording-apart-from-findings.md) shows one shape it could take: results of its own, a question of
its own after the security review, and "It's OK" for what is meant to be so.

## What Gezel needs to do

See the [Gezel workstream](gezel-workstream.md): a release with seeds for turns (G-13), turns on cloud models (G-14), a test
that the depth of thinking reaches the engines (G-25), a judge for what models write (G-26), the window and slots as host
options (G-27), and embeddings and symbols only if phases 3 and 4 show a gain (G-28).
