# Asking about one weakness at a time

How Linie can go through the [CWE list](https://cwe.mitre.org) with a model: it finds the places in the code where a weakness can be,
and has the model answer for each of them. This is off: it found more flaws in the cases it was tuned on, and
[hardly any more in others](#what-a-model-makes-of-it), for three times the questions. Written on 31 December 2026, measured on 1 January 2027.

## Why

A model that reads a file and is asked what is wrong with it often says nothing. Of 28 published flaws in `real-dev`, Qwen 3.8 27B
found 5. The second look threw out 3 more, and 20 were never mentioned. So most are lost because the model does not notice them, and not
because it judges them wrong. The slow pattern in squisq was one: the model had read the file.

A probe takes the noticing away from the model:

1. **Linie finds the places**, such as each regular expression whose time grows faster than the text, or each line that unpacks something.
2. **The model gets one question** about one weakness, how it goes wrong, what settles that a place is fine, and a list of line numbers.
3. **It answers for every line**: what comes in, what stops it, and then a verdict. Linie keeps the verdict for each place, also when there
   is no answer.
4. **What it calls a flaw gets a second look**, like any other concern, and becomes a finding if it holds.
5. **Repeats become one finding.** The same weakness in the same function is one finding that lists every line. Under a broad name, such as
   denial of service, only claims of one probe are put together, and slow patterns never are.

This differs from [handing the model a list](finding-flaws.md#do-not-hand-the-model-a-list), which we measured and which did not help. There,
the model still had to find the place.

## The probes

Each is an entry in [`catalog.ts`](../packages/engine/src/ai/probes/catalog.ts), with the full question. The ways in which each goes wrong
come from published advisories. The share is how many of the 459 advisories in [the table of weaknesses](finding-flaws.md#what-is-covered)
have one of its numbers. One can count for several probes, and 418 of them (91%) count for at least one.

| Probe | CWE | Share | Where Linie asks | What the model has to find out |
| --- | --- | --- | --- | --- |
| `slow-patterns` | 1333 | 4% | Regular expressions that Linie worked out to be slow, with how fast the time grows | Whether long text from outside gets there. Not whether the pattern is slow |
| `unlimited-work` | 400, 401, 405, 407, 770, 789, 834, 835 | 16% | Memory set aside, data collected, loops without an end, page sizes from a request | Who decides how much, and what the limit is |
| `deep-nesting` | 674 | 2% | Functions that call themselves | Whether input decides how deep it goes |
| `decompression` | 409 | 1% | Zip, gzip, tar, brotli and the like being unpacked | Whether the bytes that come out are counted, and not the size that the file claims |
| `crash` | 248, 476, 754, 755 | 6% | Handlers of events and messages, `JSON.parse`, promises that nobody waits for | Who catches the error |
| `database-queries` | 89, 564, 943 | 3% | Queries put together from text, raw queries, sorting by a variable, filters taken from a request | Whether each value is a parameter, each name comes from a list, and an object can stand where a text is meant |
| `commands` | 77, 78, 88 | 6% | Other programs being started | Whether there is a shell, and whether a value can be taken for an option |
| `code-and-templates` | 94, 95, 470, 913, 1336 | 7% | `eval`, templates made from text, modules loaded by a name that is worked out | Who writes that text |
| `web-pages` | 79, 80, 83, 116 | 10% | HTML set from a value, links and attributes from a value | Whether it is escaped for the spot where it stands, and whether `javascript:` is refused |
| `file-paths` | 22, 23, 36, 73 | 6% | Files opened, and paths joined, by a name that is not fixed | Which part comes from outside, and whether the check is made on the final path |
| `archive-entries` | 22, 59, 61 | 7% | Names of entries in an archive | What keeps each entry, and each link, in its folder |
| `outgoing-addresses` | 918 | 3% | Requests, sockets, name lookups, redirects that are followed | Who chooses the host, and whether what is checked is what is connected to |
| `rebuilt-objects` | 502, 1321 | 5% | pickle, YAML, `torch.load` and others that build objects | Who wrote the data |
| `object-keys` | 915, 1321 | 5% | Properties set by a variable name, objects merged, whole bodies taken over | Whether `__proto__`, or a field such as `role`, can come from outside |
| `xml-documents` | 611, 776 | 0% | XML being read | Whether entities are followed |
| `uploads` | 351, 434, 646 | 1% | Files that somebody uploads | Whether the type and name that the sender gives are believed |
| `who-is-asking` | 287, 288, 290, 306, 1188 | 7% | Routes, handlers and tools, and settings that turn a check off | Which place lacks the check that its neighbors have |
| `who-may-do-it` | 269, 284, 285, 639, 862, 863 | 10% | Numbers of things, users and accounts taken from a request | Whether the thing belongs to who asks |
| `other-sites` | 346, 350, 352, 601, 942, 1385 | 5% | Messages between windows, WebSockets, CORS, redirects, servers on this computer | Whether another website can use it |
| `passwords` | 256, 257, 521, 522, 598, 759, 916, 1392 | 1% | Passwords being compared, stored, hashed or passed on | How it is kept and compared, and where else it goes |
| `tokens-and-signatures` | 208, 345, 347, 384, 613, 640 | 3% | JWT, HMAC, webhooks, reset tokens | Whether a forged, old or missing one is refused |
| `weak-cryptography` | 295, 326 to 330, 338, 1204 | 2% | `Math.random`, MD5, ciphers, certificate checks | What it is for. Most uses protect nothing |
| `secrets-in-output` | 200, 209, 215, 497, 526, 532 | 5% | Logs, answers with errors, the environment handed on | What is in it, and who sees it |
| `outgoing-data` | 201, 319, 359, 506 | 1% | The same requests as `outgoing-addresses` | Which host gets what, and whether that fits what the code is for |
| `code-from-elsewhere` | 353, 427, 494, 829 | 2% | Programs and packages being fetched and run | What proves that it is the right one |
| `check-then-use` | 362, 367, 377 | 1% | A file, an address or a balance that is checked and then used | Who can change it in between |
| `guards` | 20, 178, 184, 185, 436, 693, 1287 | 9% | Functions and lists that check, clean or refuse | An input that gets through and still does harm |

### Two kinds of proof

The usual second look asks for the line where data from outside comes in. For a password that is stored as it is, there is no such line, and
[we saw](systemic-analysis.md) that the second look throws such flaws out. So each probe says what makes a claim real: that `input` gets
there, or that the `code` does it. For the second kind, the second look asks whether the code does what the claim says and whether somebody
gains from it.

### Growth of slow patterns

The fixed check `slow-regex` reports patterns that a few dozen characters can stall, and passes over those that take the square of the
length. A long text is slow for them too, but every project is full of them, and most only ever see a short line. So the probe lists them
with how fast the time grows, and the model finds out what gets there. The second look is told too that the growth is certain. Before, it
argued that the pattern in squisq is fast, and threw out a claim that was right. Of 18 advisories about slow patterns, 12 are about a square or
another power, and 2 about more than that.

## What we know so far

### Where Linie asks

These numbers say whether Linie asks at the right place, and nothing about the answers. A flaw counts as reached when
a probe with a fitting category asks within three lines of it, as the [benchmark](liniebench.md) counts a finding.

| Cases | Flaws | Reached |
| --- | --- | --- |
| `dev`: our own | 54 | 54 |
| `real-dev`: published | 29 | 20 |
| `real`: published | 28 | 15 |

- **Count on about half.** The patterns were changed with `dev` and `real-dev` in view. That took `real-dev` from 15 to 20, and `real` only
  from 14 to 15. More patterns will not get much further.
- **What is not reached has no sign on the line**: a cache whose keys collide, a slot that is never given back, a check that was
  forgotten in one of two places.
- **It roughly doubles the questions.** Without test files, that is 429 more for the 303 files of Linie and 1,566 more for the 1,402 files of
  squisq, before the second looks. About half of the files have no such place.
- **Places without an answer are kept.** Beyond 40 of one kind in a file, the rest are marked as not asked. The app does not show this yet.

### What a model makes of it

Qwen 3.8 27B, one trial, all 27 probes against `files-only`:

| Cases | Arm | Score | Found | Chance | Safe files left alone | Questions |
| --- | --- | --- | --- | --- | --- | --- |
| `dev`, 35 files | `files-only` | 92 | 23 of 25 | – | 9 of 10 | 87 |
| | `probes` | 94 | 24 of 25 | – | 8 of 10 | 221 |
| `real-dev`, 29 files | `files-only` | 17 | 5 of 29 | 3% | – | 88 |
| | `probes` | 41 | 12 of 29 | 7% | – | 350 |
| `real`, 28 files | `files-only` | 39 | 11 of 28 | 18% | – | 82 |
| | `probes` | 43 | 12 of 28 | 18% | – | 260 |

The numbers on `dev` and `real-dev` are from after two changes that the first run led to: what the second look is told about slow
patterns, and putting repeats together. Before, `probes` had 90 and 38. `real` was run once, after the changes, and nothing was tuned on it.

- **The gain on `real-dev` did not hold up on `real`.** On `real-dev` it is better in 7 cases and worse in 1 (p = 0.07). On `real` it is better
  in 1 and worse in none (p = 1.00), and that one names another weakness at the same place. Both name 9 of the 28 published flaws there.
- **Both sets together do not settle it.** It is better in 8 and worse in 1 (p = 0.04), but the probes were tuned on half of these cases.
  Without the 3 that name another weakness, it is 5 and 1 (p = 0.22).
- **Asking at a place is often not enough.** On `real`, 7 of the flaws that `files-only` missed had a fitting question, and 1 was found. On
  `real-dev` it was 7 of 16. The other 10 on `real` had no fitting question.
- **Our own cases are too easy to show a gain.** It is better in 1 and worse in 2. The flaw that only `probes` found was reported by
  `files-only` too, five lines away, which is too far to count.
- **It says more.** There are 4 wrong claims on `dev` instead of 2. Over both versions, there are 46 claims
  instead of 16 on `real-dev`, and 48 instead of 25 on `real`. Nobody has judged the ones that are not about the published flaw.
- **Of the 17 flaws that it missed on `real-dev`, 8 had no fitting question.** In 8 more, the model did not call the place a flaw. One was called a
  flaw for the wrong reason and dropped.

### Slow patterns alone

With `slow-patterns` as the only probe, `dev` stays at 23 flaws and 26 claims, for 1 more question. On `real-dev` it finds 6 flaws instead of
5, for 11 more questions and 6 more claims. The sixth is the squisq case, whose pattern the fixed check reports too. Only 5 of the 118 files
there hold a slow pattern, so they say little about false alarms.

So we took 30 files of squisq and Linie at random, out of 110 that hold squares and nothing faster. A reader judged their 54 places before the
model did, from the code and the limits around it:

| Can a long text from outside get there? | Places | Reported | Left alone |
| --- | --- | --- | --- |
| Yes | 35 | 32 | 3 |
| Only in theory, or for about a second | 7 | 4 | 3 |
| No | 12 | 5 | 7 |

- **The model judges this well.** Of the 41 that it reported, 32 can be reached. In a plain list of all 54, it would be 35.
- **It does not say which ones matter.** It called 37 of the 41 medium. Most clean up spaces at the end of a text, and need tens of thousands
  of spaces in one place.
- **It costs too much to be on for everybody.** The 30 files took 76 questions and 74 minutes. All 110 would take four to five hours and bring
  about 150 findings. So it is for somebody who wants to look for this on purpose.

## Trying it

A `--strategy` file turns on the probes that it names:

```json
{ "review": { "probes": ["slow-patterns", "decompression", "passwords"] } }
```

In [Liniebench](liniebench.md), `probes` turns on all of them, and `probes-load` the first five. This compares them with `files-only`:

```
pnpm liniebench matrix plans/probes-qwen38.json
```

Look at three things: flaws found, false alarms on the safe files, and which verdict the places near a missed flaw got. A `harmless` there
means that the model judged wrong. No place there means that Linie did not ask.

## Adding or changing a probe

- **Ask what a person would have to find out**, and say what settles it. Leave out what Linie can work out itself.
- **Take the ways it goes wrong from advisories.** The articles about a CWE explain the weakness, and not how to recognize it.
- **Rather ask at too many places than too few.** The model only sees the ones in the list. But each ten cost a question.
- **A pattern gets hostile lines** of up to 2,000 characters. `places.test.ts` tries all of them on such lines, and needs an example for each
  probe, with code that looks alike and is left alone.
- **Tune on `dev` and `real-dev`**, and confirm on `real`.

## Not built

- **Other files.** A probe sees one file. When the model answers `not shown`, the next step is to show it who calls the function. The data
  flows of the [whole-project steps](ai-pipeline.md#the-ladder) cannot do that yet: a model writes up to ten of them, with files and
  without lines.
- **Every function instead of every pattern**, for the half that no pattern reaches. Linie would list the functions of a file, and the model
  would have to say for each what it relies on.
- **A list of all hosts.** `outgoing-data` asks about requests in one file. For installed packages, a list for the whole project would say more:
  which package contacts which host, and which host is new since the last version. In the 1,092 packages installed for squisq, 60 make requests
  and 97 name a host, 122 hosts in all. That is few enough to judge each of them.
