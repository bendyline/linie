import { type FileFinding, holdsPackages } from '@bendyline/linie';
import { z } from 'zod';
import type { Scanner } from './scanner.ts';

const VERSION = '8.30.1';
const RELEASE = `https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}`;

/** The names that rules of Gitleaks ask for. Any other name says nothing to it. */
const NAMED = /\.(php|tf|hcl|ya?ml)$/i;
/** Full of hashes that look like secrets. */
const LOCKFILE =
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|go(?:\.work)?\.sum|[^/]+\.lock(?:b|file)?)$/i;
const LOCKFILE_NAME = 'lockfile.txt';

/** Rules that go by how random a value looks, or that match what is often no secret at all. */
const VAGUE = new Set(['generic-api-key', 'jwt', 'curl-auth-header', 'curl-auth-user']);
const MARK_RULE = 'linie-mark';
/** The first line of each copy. The lines of the file come after it. */
const START = 'linie';

const ADVICE =
  'Check whether it is real. If it is, anyone who can read this file can use it: revoke it where it was issued, then load the new one from outside the code. Deleting it here is not enough if it was ever committed or published.';

/** Only what Linie uses. The words of a rule are left out: they could carry anything. */
const ReportSchema = z.array(
  z.object({
    RuleID: z
      .string()
      .max(64)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    StartLine: z.number().int().min(1),
    Secret: z.string(),
    File: z.string(),
  }),
);

/**
 * Finds passwords and keys. Two things in it would let a hostile project hide a file, so Linie
 * works around both. It skips files by their name, such as `jquery-x.js`, so copies have neutral
 * names. And it skips text that starts like a PDF or an archive, without a word, so copies start
 * with a line of Linie's. In case something else makes it skip one, each copy ends with a line that
 * only Linie's own rule finds: without that line in the report, the file was not read.
 */
export const gitleaks: Scanner = {
  id: 'gitleaks',
  name: 'Gitleaks',
  version: VERSION,
  revision: 1,
  what: 'Finds passwords and keys of more than 200 kinds.',
  origin: 'github.com/gitleaks/gitleaks',
  license: 'MIT',
  downloads: {
    'darwin-arm64': {
      url: `${RELEASE}/gitleaks_${VERSION}_darwin_arm64.tar.gz`,
      bytes: 7_897_593,
      sha256: 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
      program: 'gitleaks',
      programSha256: 'ba52fb1bfabbcde42f032afad3d6e0b19dff8ed105229a16e7caa338bbc0e84f',
    },
    'darwin-x64': {
      url: `${RELEASE}/gitleaks_${VERSION}_darwin_x64.tar.gz`,
      bytes: 8_359_235,
      sha256: 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709',
      program: 'gitleaks',
      programSha256: 'cee01fea7173f1b779dff188e1c26ecbcb4027d394acc573b23aaf0be260e291',
    },
  },
  // Secrets in a package someone else wrote are theirs to care about.
  appliesTo: (source) => !holdsPackages(source),
  nameOf(path) {
    if (LOCKFILE.test(path)) return LOCKFILE_NAME;
    if (/(?:^|\/)nuget\.config$/i.test(path)) return 'nuget.config';
    const extension = NAMED.exec(path)?.[1];
    return extension ? `file.${extension.toLowerCase()}` : 'file.txt';
  },
  copyOf: (text, mark) => `${START}\n${text}\n${mark}\n`,
  config: (mark) =>
    `[extend]\nuseDefault = true\n\n[[rules]]\nid = "${MARK_RULE}"\nregex = '''${mark}'''\n`,
  args: ({ config, report }) => [
    'dir',
    '.',
    '--config',
    config,
    // A comment in a scanned file would hide a secret otherwise.
    '--ignore-gitleaks-allow',
    '--no-banner',
    '--log-level',
    'error',
    // Findings are no failure. Any other code than 0 now means that something went wrong.
    '--exit-code',
    '0',
    '--report-format',
    'json',
    '--report-path',
    report,
  ],
  read(report, mark) {
    const read = new Set<string>();
    const found: { file: string; finding: FileFinding }[] = [];
    for (const item of ReportSchema.parse(JSON.parse(report) ?? [])) {
      const { RuleID: rule, Secret } = item;
      const line = item.StartLine - 1;
      const file = item.File.replace(/^\.\//, '');
      if (rule === MARK_RULE) {
        if (Secret === mark) read.add(file);
        continue;
      }
      if (line < 1) continue;
      const isVague = VAGUE.has(rule);
      if (isVague && file.endsWith(LOCKFILE_NAME)) continue;
      found.push({
        file,
        finding: {
          rule: `secret/gitleaks-${rule}`,
          severity: isVague ? 'medium' : 'high',
          confidence: isVague ? 'low' : 'medium',
          title: isVague
            ? 'A value that looks like a secret'
            : `A secret: ${rule.replaceAll('-', ' ')}`,
          detail: `Gitleaks found it. ${ADVICE}`,
          cwe: 'CWE-798',
          line,
          evidence: hide(Secret),
        },
      });
    }
    return { read, found };
  },
  // One line can hold several secrets, above all in a built file. So the line alone says little.
  isSame(finding, own) {
    if (finding.rule === 'secret/gitleaks-private-key') return own.rule === 'secret/private-key';
    return own.evidence.includes(finding.evidence);
  },
};

/**
 * Enough to tell one secret from the next, in the way that Linie's own checks do it. What stands
 * around it is left out, because that can be another secret.
 */
function hide(secret: string): string {
  const shown = secret.slice(0, Math.min(4, Math.floor(secret.length / 4)));
  return `${shown}…(${secret.length} characters hidden)`;
}
