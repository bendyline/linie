# 0001 — Gezel's toolchain, DocBlocks' architecture

Status: Accepted (2026-12)

## Context

Linie is an Electron app and a command line built on Gezel. It has two siblings to learn from. DocBlocks has
the closest shape: a core library, a CLI and a hardened Electron shell. Gezel is where shared engine code will
move. They use different tools: DocBlocks has npm workspaces, ESLint, Prettier and Mocha; Gezel has pnpm, Biome
and vitest.

## Decision

- **Tools come from Gezel:** pnpm, Biome, vitest, zod, TypeScript 6.
- **Structure comes from DocBlocks:** package layers, one typed bridge object, checked IPC, a locked-down
  window, and a CLI that runs the engine in-process.
- **The AI pipeline lives in the engine**, not in the React package as it does in DocBlocks.
- **`tsc -b` builds the libraries.** Typecheck and build are the same incremental run. tsup bundles only the
  Electron main and preload scripts.
- **The desktop app has no development server.** It loads `app://linie` in development too, so every run uses the
  release content policy.

## Alternatives considered

- **DocBlocks' tools.** Code that moves between Linie and Gezel would need reformatting and its tests rewritten.
- **tsup for the libraries.** Bundling gains nothing for Node packages, and Gezel had to patch tsup's type
  output to keep memory use in bounds.
- **A Vite development server.** It gives faster UI updates but needs a second trusted origin and a looser content
  policy that only developers would ever run.

## Consequences

- Tests and bundles read workspace source through the `@bendyline/source` export condition, so neither can
  pick up a stale build.
- UI changes reload the window instead of updating in place. If that slows work on the screens, add a separate
  preview page for `linie-react` and leave the app as it is.
