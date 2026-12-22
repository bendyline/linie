# Gezel workstream

Linie should leave Gezel a safer and more capable host for AI. Code that other apps could use belongs there. The content
store stays here.

Each item starts as a decision record in Gezel's `docs/decisions`, is then built and released in Gezel, and is then used
by Linie. Only G-1, G-5, G-8, G-10, G-12, G-13, G-16 to G-21 and G-23 have been started.

| Id | Change | Why Linie needs it | Blocks |
| --- | --- | --- | --- |
| G-0 | Harden `security_scan`: run its scanners in a sandbox, without network, ignoring the project's own config | Nothing directly. It is an existing gap in Gezel, found while planning Linie. | — |
| G-1 | Run any executable in the sandbox, as a small standalone package. Add filesystem limits on Linux, read limits on macOS, and CPU, memory and output limits. Proposed in [0048](https://github.com/bendyline/gezel/blob/main/docs/decisions/0048-any-program-in-the-sandbox.md) in Gezel: a library that Linie calls in its own process, not a service. `runInSandbox` in `@bendyline/gezel-sandbox` is built for macOS and Linux in the Gezel checkout (`packages/sandbox`, with the `gezel-sandbox` helper), not released yet. Linie runs Gitleaks with it on macOS ([0016](decisions/0016-scanners-of-others.md)), which needs `pnpm link:gezel sandbox` until then. Linux needs 6.2 or later, and the app must ship the helper and name it with `configureSandbox`. Windows refuses every run until its part is built. | Scanners and archive extractors | M5, M8 |
| G-2 | Publish reusable pieces: archive guard and extraction, the guard against requests to private addresses, injection patterns, code pattern scan, large-file splitting, symbol extraction | Nothing. Linie has its own archive reader, address guard and checks, and keeps them: it owns its analyzers, as it will own its scanners. Gezel shares only the sandbox (G-1). | — |
| G-3 | Run inference engines in the sandbox, with loopback networking only | Engines start unconfined today | — |
| G-4 | A background lane for app requests, and a signal for when heavy work is welcome | Long scans must give way to the user's own work | — |
| G-5 | Tool turns that end in schema-checked output and summarize long conversations | Simpler, longer investigations. Linie now uses turns ([0010](decisions/0010-research-turns-run-by-gezel.md)): a tool's `endTurn` ends one, and its tools record and check what the model finds, so a schema-checked ending is no longer needed. | — |
| G-6 | Let an app supply its own `.gezk` catalog | Optional; Linie reads its help directly, with Gezel's reader | — |
| G-7 | A stricter security profile for a single session or app | Using the user's own Gezel instead of a private one | — |
| G-8 | Run Linie's [task pack](liniebench.md) in the evaluation harness, which works as `pnpm eval:liniebench`, and publish its scores in the model catalog, which is still to do | Model scores for security review ([0009](decisions/0009-liniebench.md)) | — |
| G-9 | Keep raw website files when capturing, and separate the crawler from the connector | Website scanning. Linie now has a small crawler of its own, so nothing waits for this. | — |
| G-10 | A viewer for `.gezk` catalogs in the app kit. Built and used by Linie's help, but not released yet: until then, Linie needs `pnpm link:gezel app-kit`. | Help and the security reference ([0008](decisions/0008-help-and-security-reference-as-catalogs.md)) | A green CI |
| G-11 | Say in the docs that a local model never sees the JSON schema of an answer, only its field names through the grammar, where OpenAI's API shows it. Maybe offer to put it in the prompt. | Nothing directly. Linie can explain the fields itself, which is an experiment so far ([Liniebench](liniebench.md#results)). | — |
| G-12 | An engine pill in the app kit, and a way to ask a private host what its models do. Built and used in Linie's title bar, but not released yet: the pill needs `pnpm link:gezel app-kit`, and is there only with `app-sdk` and `inference` linked too. It also shows what other programs use while no model is in memory (`readAiActivity` in the app SDK). | A review can keep a computer busy for hours, and the window should say with what | — |
| G-13 | A `seed` for turns, as chat completions have. Built in the Gezel checkout (`app-turn.ts` and the `/v1/turns` route), not released yet. The release that Linie pins refuses a turn with a `seed`, so `turnInput` in `packages/engine/src/ai/turn.ts` leaves it out until then. | Repeatable runs of the arms with tools. Until then they rely on temperature 0. | A Gezel release |
| G-14 | Turns on cloud models, with the same rule that the app supplies every tool | Comparing local models with a cloud model in the arms with tools | — |
| G-15 | Let a private host say whether a model can run without preparing it, as its weights may be here without the engine or the MLX runtime. Recommend among the models already here too. | `linie init` cannot check a computer without downloading, and `linie models list` calls a model ready when only its weights are here. Gezel recommends only models still to download, so a build server that loses Linie's settings would download a second model unless it gives `--model`. | — |
| G-16 | A `ChatRunner` for the app kit's chat: a page shows turns that run elsewhere, with attachments, live steps and slots for the app (Gezel decision 0044). Built in the Gezel checkout (`packages/app-kit/src/react/chat-session.ts`, `chat.tsx`), not released yet: until then, the Investigate tab needs `pnpm link:gezel app-kit`. | The Investigate tab, whose turns and tools must run in the engine ([0011](decisions/0011-investigations.md)) | A Gezel release |
| G-17 | A turn's text without the tool calls a model writes as text, and what the model thinks sent apart, as `reasoning` (Gezel decision 0045). The app kit draws a turn's thoughts, text and tool calls in the order they came. Built in the Gezel checkout (`packages/core/src/tool-loop/visible-reply.ts`, `run-turn.ts`, the app kit's `chat.tsx`), not released yet. Until then a local model's `<tool_call>` markup shows in an answer, and `fromWireEvent` in `packages/engine/src/ai/turn.ts` reads `reasoning` by its shape. | The Investigate tab and `linie investigate` show a model's answer as it is meant to be read | A Gezel release |
| G-18 | One description for every model, whatever its engine or source, and removing models and stopping downloads on a private host ([0046](https://github.com/bendyline/gezel/blob/main/docs/decisions/0046-model-library-for-apps.md) in Gezel). Built and used, but not released yet: needs `app-sdk` and `inference` linked. | Choosing an engine, and a list with only the models that are here | A green CI |
| G-19 | The list of models and the Add model dialog in the app kit, simple for DocBlocks and advanced for Linie. Built and used, but not released yet: needs `app-kit` linked. | One way to add a model, shared with other apps | A green CI |
| G-20 | Models from a GGUF file or a Hugging Face repository on a private host, each checked before it is added. Built and used, but not released yet: needs `app-kit`, `app-sdk` and `inference` linked. | Models that are not in the catalog | A green CI |
| G-21 | Claude Code and Codex command lines as models that only answer with text ([0047](https://github.com/bendyline/gezel/blob/main/docs/decisions/0047-command-lines-as-text-only-models.md) in Gezel). They keep their own sign-in, so no app holds a key. Built and used, but not released yet: needs `app-kit`, `app-sdk` and `inference` linked. | Comparing with, or using, a model in the cloud ([0012](decisions/0012-models-outside-this-computer.md)) | A green CI |
| G-22 | Model servers that need no key, on a private host. One that needs a key is set up in Gezel. | A model on another computer in the network | [0012](decisions/0012-models-outside-this-computer.md) |
| G-23 | A link from an app to the person's own Gezel, beside its own engines, for everything that needs a key (`createGezelLink` and `createLinkedEmbedding` in the app SDK, `GezelLinkSetting` in the app kit; proposed in [0049](https://github.com/bendyline/gezel/blob/main/docs/decisions/0049-an-app-linked-to-the-persons-gezel.md) in Gezel). Built and used, but not released yet: needs `app-kit` and `app-sdk` linked, and a Gezel app with the same changes, as older ones fail on questions for OpenAI and Anthropic that ask for a form of answer. Still open: a consent of its own for the person's cloud keys, as today any connected app can spend them. Gezel's dialog now says so. | Cloud models, without keys in Linie | [0012](decisions/0012-models-outside-this-computer.md), [0017](decisions/0017-the-persons-own-gezel.md) |
| G-24 | Put `gezel-device-health` in every archive that has an engine. Until now it is only in a platform's general archive, which a host that downloads its engine never gets. Built in the Gezel checkout, for native release 0.1.69. | On Windows only this helper can say how much graphics memory each program holds. Without it, the title bar estimates the model's share from what others held before it loaded. | A native release of Gezel, and its pin |
| G-25 | A test that the depth of thinking that an app asks for reaches llama.cpp and MLX, in chat completions and in turns. A reading of the checkout on 19 December 2026 suggests that only "off" reaches an engine in a chat, that `low`, `medium` and `high` do nothing there, and that a turn passes even `none` to its session without turning thinking off. To confirm. | Arms that compare depths of thinking measure nothing until it works ([systemic analysis](systemic-analysis.md)) | — |
| G-26 | Run docbench's judge, by rubric or by matching items against a key, on what Liniebench's cases write | The Reports family, and how well a model describes an architecture in words | — |
| G-27 | The window and the number of slots as options of a private host, not an environment variable | Questions about a whole project at once. Today every question has 32,768 tokens. | — |
| G-28 | Embeddings on a private host, and the extraction of symbols of G-2 as a package | Search by meaning and outlines of files, only if the [index](systemic-analysis.md#3-the-project-index) shows that they help | — |
| G-29 | Say in the list of models which ones can see. Today every entry says `images: false` (`packages/inference/src/http/routes/v1-models.ts`), also for a model that answers questions about pictures: Qwen 3.8 27B on MLX read 6 of 6 screenshots on 21 December 2026. And refuse a picture that the model will not get. By its code, llama.cpp without a projector leaves it out with only a line in the debug log, and MLX puts a note in its place if the vision part does not load. The model then answers about a picture that it never saw. | [Looking at pictures](ai-pipeline.md#looking-at-pictures). Linie believes the list, so until then it sends no picture and the setting has no effect. | — |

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
