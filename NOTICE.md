# Third-party notices

Linie's own code, help and benchmark cases are under the [MIT License](LICENSE). That license does not cover the work of
others listed here. Each item keeps its own terms.

This page is an overview of what needs credit or special care. It does not replace the full license texts. An installed app has
them for everything in it, in the folder `licenses` of its resources.

## In this repository

| Item | License | Credit |
| --- | --- | --- |
| Hanken Grotesk, in `packages/react/src/fonts` | [OFL-1.1](packages/react/src/fonts/LICENSE-HankenGrotesk-OFL-1.1.txt) | Copyright 2021 The Hanken Grotesk Project Authors, <https://github.com/marcologous/hanken-grotesk> |

## In the desktop app

### Security reference

The [security reference](docs/security-reference.md) is not in this repository. A build adds it when it is there. Its
`LICENSES` folder holds the full texts, and the app shows the license and credit below each article.

| Source | License | Credit |
| --- | --- | --- |
| [Common Weakness Enumeration](https://cwe.mitre.org) | [CWE Terms of Use](https://cwe.mitre.org/about/termsofuse.html) | © 2006–2026, The MITRE Corporation. CWE, CWSS, CWRAF, and the CWE logo are trademarks of The MITRE Corporation. |
| [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | The OWASP Foundation and contributors |
| [OWASP Top 10 for LLM Applications 2025](https://genai.owasp.org) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | The OWASP Foundation and contributors |
| [OpenSSF Best Practices guides](https://github.com/ossf/wg-best-practices-os-developers) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Open Source Security Foundation and contributors |
| [CodeQL query help](https://github.com/github/codeql) | [MIT](https://opensource.org/license/mit) | Copyright (c) 2006-2025 GitHub, Inc. |

Bendyline changed the format of all of them to Markdown. In the OWASP and OpenSSF texts, images are left out and links are
rewritten. The changed OWASP texts are shared under CC BY-SA 4.0 as well. None of these organizations endorses Linie.

### Fonts and icons

These come with the packages that Linie is built from.

| Item | License | Credit | Comes with |
| --- | --- | --- | --- |
| Noto Sans KR, Noto Sans SC | OFL-1.1 | Copyright 2014-2021 Adobe, with Reserved Font Name 'Source' | `@bendyline/squisq-formats` |
| Noto Emoji | OFL-1.1 | Copyright 2013-2026 Google LLC | `@bendyline/squisq-formats` |
| DejaVu Sans, DejaVu Sans Mono | Bitstream Vera and Arev font licenses | Copyright (c) 2003 Bitstream, Inc.; copyright (c) 2006 Tavmjong Bah. DejaVu changes are in the public domain. | `@bendyline/squisq-formats` |
| [Font Awesome Free](https://fontawesome.com) | Icons CC BY 4.0, fonts OFL-1.1, code MIT | Fonticons, Inc. | `@bendyline/squisq-formats` |
| Character maps for Chinese, Japanese and Korean | BSD-3-Clause | Copyright 1990-2009 Adobe Systems Incorporated | `pdfjs-dist`, through `@bendyline/squisq-formats` |
| [Codicons](https://github.com/microsoft/vscode-codicons) | Icons CC BY 4.0, code MIT | Microsoft Corporation | `monaco-editor` |

## Packages

These are the packages of others that Linie depends on directly. `pnpm licenses list` shows every package, with those that
come along.

| Package | License |
| --- | --- |
| [commander](https://github.com/tj/commander.js) | MIT |
| [electron](https://github.com/electron/electron) | MIT. It contains Chromium and Node.js, which have notices of their own. |
| [monaco-editor](https://github.com/microsoft/monaco-editor) | MIT. Its `ThirdPartyNotices.txt` lists more. |
| [react, react-dom](https://github.com/facebook/react) | MIT |
| [tar](https://github.com/isaacs/node-tar) | BlueOak-1.0.0 |
| [zod](https://github.com/colinhacks/zod) | MIT |

[Gezel](https://github.com/bendyline/gezel/blob/main/NOTICE.md) and
[Squisq](https://github.com/bendyline/squisq/blob/main/NOTICE.md) are Bendyline's own, under the MIT License, and have
notices for what they bring along.

### ffmpeg is under the GPL

`@bendyline/squisq-editor-react` installs [`@ffmpeg/core`](https://github.com/ffmpegwasm/ffmpeg.wasm), which is under
**GPL-2.0-or-later**. It is for exporting video, which Linie does not do. The desktop build contains a small MIT-licensed
loader for it and not `@ffmpeg/core` itself. Keep it that way: whoever distributes `@ffmpeg/core` has to meet the terms of
the GPL, which include offering its source.

### elkjs is under the EPL

The desktop build contains [`elkjs`](https://github.com/kieler/elkjs), which places the boxes and lines of some Mermaid
diagrams. It comes with `mermaid`, through `@bendyline/squisq-react` and `@bendyline/squisq-editor-react`. Its authors
offer it under EPL-2.0 or GPL-3.0-or-later. Linie uses it under **EPL-2.0**.

| | |
| --- | --- |
| License | [Eclipse Public License 2.0](packages/desktop/licenses/LICENSE-elkjs-EPL-2.0.md) |
| Credit | Copyright (c) 2017, 2021 Kiel University and others |
| Source | [elkjs 0.12.2](https://github.com/kieler/elkjs/tree/0.12.2), which Linie does not change. Its layout code is made from the Java code of the [Eclipse Layout Kernel](https://github.com/eclipse-elk/elk). |

Every release of the desktop app has to carry the license text and this notice, which says where the source is. When the
version of `elkjs` changes, change the link to its source here too.
