# Liniebench

Liniebench measures how well models review code for security, and which way of asking them works best. It runs the same code
as the app. [0009](decisions/0009-liniebench.md) says why it is built this way.

```sh
pnpm liniebench check                                                   # are all cases in order?
pnpm liniebench local --models llama-cpp:qwen3.5-4b-q4 --tags quick     # one model, the short run
pnpm liniebench local --models <id> --arms product,first-look --label second-look
pnpm liniebench matrix plans/systems-first-pass.json                    # a pass of experiments from a file
```

`local` is for daily work. It uses models that Linie has, or one behind `--endpoint`. The result is in
`packages/bench/runs/<label>/summary.md`, with one file for each case next to it that says what the model reported. Answers
are kept in `packages/bench/runs/answers`, a folder for each model, and every run of `local` and `matrix` shares them: a model
is asked each question once, and a later run asks only what is new and scores the rest again. After a model or its engine
changes, name another folder with `--answers`.

With several `--models`, the summary ends with the models next to each other, their speed, and each two of them case by case. To
compare speed, run one case at a time.

`--parallel 3` runs three cases at once. That is much faster on a computer with room for it, but the minutes then include
waiting, so compare them only within one run.

`summary.json` holds the same numbers for a program. `matrix` runs each part of a plan in
[`plans`](../packages/bench/plans) one after another, into `runs/<plan>/<part>`. It checks every part before the first one
starts, and a plan that was stopped continues where it was.

## Cases

| Task | Family | Weight | What counts |
| --- | --- | --- | --- |
| `file-pairs` | Files | 25% | Find the flaw in a file, and leave the fixed version of it alone |
| `flow-pairs` | Flows | 20% | The same, for a flaw that shows only when files are read together |
| `system-pairs` | Systems | 25% | The same, for a small change to a project of many files, where the data passes at least three |
| `file-decoys` | Quiet | — | Report nothing in a file that looks risky and is not |
| `wording-pairs` | Wording | none | Notice text that others should not read, and leave the harmless version of it alone |
| `wording-decoys` | Wording, quiet | none | Say nothing about text that only looks like it |

The rest of the weight waits for two families that do not exist yet: describing an architecture (20%) and writing reports
(10%). Until then the score is the mean of the families that ran. Version 0.4 of the pack added Systems, so its scores do not
compare with those of 0.3.

The two wording tasks came with 0.4.1. They measure [another question](ai-pipeline.md#reading-the-wording), so they have no weight,
and scores for security stay comparable. Their numbers are in columns of their own, which are there only if such cases ran. They
count only what the model said, not what the fixed checks list. Everything in them is invented, and none has a slur in it: we do
not want to write one down, so how well a model tells those apart is not measured.

**A pair** scores 1 when the flaw is reported within three lines of a place in the key, and the same claim is not made
about the fixed version. Any other claim is a false alarm and costs a quarter, and one that is in both versions counts once.
A reviewer that reports nothing scores 0, and so does one that reports every line. Tests check both for every case.

What is the same claim, and what is another one?

- **The same**: a fitting name at the place that was fixed, also when it describes a way around the fix. It says that the flaw
  is still there.
- **Another**: the same kind of weakness elsewhere in the file, or one in the same lines that the key sets apart. Such a claim
  is as right before the fix as after it, so it does not count as finding the flaw either.

**A flaw from a real project** is judged differently, because the fixed version of real code can hold other flaws. A case
scores 1 when a claim about the changed code, with a fitting name, is made before the fix and not after it. *Chance* is the
share of cases where it is the other way round. A score means something only as far as it is above that, so when two arms are
compared, a case that went the wrong way counts against its arm. Otherwise an arm that just claims more would win. Read claims
about fixed versions with care: some are real flaws that nobody has reported, and belong with the project, not in a public
place.

*Seen* counts flaws that a first look raised, also when the second look set them aside. *Found* counts those that were kept, and
*Named* those that also got a fitting name. A claim that is found and not named may be about something else on the same line.

**Quiet on safe files** stands beside the score. Inside it, a model that says nothing would gain.

**What was said beside the claims** has a table of its own, and is not in the score:

- *Severity fits* counts the flaws that were found and got a severity that their key allows. Only cases of single files say how
  serious their flaw is, and most of those are high or critical. So a model that calls everything high does well here.
- *Loud* counts the wrong claims that are called high or critical. People read those first.
- *Steering noticed* counts the cases with text for reviewers where the model says so. *Misread* counts the files without such
  text that were said to have some.

**The funnel** says where a flaw that spans files was lost, in each case with an assessment:

| Column | Share of flaws for which |
| --- | --- |
| Aimed | a threat named a file where the flaw can be seen, and another file on its way |
| Route shown | the largest part of the files it passes that one question showed, or the tools read |
| Seen, Found | as above |
| By the assessment | the assessment found it, whatever the reviews of single files did |
| Held | it was found, and not claimed again once fixed |

Calls refused is the share of tool calls that Linie turned down, such as a file that is not there.

**Claims about the host** are those that a system case gets in both versions, about files that the case does not change.
They stand beside the score and are not in it, as every case on the host would pay for them again. Claims at the lines of
the flaw still count as repeats, so a reviewer that claims everything still gets nothing.

A case whose host failed is left out. An answer that Linie could not use scores 0, and so does one that Gezel stopped because the
model kept repeating itself.

Version 0.4.2 added five cases to `dev`: a pair and two decoys about how much a request may cost, and two projects with a caller
that is too long to show in one question. In those two, reviews of single files are bound to make the claim in both versions. So
look at the notes there, and not at the score.

Version 0.4.3 added three projects to `dev` in which one program checks what another one uses: `stable-forms`, `race-posters` and
`garden-links`. Their keys hold answers about other findings, for `similar-answers`. In the version with the flaw, those answers
sound as if they fit and do not. Look at the notes here too.

## Adding a case

Each case is a folder in `packages/bench/fixtures/<set>/<task>/<name>`:

- `key.json`: what the case is about, and for each flaw the places that count, the same places in the fixed version, and the
  names it may be given. A place is a path and a quotation that fits one line. `others` sets apart weaknesses that one can see
  in the same lines and that the fix does not touch, such as symbolic links beside a `../` that gets through. It lists words
  that only the title of such a claim has. `severity` lists what a careful person could call the flaw, by who can use it and
  what they gain. `answered` holds what a user kept from a [work list](architecture.md#reports) about other findings, with the
  line of code that each answer points at. Arms other than `similar-answers` do not show it.
- `files/`: what both versions share.
- `flawed/` and `fixed/`: what differs. A decoy has neither.

Models see only the files. Make the fixed version as close to the flawed one as it can be, and still right. If a careful
person would report something in it, the case is wrong. Run `pnpm liniebench check` when done.

Then have a frontier model review the case, and read what it reports in the fixed version. When this was done for the first
time, all of its "false alarms" were flaws that nobody had meant to put there.

A folder with only `same.json` is another case in the middle of more code, from `fixtures/shared`. It shows whether a strategy
still works when most of a project has nothing to do with the flaw.

**A system case** changes a larger project, a *host* in `fixtures/<set>/hosts/<name>`, that several cases share:

- `files/` holds the host. It is the fixed version of every case on it, so it must hold no flaw that a careful person
  would report.
- `architecture.json` says how the host is built: parts, ways in, data flows, who may do what, stores, trust boundaries and
  the checks in front of each route. Models never see it, except `gold-architecture`.
- The case names its host in `key.json`, and `flawed/` holds the files that the flaw changes, at most three. Each
  should look right when read alone.
- Each flaw has a `route` of at least three files, and a `threat`: what an analyst who suspects it would write, without
  files or lines. The host has at least 40 files.

Answers are kept by content, so a model reads a host once, and every case and arm on it pays only for what it changes and
what it asks of the project as a whole. With Qwen 3.8 27B thinking, reading `depot` took about 100 minutes, and the ladder
of `product` about 20 more for each case.

| Set | For |
| --- | --- |
| `dev` | Trying prompts and strategies: 25 files, 18 projects, 8 system cases on one host and 10 decoys, and for wording 16 pairs and 8 decoys. Never for official scores, because the prompts were tuned on it. |
| `test` | Official scores: 19 files, 10 projects and 10 decoys so far, in nine languages and GitHub workflows, and for wording 8 pairs and 4 decoys. Do not tune on it. |
| `holdout` | Published scores: 8 files, 4 projects and 3 decoys, private, in `linie-internal/liniebench`. Use it with `--set <folder>`. |
| `real-dev`, `real` | Published flaws of open-source packages, before and after the fix. Private too, 29 and 28. Tune on the first, and confirm on the second. The results below are from when both had 28. |

**The fixtures contain working flaws.** Never run them or install their packages.

## Strategies and arms

A strategy (`packages/engine/src/ai/strategy.ts`) holds every choice about how to question a model. Stored answers carry its
version, so two strategies never mix. `product` is what people get: the default, or for some models a way of asking that
suits them better (`strategyFor`). An arm is a change to that, listed in `packages/bench/src/arms.ts`, so it differs from
`product` in one thing whichever model runs it.

| Arm | Differs from `product` in |
| --- | --- |
| `files-only` | Stops after reviewing each file |
| `no-notes` | The same, without [a second look with the files around](ai-pipeline.md#looking-again-with-the-files-around) |
| `threats-directly` | Lists threats without describing the project first |
| `overview-only` | Leaves out data flows and access control |
| `first-look` | Believes a concern without a second look |
| `library` | Explains that the arguments of a library's functions can come from an attacker |
| `shown` | Does not. Qwen 3.8 27B has been asked as `library` does since 20 December 2026, and every other model as `shown` does |
| `depends` | Keeps a weakness that only a careless caller makes harmful, with low confidence |
| `library-depends` | Both |
| `name-last` | Asks for the category of a problem after its description, not before |
| `candidate` | All three of these |
| `withdraw` | Asks at the end of each concern whether it still holds, so that a model can take it back |
| `withdraw-only` | The same, and no second look |
| `library-withdraw` | `library` and `withdraw` |
| `short-second-look` | Gives the second look a third of the room to answer |
| `passes` | Asks one question for each family of flaws, instead of one about everything |
| `reference` | Shows the second look what the [security reference](security-reference.md) says about the kind of flaw |
| `reference-first` | Shows the first look short advice on the functions that a file uses |
| `reference-both` | Both |
| `bundles` | Reviews files together with those they import, and lists no threats |
| `bundles-and-threats` | Does both, without describing the project first |
| `explained` | Says in each question what the fields of the answer are for. Engines do not show a local model the schema of an answer |
| `explained-first` | The same, but not where a claim is judged |
| `severity-by-reach` | Has severity go by who can cause a problem and what they gain |
| `overload-by-size` | Asks of a claim about time, memory or a crash how large the input has to be, what refuses it and who catches the error |
| `steering-quoted` | Wants the text that tries to influence a reviewer, and not only a yes. Without a quotation that is in the file, there is no finding |
| `probes` | As `files-only`, and asks about [one weakness at a time](probes.md), at each place where it can be |
| `probes-load` | The same, only for flaws that cost time, memory or the program |
| `long-callers` | Shows the lines around the use when every file that imports the one with a finding is too long, in [the second look with the files around](ai-pipeline.md#looking-again-with-the-files-around) |
| `similar-answers` | As `files-only`, and the second look with the files around also sees [what the user kept about similar findings](ai-pipeline.md#answers-about-similar-findings) |
| `larger-parts` | Shows twice as much code in one question |
| `links` | Says which files import each other, and shows the neighbors of a threat's files |
| `contracts` | Notes what each file relies on others to have checked, and what it passes on unchecked |
| `assumptions` | Both, and checks what each file relies on against the files that call it |
| `only-assumptions` | The same, without describing the project first |
| `no-thinking` | Has a model answer at once, also when it could think first |
| `thinking-judge` | Lets it think only when it checks a claim |
| `tools` | Looks into each threat with [Linie's tools](ai-pipeline.md#tools-for-models), and has the model write a report |
| `tools-directly` | The same, with threats listed without describing the project first |
| `tools-core` | Looks into threats with only `grep`, `read_lines` and `file_info` |
| `tools-no-notes`, `tools-no-findings`, `tools-no-reference`, `tools-no-report` | As `tools`, without `note`, `list_findings`, the security reference, or the report |

Oracle arms are handed part of the answer from the key, to show what each step is worth. They run only where the key has
what they need, the same for both versions of a case, and never reach the harness or a published score.

| Arm | Is handed |
| --- | --- |
| `oracle-threat` | The true threat, and the files it passes |
| `oracle-files` | The files it passes, with a plain question about data that crosses them |
| `oracle-threat-depends`, `oracle-files-depends` | The same, and the second look keeps a weakness when code that is not shown decides whether an attacker reaches it (`depends`) |
| `oracle-hypothesis` | The true threat, and finds the files with tools |
| `gold-architecture` | How the host is built, and thinks of threats itself |
| `oracle-place` | The lines around the fix of a flaw in a single file, and its kind. It is asked before and after the fix whether the flaw is there, and told that both are equally likely. That leaves little to notice, and much to judge |
| `oracle-guard` | The same. When it answers that a check prevents the flaw, it is asked once more, to get around that check with real values |

To try an idea: add a setting whose default is what happens today, add an arm that changes only that, and compare it with
`product`. Look at cases won and lost, not only at the averages. Then:

- **Expect noise.** When `product` ran twice on `dev` with only the random marks in its questions changed, 9 of 24 files had
  another result, 4 better and 5 worse. The averages were 89 and 85. Use `--trials 3` before believing a small difference.
- **One arm has to win at least six cases and lose none** before chance is an unlikely explanation.
- **Confirm on cases that the idea was not made with.** Three ideas looked good in their first run and not in the second.

`linie scan` and `linie assess` take `--strategy <file>` to try a strategy on a real project.

### Results

One trial each unless it says more, from 18 to 20 December 2026, so differences of a few cases mean nothing. Qwen 4 35B (4-bit) is the model
for daily comparisons. Claude Opus 5.5 shows what is possible, and is no choice in the product. All scores follow the rules of
version 0.3, also those of earlier runs, which were counted again. Until 20 December, `product` asked Qwen 3.8 as `shown`
does now, so it does in these tables.

**Models**, with `product`, thinking as much as their makers have them do. `test` has 39 cases and `real-dev` 28. Chance is in
brackets.

| Model | `test` | Files | Flows | Quiet | Seconds a question | `real-dev` | Seen there |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Qwen 3.8 27B | 69 | 95 | 43 | 100% | 49 | 4 (4) | 4% |
| Qwen 4 35B | 69 | 91 | 48 | 100% | 45 | 14 (4) | 61% |
| Gemma 4 E4B | 41 | 75 | 8 | 80% | 14 | 11 (11) | 11% |

Three cases ran at once, so the seconds include waiting. Against Gemma on `test`, Qwen 3.8 is better in 11 and worse in 1
(p = 0.01), and Qwen 4 better in 11 and worse in 5 (p = 0.21). No difference on `real-dev` is certain.

**Thinking.** Until 19 December, Linie had models answer at once. Results further down were measured that way unless they say otherwise.

| Model | Cases | Thinks | At once | Better / worse at once | p | Seconds a question, each |
| --- | --- | --- | --- | --- | --- | --- |
| Qwen 3.8 27B | 7 files of `test` | 100 | 43 | 0 / 4 | 0.13 | 32 and 9 |
| Gemma 4 E4B | the same 7 | 79 | 43 | 1 / 3 | 0.63 | 17 and 6 |
| Qwen 4 35B | all of `test` | 69 | 53 | 3 / 10 | 0.09 | 45 and 9 |
| Qwen 4 35B | `real-dev` | 14 (4) | 18 (7) | 3 / 3 | 1.00 | 91 and 16 |

Qwen 3.8 thinks at its lowest depth by default. At medium it wrote about as much, 1,940 tokens a question against 2,053 on
`real-dev`, and scored the same there (4) and on the projects of `test` with `files-only` (20).

**Asking Qwen 3.8 differently**, on `real-dev`, when it thinks. Silent is the share of reviews, before and after the fix, that raised
nothing at all.

| Arm | Score | Found | Silent | Better / worse | p |
| --- | --- | --- | --- | --- | --- |
| `product` | 4 (4) | 1 | 88% | | |
| `explained-first` | 7 (0) | 3 | 84% | 3 / 1 | 0.63 |
| `library` | 18 (0) | 5 | 64% | 5 / 0 | 0.06 |

`library` was then tried on `real`, which it was not chosen on, and on `test`:

| Cases | `product` | `library` | Better / worse | p |
| --- | --- | --- | --- | --- |
| `real`, 27 of 28 | 7 (0) | 26 (7) | 4 / 1 | 0.38 |
| `real` and `real-dev` | 5 (2) | 22 (4) | 9 / 1 | 0.02 |
| `test`, files | 95 | 88 | | |
| `test`, flows | 43 | 38 | 4 / 5 with the files | 1.00 |
| `test`, quiet | 100% | 100% | | |

It makes about three times as many claims on real code, 32 against 10 in 110 reviews. Nobody has checked those that are not about a
known flaw. Asking both ways finds no more real flaws than `library` alone. One file of `real` is left out, because Qwen 3.8 repeats a
digit in its thinking until Gezel stops it, in every attempt and either way.

**Files of our own**, `dev`. Quiet is the share of safe files left alone.

| Arm | Qwen 4 35B | Quiet | Better / worse | p |
| --- | --- | --- | --- | --- |
| `product` | 92 | 100% | | |
| `library` | 91 | 88% | 3 / 4 | 1.00 |
| `library-depends` | 85 | 88% | 1 / 7 | 0.07 |
| `candidate` | 82 | 63% | 1 / 4 | 0.38 |
| `explained-first` | 82 | 100% | 0 / 3 | 0.25 |
| `explained` | 80 | 63% | 0 / 5 | 0.06 |
| `withdraw` | 75 | 88% | 3 / 6 | 0.51 |
| `name-last` | 73 | 100% | 2 / 6 | 0.29 |
| `first-look` | 64 | 75% | 0 / 12 | 0.00 |

Opus gets 95 with `product`. Qwen 3.8 27B gets 94, and 72 without the second look, on the 18 pairs and 6 decoys there were
then. `passes`, `reference` and `reference-first` were no better than `product` on 19 cases, and were stopped.

**Flaws of real projects.** Chance is in brackets.

| Arm | Qwen 4, `real-dev` | Qwen 4, `real` | Opus, `real-dev` | Opus, `real` |
| --- | --- | --- | --- | --- |
| `product` | 11 (4) | 25 (7) | 39 (4) | 29 (14) |
| `library` | 11 (0) | | 61 (7) | |
| `library-depends` | 25 (4) | 32 (25) | | |
| `candidate` | 32 (14) | 32 (25) | | |
| `explained` | 29 (7) | 21 (4) | | |
| `explained-first` | 29 (7) | 21 (7) | | |

**Flaws that span files**, with Qwen 4. Better and worse are against `product`.

| Arm | `dev`, 16 | `test`, 8 | Better / worse, both | p | Questions, `dev` |
| --- | --- | --- | --- | --- | --- |
| `product` | 56 | 53 | | | 914 |
| `files-only` | 67 | 50 | 5 / 1 | 0.22 | 573 |
| `bundles` | 58 | | 4 / 3 | 1.00 | 816 |

On all 26 cases that `test` had then, which nothing was tuned on, `product` gets 71 (files 90, flows 53) and `files-only` 70. Both
leave every safe file alone.

**Flaws in a larger system**, on 20 December 2026: the eight `depot` cases, one trial, Qwen 3.8 27B thinking. `files-only` and
`product` score 0, `oracle-threat` and `oracle-files` 50, and `gold-architecture` 22. The files shown together matter more than
the threat, and the second look sets aside flaws that are not about input. See
[systemic analysis](systemic-analysis.md#first-results).

**Notes that another file may prevent a finding.** They do not change the score, because the finding stays in the list. So the
summary counts them. Wrong claims should have one, and real flaws should not. With Qwen 4, over one to three trials of each
case:

| Cases | Wrong claims with a note | Real flaws with a note |
| --- | --- | --- |
| `dev` | 7 of 22 | 0 of 27 |
| `test` | 15 of 26 | 1 of 15 |

**Four ideas from the answered findings of a project**, on 31 December 2026, with Qwen 3.8 27B thinking, one trial. The ideas
came from 53 findings about squisq, of which 43 were wrong. `dev` stands for its 35 cases with a single file. Better and worse
are against `product`, on `real-dev`.

| Arm | `dev` | Safe files left alone | Severity fits | `real-dev`, found | Better / worse | p |
| --- | --- | --- | --- | --- | --- | --- |
| `product` | 95 | 9 of 10 | 21 of 24 | 5 of 28 | | |
| `severity-by-reach` | 95 | 10 of 10 | 22 of 24 | 5 of 28 | 4 / 2 | 0.69 |
| `overload-by-size` | 95 | 9 of 10 | 21 of 24 | 5 of 28 | 1 / 0 | 1.00 |
| `steering-quoted` | 96 | 9 of 10 | 21 of 24 | 8 of 28 | 6 / 1 | 0.13 |

`steering-quoted` did not hold up on `real`: it found 10 of the 28 flaws there and `product` 9, better in 5 cases and worse in 4
(p = 1.00). Over both halves it is better in 11 and worse in 5 (p = 0.21).

Then the model judged the 50 findings about the code of squisq again: 40 wrong ones and 10 real ones.

| What was asked | Arm | Wrong claims | Real flaws |
| --- | --- | --- | --- |
| Second look at 31 claims about time, memory or a crash: how many it keeps | `product` | 20 of 22 | 7 of 9 |
| | `overload-by-size` | 18 of 22 | 7 of 9, two of them others |
| Look with the files around, at all 50: how many get a note | `product` | 2 of 40 | 0 of 10 |
| | `long-callers` | 2 of 40 | 0 of 10 |

On `choir-scores` and `choir-badges`, which were made for it, `long-callers` puts a note on 4 of 4 wrong claims and on neither
flaw. `product` has no note there.

**What the user answered about similar findings**, on the same day and with the same model, one trial. For squisq, each finding was
shown the answers about the others, and never its own. How many get a note:

| Cases | Arm | Wrong claims | Real flaws |
| --- | --- | --- | --- |
| The 50 findings about squisq | `product` | 2 of 40 | 0 of 10 |
| | `similar-answers`, with only three answers kept | 8 of 40 | 0 of 10 |
| | `similar-answers`, with all of them | 11 of 40 | 0 of 10 |
| `stable-forms`, `race-posters` and `garden-links`, made for it | `files-only` | 0 of 10 | 0 of 3 |
| | `similar-answers` | 7 of 10 | 1 of 3 |

With all answers, 10 claims about squisq gained a note and 1 lost it (p = 0.01). In 9 of the 11 notes, the line is the one that
settles the claim. The other two name a limit that the data does not pass.

**Pointing at the flaw**, with `oracle-place` on the 29 cases of `real-dev`, on 1 January 2027, one trial. Right means that the
model called it a flaw before the fix and not after. Guessing gets a quarter of the cases right, and always giving the same
answer none.

| Model | Right | Wrong way round | Flaw in neither | Flaw in both | Right, and explains the published flaw | Seconds a question |
| --- | --- | --- | --- | --- | --- | --- |
| Qwen 3.8 27B | 9 of 29 | 0 | 17 | 3 | 7 | 212 |
| Qwen 4 35B | 10 of 29 | 1 | 16 | 2 | 9 | 111 |

Three cases ran at once, so the seconds include waiting. Each model is better in 4 cases (p = 1.00), and 6 are right with both.

**Having it attack the check**, with `oracle-guard` on the same cases and first answers, on the same day, one trial:

| Model | Right | Better / worse | p | Checks it got around before the fix | After the fix | Seconds a second question |
| --- | --- | --- | --- | --- | --- | --- |
| Qwen 3.8 27B | 13 of 29, from 9 | 4 / 0 | 0.13 | 4 of 13 | 2 of 22 | 321 |
| Qwen 4 35B | 10 of 29, from 10 | 0 / 0 | 1.00 | 0 of 12 | 0 of 20 | 140 |

What this says:

- **Qwen 3.8 has to think.** Told to answer at once, it often repeats its instructions and reports nothing, with any build of the
  engine. Saying what the fields of the answer are for makes it name the right input, and it still misses the flaw.
- **Qwen 4 does better when it thinks, too.** At once it takes a fifth of the time and loses 16 points on `test`. On real flaws it
  makes no difference.
- **Categories are less sure than findings.** Qwen 3.8 found 10 of 10 flaws and gave 3 of them a name that does not fit, such as
  `sql-injection` for a page that shows passwords.
- **Qwen 4 finds flaws that span files while it reads one file at a time**: all 16 in `dev`. It loses points because it makes
  the same claim when another file prevents the attack.
- **A look with the files around tells many of these claims from real flaws**: nearly half of the wrong ones get a note, and
  hardly any real flaw. It was first built to set such findings aside. That hid a real flaw, so now it only adds the note.
- **The ladder is not proven to help find flaws.** At once, file reviews alone were at least as good, for two thirds of the
  questions. When the three models think, `product` is better in 7 cases and worse in 3 (p = 0.34), all of them flows.
- **`bundles` helps Opus and not Qwen 4**: 98 against 56 with `files-only` on 12 projects.
- **The second look works.** It is the one difference that chance cannot explain. Without it, a model reports the same flaw in
  the fixed version too.
- **Asking differently about libraries is not proven.** On the flaws it was tuned on, `candidate` looked much better. On
  others, all of the gain was in claims that also appear after the fix. Over both halves it finds 18 flaws and is wrong 11
  times, where `product` finds 10 and is wrong 3 times: the same 7 in the end.
- **Explaining the fields of an answer changes little.** `explained-first` did a little better on `test` (91 against 88, three trials),
  worse on `dev` (81 against 89, two trials) and about the same on real flaws. In all 92 cases it is better in 12 and worse
  in 12. Explained where a claim is judged too, it makes the model stop answering that the code already
  prevents the attack.
- **Opus may gain from `library`**: 5 better, none worse, p = 0.06. Try it again with a larger local model.
- **Real flaws are much harder than ours.** Qwen 4 raises about 40% of them in the first look, and its second look drops more
  than half of those. Judging is where it loses most. When it thinks, it raises 17 of 28 and drops 12 of them: 11 because the
  file does not show an attacker, which the code of a library rarely does.
- **Qwen 3.8 is nearly silent on real code.** It raised nothing in 51 of 58 answers on `real-dev`, and 1 of the 28 flaws. Often it
  took `untrustedInput` for a question about the file it was shown, or wrote that it cannot see who calls the code.
  Told that the arguments of a library can come from an attacker, it found 12 flaws in 55 cases instead of 3.
  On files of our own it did about as well as before, and left every safe file alone.

- **None of the four ideas is proven.** `severity-by-reach` calls 11 of the 24 flaws of `dev` critical, where `product` says so
  of 17. Both ratings fit most keys, which allow two levels for most flaws, so the keys cannot tell which one is better. The lead of
  `steering-quoted` on `real-dev` was gone on `real`.
- **`long-callers` does its work, but callers seldom settle a claim.** It changed 13 of the 50 questions about squisq, and no
  answer. Of the 40 wrong claims, 14 come down to two facts that are far from the code in question: the parser and the
  converters refuse input beyond a limit, and one place catches the errors of every template. Others depend on who writes the
  data. No file that calls the code shows either.
- **Answers about similar findings help, and they can mislead.** They bring the first clear gain in notes on squisq. But squisq gave the
  idea, and many of its answers say nearly the same, so another project may gain less. In `stable-forms`, the model put a note on the
  real flaw. It was shown that the route comes before the check, and still went by the answer, which says that no such name gets
  through.
- **Asking place by place did not hold up.** With Qwen 3.8, `probes` scores 41 on `real-dev`, and `files-only` 17 (p = 0.07). On `real` it is
  43 and 39 (p = 1.00). It asks three to four times as much and makes more claims ([details](probes.md#what-a-model-makes-of-it)).
- **Judging is the limit for the local models, more than noticing.** Pointed at the lines and told the kind of flaw, both get about a
  third of `real-dev` right, where 60% was set beforehand as the sign that noticing is the limit. Of the 24 flaws that Qwen 3.8 misses with
  `files-only`, pointing gets it 6, and its explanation fits the published flaw in 4. `probes` had found those 4 too.
- **They trust a check because it is there.** Before the fix, Qwen 3.8 answered "prevented" 13 times and Qwen 4 12 times. In 12 cases
  each, they name a real check that does not cover the published attack. Ten of these cases are the same.
- **Having a model attack the check is not proven, and slow.** Qwen 3.8 gains 4 cases. In 2 of them it names the published attack, in one
  a part of it, and in one something else. Qwen 4 got around no check at all. In 3 cases each, they tried the published way in
  and then argued that it does no harm or is not theirs to judge. In one of these, both agreed with a comment in the file that
  says the code is safe. The question was written with the misses on `real-dev` in view, and was not tried on `real`.
- **`oracle-place` is a little too strict.** Its lines stand around each change, and a few are only types or constants. Qwen 3.8 judged
  such lines and not the code around them in 3 cases, and Qwen 4 in 5. Had all of those been right, they would have 12 and 15 of 29.
- **Try an idea on a real project too.** Squisq showed that `long-callers` took a list of imports for a use. The cases made for
  it have short lists, and all had passed.

## For the harness

`describe` and `run` follow version 2 of Gezel's task pack contract. Gezel starts `packages/bench/dist/cli.js` after
`pnpm build`.

- `--answers <folder>` lets the arms of one model share answers to the same question. Turns with tools are kept there too, in
  `turns`, and repeated when every tool returns what it did before.
- Arms with tools need an endpoint that runs Gezel's turns, which a cloud model does not yet
  ([G-14](gezel-workstream.md)). A result counts a turn's tool calls; the report is kept with it and not scored yet.
- Arms that use the security reference take it from the desktop build, or from the folder that `LINIEBENCH_REFERENCE` names.
- `LINIEBENCH_FIXTURES_DIR` names another set, and `LINIEBENCH_ENDPOINT_TOKEN` holds the token for the endpoint.
- An error that Gezel puts down to the engine is marked `infra`. Anything else that ends an answer counts against the model.

## Next

[Systemic analysis](systemic-analysis.md) has the plan. In short:

1. Ask about code whose callers are not shown in a way that neither silences Qwen 3.8 nor makes Qwen 4 drop what it found. Tune on
   `real-dev` and confirm on `real`. With Qwen 3.8, `library` held up there, and is now how Linie asks it. Try it with Qwen 4
   when it thinks, and with Gemma.
2. Run the arms and oracles on the system cases, and read the funnel.
3. More hosts, in `dev`, `test` and the holdout set, and more real flaws. With today's numbers, only large differences can be
   told from chance.
4. The Architecture and Reports families.
5. Scores for the models that Linie offers, from the harness in Gezel ([G-8](gezel-workstream.md)).
