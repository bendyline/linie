# Architecture

## Packages

| Directory | Package | Role | May depend on |
| --- | --- | --- | --- |
| `core` | `@bendyline/linie` | Schemas, types, host contract. Runs in browsers. | zod |
| `store` | `@bendyline/linie-store` | [Content store](content-store.md) | core |
| `engine` | `@bendyline/linie-engine` | Ingestion, [scanning](scan-pipeline.md), [AI](ai-pipeline.md), reports. Subpaths `/analyzers`, `/ai`, `/catalog`, `/report`. | core, store, Gezel, squisq |
| `cli` | `@bendyline/linie-cli` | The `linie` command | core, engine |
| `react` | `@bendyline/linie-react` | Screens and components | core, Gezel app kit, squisq viewer |
| `desktop` | `linie-desktop` | Electron app, and the [help](decisions/0008-help-and-security-reference-as-catalogs.md) | everything except cli |
| `bench` | `@bendyline/linie-bench` | Security review benchmark | core, engine |

`scripts/check-boundaries.mjs` checks these rules in `pnpm lint`. Type settings back them up: `core` and `react`
compile without Node types, so using a Node API there is an error.

## Processes

```text
linie CLI ──────────────────────┐
                                ├─► engine ─► store ─► ~/.linie
Electron main ─► engine host ───┘      │
      ▲          (utility process)     ├─► sandboxed scanners, document readers
      │ typed IPC                      ├─► private Gezel host ─► local models
   renderer (sandboxed)                └─► gh and git, once the user allows each
```

- **There is no daemon and no HTTP API.** The engine is a library. The CLI runs it in-process; the desktop app
  runs it in a utility process, so a long scan never blocks a window.
- **Both use the same store on disk.** SQLite's write-ahead log and a claim on each corpus keep them from colliding.
- **Other programs have three ways in:** the engine's TypeScript API, the CLI with `--json`, and a read-only MCP
  server over standard input and output.

The sandboxed scanners work on macOS so far ([0016](decisions/0016-scanners-of-others.md)).

`gh` and `git` are the user's own programs, not Linie's. The engine starts them only after the user allowed each one, with
a fixed list of commands, from an empty folder under `~/.linie/programs`, and never in a scanned folder
([0015](decisions/0015-git-and-github.md)).

## Gezel

- The engine talks to AI through one interface, `AiPort`: questions with an answer in a JSON schema, and the list of models. The Gezel adapter implements it. Tests use a fake.
- Linie starts its own inference-only Gezel host, with its state in Linie's own data folder. That mode offers
  models on this computer, and the Claude Code and Codex command lines as models that answer with text. It can read, but not
  change, models the user already has in Gezel.
- Beside that host, Linie uses the Gezel app that the user has open, once they connect it in the settings
  ([0017](decisions/0017-the-persons-own-gezel.md)). The app SDK joins the models of both into one list. A model in the cloud
  runs there, with the user's key. Without Gezel, Linie runs models on this computer in its own host, but never changes the
  model, and a scan that began in Gezel stops with it. The checkbox is the app kit's.
- The host runs inside the engine's process, so the CLI and the desktop app use models the same way, and the inference
  code stays out of Electron's main process.
- The title bar shows what the models do and the memory they hold, with the app kit's engine pill. It asks every few
  seconds, so asking starts neither the host nor an engine process that stopped. While no model is in memory, it shows what
  other programs use, which Gezel measures at most once a minute. Gezel also decides which memory counts: a graphics
  card's own, or what processor and graphics share. Until someone chooses a model, nothing is asked or measured.
- The Investigate tab uses the app kit's chat with a runner of Linie's: the engine runs each turn and its tools, keeps the
  conversation, and sends what happens as events. The page only sends words and shows them ([0011](decisions/0011-investigations.md)).
- The list of models and the dialog that adds more are the app kit's, in its advanced mode. They draw a `ModelLibrary`,
  which the engine makes from the private host's models. One IPC channel, `model:manage`, carries it: main checks each
  request, and the page parses each answer with the kit.
- The dialog says who made each model and links to its license on Hugging Face. Main opens a link in the browser only
  when it leads to `https://huggingface.co/`. The window itself still loads nothing from the network.
- The library owns its downloads, so they go on without the window. The first model that is added becomes the chosen one,
  unless it is not on this computer.
- `AiModel.elsewhere` says who gets what such a model reads. The main process asks the user before one is chosen, and only its
  own call to the engine can record that. The engine hides secrets and writes the network log, so the CLI does the same.

## Reports

The engine builds a report as a squisq document tree, never by joining strings, so text from a scanned file can only
end up as text or code. Squisq then exports Markdown, HTML without scripts, PDF and DOCX. Findings are also available
as JSON and SARIF 2.1.0.

`REPORT_KINDS` in `core` lists the kinds of report, with whom each is for and its formats
([0022](decisions/0022-reports-by-kind-and-work-lists.md)):

| Kind | Holds |
| --- | --- |
| Security report | Findings, what was said about them, changes, coverage, dependencies, the assessment in short |
| Architecture | Parts, data flows, where data comes in, and how access is controlled |
| Threat model | Threats, with what the code shows about each |
| Work list | One self-contained task for each open finding in the project's own source, with a place for the answer |

To add one, add a row there and a function in `packages/engine/src/report` that returns a document.

A sentence that somebody else may have written goes through `prose()`: plain words stay text, and everything that could be more
than a word becomes code. So a model's explanation can be read, and nothing in it can act.

A task says how carefully the finding was made, and names other tasks that perhaps have the same cause: those about the same line, or
about the same kind of problem in the same file. How to judge a finding (`HOW_TO_JUDGE`) stands in every work list, and the MCP
server says the same to an agent that asks for findings one at a time.

Somebody fills in a work list, and Linie reads the answers back. It compares them with what it handed out (`work_lists` in the
store), shows them, and keeps them (`answers`) only when the user says so. In the app, the engine process holds the answers it
read. The page names the list and which findings to dismiss, and cannot send answers of its own.

The viewer shows raw HTML as text and turns no link into something to click. Two squisq gaps still matter elsewhere; see
[Related work](gezel-workstream.md#related-work).

## Desktop window

- The page loads from `app://linie`, in development as well as in releases. There is no development server.
- The page draws the title bar. The window buttons on it are the system's own.
- Its content policy allows Linie's own scripts, styles, images and fonts, and nothing else. Inline styles are allowed, because
  the [file viewer](decisions/0007-one-editor-through-squisq.md) needs them. They cannot load anything.
- The session blocks every request that is not local and denies every browser permission.
- One object, `window.linieHost`, reaches the main process. Each call is checked for sender, origin and arguments.
- The page never learns where a file is. A file dropped on it goes to the preload, which reads its path and passes it to the
  main process; that names the file in a system dialog and attaches it only if the user agrees.
- `packages/desktop/e2e` tests all of this against a local server that must receive no requests.

## Data on disk

Everything is under `~/.linie`, or `$LINIE_HOME` if it is set:

| Path | Holds |
| --- | --- |
| `store/store.db` | Snapshots, results, findings and your decisions about them, and conversations about projects |
| `store/contents.db` | Content of packages, websites, release files and files attached to conversations, compressed |
| `egress.log` | Every network request the app made |
| `site-key` | Makes the [proof](websites.md#files-that-should-not-be-public) that a website is yours |
| `catalogs/security/` | A [security reference](security-reference.md) that is newer than the one in the app |
| `settings.json` | The chosen model, and when it may work; whether the user allowed `gh` and `git`, and where each one is; which scanners the user added; whether to check wording, and the names to look for |
| `scanners/` | Scanners of others that the user added, and, while one runs, copies of the files it checks |
| `programs/empty/` | An empty folder that `gh` and `git` start in, so neither reads a project's settings |
| `gezel/` | Gezel's private host: engines and downloaded models |
| `gezel-permission` | Lets Linie use the Gezel app, once the user allowed it there |
