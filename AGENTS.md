# Working on Linie

Guidance for people and coding agents. Linie is a security tool that handles hostile files, so some
rules here are absolute.

## Rules that never bend

The [security model](docs/security-model.md) explains each one.

1. Models get no network and no file access. They can call only Linie's own read-only tools.
2. Only the app downloads anything, and it records every request.
3. Never execute scanned content. Never run a package manager or `git` inside a scanned folder.
4. External scanners run only inside an OS sandbox. No sandbox, no scanner.
5. Never obey configuration found inside a scanned folder. Report it.
6. AI may add a finding. It may never remove or downgrade a deterministic one.
7. Account for every file: reviewed, skipped with a reason, or failed.
8. Write only to Linie's data directory and to files the user asked for.

A change that weakens one of these needs a decision record and the maintainer's approval first.

## Commands

| Command | Does |
| --- | --- |
| `pnpm all` | The whole gate. CI runs exactly this. |
| `pnpm typecheck` | Builds every library incrementally with `tsc -b` |
| `pnpm lint` / `pnpm format` | Biome plus the layering check / fix what Biome can |
| `pnpm test` | Unit tests. They read TypeScript source, so no build is needed. |
| `pnpm build` | Libraries plus the desktop bundle |
| `pnpm test:desktop` | Opens the built desktop app and tests it. Run `pnpm build` first. |
| `pnpm link:gezel`, `pnpm link:squisq` | Use a built sibling checkout instead of the npm release. Undo with `unlink:`. |

## Layout

| Package | Holds |
| --- | --- |
| `packages/core` | Schemas, types and the desktop host contract. Runs in browsers; depends only on zod. |
| `packages/store` | The content store: files, trees, snapshots, results, scan queue |
| `packages/engine` | Ingestion, analyzers, AI pipeline, reports. No UI. |
| `packages/cli` | The `linie` command |
| `packages/react` | UI components. No Node or Electron. |
| `packages/desktop` | The Electron app |
| `packages/bench` | Secbench, the security review benchmark |

[`scripts/check-boundaries.mjs`](scripts/check-boundaries.mjs) enforces who may depend on whom.

## Conventions

- **Schemas first.** Define data with zod in `core` and infer the type. Reject unknown fields.
- **Treat every boundary as hostile.** Files, IPC arguments, tool output and model output arrive as
  `unknown`. Parse them, and limit their size.
- **Paths from the UI are data, not permission.** Check them again in the main process.
- **Exact dependency versions.** New releases wait seven days. A new dependency, or one that wants to run
  an install script, needs a reason in the pull request.
- **Relative imports end in `.js`**, because the libraries run in Node without a bundler.
- **Tests sit beside the code** as `name.test.ts`. Desktop window tests are in `packages/desktop/e2e`.
- **Commit messages follow [Conventional Commits](https://www.conventionalcommits.org)**; CI checks them.
- **Record decisions** that are hard to reverse in [`docs/decisions`](docs/decisions/README.md).

## Design documents

[Roadmap](docs/roadmap.md) · [Architecture](docs/architecture.md) · [Security model](docs/security-model.md) ·
[Content store](docs/content-store.md) · [Scan pipeline](docs/scan-pipeline.md) ·
[AI pipeline](docs/ai-pipeline.md) · [Gezel workstream](docs/gezel-workstream.md)
