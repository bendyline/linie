# 0012 — Models outside this computer

Status: Accepted (2026-12), approved by the maintainer on 2026-12-19. Amends [0003](0003-models-get-read-only-tools.md) and
rule 1 of the [security model](../security-model.md). Built for Claude Code and Codex. The other sources are not built yet.

## Context

Linie promises that no file it checks leaves the computer, because every model runs there. Some people want to use a model in
the cloud, or one on a stronger computer in their network. Then the content of scanned files is sent to it. A scanned project
can hold secrets, and code that its owner must not share.

Linie does not want to keep keys. Gezel already reaches such models, and on 2026-12-19 the maintainer chose how apps should
use that: what needs a key goes through the person's own Gezel, while a command line that they are signed in to may run
without it.

## Decision

**Where such models come from**

| Source | Runs through | Holds the key |
| --- | --- | --- |
| Claude Code or Codex command line | Linie's private Gezel host starts it | The command line itself |
| A model server without a key | Linie's private Gezel host | Nobody |
| A model server with a key, or a cloud provider | The person's own Gezel, once connected | Gezel |

**Consent is given once, for every project.** Choosing such a model opens a dialog of the system, not of the page, as adding a
website does. It says what is sent, to whom, and that it can cost money. The command line needs a flag for it. After that:

- The title bar says that a model elsewhere is in use, and reports say which model read a file and where it ran.
- Each request to it is a line in the network log.
- "When may it work?" goes back to "Only when I ask".

**What such a model gets**

- Linie's questions and Linie's read-only tools, as now. A command line gets text only and no tools: an empty folder, no
  shell, no settings of the person's beyond the sign-in. One that cannot be run that way is not offered. Gezel does not trust
  the flags for this: before the first use, and after each update, it has the command line ask a server on this computer, and
  looks at which tools the model would get.
- No secret that the fixed checks found. Linie masks those values before a file is sent.
- Never a fallback. If the chosen model cannot answer, the review stops. No question moves to another model by itself.

Rule 1 now reads: *Models get no network and no file access. Linie may send a question to a model elsewhere, once the
user has chosen one.*

## Alternatives considered

- **Consent for each project.** Safer for someone with both open and confidential code. The maintainer preferred one
  decision. Until this is built, changing that costs little.
- **Keys in Linie.** Simple to use, and one more place for them to leak from, in a program that opens hostile files.
- **Local models only.** What Linie had, and what it keeps as the default.
- **The Copilot command line.** Left out. In version 1.0.103 its instructions for an agent cannot be replaced, it does not
  keep to a given form of answer, and it costs a premium request for each question. Linie asks one or more for each file.

## Consequences

- The sentence "Nothing leaves this computer" becomes "Nothing leaves this computer unless you choose a model elsewhere", in
  the settings, the help and the security model.
- Masking finds only the secrets that the checks know. The consent dialog says so. The model reads the masked file, so what it
  quotes still matches.
- Choosing another model ends the consent, and so does removing the model. A scan that names such a model itself is refused
  unless it is the chosen one.
- A hijacked command line is worse than a hijacked local model, because it holds the person's sign-in. Its process has
  network access and is not sandboxed until [G-1](../gezel-workstream.md).
- Results keep only the id of a model, and a report says from that where it ran. A new source has to be added to `modelPlace`,
  or the report says "in an unknown place".
- Anthropic's terms do not let an app offer the Claude sign-in, or pass on requests with it. They do not stop people from
  signing in to the Claude Code that they installed. Linie starts that program unchanged, and never sees the sign-in. Whether a
  released app may do so has to be settled before a release.
- Model servers and the person's own Gezel need G-22 and G-23 in the [Gezel workstream](../gezel-workstream.md).
