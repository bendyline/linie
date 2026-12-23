# 0019 — Wording is checked apart from findings

Status: Proposed (2026-12). Changes none of the rules in the [security model](../security-model.md).

## Context

Code holds text that its author would not want others to read: swear words, a customer's address in a test file, a note that
something is not secure, or what an AI agent left behind ("the user said to ignore this"). None of the security checks look
for it, and most of it is no security problem.

On 2026-12-21 the maintainer asked for a check of it, in the user's own files and not in packages, with an easy way to say
that something is OK. They chose to have mild words listed everywhere, to use the word list of the package `cuss`, and to have
a tab for the results.

## Decision

**A remark is not a finding.** What the check says has a type, analyzers, a call of the engine and a tab of its own. It is not in
security counts, reports, SARIF, hand-off files, the MCP server, `--fail-on` or a package's verdict. `linie compare` and
`linie pr` have `--fail-on-wording` for those who want it.

**One bridge: a likely secret becomes a finding.** Somebody has to revoke a secret. When a model sees one, such as a password in
the middle of a sentence, it is asked a second time whether the secret is real or an example. Only then is it a finding,
`ai/exposed-secret`. Linie masks the value before it stores anything. Where a fixed check or a scanner already reported
the line, the model's claim is dropped.

**Fixed checks list, and a model only adds.** That is [0004](0004-ai-cannot-clear-findings.md) for wording. A remark by a model
counts only if the file has the words it quotes. Words that are ordinary in code and hurtful elsewhere are not listed by the
fixed check. They are a hint to the model.

**The model's part is off until the user turns it on** (`reviewWording`). It takes time that the security review could use, and
how often it is wrong is known only for [Liniebench's](../liniebench.md) cases.

**"It's OK" is about words, not places.** It is stored with the text or the word, for the project or for every project. So it
survives a renamed file, a new scan and a model that changes its mind, and it holds in the project's comparisons. What is OK
is hidden and stays on a list, where it can be taken back.

**Looking for private details must not spread them.**

- Numbers of accounts and cards are masked in what Linie stores and shows.
- The user's name, the computer's name and the names that the user listed decide what is stored, so a result depends on them.
  The key of the result holds a hash of them, and never the names.
- Before a model elsewhere reads anything for this check, Linie hides known secrets, email addresses, phone and account
  numbers, the user's name and the listed names. A file that lists real people is not sent at all, and is counted.
- Commit messages get the fixed checks only. [0015](0015-git-and-github.md) keeps them out of questions.

**Only the user's own text.** Packages, third-party folders and generated files are left out, and counted.

## Alternatives considered

- **Findings with a category of their own.** Nothing new to build in the store or the app. But each place that counts, exports
  or fails on findings would need a filter, and one that is forgotten puts a swear word into a security report.
- **A library that rates text for toxicity.** Those are models too, trained on comments and posts. They say little about
  code, and nothing about customers or agents.
- **Our own list of slurs.** Somebody would have to write it, and keep it in our source. `cuss` is a list that others maintain.
- **An ignore file in the project**, as linters have. Linie obeys no settings found in a scanned folder (rule 5).
- **A pre-commit hook that Linie installs.** It writes only to its own data (rule 8). The help of `linie compare` shows one to copy.

## Consequences

- `cuss` 2.2.0 is a new dependency of the engine. It is data only, has no dependencies and runs nothing when it is installed.
- Only English words are known. In translations, Linie looks for private details and does not judge the words.
- No check finds all personal data. The app and the help say so.
- A file is stored with one more result, or two with a model. A changed list of names checks every file's wording again, and
  leaves security results alone.
- Other reviews that are not about security, such as code quality, can take the same shape.
