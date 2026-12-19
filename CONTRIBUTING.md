# Contributing

Thank you for wanting to make Linie better.

## Open source, not open contribution

Linie is free to use, read and fork. The code itself is written by one team. That is a deliberate choice, and the
same one [Gezel](https://github.com/bendyline/gezel/blob/main/CONTRIBUTING.md) makes: a tool that opens hostile files
and asks to be trusted should have one accountable author for every line, and no path for a change to reach users
without that team having written and reviewed it.

**We do not accept pull requests.** Any pull request from outside the team will be closed, whatever it contains.

## What helps

[Open an issue](https://github.com/bendyline/linie/issues/new). All of these are welcome:

- **Suggestions for prompting.** Linie is built with AI agents, so the most useful suggestion is often the prompt you
  would give one. See below.
- **Bug reports.** Say what you did, what you expected and what happened, with the output of `linie --version`.
- **Missed or wrong findings.** Include the smallest harmless file that shows the problem.

Report security problems privately, as described in [SECURITY.md](SECURITY.md).

### Writing a suggestion

Write it as if you were handing the task to a capable agent that has never seen your problem:

1. **The problem**, and who has it.
2. **The result you want**, described by what a user would see.
3. **Limits** it must respect. The rules in the [security model](docs/security-model.md) always apply.
4. **How to tell it worked:** examples, or a check that should pass.

Please describe the change instead of attaching code. A suggestion is a request for consideration. We may change it,
combine it with others, or decline it.

### Samples

Never attach live malware or real credentials. Name the package and version, or describe the pattern.

## Submission terms

By opening an issue, you represent that you have the right to submit its contents. You grant Bendyline LLC and the
public a perpetual, irrevocable, worldwide, royalty-free, non-exclusive license to use, reproduce, modify, publish,
distribute, sublicense, and implement any or all facets of the submission, including its ideas, specifications,
prompts, examples, and other content, for any purpose, without restriction, attribution, compensation, or an
obligation to use or implement it.

Do not submit confidential information or material that you do not have the right to share under these terms.

All participation is subject to the [Code of Conduct](CODE_OF_CONDUCT.md).
