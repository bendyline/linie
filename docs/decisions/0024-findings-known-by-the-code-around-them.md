# 0024 — A finding is known by the code around it too

Status: Proposed (2026-12). The maintainer asked for the four problems below to be fixed on 2026-12-28. Changes none of the rules
in the [security model](../security-model.md).

## Context

A finding's fingerprint came from its path, its rule and the line it quotes. Findings that read the same were told apart by their
order in the file. Dismissals and answers belong to a fingerprint. Working through a list of Linie's own findings showed four ways
in which that gives a false all-clear:

- **A dismissal moved to another finding.** Two functions held the same call, one harmless and one not. The user dismissed the
  harmless one. When it was deleted, the other became the first of its kind, took over the fingerprint, and was hidden.
- **A failed fix looked like a good one.** Any change of the line gave it a new fingerprint. So Linie said that it no longer finds
  the old finding, and listed the new one without a word about the attempt.
- **A decision outlived what it was about.** For a scanner's settings, Linie quotes the first line. A rule that ignores every file,
  added later, changed nothing about the finding, so it stayed dismissed.
- **A comparison missed another copy of an unsafe line.** It asked only whether the file had such a line before. So a second one, a
  harmless one exchanged for one that is not, or another command in an editor's task was nothing new, and `--fail-on` let it pass.

## Decision

**The fingerprint also covers what is around the line**: the three lines on each side that are not empty, without indentation. When
they change, it is another finding. Findings that even this does not tell apart are numbered, with how many there are. So when one
goes, none of the others takes its name.

**For some rules, it covers the whole file.** Their line does not show what matters: settings of scanners, git hooks, tasks of
editors, hooks and servers of AI tools, dev containers, and scrambled code.

**An answer is followed through the change.** Linie compares what it found in the file when it handed out the list with what it finds
now. Each finding of before first takes its own: what is exactly as it was, then what quotes the same line. If the answered one is
not among them, but there is a problem of the same kind that was not there before, Linie says so and names the line. It does not
claim that it is the same one.

**A comparison goes by the place of a line, not by how it reads.** A finding was there before when its fingerprint is the same, when
the change left its line in place, or when it moved with the line above it, the line below it, and at least half of the lines around
it. All others are new. Without the earlier content, as for a folder, Linie counts those that read the same. When there are more
than before, it lists as new each of them that is not exactly as it was. The commit that brought a finding is found by the place of
its line too.

**A reason counts only for the code it was about.** An answer of *not a problem* can dismiss a finding only while that code is the
same. The next work list says what was tried before, and whether that was about the code as it is.

**Secrets are hidden before anything is hashed.** Reports hold fingerprints, and show the lines around a finding with secrets hidden.
A hash of the lines as they are would confirm a guess at a weak password.

## Alternatives considered

- **Only number the findings, with how many there are.** Dismiss the only one, add a second, delete the first: the second takes over
  its fingerprint.
- **The hash of the whole file, for every finding.** Safe, but each edit of a file would bring back everything dismissed in it.
- **Keep the fingerprint, and check at each scan whether a dismissal still fits.** Two ids for one finding, and every place that
  reads decisions would have to know of the check.
- **Decide by how similar two lines are whether one became the other.** A threshold would be wrong in both directions. Linie says
  what it knows instead.

## Consequences

- Dismissed findings come back more often: after an edit within three lines, and in short functions also after a change to the
  function next to them. That is the safe direction. Linie keeps the earlier decision, and it holds again when the code goes back.
- Findings of the built-in checks and of scanners get new fingerprints once, and so do a model's when it reads a file again. What the
  user dismissed before has to be dismissed again. Answers are found again by themselves. In SARIF, the fingerprint is now called
  `linie/v2`.
- A comparison lists more as new: a line that moved without the code around it, and any change of a file that a rule covers as a
  whole. It does not list a line that stayed in place while the code next to it changed. Listing those would make almost every edit
  near an old finding fail a check. A dismissal of such a line lapses.
- In a folder, a harmless line exchanged for an unsafe one that reads the same is not listed as new, because the count is the same. A
  dismissal of the first does not hide the second.
- A secret that is exchanged for another of the same kind and length, in the same place, keeps its fingerprint, because only its
  hidden form counts.
- Whoever copies a dismissed line together with the three lines on each side, and then deletes the first copy, still gets the dismissal
  with it.
