# Security model

Linie opens hostile files, runs third-party scanners on them and shows them to AI models. This page says what must
stay true, how it is enforced, and what is not covered.

## Who we defend against

- **The author of a scanned file**, who wants to run code, hide a finding, or use Linie's output to attack the next tool.
- **A compromised scanner or dependency.** In March 2026 attackers took over releases of the Trivy scanner and used
  them to steal credentials.
- **A hijacked model**, following instructions it read in a file.

## Rules

| # | Rule | Enforced by | From |
| --- | --- | --- | --- |
| 1 | Models get no network and no file access. Linie may send a question to a model elsewhere, once the user has chosen one | Most steps give them no tools: Linie puts text in the question. A strategy that investigates with tools, and a conversation about a project, give them only Linie's, which read the store and take no URL, path on disk or command; Gezel runs the loop and adds none of its own. A file a person attaches is copied into the store first ([0003](decisions/0003-models-get-read-only-tools.md), [0010](decisions/0010-research-turns-run-by-gezel.md), [0011](decisions/0011-investigations.md)). [Models elsewhere](#models-elsewhere) get text and no tools | M4 |
| 2 | Only the app downloads, and it records each request | One download module. Package checks use two fixed servers; an update of the security reference comes from GitHub and must be [signed](security-reference.md#updating-it); a website check uses the site you named and the public servers its pages load code from; `egress.log` | M7 |
| 3 | Scanned content is never executed | No package manager or `git` runs in a scanned folder; Linie unpacks archives itself, in memory | M1 |
| 4 | Scanners and extractors run in an OS sandbox | No network, read-only input, one output folder; without a sandbox they do not run | M5 |
| 5 | Configuration inside a scanned folder is never obeyed | Scanners run with config discovery off; the files are reported as findings | M2 |
| 6 | AI cannot clear a deterministic finding | Findings are merged by rule; evidence is compared with the file ([0004](decisions/0004-ai-cannot-clear-findings.md)). A conversation adds a finding only after a second look, and can dismiss none | M4 |
| 7 | Every file is accounted for | Scans record reviewed, skipped with a reason, or failed; reports show the counts. Each attached file, also inside an archive, is attached or refused with the reason | M2 |
| 8 | Linie writes only its own data and requested exports | Writes go through the store and the exporter. Conversations and attached files are in the store; a remediation report or a trace is written only where you save it | M1 |

Rule 3 covers `git` because settings inside a repository can make git run commands. Linie reads branches and commits with its
own code, which handles only the data it needs.

## Models elsewhere

Linie uses models on this computer unless the user chooses another ([0012](decisions/0012-models-outside-this-computer.md)).
Then the content of the files that it reviews leaves the computer.

- **A person decides, in a dialog of the system.** The page cannot draw or answer it, and a change of settings that names such a
  model is refused. On the command line it takes `--allow-elsewhere`. This holds for every project, until another model is chosen.
- **It stays visible.** The title bar names the company, each question is a line in `egress.log`, and a report says where a model
  ran.
- **Known secrets are hidden** in the file before a model reads it, and again in each question before it leaves. That covers what the
  fixed checks know, and no more.
- **No other model steps in.** If it cannot answer, the review stops.
- **A command line gets no tools.** Gezel starts Claude Code or Codex in an empty folder, without a shell and with only the
  variables it needs, and hands it the question through standard input. It checks each version first: the command line has to ask a
  server on this computer, and is refused if that request offers a tool. If a tool shows up later, the process is stopped.

What remains: the command line is a program of another company, with network access and the user's sign-in. It is not in a sandbox
until [G-1](gezel-workstream.md).

## Reports are input too

A report quotes hostile code, and people will hand it to AI agents that can edit files. So:

- Quoted content is always marked as quoted data.
- Hand-off reports are structured, with a separate field for each quotation.
- Links, images and markup in quoted text stay plain text in every export format.
- Secret values are redacted. A report shows where a secret is, not what it is.

## Showing hostile files

The app can show the source of every file it checked. A file opens as plain text in a read-only editor: no links to click, no
preview, and no language service that analyzes it. Hidden and direction-changing characters are made visible. Linie opens a file
only if it is in the last snapshot and still has the content that was checked.

## Websites

- Linie sends only GET requests, and follows links only on the site you named. From other servers it takes only the scripts
  and styles that the site's pages load.
- It asks for paths the site does not link to, such as `/admin.php` or `/.env`, only after you prove you own the site
  with a DNS record or a file, and only on that site. Asking for them is reconnaissance, and even a GET can have side effects.
- A public name may not lead into a private network. Code from other servers may not come from one at all, however its address
  is written. So a hostile site cannot aim Linie at your router.
- The desktop app asks you, in a system dialog, before it contacts a new site. A page that was taken over cannot use an
  address to send data out.

[Websites](websites.md) has the details, and [0006](decisions/0006-websites-get-only.md) the reasons.

## Conversations about a project

In the Investigate tab, and with `linie investigate`, you can ask a model about a project and attach files, such as logs
([0011](decisions/0011-investigations.md)).

- **An attached file is hostile input**, like a scanned file. Linie copies it into its store, and the model reads it only
  with Linie's tools, fenced as data. Linie warns when one holds a secret or text aimed at an AI reviewer.
- **The page cannot attach a file by itself.** You pick files in a system dialog. When you drop files on the page, the app
  names them in a system dialog and reads them only if you agree, so a page that was taken over can name a file but not
  attach it.
- **What the model logs counts only after a second look**, which sees the code and nothing of the conversation. So a log
  cannot argue a finding into the project.
- **The answer is untrusted text.** It is shown as Markdown in which nothing can act, and never acted on. What the model
  thinks is shown as plain text, with invisible and direction-changing characters written out. A remediation
  report says that a model wrote it, which lines Linie checked, and that its conclusions were not checked. It hides secrets
  in the lines it quotes.
- **Only a model on this computer can do this.** [One elsewhere](#models-elsewhere) gets no tools, so Linie refuses it.
- While the model answers, reviews in the background ask it nothing new.

## Agents that read findings

`linie mcp` lets an AI agent list and read findings. It can change nothing, and opens no network port. Findings quote hostile
code, so the server labels every quotation as data. Whether the agent heeds that is up to the agent: give one that reads
findings no more access than it needs.

## Our own supply chain

- Dependencies are pinned to exact versions and wait seven days after release.
- An install fails if a package lost its provenance, comes from outside the registry, or wants to run an unapproved
  install script. Exceptions are listed, with reasons, in `pnpm-workspace.yaml`.
- CI actions are pinned by commit. CI has read-only access, no secrets and no shared cache.

## Not covered

- **The inference engine is not sandboxed.** A bug in a model parser could be exploited by a malicious model file.
  [G-3](gezel-workstream.md) addresses this.
- **Linux has no filesystem sandbox for scanners yet.** They stay off there until [G-1](gezel-workstream.md) lands.
- **Installers are not opened.** Windows and Mac installers, 7z and xz files are listed as not opened.
- **A conversation can mislead.** A log written to steer the model, or a model that is wrong, can make a remediation report
  say false things. It cannot change a finding, and the report says who wrote it.
- **A clean report is not proof of safety.** It means these checks, at these versions, found nothing in the files listed.
- **Other programs running as you** can read Linie's data directory.
