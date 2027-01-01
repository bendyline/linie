# Working on Linie

Guidance for people and coding agents. Linie is a security tool that handles hostile files, so some
rules here are absolute.

## Rules that never bend

The [security model](docs/security-model.md) explains each one.

1. Models get no network and no file access. They can call only Linie's own read-only tools. Linie may send a question to a
   model elsewhere, once the user has chosen one.
2. Only the app downloads anything, and it records every request. Once the user has connected GitHub, `gh` reads from
   GitHub for the app. Linie asks it only to read, and records each request.
3. Never execute scanned content. Never run a package manager inside a scanned folder. `git` runs on a scanned repository
   only once the user has allowed it, only to read what Linie's own reader cannot, and never where the repository's
   settings start a program.
4. External scanners run only inside an OS sandbox. No sandbox, no scanner.
5. Never obey configuration found inside a scanned folder. Report it.
6. AI may add a finding. It may never remove or downgrade a deterministic one.
7. Account for every file: reviewed, skipped with a reason, or failed.
8. Write only to Linie's data directory and to files the user asked for.

A change that weakens one of these needs a decision record and the maintainer's approval first.

## Git belongs to the user

- **Do not create branches, worktrees or pull requests.** The user owns all branch, pull request and worktree
  management.
- **Do not commit or push** unless the user explicitly asks for it in the current request. One request does not
  cover later ones.
- **Work on the branch that is checked out**, in the main checkout. Leave changes uncommitted for the user to
  review. Do not stash, reset or discard anything you did not create.
- If a task seems to need a new branch or a pull request, say so and let the user decide.

Reading git state is fine.

## Commands

| Command | Does |
| --- | --- |
| `pnpm all` | The whole gate. CI runs exactly this. |
| `pnpm typecheck` | Builds every library incrementally with `tsc -b` |
| `pnpm lint` / `pnpm format` | Biome plus the layering check / fix what Biome can |
| `pnpm test` | Unit tests. They read TypeScript source, so no build is needed. |
| `pnpm app` | Builds and opens the debug desktop app, and reloads it as the UI changes. Same as `pnpm dev`. |
| `pnpm build` | Libraries plus the desktop bundle |
| `pnpm liniebench` | Measures models and review strategies. See [Liniebench](docs/liniebench.md). |
| `pnpm test:desktop` | Opens the built desktop app and tests it. Run `pnpm build` first. |
| `pnpm installer` | Makes the installer of the desktop app for this computer. Run `pnpm build` first. [The script](packages/desktop/scripts/make-installers.mjs) lists the options. |
| `pnpm test:installed` | Opens the app as it is installed and uses it. Run `pnpm installer --unpacked` first. |
| `pnpm check:packages` | Packs the npm packages, installs them elsewhere and tries them. CI runs it too. |
| `pnpm link:gezel`, `pnpm link:squisq` | Use a built sibling checkout instead of the npm release. Undo with `unlink:`. |
| `pnpm build:help` | Rebuilds the help catalog from `packages/desktop/help/content`. Needs a built `../gezel`. |
| `pnpm link:status` | Shows which packages come from a sibling checkout |
| `pnpm site:docs` | Publishes `docs/` and the help articles as pages into a checkout of `linie-site` beside this one. `--check` writes nothing. |
| `pnpm site:screenshots` | Takes the pictures of the app for the website's home page. Run `pnpm build` first. |

## Layout

| Package | Holds |
| --- | --- |
| `packages/core` | Schemas, types and the desktop host contract. Runs in browsers; depends only on zod. |
| `packages/store` | The content store: files, trees, snapshots, results, scan queue |
| `packages/engine` | Ingestion, analyzers, AI pipeline, reports. No UI. |
| `packages/cli` | The `linie` command |
| `packages/react` | UI components. No Node or Electron. |
| `packages/desktop` | The Electron app |
| `packages/bench` | [Liniebench](docs/liniebench.md), the security review benchmark. Its fixtures hold working flaws: never run them. |

[`scripts/check-boundaries.mjs`](scripts/check-boundaries.mjs) enforces who may depend on whom.

## Conventions

- **Schemas first.** Define data with zod in `core` and infer the type. Reject unknown fields.
- **Treat every boundary as hostile.** Files, IPC arguments, tool output and model output arrive as
  `unknown`. Parse them, and limit their size.
- **Paths from the UI are data, not permission.** Check them again in the main process.
- **Exact dependency versions.** New releases wait seven days, except our own `@bendyline` packages. Tell the user about each new dependency and
  why it is needed, above all one that wants to run an install script.
- **Relative imports end in `.ts` or `.tsx`.** Node 24 runs the source directly, worker threads included, and `tsc`
  rewrites the extension when it builds.
- **The UI is blocky.** No rounded corners, above all on buttons and text boxes. The [style guide](docs/style-guide.md)
  has the rest.
- **Tests sit beside the code** as `name.test.ts`. Desktop window tests are in `packages/desktop/e2e`.
- **Commit messages follow [Conventional Commits](https://www.conventionalcommits.org).**
- **Record decisions** that are hard to reverse in [`docs/decisions`](docs/decisions/README.md).

## Design documents

[Roadmap](docs/roadmap.md) · [Architecture](docs/architecture.md) · [Security model](docs/security-model.md) ·
[Style guide](docs/style-guide.md) · [Content store](docs/content-store.md) · [Scan pipeline](docs/scan-pipeline.md) ·
[AI pipeline](docs/ai-pipeline.md) · [Which flaws Linie looks for](docs/finding-flaws.md) ·
[Asking about one weakness at a time](docs/probes.md) · [npm](docs/npm.md) ·
[Releases](docs/releases.md) · [Publishing](docs/publishing.md) · [Websites](docs/websites.md) ·
[Security reference](docs/security-reference.md) · [Liniebench](docs/liniebench.md) ·
[Systemic analysis](docs/systemic-analysis.md) · [Gezel workstream](docs/gezel-workstream.md)
