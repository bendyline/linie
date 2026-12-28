# The security reference

Linie comes with about 1,900 articles on weaknesses in software and how to prevent them: MITRE's CWE, the OWASP cheat sheets
and Top 10 for LLM applications, the OpenSSF guides, and the help of GitHub's CodeQL. People browse and search them in the
app, and a finding that names a CWE leads to its article. [0008](decisions/0008-help-and-security-reference-as-catalogs.md)
says why it works this way.

## Where it comes from

The [knowledge repository](https://github.com/bendyline/knowledge) builds it from the sources, as the catalog
`bendyline/security-reference`. Its `docs/computer-security.md` has the commands. Every article keeps its license and
credit, and the app shows them below it.

## Packing it in

`pnpm build` and `pnpm app` unpack the catalog into the app and check every file in it against its hash. They take, in
this order:

1. the file that `LINIE_SECURITY_REFERENCE` names,
2. the published one that `PUBLISHED` in `packages/desktop/scripts/unpack-catalogs.mjs` names. There is none yet,
3. the newest one that was built in a knowledge checkout next to this one, unless the build is for a release,
4. none. The build says so, and the app works without: the links and the page are not there.

CI has neither, so it tests with a small catalog of its own.

**For the installers:** publish the catalog, then set `PUBLISHED` to its address and SHA-256 hash. The build downloads
that one file and compares it. A release must not depend on what happens to be on the computer that builds it.

## Updating it

A newer reference is a second copy in `catalogs/security/<version>` in Linie's [data folder](architecture.md#data-on-disk).
Linie opens the newest copy that works. It deletes a download that is older than what came with the app.

When the user asks for an update, Linie:

1. reads the list of releases of the knowledge repository from `api.github.com`,
2. shows the version and its size, and waits for the user to choose it,
3. downloads the file from `github.com`, which keeps it at `release-assets.githubusercontent.com`,
4. checks the signature with a key that is built into Linie, and that the file is the catalog and version it should be,
5. unpacks it into a folder of its own, comparing every file with the hash that was signed,
6. opens it once, and only then gives the folder its name.

So neither GitHub nor anyone on the way can put something else in its place. An older version is never offered.

## The key

**There is no key yet, so the app does not offer updates.** Whoever holds the private key decides what every copy of Linie
accepts, so it has to be made and kept by a person, offline.

1. Make a pair of keys on a computer you trust. Keep the private one out of every repository and every CI:

   ```sh
   openssl genpkey -algorithm ed25519 -out linie-catalogs.pem
   openssl pkey -in linie-catalogs.pem -pubout -out linie-catalogs.pub
   ```

2. Build the catalog with `--sign-key linie-catalogs.pem`, and publish it.
3. Add the public key to `CATALOG_KEYS` in `packages/engine/src/catalog/update.ts`. `knowledgeKeyId` in
   `@bendyline/gezel-knowledge` gives its id.
4. Add the update to what the help says about the network, in `packages/desktop/help/content/trust/access.md`.

To replace a key, ship a Linie that knows both, sign with the new one, and remove the old one in a later release.

## Antivirus software

Security articles quote exploits, and antivirus software looks at content. Scan a new version before packing it in. On
Windows, this only reports:

```powershell
& "$env:ProgramFiles\Windows Defender\MpCmdRun.exe" -Scan -ScanType 3 -DisableRemediation -File <folder>
```
