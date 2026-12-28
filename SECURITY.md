# Security policy

## Reporting a vulnerability

Email [support@bendyline.com](mailto:support@bendyline.com) with the subject `[Linie Security]`. Please do
not open a public issue for something that could be exploited.

Include what you can of:

- the affected version or commit
- what an attacker could do
- steps to reproduce, or a small proof of concept

We especially want to hear about a scanned file that can:

- run code, or make Linie or a scanner run it
- cause a network request
- write outside Linie's data directory
- hide or remove a finding, including by instructing an AI model

Please allow time for a fix before you publish details.

## Supported versions

While Linie is below 1.0, only the latest version of each of its [npm packages](docs/publishing.md) gets security fixes. The
desktop app has no release yet, so its fixes go to the `main` branch.
