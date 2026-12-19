import type { FileFinding } from '@bendyline/linie';
import { isOnThisComputer } from '../net/downloader.ts';
import type { PlacedFinding } from '../notes.ts';
import type { CrawledFile } from './crawl.ts';
import { readReferences, readTags } from './page.ts';

type Facts = Omit<FileFinding, 'line' | 'evidence'>;

function rule(
  id: string,
  severity: FileFinding['severity'],
  title: string,
  detail: string,
  cwe: string | null,
): Facts {
  return { rule: `site/${id}`, severity, confidence: 'high', title, detail, cwe };
}

const FOREIGN_SCRIPT = rule(
  'foreign-script',
  'medium',
  'Runs a script from another server without checking it',
  'Whoever controls that server can change the page for every visitor, and read what they type. Add an `integrity` hash, or serve the script yourself. Payment pages must keep track of such scripts (PCI DSS 4.0, 6.4.3).',
  'CWE-829',
);
const MIXED = rule(
  'unencrypted-part',
  'high',
  'Loads part of a secure page without encryption',
  'Anyone on the network path can replace it. Use an https address.',
  'CWE-319',
);
const PLAIN_FORM = rule(
  'unencrypted-form',
  'high',
  'Sends a form without encryption',
  'Anyone on the network path can read what visitors type. Use an https address.',
  'CWE-319',
);
const NO_HTTPS = rule(
  'no-encryption',
  'high',
  'The site is served without encryption',
  'Anyone on the network path can read and change it. Use https, and send visitors there.',
  'CWE-319',
);
const NO_POLICY = rule(
  'no-content-policy',
  'medium',
  'No content security policy',
  'A `Content-Security-Policy` header limits which scripts may run. It is the second line of defense when someone gets a script into the page.',
  'CWE-693',
);
const WEAK_POLICY = rule(
  'weak-content-policy',
  'low',
  'The content security policy allows any inline script',
  'With `unsafe-inline` for scripts, the policy does not stop a script that someone got into the page. Use hashes or nonces.',
  'CWE-693',
);
const NO_HSTS = rule(
  'no-strict-transport',
  'low',
  'Browsers may still try an unencrypted connection',
  'A `Strict-Transport-Security` header makes browsers use https from the first request.',
  'CWE-319',
);
const FRAMEABLE = rule(
  'frameable',
  'low',
  'Other sites can show this page inside theirs',
  'Visitors can be tricked into clicking something they do not see. Add `frame-ancestors` to the content policy.',
  'CWE-1021',
);
const SNIFFING = rule(
  'type-guessing',
  'info',
  'Browsers may guess the type of a file',
  'An uploaded file could then be treated as a page or script. Add `X-Content-Type-Options: nosniff`.',
  'CWE-693',
);
const COOKIE = rule(
  'weak-cookie',
  'medium',
  'A cookie without its protections',
  'Cookies that keep someone signed in need `Secure`, `HttpOnly` and `SameSite`.',
  'CWE-1004',
);
const SOURCE_MAP = rule(
  'source-map',
  'low',
  'Publishes a source map',
  'It often contains the original source code with its comments. That is fine for open source, and a leak otherwise.',
  'CWE-540',
);

const MAX_EVIDENCE = 200;

/** What the answers of a site say about its protection. Each problem is reported once. */
export function checkSite(files: readonly CrawledFile[]): PlacedFinding[] {
  const found = new Map<string, PlacedFinding>();
  const report = (facts: Facts, path: string, evidence: string) => {
    const key = `${facts.rule} ${evidence}`;
    if (found.has(key)) return;
    found.set(key, {
      path,
      finding: {
        ...facts,
        line: 1,
        evidence: evidence.replace(/\s+/g, ' ').trim().slice(0, MAX_EVIDENCE),
      },
    });
  };

  const pages = files.filter(({ answer }) => /html/.test(answer.headers['content-type'] ?? ''));
  const [home] = pages;
  if (home) {
    const { headers } = home.answer;
    const policy = headers['content-security-policy'] ?? metaPolicy(home) ?? '';
    const isSecure = home.url.protocol === 'https:';
    if (!isSecure && !isOnThisComputer(home.url)) report(NO_HTTPS, home.path, home.url.origin);
    if (!policy) report(NO_POLICY, home.path, 'no Content-Security-Policy header');
    else if (allowsInlineScripts(policy)) report(WEAK_POLICY, home.path, policy);
    if (isSecure && !headers['strict-transport-security']) {
      report(NO_HSTS, home.path, 'no Strict-Transport-Security header');
    }
    // Browsers ignore `frame-ancestors` in a page itself, so only the header counts.
    const framePolicy = headers['content-security-policy'] ?? '';
    if (!/frame-ancestors/.test(framePolicy) && !headers['x-frame-options']) {
      report(FRAMEABLE, home.path, 'no frame-ancestors or X-Frame-Options');
    }
    if (!headers['x-content-type-options']) {
      report(SNIFFING, home.path, 'no X-Content-Type-Options header');
    }
  }

  for (const { url, path, answer } of files) {
    for (const cookie of answer.cookies) {
      const missing = [
        !/;\s*secure/i.test(cookie) && 'Secure',
        !/;\s*httponly/i.test(cookie) && 'HttpOnly',
        !/;\s*samesite/i.test(cookie) && 'SameSite',
      ].filter(Boolean);
      // The value could be somebody's session.
      const name = cookie.slice(0, cookie.indexOf('='));
      if (missing.length > 0) report(COOKIE, path, `${name} lacks ${missing.join(', ')}`);
    }
    if (path.endsWith('.map')) report(SOURCE_MAP, path, path);
  }

  for (const { url, path, answer } of pages) {
    const html = answer.body.toString('utf8');
    for (const { tag, url: target, loaded } of readReferences(html, url)) {
      if (!loaded) continue;
      if (url.protocol === 'https:' && target.protocol === 'http:')
        report(MIXED, path, target.href);
      if (tag.name === 'script' && !isSameOwner(url, target) && !tag.attributes.integrity) {
        report(FOREIGN_SCRIPT, path, target.origin + target.pathname);
      }
    }
    for (const { name, attributes } of readTags(html)) {
      if (name !== 'form' || !/^http:/i.test(attributes.action ?? '')) continue;
      report(PLAIN_FORM, path, attributes.action ?? '');
    }
  }
  return [...found.values()];
}

function metaPolicy({ answer }: CrawledFile): string | undefined {
  return readTags(answer.body.toString('utf8')).find(
    ({ name, attributes }) =>
      name === 'meta' && attributes['http-equiv']?.toLowerCase() === 'content-security-policy',
  )?.attributes.content;
}

function allowsInlineScripts(policy: string): boolean {
  const directives = new Map(
    policy.split(';').map((part) => {
      const [name = '', ...values] = part.trim().split(/\s+/);
      return [name.toLowerCase(), values];
    }),
  );
  const scripts = directives.get('script-src') ?? directives.get('default-src');
  // Without either, scripts are not limited at all. A hash or nonce switches `unsafe-inline` off.
  if (!scripts) return true;
  return scripts.includes("'unsafe-inline'") && !scripts.some((v) => /^'(?:nonce|sha\d+)-/.test(v));
}

/** `static.example.com` belongs with `example.com` and `www.example.com`. */
function isSameOwner(page: URL, other: URL): boolean {
  const domain = page.hostname.replace(/^www\./, '');
  return other.hostname === domain || other.hostname.endsWith(`.${domain}`);
}
