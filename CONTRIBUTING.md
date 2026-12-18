# Contributing

Issues and ideas are welcome. Please open an issue before starting anything larger than a small fix, so
we can agree on the approach.

Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Making a change

1. Read [AGENTS.md](AGENTS.md), especially the rules that never bend.
2. Run `pnpm install`, then `pnpm all` to confirm a clean start.
3. Make the change, with tests.
4. Run `pnpm all` again. CI runs the same command on Linux, Windows and macOS.
5. Write commit messages as [Conventional Commits](https://www.conventionalcommits.org), for example
   `feat(store): record symlinks`.

## Test samples

Never commit live malware or real credentials. Write a harmless file that shows the same pattern, and add
its exact path to `.gitleaks.toml` if it has to look like a secret.
