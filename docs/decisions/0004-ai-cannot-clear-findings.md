# 0004 — AI cannot clear a deterministic finding

Status: Accepted (2026-12)

## Context

Malicious packages already carry text meant to persuade AI reviewers that they are safe. Models also make
mistakes without any help: they miss problems and cite code that does not exist.

## Decision

- An AI result may add a finding or add context to one. It may not remove, hide or downgrade a finding from a
  deterministic check. Only the user can dismiss a finding.
- Every AI finding quotes the code it is about. Linie compares the quote with the file. A quote that does not match
  moves the finding to an "unverified" group.
- Text in a scanned file that tries to instruct a reviewer is itself a finding.
- Reports count unverified findings and unreviewed files.

## Alternatives considered

- **AI triage that suppresses false positives.** Several tools do this, and it makes reports shorter. It also hands
  an attacker the off switch.

## Consequences

- Reports will hold more false positives than a tool with AI triage. An AI opinion can sit next to a finding and
  affect the order in which findings are shown.
- Deterministic rules need to be precise, because nothing downstream cleans up after them.
