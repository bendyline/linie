import type { Capability, FileFinding } from '@bendyline/linie';
import type { Oddity } from '../archive/entry.ts';
import { ODDITY_RULES } from '../archive/release-checks.ts';
import type { Advisory } from './advisories.ts';
import { type PublishedPackage, type PublishedVersion, sameIntegrity } from './registry.ts';

const DAY_MS = 86_400_000;
/** Most malicious releases are found and removed within this time. */
const VERY_NEW_DAYS = 7;
const NEW_PACKAGE_DAYS = 30;
/** After this long, others would have noticed a hijacked account. */
const NEW_PUBLISHER_DAYS = 90;

type Facts = Pick<FileFinding, 'rule' | 'severity' | 'title' | 'detail'> & Partial<FileFinding>;

/** A finding about a package as a whole. */
function signal(facts: Facts, evidence: string): FileFinding {
  return { confidence: 'high', cwe: null, line: 1, ...facts, evidence };
}

const date = (time: number) => new Date(time).toISOString().slice(0, 10);

/** What npm's metadata says about one installed version. */
export function registrySignals(
  info: PublishedPackage | null,
  version: string,
  lockedIntegrity: string | null,
  now: number,
): FileFinding[] {
  const current = info?.versions.find((item) => item.version === version);
  if (!info || !current) {
    return [
      signal(
        {
          rule: 'npm/not-in-registry',
          severity: 'high',
          title: 'This version is no longer in the npm registry',
          detail:
            'npm removes malware, and authors can withdraw a mistake. Find out which it was before you install it again.',
        },
        info ? `npm has other versions, but not ${version}` : 'npm has no package with this name',
      ),
    ];
  }

  const found: FileFinding[] = [];
  if (
    lockedIntegrity &&
    current.integrity &&
    sameIntegrity(lockedIntegrity, current.integrity) === false
  ) {
    found.push(
      signal(
        {
          rule: 'npm/tampered',
          severity: 'critical',
          title: 'The lockfile expects different content than npm serves',
          detail:
            'A published version never changes. Either the lockfile was edited, or the package came from another server.',
          cwe: 'CWE-494',
        },
        `lockfile ${lockedIntegrity.slice(0, 30)}… npm ${current.integrity.slice(0, 30)}…`,
      ),
    );
  }

  const age = (now - current.publishedAt) / DAY_MS;
  if (age < VERY_NEW_DAYS) {
    found.push(
      signal(
        {
          rule: 'npm/very-new',
          severity: 'medium',
          title: 'Published less than a week ago',
          detail:
            'Most malicious releases are found within days. Unless you need this one now, stay on the previous version a little longer. npm, pnpm, Yarn and Bun can all enforce a waiting time.',
        },
        `published ${date(current.publishedAt)}`,
      ),
    );
  }
  if (now - info.createdAt < NEW_PACKAGE_DAYS * DAY_MS) {
    found.push(
      signal(
        {
          rule: 'npm/new-package',
          severity: 'medium',
          title: 'The package itself is less than a month old',
          detail:
            'Check that it is the one you meant. Malware often uses a name close to a known one.',
        },
        `first published ${date(info.createdAt)}`,
      ),
    );
  }

  const earlier = info.versions.filter((item) => item.publishedAt < current.publishedAt);
  const previous = previousVersion(info, version);
  if (previous?.hasProvenance && !current.hasProvenance) {
    found.push(
      signal(
        {
          rule: 'npm/lost-provenance',
          severity: 'medium',
          title: 'Published without the proof of origin that earlier versions had',
          detail:
            'Provenance ties a package to the source it was built from. Losing it can mean someone published by hand with a stolen account.',
          cwe: 'CWE-345',
        },
        `${previous.version} had it, ${version} does not`,
      ),
    );
  }
  if (
    age < NEW_PUBLISHER_DAYS &&
    current.publisher &&
    earlier.length >= 3 &&
    !current.hasProvenance &&
    earlier.every((item) => item.publisher !== null && item.publisher !== current.publisher)
  ) {
    found.push(
      signal(
        {
          rule: 'npm/new-publisher',
          severity: 'medium',
          title: 'Published by an account that had never published this package',
          detail:
            'Projects change hands honestly all the time. It is also how a hijacked package starts.',
        },
        `published by ${current.publisher}`,
      ),
    );
  }
  const scripts = Object.entries(current.installScripts);
  if (previous && scripts.length > 0 && Object.keys(previous.installScripts).length === 0) {
    found.push(
      signal(
        {
          rule: 'npm/new-install-script',
          severity: age < NEW_PACKAGE_DAYS ? 'high' : 'medium',
          title: 'Started running a script on install',
          detail:
            'Most npm malware arrives as an install script added to a known package. Read what it runs.',
          cwe: 'CWE-506',
        },
        scripts.map(([name, script]) => `${name}: ${script}`).join('; '),
      ),
    );
  }
  if (current.deprecated) {
    found.push(
      signal(
        {
          rule: 'npm/deprecated',
          severity: 'info',
          title: 'Its author no longer recommends this version',
          detail: 'It will probably get no more security fixes.',
        },
        current.deprecated,
      ),
    );
  }
  return found;
}

/** The release before this one in the same major version, or else the one before it in time. */
export function previousVersion(info: PublishedPackage, version: string): PublishedVersion | null {
  const current = info.versions.find((item) => item.version === version);
  if (!current) return null;
  const isStable = (item: string) => !item.includes('-');
  const earlier = info.versions.filter(
    (item) =>
      item.publishedAt < current.publishedAt && (isStable(item.version) || !isStable(version)),
  );
  const major = `${version.split('.')[0]}.`;
  return earlier.findLast((item) => item.version.startsWith(major)) ?? earlier.at(-1) ?? null;
}

export function advisorySignals(advisories: readonly Advisory[]): FileFinding[] {
  return advisories.map((advisory) =>
    signal(
      advisory.malicious
        ? {
            rule: 'npm/known-malicious',
            severity: 'critical',
            title: 'Known malware',
            detail:
              'Remove it. If it was ever installed, treat every password, key and token on that computer as stolen, and replace them from another computer.',
            cwe: 'CWE-506',
          }
        : {
            rule: 'npm/known-vulnerability',
            severity: advisory.severity,
            title: 'Has a known vulnerability',
            detail: advisory.fixedIn.length
              ? `Fixed in ${advisory.fixedIn.join(', ')}. Whether it affects you depends on how you use the package.`
              : 'No fixed version is known. Whether it affects you depends on how you use the package.',
            cwe: 'CWE-1395',
          },
      [advisory.id, ...advisory.aliases].join(', ') + (advisory.summary && `: ${advisory.summary}`),
    ),
  );
}

export function oddityFindings(oddities: readonly Oddity[]): FileFinding[] {
  return oddities.slice(0, 20).map(({ kind, path }) => signal(ODDITY_RULES[kind], path));
}

/** Abilities whose arrival in a new version deserves a look. */
const NOTABLE: readonly Capability[] = [
  'network',
  'process',
  'credentials',
  'dynamic-code',
  'native-code',
];

export function newAbilities(
  before: { version: string; capabilities: ReadonlySet<Capability> },
  now: ReadonlySet<Capability>,
): FileFinding[] {
  const gained = NOTABLE.filter((item) => now.has(item) && !before.capabilities.has(item));
  if (gained.length === 0) return [];
  return [
    signal(
      {
        rule: 'npm/new-ability',
        severity: gained.includes('credentials') || gained.length >= 3 ? 'high' : 'medium',
        confidence: 'medium',
        title: 'Can do things the version before could not',
        detail:
          'The new version uses features that the earlier one did not. New functions can explain it. So can malware. Compare the two versions.',
        cwe: 'CWE-506',
      },
      `new since ${before.version}: ${gained.join(', ')}`,
    ),
  ];
}
