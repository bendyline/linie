# Linie

Linie is a free, open-source security scanner that runs on your own computer. It keeps track of your
code over time, checks it with static analysis and local AI models, and writes reports about what
needs defending.

> **Status: early.** The command line is [on npm](https://www.npmjs.com/package/@bendyline/linie-cli). The desktop app works,
> but has no release yet. Linie cannot open installers so far, and runs
> [other scanners](docs/scan-pipeline.md#other-scanners) only on macOS; see the [roadmap](docs/roadmap.md).

## What it does

- **Watch folders** and rescan only what changed.
- **Check what they depend on**, too: a [bill of health](docs/npm.md) for every npm package that a project installs.
- **Look inside [release files](docs/releases.md)** such as zip, tgz, deb and asar.
- **Look at the [wording](docs/scan-pipeline.md#wording)** of your own files before others do: private details, swear words, and
  what AI agents leave behind.
- **Check [websites](docs/websites.md)** for risky scripts, missing protection and unexpected changes, and your own sites for
  exposed files.
- **Assess a project as a whole** with a local AI model: how it is built, what could go wrong, and whether the code allows it.

A light scan looks at known hotspots in minutes. With a model, a scan reads the most important files, the whole
project, or the project and everything it depends on. That goes in priority order, over days if needed, and picks
up where it stopped.

## Install

The command line needs Node.js 24.

```sh
npm install --global @bendyline/linie-cli

linie scan ../some-project
linie findings some-project
linie report some-project --format html --output report.html
```

`linie --help` lists every command. For now, the desktop app has to be [built from source](#develop).

## What you can rely on

- **Linie reports; it never changes your code.** Reports are written so that you, or a tool you choose,
  can act on them.
- **AI models get no network and no file access.** They read what Linie shows them and nothing else.
- **Your code stays on your computer**, unless you choose a model that runs somewhere else. Linie asks first, and shows it
  all the time. Checking npm packages sends their names to
  npm and OSV. Checking a website asks that site for its pages, and other servers for the code those pages load.
  Nothing else leaves.
- **"Not reviewed" never looks like "clean".** Every report says what was covered and what was not.

The [security model](docs/security-model.md) has the full list and how each rule is enforced.

## Develop

You need Node.js 24 and pnpm 11.15.1 (`corepack enable` provides it).

```sh
pnpm install
pnpm all     # typecheck, lint, test, build and the desktop window test
pnpm app     # build and open the desktop app, and reload it as the UI changes (same as pnpm dev)
```

Try a scan with the command line after `pnpm build`:

```sh
node packages/cli/dist/bin.js scan ../some-project
node packages/cli/dist/bin.js findings some-project
node packages/cli/dist/bin.js report some-project --format html --output report.html

# Private details, swear words and what AI agents left in its text
node packages/cli/dist/bin.js wording some-project

# Check a project and every package it installs, only the packages, or a single one
node packages/cli/dist/bin.js scan ../some-project --dependencies
node packages/cli/dist/bin.js npm ../some-project
node packages/cli/dist/bin.js npm lodash@4.17.21

# Look inside a release file, check a website, or check what a branch changes
node packages/cli/dist/bin.js release app.zip --previous app-old.zip
node packages/cli/dist/bin.js site example.com
node packages/cli/dist/bin.js compare . main my-branch

# Have a model on this computer read the most important files, for up to 20 minutes.
# init downloads Gezel's engine and the model it recommends here; models list --all shows others.
node packages/cli/dist/bin.js init
node packages/cli/dist/bin.js scan some-project --profile core --minutes 20
node packages/cli/dist/bin.js assess some-project
```

[AGENTS.md](AGENTS.md) explains the layout and conventions.

## Suggest a change

We do not accept pull requests. Suggestions are welcome as issues, ideally written as a prompt; see
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Fonts, security articles and packages by others have their own terms, listed in [NOTICE.md](NOTICE.md).
