# Architecture

## Packages

| Directory | Package | Role | May depend on |
| --- | --- | --- | --- |
| `core` | `@bendyline/linie` | Schemas, types, host contract. Runs in browsers. | zod |
| `store` | `@bendyline/linie-store` | [Content store](content-store.md) | core |
| `engine` | `@bendyline/linie-engine` | Ingestion, [scanning](scan-pipeline.md), [AI](ai-pipeline.md), reports. Subpaths `/analyzers`, `/ai`, `/report`. | core, store, Gezel, squisq |
| `cli` | `@bendyline/linie-cli` | The `linie` command | engine |
| `react` | `@bendyline/linie-react` | Screens and components | core, Gezel app kit, squisq viewer |
| `desktop` | `linie-desktop` | Electron app | everything except cli |
| `bench` | `@bendyline/linie-bench` | Security review benchmark | core, engine |

`scripts/check-boundaries.mjs` checks these rules in `pnpm lint`. Type settings back them up: `core` and `react`
compile without Node types, so using a Node API there is an error.

## Processes

```text
linie CLI ──────────────────────┐
                                ├─► engine ─► store ─► ~/.linie
Electron main ─► engine host ───┘      │
      ▲          (utility process)     ├─► sandboxed scanners
      │ typed IPC                      └─► private Gezel host ─► local models
   renderer (sandboxed)
```

- **There is no daemon and no HTTP API.** The engine is a library. The CLI runs it in-process; the desktop app will
  run it in a utility process, so a long scan never blocks a window.
- **Both use the same store on disk.** SQLite's write-ahead log and leases on queue items keep them from colliding.
- **Other programs have three ways in:** the engine's TypeScript API, the CLI with `--json`, and a read-only MCP
  server over standard input and output.

Today only the CLI, the renderer and Electron main exist. The engine host arrives with M3, the Gezel host with M4 and
the sandboxed scanners with M5.

## Gezel

- The engine talks to AI through one interface, `AiPort`: chat with a JSON schema, tool turns, embeddings and model
  details. The Gezel adapter implements it. Tests use a fake.
- Linie starts its own inference-only Gezel host, with its state in `~/.gezel/apps/linie/`. That mode offers only
  models on this computer.
- The desktop app uses Gezel's app kit for AI settings, the model picker and downloads.

## Reports

The engine builds a report as a squisq document tree, never by joining strings, so text from a scanned file can only
end up as text or code. Squisq then exports Markdown, HTML without scripts, PDF and DOCX. Findings are also available
as JSON and SARIF 2.1.0.

Report types: scan summary, per-file report, snapshot diff, whole-project documents, and a hand-off with one
self-contained task per finding.

The viewer must use squisq's local-only resource policy and strip raw HTML. Two squisq gaps need handling first; see
[Related work](gezel-workstream.md#related-work).

## Desktop window

- The page loads from `app://linie`, in development as well as in releases. There is no development server.
- Its content policy allows Linie's own scripts, styles, images and fonts, and nothing else.
- The session blocks every request that is not local and denies every browser permission.
- One object, `window.linieHost`, reaches the main process. Each call is checked for sender, origin and arguments.
- `packages/desktop/e2e` tests all of this against a local server that must receive no requests.

## Data on disk

Everything is under `~/.linie`, or `$LINIE_HOME` if it is set:

| Path | Holds |
| --- | --- |
| `store/store.db` | Snapshots, results, findings and the scan queue |
| `components/` | Scanner binaries, pinned by version and hash |
| `advisories/` | Vulnerability and malware data the app downloaded |
| `reports/` | Default place for exports |
| `egress.log` | Every network request the app made |
