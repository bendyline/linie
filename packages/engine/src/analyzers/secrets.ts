import type { FileKind } from './file-kind.ts';
import type { Rule, SourceText } from './source-text.ts';

const ADVICE =
  'Anyone who can read this file can use it. Revoke it where it was issued, then load the new one from outside the code. Deleting it here is not enough if it was ever committed or published.';

function secret(id: string, title: string, severity: Rule['severity'] = 'high'): Rule {
  return {
    id: `secret/${id}`,
    severity,
    confidence: 'high',
    title,
    detail: ADVICE,
    cwe: 'CWE-798',
  };
}

/**
 * Tokens whose fixed prefix makes a false match unlikely. The first group is the secret. Some also
 * name text that is in every match, because to look for that first is much faster.
 */
const TOKENS: readonly [Rule, RegExp, string?][] = [
  [secret('aws-access-key', 'An AWS access key'), /\b((?:AKIA|ASIA)[A-Z2-7]{16})\b/g],
  [
    secret('github-token', 'A GitHub token', 'critical'),
    /\b(gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{80,})\b/g,
  ],
  [secret('gitlab-token', 'A GitLab token'), /\b(glpat-[A-Za-z0-9_-]{20,})\b/g],
  [secret('npm-token', 'An npm token', 'critical'), /\b(npm_[A-Za-z0-9]{36})\b/g],
  [secret('pypi-token', 'A PyPI token', 'critical'), /\b(pypi-AgE[A-Za-z0-9_-]{50,})/g],
  [secret('slack-token', 'A Slack token'), /\b(xox[abeoprs]-[A-Za-z0-9-]{20,})/g],
  [
    secret('slack-webhook', 'A Slack webhook address', 'medium'),
    /(https:\/\/hooks\.slack\.com\/services\/T[A-Za-z0-9_/]{30,})/g,
  ],
  [secret('stripe-key', 'A live Stripe key', 'critical'), /\b([rs]k_live_[A-Za-z0-9]{20,})\b/g],
  [secret('google-api-key', 'A Google API key', 'medium'), /\b(AIza[A-Za-z0-9_-]{35})\b/g],
  [secret('anthropic-key', 'An Anthropic API key'), /\b(sk-ant-[a-z0-9]{2,8}-[A-Za-z0-9_-]{80,})/g],
  [
    secret('openai-key', 'An OpenAI API key'),
    /\b(sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,200}T3BlbkFJ[A-Za-z0-9_-]{20,})/g,
    'T3BlbkFJ',
  ],
  [secret('huggingface-token', 'A Hugging Face token'), /\b(hf_[A-Za-z0-9]{34,})\b/g],
  [secret('sendgrid-key', 'A SendGrid key'), /\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})/g],
];

const PRIVATE_KEY = secret('private-key', 'A private key', 'critical');
const PRIVATE_KEY_PATTERN =
  /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY(?: BLOCK)?-----(?:\\[rn]|\s)*[A-Za-z0-9+/=]{40,}/g;

const URL_PASSWORD = secret('url-password', 'A password inside a web address', 'medium');
const URL_PASSWORD_PATTERN =
  /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@'"`<>${}]{1,64}:([^\s:/@'"`<>${}]{6,128})@[\w.-]+/gi;

const HEADER = secret('authorization-header', 'A sign-in written into a request header', 'medium');
/**
 * `Authorization: Basic …`, also where code or git's settings set the header. The first group is the
 * scheme, the second the secret.
 */
const HEADER_PATTERN =
  /authorization\\?["'`]?\]?\s{0,4}(?::|=>?|,)\s{0,4}\\?["'`]?(basic|bearer|token|apikey)[ \t]{1,4}([A-Za-z0-9+/=_.~-]{12,})/gi;

const ASSIGNED: Rule = {
  ...secret('assigned-value', 'A value that looks like a password or key', 'medium'),
  confidence: 'low',
};
const ASSIGNED_PATTERN =
  /\b[\w-]{0,40}(?:api[_-]?key|secret|token|passw(?:or)?d|access[_-]?key|private[_-]?key)["']?\s{0,4}(?::|=>?|:=)\s{0,4}["']([A-Za-z0-9+/=_.~-]{16,200})["']/gi;

const PLACEHOLDER =
  /example|sample|placeholder|changeme|change[_-]me|your[_-]?|dummy|fake|redacted|xxxx|0000|1234|abcd|test|todo|secret|password|token|sentinel|fixture/i;

interface Found {
  rule: Rule;
  index: number;
  /** Everything that matched, and the secret in it. */
  match: string;
  value: string;
}

/** Whether a request with this really signs someone in, as far as one can tell by looking. */
function isSignIn(scheme: string, value: string): boolean {
  if (scheme.toLowerCase() !== 'basic') {
    // Every page about JWTs shows a token with this part.
    const isMadeUp = PLACEHOLDER.test(value) || value.includes('eyJzdWIiOiIxMjM0NTY3ODkw');
    return /[0-9]/.test(value) && /[A-Za-z]/.test(value) && entropy(value) > 3 && !isMadeUp;
  }
  // `name:password` in Base64. Prose decodes to something that is no text.
  const [, name = '', password = ''] =
    /^([^:\p{Cc}\uFFFD]*):([^\p{Cc}\uFFFD]*)$/u.exec(Buffer.from(value, 'base64').toString()) ?? [];
  // Some services take a key as the name, and no password. A name such as `x-access-token` is no sign
  // of an example.
  const key = password || name;
  return key.length >= 6 && !PLACEHOLDER.test(key) && !/^(pass|pw|user|open sesame)/i.test(key);
}

function* findSecrets(text: string): Generator<Found> {
  const tokens: string[] = [];
  for (const [rule, pattern, needed] of TOKENS) {
    if (needed && !text.includes(needed)) continue;
    for (const match of text.matchAll(pattern)) {
      const value = match[1] as string;
      // Documentation uses obviously fake tokens such as `AKIAIOSFODNN7EXAMPLE`.
      if (entropy(value) > 3 && !/example|xxxx|0{6}/i.test(value)) {
        tokens.push(value);
        yield { rule, index: match.index, match: match[0], value };
      }
    }
  }
  for (const match of text.matchAll(URL_PASSWORD_PATTERN)) {
    const value = match[1] as string;
    if (!PLACEHOLDER.test(value) && !/^(pass|pw|user)/i.test(value)) {
      yield { rule: URL_PASSWORD, index: match.index, match: match[0], value };
    }
  }
  for (const match of text.matchAll(HEADER_PATTERN)) {
    const [whole, scheme, value] = match as unknown as [string, string, string];
    // The rule for a kind of token says more.
    if (isSignIn(scheme, value) && !tokens.some((token) => value.includes(token))) {
      yield { rule: HEADER, index: match.index, match: whole, value };
    }
  }
  for (const match of text.matchAll(ASSIGNED_PATTERN)) {
    const value = match[1] as string;
    const mixed = /[0-9]/.test(value) && /[A-Za-z]/.test(value);
    if (mixed && entropy(value) >= 3.8 && !PLACEHOLDER.test(value)) {
      yield { rule: ASSIGNED, index: match.index, match: match[0], value };
    }
  }
}

export function checkSecrets(source: SourceText, kind: FileKind): void {
  for (const match of source.text.matchAll(PRIVATE_KEY_PATTERN)) {
    source.report(PRIVATE_KEY, match.index, match[0].slice(0, match[0].indexOf('KEY') + 8));
  }
  for (const { rule, index, match, value } of findSecrets(source.text)) {
    // Lockfiles are full of integrity hashes, and markup of ids.
    if (rule === ASSIGNED && (kind === 'package-lock' || kind === 'markup')) continue;
    source.report(rule, index, mask(match, value));
  }
}

const KEY_STARTS = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY(?: BLOCK)?-----/;
const KEY_ENDS = /-----END (?:[A-Z]+ )?PRIVATE KEY(?: BLOCK)?-----/;
/** The longest private key in use fits in this many lines. One without an end does not hide the rest. */
const MAX_KEY_LINES = 200;
const KEY_TEXT = /[A-Za-z0-9+/=]{16,}/g;

/**
 * Hide every secret that the checks above know, for text that leaves this computer. Lines stay
 * where they are, and may start with their number, so that an answer can still point at one.
 */
export function hideSecrets(text: string): string {
  let hidden = text;
  for (const { match, value } of findSecrets(text)) {
    hidden = hidden.replaceAll(match, () => mask(match, value));
  }
  if (!KEY_STARTS.test(hidden)) return hidden;
  let left = 0;
  return hidden
    .split('\n')
    .map((line) => {
      const start = line.match(KEY_STARTS);
      if (start) left = MAX_KEY_LINES;
      if (left === 0) return line;
      left -= 1;
      const end = line.match(KEY_ENDS);
      if (end) left = 0;
      const from = start ? (start.index as number) + start[0].length : 0;
      const to = end && (end.index as number) >= from ? (end.index as number) : line.length;
      const key = line.slice(from, to).replace(KEY_TEXT, '(part of a private key hidden)');
      return line.slice(0, from) + key + line.slice(to);
    })
    .join('\n');
}

/** Keep just enough to recognize which secret it is. */
function mask(text: string, value: string): string {
  return text.replace(value, `${value.slice(0, 4)}…(${value.length} characters hidden)`);
}

/** Bits of information per character. Random keys score above words and repeated text. */
export function entropy(text: string): number {
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const share = count / text.length;
    bits -= share * Math.log2(share);
  }
  return bits;
}
