import type { FileFinding } from '@bendyline/linie';
import type { ArchiveFile, Oddity } from './entry.ts';

type Facts = Omit<FileFinding, 'line' | 'evidence'>;

/** Problems with how an archive was made. */
export const ODDITY_RULES: Record<Oddity['kind'], Facts> = {
  'path-escape': {
    rule: 'archive/path-escape',
    severity: 'high',
    confidence: 'high',
    title: 'Tries to write outside its own folder',
    detail:
      'The archive names a file above the folder it is unpacked into. Honest tools never make this.',
    cwe: 'CWE-22',
  },
  duplicate: {
    rule: 'archive/duplicate-file',
    severity: 'medium',
    confidence: 'high',
    title: 'Holds two versions of the same file',
    detail:
      'Tools disagree about which one counts, so a reviewer may read one while another gets installed.',
    cwe: 'CWE-436',
  },
  'name-mismatch': {
    rule: 'archive/name-mismatch',
    severity: 'high',
    confidence: 'high',
    title: 'Gives one file two names',
    detail:
      'The list at the end of the archive and the file itself disagree. Two tools can see different content.',
    cwe: 'CWE-436',
  },
  link: {
    rule: 'archive/link',
    severity: 'low',
    confidence: 'high',
    title: 'Holds a link',
    detail: 'A link can point out of the folder it is unpacked into. Check where it leads.',
    cwe: 'CWE-59',
  },
  encrypted: {
    rule: 'archive/encrypted',
    severity: 'medium',
    confidence: 'high',
    title: 'Holds an encrypted file',
    detail: 'Linie cannot read it, and neither can any other scanner. Ask why it is hidden.',
    cwe: null,
  },
  'cannot-unpack': {
    rule: 'archive/not-opened',
    severity: 'info',
    confidence: 'high',
    title: 'Linie could not look inside this file',
    detail: 'Nothing is known about what it holds. Check it in another way.',
    cwe: null,
  },
};

const PRIVATE_FILE: Facts = {
  rule: 'release/private-file',
  severity: 'high',
  confidence: 'medium',
  title: 'Ships a file that usually holds secrets',
  detail:
    'Anyone who downloads the release can read it. Take it out, and replace any key or password in it.',
  cwe: 'CWE-538',
};
const REPOSITORY: Facts = {
  rule: 'release/git-folder',
  severity: 'medium',
  confidence: 'high',
  title: 'Ships the git repository',
  detail: 'It holds the whole history, with everything that was ever deleted from the code.',
  cwe: 'CWE-527',
};
const SOURCE_MAP: Facts = {
  rule: 'release/source-map',
  severity: 'low',
  confidence: 'high',
  title: 'Ships a source map',
  detail:
    'It often contains the original source code with its comments. That is fine for open source, and a leak otherwise.',
  cwe: 'CWE-540',
};
const SET_USER: Facts = {
  rule: 'release/runs-as-owner',
  severity: 'medium',
  confidence: 'high',
  title: 'Runs with the rights of its owner, whoever starts it',
  detail: 'A mistake in such a program gives those rights to every user. Check that it is needed.',
  cwe: 'CWE-250',
};
const UNSIGNED: Facts = {
  rule: 'release/unsigned-program',
  severity: 'low',
  confidence: 'high',
  title: 'A Windows program without a signature',
  detail: 'Windows warns about it, and nobody can tell whether it was changed after you built it.',
  cwe: 'CWE-347',
};
const UNPROTECTED: Facts = {
  rule: 'release/no-memory-protection',
  severity: 'low',
  confidence: 'high',
  title: 'A Windows program built without standard protections',
  detail:
    'Random addresses (ASLR) and no-execute memory (DEP) make mistakes in the program much harder to exploit. Compilers turn them on by default.',
  cwe: 'CWE-693',
};

const PRIVATE_NAME =
  /(?:^|\/)(?:\.env(?:\.(?!example|sample|template)[\w.-]+)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)|[^/]+\.(?:pfx|p12|jks|keystore|kdbx|ppk))$/i;
/** Every Java and Android release has public certificates in here. */
const PUBLIC_PLACE = /(?:^|\/)(?:META-INF|node_modules)\//;

export interface FoundInRelease {
  path: string;
  finding: FileFinding;
}

/** What a release should not contain, judged by names, permissions and program headers. */
export function checkRelease(files: readonly ArchiveFile[]): FoundInRelease[] {
  const found: FoundInRelease[] = [];
  const report = (facts: Facts, path: string, evidence: string) =>
    found.push({ path, finding: { ...facts, line: 1, evidence } });

  const repository = files.find(({ path }) => /(?:^|\/)\.git\/HEAD$/.test(path));
  if (repository) report(REPOSITORY, repository.path, repository.path);

  for (const { path, content, mode } of files) {
    if (PRIVATE_NAME.test(path) && !PUBLIC_PLACE.test(path)) report(PRIVATE_FILE, path, path);
    if (/\.(?:js|mjs|cjs|css)\.map$/i.test(path) && !PUBLIC_PLACE.test(path)) {
      report(SOURCE_MAP, path, path);
    }
    if (mode !== null && mode & 0o6000) {
      report(SET_USER, path, `permissions ${(mode & 0o7777).toString(8)}`);
    }
    const program = readProgramHeader(content);
    if (program && !program.signed) report(UNSIGNED, path, path);
    if (program && !(program.randomAddresses && program.noExecute)) {
      report(UNPROTECTED, path, path);
    }
  }
  return found;
}

/** Read what a Windows program says about itself, or null for anything else. */
export function readProgramHeader(
  content: Buffer,
): { signed: boolean; randomAddresses: boolean; noExecute: boolean } | null {
  if (content.length < 0x40 || content.toString('latin1', 0, 2) !== 'MZ') return null;
  const start = content.readUInt32LE(0x3c);
  const optional = start + 24;
  if (
    optional + 160 > content.length ||
    content.toString('latin1', start, start + 4) !== 'PE\0\0'
  ) {
    return null;
  }
  const isLarge = content.readUInt16LE(optional) === 0x20b;
  const flags = content.readUInt16LE(optional + 70);
  // The fifth entry in the table of contents is the signature.
  const signatureSize = content.readUInt32LE(optional + (isLarge ? 112 : 96) + 4 * 8 + 4);
  return {
    signed: signatureSize > 0,
    randomAddresses: (flags & 0x40) !== 0,
    noExecute: (flags & 0x100) !== 0,
  };
}
