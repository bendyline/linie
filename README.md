# Linie

Linie is a free, open-source security scanner that runs on your own computer. It keeps track of your
code over time, checks it with static analysis and local AI models, and writes reports about what
needs defending.

> **Status: foundations only.** The project structure, the design and an empty desktop window exist.
> Nothing scans yet. The [roadmap](docs/roadmap.md) shows what comes next.

## What it will do

- **Watch folders** and rescan only what changed.
- **Give npm projects a bill of health** from their lockfile.
- **Look inside release files** such as tgz, zip, deb and exe.
- **Check websites you own** for exposed files, vulnerable scripts and unexpected changes.

A light scan looks at known hotspots in minutes. A comprehensive scan works through everything in
priority order, over days if needed, and picks up where it stopped.

## What you can rely on

- **Linie reports; it never changes your code.** Reports are written so that you, or a tool you choose,
  can act on them.
- **AI models get no network and no file access.** They read what Linie shows them and nothing else.
- **Your code stays on your computer.** Linie uses only local models unless you opt in for a specific
  project.
- **"Not reviewed" never looks like "clean".** Every report says what was covered and what was not.

The [security model](docs/security-model.md) has the full list and how each rule is enforced.

## Develop

You need Node.js 24 and pnpm 11.15.1 (`corepack enable` provides it).

```sh
pnpm install
pnpm all     # typecheck, lint, test, build and the desktop window test
pnpm dev     # open the desktop app and reload it as the UI changes
```

Read [AGENTS.md](AGENTS.md) for the layout and conventions, and [CONTRIBUTING.md](CONTRIBUTING.md)
before opening a pull request.

## License

[MIT](LICENSE)
