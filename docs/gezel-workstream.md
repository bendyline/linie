# Gezel workstream

Linie should leave Gezel a safer and more capable host for AI. Code that other apps could use belongs there. The content
store stays here.

Each item starts as a decision record in Gezel's `docs/decisions`, is then built and released in Gezel, and is then used
by Linie. Only G-5, G-8, G-10, G-12, G-13, G-16 and G-17 have been started.

| Id | Change | Why Linie needs it | Blocks |
| --- | --- | --- | --- |
| G-0 | Harden `security_scan`: run its scanners in a sandbox, without network, ignoring the project's own config | Nothing directly. It is an existing gap in Gezel, found while planning Linie. | — |
| G-1 | Run any executable in the sandbox, as a small standalone package. Add filesystem limits on Linux, read limits on macOS, and CPU, memory and output limits. | Scanners and archive extractors | M5, M8 |
| G-2 | Publish reusable pieces: archive guard and extraction, the guard against requests to private addresses, injection patterns, code pattern scan, large-file splitting, symbol extraction | Avoids copies in Linie | — |
| G-3 | Run inference engines in the sandbox, with loopback networking only | Engines start unconfined today | — |
| G-4 | A background lane for app requests, and a signal for when heavy work is welcome | Long scans must give way to the user's own work | — |
| G-5 | Tool turns that end in schema-checked output and summarize long conversations | Simpler, longer investigations. Linie now uses turns ([0010](decisions/0010-research-turns-run-by-gezel.md)): a tool's `endTurn` ends one, and its tools record and check what the model finds, so a schema-checked ending is no longer needed. | — |
| G-6 | Let an app supply its own `.gezk` catalog | Optional; Linie reads its help directly, with Gezel's reader | — |
| G-7 | A stricter security profile for a single session or app | Using the user's own Gezel instead of a private one | — |
| G-8 | Run Linie's [task pack](liniebench.md) in the evaluation harness, which works as `pnpm eval:liniebench`, and publish its scores in the model catalog, which is still to do | Model scores for security review ([0009](decisions/0009-liniebench.md)) | — |
| G-9 | Keep raw website files when capturing, and separate the crawler from the connector | Website scanning. Linie now has a small crawler of its own, so nothing waits for this. | — |
| G-10 | A viewer for `.gezk` catalogs in the app kit. Built and used by Linie's help, but not released yet: until then, Linie needs `pnpm link:gezel app-kit`. | Help and the security reference ([0008](decisions/0008-help-and-security-reference-as-catalogs.md)) | A green CI |
| G-11 | Say in the docs that a local model never sees the JSON schema of an answer, only its field names through the grammar, where OpenAI's API shows it. Maybe offer to put it in the prompt. | Nothing directly. Linie can explain the fields itself, which is an experiment so far ([Liniebench](liniebench.md#results)). | — |
| G-12 | An engine pill in the app kit, and a way to ask a private host what its models do. Built and used in Linie's title bar, but not released yet: the pill needs `pnpm link:gezel app-kit`, and says something only with `app-sdk` and `inference` linked too. Without those it disappears once the host has started. | A review can keep a computer busy for hours, and the window should say with what | — |
| G-13 | A `seed` for turns, as chat completions have. Built in the Gezel checkout (`app-turn.ts` and the `/v1/turns` route), not released yet. The release that Linie pins refuses a turn with a `seed`, so `turnInput` in `packages/engine/src/ai/turn.ts` leaves it out until then. | Repeatable runs of the arms with tools. Until then they rely on temperature 0. | A Gezel release |
| G-14 | Turns on cloud models, with the same rule that the app supplies every tool | Comparing local models with a cloud model in the arms with tools | — |
| G-15 | Let a private host say whether a model can run without preparing it, as its weights may be here without the engine or the MLX runtime. Recommend among the models already here too. | `linie init` cannot check a computer without downloading, and `linie models list` calls a model ready when only its weights are here. Gezel recommends only models still to download, so a build server that loses Linie's settings would download a second model unless it gives `--model`. | — |
| G-16 | A `ChatRunner` for the app kit's chat: a page shows turns that run elsewhere, with attachments, live steps and slots for the app (Gezel decision 0044). Built in the Gezel checkout (`packages/app-kit/src/react/chat-session.ts`, `chat.tsx`), not released yet: until then, the Investigate tab needs `pnpm link:gezel app-kit`. | The Investigate tab, whose turns and tools must run in the engine ([0011](decisions/0011-investigations.md)) | A Gezel release |
| G-17 | A turn's text without the tool calls a model writes as text, and what the model thinks sent apart, as `reasoning` (Gezel decision 0045). The app kit draws a turn's thoughts, text and tool calls in the order they came. Built in the Gezel checkout (`packages/core/src/tool-loop/visible-reply.ts`, `run-turn.ts`, the app kit's `chat.tsx`), not released yet. Until then a local model's `<tool_call>` markup shows in an answer, and `fromWireEvent` in `packages/engine/src/ai/turn.ts` reads `reasoning` by its shape. | The Investigate tab and `linie investigate` show a model's answer as it is meant to be read | A Gezel release |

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
- **knowledge:** sign and publish the [security reference](security-reference.md#the-key), a smaller edition of the computer
  security catalog that Linie packs in.

## Developing against a local checkout

Build the sibling repository, then run `pnpm link:gezel` or `pnpm link:squisq`. This links every package of the sibling that
Linie declares. Name folders of the sibling's `packages` to link only those, as in `pnpm link:gezel app-kit`. `pnpm link:status` shows what is linked, and the matching `unlink:` command goes back to the npm release.

Only `node_modules` changes, so a link cannot be committed. While it lasts, `pnpm all` tests the sibling and not the release
that CI uses.
