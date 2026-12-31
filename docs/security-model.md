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
| 2 | Only the app downloads, and it records each request. Once the user has connected GitHub, `gh` reads from it for the app | One download module. Package checks use two fixed servers; an update of the security reference comes from GitHub and must be [signed](security-reference.md#updating-it); a website check uses the site you named and the public servers its pages load code from; `gh` gets only `GET` requests that Linie builds ([0015](decisions/0015-git-and-github.md)); `egress.log` | M7 |
| 3 | Scanned content is never executed. `git` runs on a scanned repository only once the user has allowed it, and never where its settings start a program | No package manager runs in a scanned folder; Linie unpacks archives itself, in memory, and reads git's files with its own code. `git` gets a fixed list of commands that read ([0015](decisions/0015-git-and-github.md)) | M1 |
| 4 | Scanners, and extractors that are programs of others, run in an OS sandbox. Linie's own document reader runs in a process with fewer rights | No network, read-only input, one output folder; without a sandbox they do not run. The document reader cannot write files, or start programs or threads ([0018](decisions/0018-text-of-documents.md)). Linie downloads a scanner only when the user adds it, in one version whose hash it knows ([0016](decisions/0016-scanners-of-others.md)) | M5 |
| 5 | Configuration inside a scanned folder is never obeyed | Scanners get copies under names that Linie chose, and Linie's settings; the files are reported as findings | M2 |
| 6 | AI cannot clear a deterministic finding | Findings are merged by rule; evidence is compared with the file ([0004](decisions/0004-ai-cannot-clear-findings.md)). A conversation adds a finding only after a second look, and can dismiss none. An answer in a work list is a claim, and dismisses none ([0022](decisions/0022-reports-by-kind-and-work-lists.md)) | M4 |
| 7 | Every file is accounted for | Scans record reviewed, skipped with a reason, or failed; reports show the counts. Each attached file, also inside an archive, is attached or refused with the reason | M2 |
| 8 | Linie writes only its own data and requested exports | Writes go through the store and the exporter. Conversations and attached files are in the store; a remediation report or a trace is written only where you save it | M1 |

Rule 3 covers `git` because settings inside a repository can make git run commands. Linie reads branches and commits with its
own code, which handles only the data it needs. [Git and GitHub](#git-and-github) says when `git` itself may run.

## Git and GitHub

Linie's own reader lists the branches of a project, compares them, and compares work that is not committed with the last
commit. Two programs go further, once the user allows each one ([0015](decisions/0015-git-and-github.md)).

- **A person decides, in a dialog of the system**, which names the program's full path. The page cannot draw or answer it. On
  the command line it takes `linie github connect` or `linie git allow`. It holds for every project until the user ends it.
  If the program is later found somewhere else, Linie does not run it.
- **`gh` reads pull requests from GitHub.** It starts in an empty folder, never in a project, and every call names the server
  and the repository. Linie asks only for `GET` requests, and each is a line in `egress.log`. The sign-in stays with `gh`.
- **A pull request never reaches the project's folder.** Linie fetches the changed files into its store, as they were and as
  they are. Nothing is checked out.
- **`git` reads a repository that the reader cannot.** Linie first reads the repository's settings itself. If one starts a
  program or includes another file, `git` does not run there. It gets a fixed list of commands that read, without a shell,
  the user's settings, hooks, a pager or any way to the network.
- **Models learn nothing of this.** They get a folder of files and no tool for git or GitHub. Titles, descriptions, branch
  names, authors and commit messages are shown to the user as plain text and are never part of a question.
- **Models see nothing in `.git`.** In a folder that you added, git's settings can hold your credentials. So the fixed checks read
  its settings and hooks, and no model does. In a package, a release or a website, `.git` came from someone else and could hide
  code, so there a model may read the code in it.
- **A link to a repository elsewhere is not followed.** A `.git` file may name a folder outside the project only if that
  folder names it back, as a worktree's does. A scan reports a `.git` file that leads to a place it did not check.

## Models elsewhere

Linie uses models on this computer unless the user chooses another ([0012](decisions/0012-models-outside-this-computer.md)).
Then the content of the files that it reviews leaves the computer.

- **A person decides, in a dialog of the system.** The page cannot draw or answer it, and a change of settings that names such a
  model is refused. On the command line it takes `--allow-elsewhere`. This holds for every project, until another model is chosen.
- **It stays visible.** The title bar names the company, each question is a line in `egress.log`, and a report says where a model
  ran.
- **Known secrets are hidden** in the file before a model reads it, and again in each question before it leaves. That covers what the
  fixed checks know, and no more.
- **No other model steps in.** If it cannot answer, the review stops. That holds for every model in the user's own Gezel, once
  Gezel is closed ([0017](decisions/0017-the-persons-own-gezel.md)).
- **Keys stay in Gezel.** Linie connects to the user's own Gezel once they typed Linie's code there. The permission is in a file
  that only their account can read. With it, a program could spend their keys in Gezel until they disconnect Linie.
- **A command line gets no tools.** Gezel starts Claude Code or Codex in an empty folder, without a shell and with only the
  variables it needs, and hands it the question through standard input. It checks each version first: the command line has to ask a
  server on this computer, and is refused if that request offers a tool. If a tool shows up later, the process is stopped.

What remains: the command line is a program of another company, with network access and the user's sign-in. It is not in a sandbox
until [G-1](gezel-workstream.md).

## Wording and private details

The [wording check](scan-pipeline.md#wording) looks for private details, so it must not become a list of them.

- **It stays apart from findings** ([0019](decisions/0019-wording-apart-from-findings.md)). Reports, SARIF, hand-off files and
  agents that read findings get none of it, except a likely secret that a model found. That is a finding, with its value masked.
- **Numbers of cards, accounts and people are masked** in what Linie stores and shows. Other quotations are kept as they are, such as
  an email address, in the store that only your account should read.
- **The names you list stay in Linie's settings.** They are in no question, report or result key. A remark about one quotes the line it
  is on.
- **A model elsewhere gets less.** Before this check asks it anything, Linie hides known secrets, email addresses, phone and
  account numbers, your user name, your computer's name and the names you listed. A file that lists real people is not sent for
  this check. That covers what the fixed checks know, and no more.
- **The security review is another matter.** It sends a model elsewhere whole files with only the secrets hidden, as
  [described above](#models-elsewhere). A listed name or an address in one goes along.
- **No model sees a commit message.** Linie checks those itself.

## Pictures

Linie reads what a picture's file says about it, such as where it was taken, and shows no picture to a model unless you turn on
**Have the model look at pictures too** ([0020](decisions/0020-pictures-for-a-model.md)). Then:

- **Linie redraws each picture first.** The program that runs a model is not in a sandbox, and decoders of pictures have a long
  history of flaws. So a process of its own decodes the picture, in JavaScript and with a limit on time and memory, and makes a
  new PNG with the same colors. That process cannot write files or start programs. The model's program opens only that one.
- **Only a model on this computer gets it**, because nothing in a picture can be hidden first.
- **Only pictures in folders that you added.** Those of pull requests, websites, packages and releases can come from strangers, and
  are not shown to a model.
- **What the model reads there is untrusted**, and Linie cannot compare it with the file. It is shown as a remark, never as a
  finding, with secrets and account numbers masked. The rest of the text is not kept.
- A picture can hold text that speaks to the model. The model has no tools, so all that this can do is make it say less, or
  something false, about that picture.

## Reports are input too

A report quotes hostile code, and people will hand it to AI agents that can edit files. So:

- Quoted content is always marked as quoted data: as code, or as a quotation when a model wrote it.
- A [work list](decisions/0022-reports-by-kind-and-work-lists.md) is structured, with a separate field for each quotation.
- Links, images and markup in quoted text stay plain text in every export format.
- Secret values are redacted, also in the code around a finding. A report shows where a secret is, not what it is.

A work list also comes back, from an agent that read hostile code and may have obeyed it. So what it says is a claim:

- Linie reads it only when the user picks the file. The page of the app can neither choose the file nor send answers.
- Only the ids, outcomes, notes and the name of whoever answered count, and only for findings that Linie handed out in that list. They
  are limited in size, and secrets in them are hidden.
- Each answer is shown beside what Linie sees itself, before anything is kept. A kept answer hides no finding and changes no
  severity, count or exit code.
- The user dismisses findings one at a time. Nothing is chosen for them.
- A model sees kept answers only with [a setting that is off](ai-pipeline.md#answers-about-similar-findings), fenced like the code. They
  can lead to a note on a model's own finding, with a line of code that Linie looked up. They cannot take a finding away.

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

- Dependencies are pinned to exact versions and wait seven days after release. Our own `@bendyline` packages do not wait.
- An install fails if a package lost its provenance, comes from outside the registry, or wants to run an unapproved
  install script. Exceptions are listed, with reasons, in `pnpm-workspace.yaml`.
- CI actions are pinned by commit. CI has read-only access, no secrets and no shared cache.
- The installers for Mac and Windows are signed. All of them have hashes and a signed record of their build.
- An installed Linie runs only the code it came with. It downloads models and no programs, and compares Gezel's engines with
  their hashes at each start ([0023](decisions/0023-installers.md)).

## Not covered

- **The inference engine is not sandboxed.** A bug in a model parser could be exploited by a malicious model file.
  [G-3](gezel-workstream.md) addresses this.
- **Linux and Windows have no sandbox for scanners yet.** They stay off there until [G-1](gezel-workstream.md) is complete.
- **Documents are read outside an OS sandbox.** The parsers for Office and PDF files run in a process that cannot write files or
  start programs and gets no environment variables. Nothing but their own code keeps them from the network. The maintainer accepted
  this ([0018](decisions/0018-text-of-documents.md)).
- **Only the text of a document is checked.** Pictures and macros in it are listed as not read.
- **A scanner can be wrong.** The sandbox keeps it from doing harm, not from missing something. Linie counts a file as
  checked only if the scanner proves that it read all of it.
- **Private details can be missed.** The checks know forms, such as an email address, and the names you list. They do not know who
  is a customer, and a model can overlook it. What pictures show is checked only by a model, and only if you want that.
- **Installers are not opened.** Windows and Mac installers, 7z and xz files are listed as not opened.
- **`gh` and `git` are not sandboxed.** `gh` has network access and a sign-in that can usually write. Linie asks it only to
  read, and only its own code enforces that. The check of git settings knows the ones that start programs today.
- **A conversation can mislead.** A log written to steer the model, or a model that is wrong, can make a remediation report
  say false things. It cannot change a finding, and the report says who wrote it.
- **A clean report is not proof of safety.** It means these checks, at these versions, found nothing in the files listed.
- **Other programs running as you** can read Linie's data directory. They can also start Linie's own program as Node, with code of
  theirs. The system then takes it for Linie, for example when it asks who may read a folder.
