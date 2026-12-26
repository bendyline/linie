# 0022 — Kinds of report, and work lists whose answers are claims

Status: Accepted (2026-12), approved by the maintainer on 2026-12-26. Changes none of the rules in the
[security model](../security-model.md).

## Context

One report tried to serve everyone. A person had to read four sections of caveats before the first finding. An AI agent that
was handed the same file got one line of evidence, no code around it and no commit, and no way to say what came of its work.
A second kind, separate tasks for whoever fixes the findings, existed only on the command line, and told the agent it was
done when "a new scan no longer lists" the finding. That invites rewording the line, and proves nothing about a model's
finding, which can vanish by chance.

On 2026-12-26 the maintainer asked for reports that people like to read, for a list that agents can act on and fill in, for a
way to read those answers back with the user's approval, and for room for other kinds, such as architecture and threat models.

## Decision

**Reports come in kinds, listed in one place** (`REPORT_KINDS` in `core`). Each has a name, a sentence about whom it is for, and
its formats. The app, the command line and the exporter all read that list. There are four: the security report, the
architecture, the threat model and the work list. The security report keeps a short version of the assessment.

**The security report starts with the findings.** How far the scan got is one sentence at the top and a section after them.

**A work list has everything a task needs, and a place for the answer.** Each task has the code around the line, with secrets
hidden, who found it and how sure that is. It asks whether the finding is real before it asks for a fix, and says never to
change code only to make a finding go away. An answer is one of *fixed*, *not a problem* and *needs a person*, with a note. A
list is Markdown or JSON, because those can be read back.

**An answer is a claim.** Whoever wrote it has read hostile files, and may have done what they said. So:

- Reading a file keeps nothing. The user sees each answer first, beside what Linie itself knows: that it still finds the problem,
  that it looked again and does not, or that the file changed and nothing has looked since.
- Keeping an answer shows it beside the finding and in reports. It hides nothing, changes no severity and no count, and does not
  affect `--fail-on`.
- Only the user dismisses a finding, one at a time. There is no button for all of them, and nothing is chosen beforehand. The
  command line keeps answers and dismisses none. The MCP server still only reads.

**Linie remembers what it handed out**, not what comes back. Fixing code makes its finding vanish, so answers would otherwise be
about nothing Linie knows. The store keeps the id, title, place and file hash of each finding in a list. Of the file, only the ids,
the outcomes, the notes and the name count. The rest is ignored, and an id that was not in the list is refused.

**A model's finding is gone only when a model has looked again.** When its file changed and none has, it is "to look at again", in
the list of changes too.

## Alternatives considered

- **One report for both.** An agent needs the code, the ids and rules for its work in the same file. People would have to read past
  all of that.
- **Let an answer dismiss a finding, or mark it fixed.** That is the off switch that [0004](0004-ai-cannot-clear-findings.md) keeps
  from models, one file further on.
- **An MCP tool that takes answers.** Easier for agents, but then a program writes to Linie's data without the user. A file that
  the user hands over is their approval.
- **Annotate the readable report.** A document that a person edited in Word cannot be read back reliably.
- **Trust the text of the returned file.** It could then say what a finding was about, for example a harmless one.

## Consequences

- The store gets two tables, `work_lists` and `answers`. An older version of Linie refuses a store that has them. Both go when a
  corpus is removed.
- `linie report --type tasks` writes only Markdown and JSON. It used to write web pages, PDF and Word files too.
- Saving a work list writes to Linie's data as well as to the file. Looking at one in the app does not.
- In a first trial, an agent got a list of four findings about squisq and no other explanation. It fixed one, gave reasons with file
  and line for the other three, and left their code alone. One trial shows that the list can be worked with, not how often the
  answers are right.
- An agent can be wrong, or lie, in a note that sounds convincing. Linie shows the note as a quotation and next to what it sees.
- A new kind of report, such as one about data protection or licenses, needs a row in the list and a function that builds it.
