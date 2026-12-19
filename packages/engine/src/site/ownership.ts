import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type FileFinding, LinieError } from '@bendyline/linie';
import { decode } from '../analyzers/analyze-content.ts';
import { leadsToThisComputer } from '../net/addresses.ts';
import type { Downloader, PageOptions } from '../net/downloader.ts';
import type { PlacedFinding } from '../notes.ts';

/**
 * Asking a site for paths it does not link to is reconnaissance, so Linie
 * does it only for someone who can change the site or its domain.
 */

const PROOF_NAME = '_linie';

/**
 * The code that proves ownership of one site to this copy of Linie. It is not
 * a secret: it opens nothing, and no other copy accepts it.
 */
export function proofFor(home: string, host: string): string {
  const digest = createHmac('sha256', siteKey(home)).update(host.toLowerCase()).digest('hex');
  return `linie-${digest.slice(0, 40)}`;
}

function siteKey(home: string): string {
  const path = join(home, 'site-key');
  try {
    writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    // It is made once, and never replaced.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const key = readFileSync(path, 'utf8').trim();
  // An empty key would make codes that anyone can work out.
  if (/^[0-9a-f]{64}$/.test(key)) return key;
  throw new LinieError(
    `${path} is damaged. Put the right key back, or delete it to get a new one. With a new key, each site needs a new proof.`,
  );
}

/**
 * Where a site can show its proof. The code is in the name, so that several
 * people and sites can keep theirs side by side in one repository.
 */
function proofAddress(site: URL, proof: string): string {
  return `${site.origin}/${proof}.txt`;
}

export async function proofInstructions(home: string, site: URL): Promise<string[]> {
  if (await leadsToThisComputer(site)) return ['A site on this computer needs no proof.'];
  const proof = proofFor(home, site.host);
  return [
    `To let Linie also ask ${site.host} for files it does not link to, do one of these:`,
    `  Put a file named ${proof}.txt in the root folder of the site, with this text: ${proof}`,
    `  Or add a DNS TXT record for ${PROOF_NAME}.${site.hostname} with this text: ${proof}`,
    'The code is not a secret, so you can commit the file, even to a public repository. It works only for this site and this copy of Linie.',
    `Then check the site again. Linie looks for the file at ${proofAddress(site, proof)} in every check.`,
  ];
}

/** Whether a site on another computer shows the proof. */
export async function isOwner(
  downloader: Downloader,
  home: string,
  site: URL,
  signal?: AbortSignal,
  lookUp: (name: string) => Promise<string[][]> = resolveTxt,
): Promise<boolean> {
  const proof = proofFor(home, site.host);
  try {
    const options = { why: `Look for proof that ${site.host} is yours`, maxBytes: 1000, signal };
    const answer = await downloader.getPage(site.origin, proofAddress(site, proof), options);
    // The text counts too, because many sites answer every address with a page.
    // Some editors and shells on Windows save text as UTF-16, which `decode` reads.
    if (answer.status === 200 && decode(answer.body)?.trim() === proof) return true;
  } catch {
    signal?.throwIfAborted();
  }
  const name = `${PROOF_NAME}.${site.hostname}`;
  try {
    const records = await lookUp(name);
    downloader.note({ method: 'DNS', url: name, why: 'Look for proof', result: 'found', bytes: 0 });
    return records.some((parts) => parts.join('').trim() === proof);
  } catch {
    downloader.note({ method: 'DNS', url: name, why: 'Look for proof', result: 'none', bytes: 0 });
    return false;
  }
}

interface Probe {
  path: string;
  /** What the answer must contain. Many sites answer every address with a page. */
  expect: RegExp;
  severity: FileFinding['severity'];
  what: string;
}

const PROBES: readonly Probe[] = [
  {
    path: '/.env',
    expect: /^\s*[A-Z][A-Z0-9_]+\s*=/m,
    severity: 'critical',
    what: 'the settings file, which usually holds keys',
  },
  {
    path: '/.git/HEAD',
    expect: /^ref: refs\//,
    severity: 'critical',
    what: 'the git repository, with all source code and history',
  },
  {
    path: '/.git/config',
    expect: /\[core\]/,
    severity: 'critical',
    what: 'the git repository, with all source code and history',
  },
  { path: '/.svn/entries', expect: /^\d+\s/, severity: 'high', what: 'the Subversion repository' },
  {
    path: '/.aws/credentials',
    expect: /aws_access_key_id/i,
    severity: 'critical',
    what: 'cloud keys',
  },
  {
    path: '/.npmrc',
    expect: /_authToken|registry\s*=/,
    severity: 'high',
    what: 'npm settings, which can hold a token',
  },
  {
    path: '/.htpasswd',
    expect: /^[^:\s]+:\S{10,}/m,
    severity: 'critical',
    what: 'password hashes',
  },
  { path: '/.DS_Store', expect: /Bud1/, severity: 'low', what: 'a list of file names from a Mac' },
  {
    path: '/wp-config.php.bak',
    expect: /DB_PASSWORD/,
    severity: 'critical',
    what: 'a copy of the WordPress settings',
  },
  { path: '/config.php.bak', expect: /<\?php/, severity: 'high', what: 'a copy of source code' },
  {
    path: '/backup.sql',
    expect: /(?:INSERT INTO|CREATE TABLE)/i,
    severity: 'critical',
    what: 'a database backup',
  },
  {
    path: '/dump.sql',
    expect: /(?:INSERT INTO|CREATE TABLE)/i,
    severity: 'critical',
    what: 'a database backup',
  },
  { path: '/backup.zip', expect: /^PK[^\w\s]{2}/, severity: 'high', what: 'a backup' },
  {
    path: '/phpinfo.php',
    expect: /phpinfo\(\)|PHP Version/,
    severity: 'medium',
    what: 'details of the server',
  },
  {
    path: '/server-status',
    expect: /Apache Server Status/,
    severity: 'medium',
    what: 'requests of other visitors',
  },
  {
    path: '/actuator/env',
    expect: /"propertySources"/,
    severity: 'critical',
    what: 'settings of a Spring application',
  },
  {
    path: '/admin.php',
    expect: /<form\b[^>]*>[\s\S]{0,5000}type=["']?password/i,
    severity: 'medium',
    what: 'a sign-in page for administrators',
  },
  { path: '/phpmyadmin/', expect: /phpMyAdmin/, severity: 'high', what: 'a database tool' },
  { path: '/adminer.php', expect: /Adminer/, severity: 'high', what: 'a database tool' },
  {
    path: '/debug/pprof/',
    expect: /\/debug\/pprof\//,
    severity: 'medium',
    what: 'debugging data of a Go program',
  },
  {
    path: '/graphql?query=%7B__schema%7BqueryType%7Bname%7D%7D%7D',
    expect: /"queryType"/,
    severity: 'low',
    what: 'a description of the whole API',
  },
];

/**
 * Ask for files that should never be public. Only for sites whose owner was
 * confirmed, or that are on this computer, and then only as long as they are.
 */
export async function probeSite(
  downloader: Downloader,
  site: URL,
  { signal, thisComputerOnly }: Pick<PageOptions, 'signal' | 'thisComputerOnly'>,
): Promise<PlacedFinding[]> {
  const ask = async (path: string) => {
    const options = {
      why: `Look for exposed files on ${site.host}`,
      // Enough to recognize a file. Nobody needs a copy of a leaked database.
      maxBytes: 100_000,
      startOnly: true,
      thisComputerOnly,
      signal,
    };
    try {
      const answer = await downloader.getPage(site.origin, site.origin + path, options);
      return answer.status === 200 ? answer.body.toString('latin1') : null;
    } catch {
      signal?.throwIfAborted();
      return null;
    }
  };
  // A site that answers anything at all with the same page has nothing at these paths.
  const anything = await ask(`/${randomUUID()}`);
  const found: PlacedFinding[] = [];
  for (const { path, expect, severity, what } of PROBES) {
    const text = await ask(path);
    if (text === null || text === anything || !expect.test(text)) continue;
    found.push({
      path: path.slice(1).split('?')[0] as string,
      finding: {
        rule: 'site/exposed-file',
        severity,
        confidence: 'high',
        title: 'A file that should not be public',
        detail: `Anyone can read ${what}. Remove it from the server. If it held keys or passwords, replace them, because others may have read it already.`,
        cwe: 'CWE-538',
        line: 1,
        evidence: site.origin + path,
      },
    });
  }
  return found;
}
