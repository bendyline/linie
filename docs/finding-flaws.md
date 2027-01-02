# Which flaws Linie looks for

What Linie can find today, what it misses, how to choose what to add, and what to do when it has missed something. Written on
31 December 2026, after someone reported a slow regular expression in [squisq](https://github.com/bendyline/squisq), a project of
ours that we had reviewed with Linie. A model had read the file and said nothing about it, and no fixed check looked for such patterns.

## Three ways to find a flaw

| Way | Good at | Bad at |
| --- | --- | --- |
| [Fixed checks](scan-pipeline.md#built-in-checks) | What the text of one file shows by itself. Every file is checked, with the same answer each time and in little time | Where a value comes from, and who may do what |
| [A model reads each file](ai-pipeline.md#file-review) | What the code means, and whether data from outside gets there | Working something out exactly, such as how long a pattern takes. The answers also vary |
| [The whole project](ai-pipeline.md#the-ladder) | Flaws that no single file shows | Small models rarely get that far. See [systemic analysis](systemic-analysis.md) |

If the text of a file settles the question, write a fixed check. It costs next to nothing to run and forgets no file. The model
sees what the fixed checks found in a file, so it can still say whether outside data gets there.

## What is covered

The share is how many of 459 advisories have a weakness of that kind: those for npm packages from September to December 2026 that
GitHub rated high or critical, as the [knowledge repository](https://github.com/bendyline/knowledge) holds them. One can count in
several rows. Cases are the flaws in the public sets `dev` and `test` of [Liniebench](liniebench.md) that may be given that category.

| Weakness | Share | Fixed checks | Category for the model | Cases |
| --- | --- | --- | --- | --- |
| Slow or endless work, too much memory (CWE-400, 770, 1333) | 20% | `slow-regex`, `slow-regex-long-text`: JavaScript | denial-of-service | 3 |
| Input that becomes a command, code or a template (78, 94, 1336) | 12% | `shell-command`, `dynamic-code`, `text-becomes-command` in GitHub workflows | command-injection, code-injection, template-injection | 10, 10, 3 |
| No check of what someone may do (862, 863, 639) | 11% | | missing-authorization | 26 |
| Cross-site scripting (79) | 10% | | cross-site-scripting | 6 |
| A guard that is easy to get around (184, 693, 20) | 9% | `address-part`, `script-address`, `removed-once`, `incomplete-escaping`, `wide-range`: JavaScript | none of its own, mostly missing-input-validation | 29 |
| Paths and links that lead out of a folder (22, 59) | 7% | `request-in-path`, `path-start`: JavaScript | path-traversal | 11 |
| No check of who is asking (287, 306) | 7% | | missing-authentication | 18 |
| Data shown to the wrong person (200, 209, 532) | 6% | `copies-whole-environment` | data-exposure | 16 |
| A crash on input that nobody expected (248, 754) | 6% | | none of its own | |
| Prototype pollution (1321) | 5% | | none of its own | |
| Requests from other sites, redirects (346, 352, 601) | 4% | | none of its own | |
| Weak cryptography (327, 295, 338) | 4% | `unchecked-certificate`, `predictable-secret` | weak-cryptography | 7 |
| Requests to internal systems (918) | 4% | `request-in-path`: JavaScript | server-side-request-forgery | 6 |
| Harmful code, and packages from elsewhere (506, 829) | 3% | All of `code/`, `autorun/`, `dependency/`, `unicode/`, `injection/` and `workflow/` | malicious-behavior | 1 |
| Input that changes a database query (89) | 3% | `sql-text` | sql-injection | 5 |
| Two programs that read the same input differently (436, 444) | 2% | | none of its own | |
| Two things at the same time (362, 367) | 1% | | race-condition | 2 |
| Loading data that can run code (502) | 1% | `unsafe-loading`: Python | unsafe-deserialization | 3 |
| Secrets in the code (798) | rare | All of `secret/`, and [Gitleaks](scan-pipeline.md#other-scanners) | hardcoded-secret | 2 |

Another 15% fit none of these rows. The shares are for libraries, because that is what advisories are about. In the code of an
application, missing checks of who may do what weigh more.

A row with a check is not a solved one. Most checks recognize only the plainest form, and a category is only a name that the model may
use. How often it finds a flaw is what the benchmark says.

### Known gaps

- **Slow regular expressions in other languages.** Python, Java, PHP and others have the same problem. In JavaScript,
  [some patterns are passed over](scan-pipeline.md#slow-regular-expressions), above all those that only take the square of the length.
  Of 18 advisories about slow patterns, 12 are about a square or another power. The probe `slow-patterns` lists those, also in Python,
  and has a model find out what gets there ([probes](probes.md)).
- **Most guards that fail do so in their logic**, which no fixed check sees. We read the 42 advisories behind the 9%. Many are ways out of
  one sandbox. We tried [our checks](scan-pipeline.md#guards-that-are-easy-to-get-around) on nine packages with a published flaw, and they
  find it in four. We had those nine in view while we wrote them, so expect less of new ones. One thing that they miss is a path check
  that lets something in instead of refusing it.
- **No fixed check** for prototype pollution, and for cross-site scripting only where a guard fails. They are in 5% and 10% of the
  advisories.
- **No category** for prototype pollution, for a crash on unexpected input or for a guard that lets something through. A model has to file
  them under something else, so we cannot count how often it finds them.
- **Few public cases** for slow and endless work, though it is the largest group.
- **The security reference has no article on slow regular expressions in JavaScript.** CodeQL keeps those with its advice on performance,
  which the knowledge repository does not take. It has them for Python, Java, C#, Ruby and Swift.

## Where ideas for checks come from

Three sources answer three different questions:

1. **Advisories say what matters.** Count which weaknesses come up in the kind of software that people scan, and how serious they are.
   Do it again now and then, because it changes. Then read some, with the code before and after the fix. A share says little about what a
   check could find, and advisories show mistakes that no list has: comparing only how a path starts is not among CodeQL's checks for
   JavaScript.
2. **CWE is the map.** It gives each kind of weakness a number, which joins advisories, our findings and the articles in the
   [security reference](security-reference.md). It does not say how to recognize one. CWE-1333 explains why a pattern can be slow, and not
   which patterns are.
3. **The help of CodeQL says what to look for.** Most articles show bad code next to good code, and name the CWE. Take the idea
   from there and write our own check.

Then ask of each idea: does the text of one file settle it? How often would the check be wrong? Would the user do something about it?

### Candidates

None of these is decided. They are CodeQL's checks for JavaScript that it calls precise and that do not follow data through a program,
so a fixed check may get far with them. Left out are those that we have.

| Group | CodeQL's names |
| --- | --- |
| Tokens, cookies and settings | `jwt-missing-verification`, `missing-token-validation`, `clear-text-cookie`, `client-exposed-cookie`, `insecure-helmet-configuration`, `sensitive-get-query`, `missing-rate-limiting` |
| Cryptography | `biased-cryptographic-random`, `insufficient-key-size` |
| Files and code from elsewhere | `exposure-of-private-files`, `functionality-from-untrusted-source`, `functionality-from-untrusted-domain` |
| Others | `unsafe-html-expansion`, `unnecessary-use-of-cat` |

We looked for four more in about 48,000 files of installed packages and left them out, because they hardly occur:

| CodeQL's name | What we found |
| --- | --- |
| `incomplete-hostname-regexp`: a dot in a host that stands for any character | 4, all harmless |
| `useless-regexp-character-escape`: `'\s'` in a text for `RegExp` | None |
| `case-sensitive-middleware-path` | None |
| `incorrect-suffix-check`: `lastIndexOf` without a look at -1 | 1 package |

## Do not hand the model a list

It is tempting to paste all of this into the prompt. We measured ideas like it, and [the results](liniebench.md#results) do not
support them:

- One question for each family of flaws (`passes`) and advice from the security reference (`reference`, `reference-first`) were no better
  on 19 cases than asking once about everything.
- What helped Qwen 3.8 on flaws of real packages was one sentence about who controls the arguments of a library (`library`): 22 against 5.
  On the files of `test` it did not help.

So a list belongs in fixed checks, and in this file for us. Asking about one weakness at the places where it can be, with an
answer for each place, is something else. That is what [probes](probes.md) do. They found more of the published flaws that
they were tuned on, and hardly any more of the others, so they are still off. Whoever changes what a model is asked adds a setting that is off, an arm in
the benchmark, and a measurement ([how](liniebench.md#strategies-and-arms)).

## When Linie missed something

1. **Reproduce it.** Write the smallest input that shows the flaw, and confirm that the fix stops it. Do that in the project itself, never
   with the files of a case.
2. **Find out where it was lost.** Was the file read at all? Did no check look for it, did the model say nothing, or did the second look
   throw it out?
3. **Look for the same mistake elsewhere** in that project and in our others. The one that is reported is rarely the only one.
4. **Keep it as a case.** A published flaw of a real package goes into the private set `real-dev`, which prompts may be tuned on
   ([how](liniebench.md#adding-a-case)). Check it with the full path, because `pnpm` changes the folder:
   `pnpm liniebench check --set "$PWD/../linie-internal/liniebench/real-dev"`.
5. **Fix it in the right place.** That is a fixed check if the text of the file settles the question, and otherwise an arm in the benchmark.
6. **Write down what is still missed**, in [Known gaps](#known-gaps).

### Adding a fixed check

- **It answers the same on every computer.** Limit the work by counting it, never by time, and never run anything from the scanned file.
- **It gets hostile files.** Test it on files of several megabytes that are made to be slow for it. The limit is 30 seconds for all checks
  of a file, and a check that needs more than a few is a way to hide the rest of the file.
- **Try it on a lot of real code**, such as the installed packages of a few projects. Confirm the findings in some other way than the
  check itself: the ones for slow patterns were each tried in V8.
  Note how many there are, how many are wrong and how long a file takes.
- **Say what is wrong, and show it.** A finding with an example that the reader can try is worth more than a warning.
- **Update what goes with it:** the version that `version.test.ts` asks for, the [scan pipeline](scan-pipeline.md#built-in-checks), the help
  in `packages/desktop/help/content/results/built-in-checks.md` followed by `pnpm build:help`, and the table above.
