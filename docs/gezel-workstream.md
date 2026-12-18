# Gezel workstream

Linie should leave Gezel a safer and more capable host for AI. Code that other apps could use belongs there. The content
store stays here.

Each item starts as a decision record in Gezel's `docs/decisions`, is then built and released in Gezel, and is then used
by Linie. Nothing here has been started.

| Id | Change | Why Linie needs it | Blocks |
| --- | --- | --- | --- |
| G-0 | Harden `security_scan`: run its scanners in a sandbox, without network, ignoring the project's own config | Nothing directly. It is an existing gap in Gezel, found while planning Linie. | — |
| G-1 | Run any executable in the sandbox, as a small standalone package. Add filesystem limits on Linux, read limits on macOS, and CPU, memory and output limits. | Scanners and archive extractors | M5, M8 |
| G-2 | Publish reusable pieces: archive guard and extraction, the guard against requests to private addresses, injection patterns, code pattern scan, large-file splitting, symbol extraction | Avoids copies in Linie | — |
| G-3 | Run inference engines in the sandbox, with loopback networking only | Engines start unconfined today | — |
| G-4 | A background lane for app requests, and a signal for when heavy work is welcome | Long scans must give way to the user's own work | — |
| G-5 | Tool turns that end in schema-checked output and summarize long conversations | Simpler, longer investigations | — |
| G-6 | Let an app supply its own `.gezk` catalog | Optional; Linie can read catalogs directly | — |
| G-7 | A stricter security profile for a single session or app | Using the user's own Gezel instead of a private one | — |
| G-8 | Accept the secbench task pack in the evaluation harness | Model scores for security review | — |
| G-9 | Keep raw website files when capturing, and separate the crawler from the connector | Website scanning | M9 |

## Where the code is today

Paths are in the Gezel repository.

| Piece | Path |
| --- | --- |
| Private host and tool turns | `packages/app-sdk` |
| AI settings and model downloads | `packages/app-kit` |
| npm package download and extraction, already published | `packages/catalog/src/install/npm-package.ts` |
| Archive guard, injection patterns | `packages/service/src/safety` |
| Code pattern scan and external scanners | `packages/service/src/security` |
| Sandbox | `packages/service/src/sandbox` |
| Large-file splitting | `packages/service/src/chat/large-content.ts` |
| Symbol extraction | `packages/service/src/index-store/symbols.ts` |
| Private address guard, filtering proxy | `packages/service/src/utils/ssrf.ts`, `packages/service/src/page-capture/filter-proxy.ts` |
| Benchmark pack contract | `packages/core/src/eval/bench-pack.ts` |

## Related work

- **squisq:** video links and images in raw HTML can load from the network even under the local-only policy. Reports need a
  setting for untrusted content. Line numbers, highlighted lines and callouts would also help.
- **knowledge:** publish the computer security catalog.

## Developing against a local checkout

Build the sibling repository, then run `pnpm link:gezel` or `pnpm link:squisq`. Undo it with the matching `unlink:` command
before committing. No package depends on either one yet, so linking has no effect until M2 (squisq) and M4 (Gezel).
