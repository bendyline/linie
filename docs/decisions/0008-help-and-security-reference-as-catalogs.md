# 0008 — Help and security reference are catalogs, and the app can hold a newer one

Status: Accepted (2026-12)

## Context

Help is text inside the settings. A security reference (CWE, OWASP, CodeQL's help) would help people and models to judge
findings. Gezel has a file format for both, `.gezk`, with topics, search and a viewer that other apps can use. Reading one
needs no model and no network.

Security knowledge ages faster than the app. An installed app often cannot change its own files.

## Decision

- Linie ships two catalogs: its help, and a security reference.
- **The packed-in copies are never changed.** They ship unpacked, because a `.gezk` must be unpacked to be read, and nothing
  is then stored twice.
- **A newer security reference is a second copy**, in Linie's data folder. Linie uses the newest copy that passes its checks.
  If the download is damaged or removed, the packed-in one is still there. A newer app replaces an older download.
- **Updating follows rule 2.** The app downloads, after the user asks, from a fixed place on GitHub, and records each request.
  It opens the file only if Bendyline signed it. The public key is part of the app.
- Help is never updated alone. It describes the version it came with. Its articles are Markdown in `packages/desktop/help`,
  and the built catalog is committed next to them, because building one needs a model that CI should not download. A test fails
  when the two differ.
- The packed-in reference holds what changes slowly. Advisories and lists of malicious packages go stale within days, and
  Linie already asks OSV about npm packages.
- Article text is data, for the page and for models. Only links between articles work. Other addresses are shown as text.

## Alternatives considered

- **Pack in the whole security catalog.** It is 400 MB. Most of that is advisories. The slow part is about 90 MB.
- **Only download it.** Then nothing is there on a computer without a network, or before the user agrees to a download.
- **Replace the packed-in copy.** It fails without the right to write there, and breaks the signature of a macOS app.

## Consequences

- The knowledge repository builds the smaller edition, and has to sign it. Until there is a key, the app offers no updates.
  [The security reference](../security-reference.md) has the steps.
- The app grows by about 75 MB.
- Reports should name the version of the reference that they quote.
- Security text quotes exploits, and antivirus software compares content, not file types. A `.gezk` keeps its passages as
  plain text, so it can raise an alert. Both packages are scanned before a release, and an alert on a computer must not
  stop Linie from starting.
