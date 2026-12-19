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

/** Tokens whose fixed prefix makes a false match unlikely. The first group is the secret. */
const TOKENS: readonly [Rule, RegExp][] = [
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

const ASSIGNED: Rule = {
  ...secret('assigned-value', 'A value that looks like a password or key', 'medium'),
  confidence: 'low',
};
const ASSIGNED_PATTERN =
  /\b[\w-]{0,40}(?:api[_-]?key|secret|token|passw(?:or)?d|access[_-]?key|private[_-]?key)["']?\s{0,4}(?::|=>?|:=)\s{0,4}["']([A-Za-z0-9+/=_.~-]{16,200})["']/gi;

const PLACEHOLDER =
  /example|sample|placeholder|changeme|change[_-]me|your[_-]?|dummy|fake|redacted|xxxx|0000|1234|abcd|test|todo|secret|password|token|sentinel|fixture/i;

export function checkSecrets(source: SourceText, kind: FileKind): void {
  for (const [rule, pattern] of TOKENS) {
    for (const match of source.text.matchAll(pattern)) {
      const value = match[1] as string;
      // Documentation uses obviously fake tokens such as `AKIAIOSFODNN7EXAMPLE`.
      if (entropy(value) > 3 && !/example|xxxx|0{6}/i.test(value)) {
        source.report(rule, match.index, mask(match[0], value));
      }
    }
  }
  for (const match of source.text.matchAll(PRIVATE_KEY_PATTERN)) {
    source.report(PRIVATE_KEY, match.index, match[0].slice(0, match[0].indexOf('KEY') + 8));
  }
  for (const match of source.text.matchAll(URL_PASSWORD_PATTERN)) {
    const value = match[1] as string;
    if (!PLACEHOLDER.test(value) && !/^(pass|pw|user)/i.test(value)) {
      source.report(URL_PASSWORD, match.index, mask(match[0], value));
    }
  }
  // Lockfiles are full of integrity hashes, and markup of ids.
  if (kind === 'package-lock' || kind === 'markup') return;
  for (const match of source.text.matchAll(ASSIGNED_PATTERN)) {
    const value = match[1] as string;
    const mixed = /[0-9]/.test(value) && /[A-Za-z]/.test(value);
    if (mixed && entropy(value) >= 3.8 && !PLACEHOLDER.test(value)) {
      source.report(ASSIGNED, match.index, mask(match[0], value));
    }
  }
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
