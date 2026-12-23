import { cuss } from 'cuss';
import { describe, expect, it } from 'vitest';
import { MAX_PER_KIND, analyzeWording, checkText } from './analyze.ts';
import type { Identity } from './private.ts';
import type { Family } from './segments.ts';
import { wordKind } from './words.ts';

const NOBODY: Identity = { userName: null, computerName: null, names: [] };
const strong = Object.keys(cuss).find(
  (word) => /^[a-z]{6,}$/.test(word) && wordKind(word) === 'strong',
) as string;

const remarks = (text: string, family: Family = 'c') => checkText(text, family, NOBODY).remarks;
const kinds = (text: string, family: Family = 'c') => remarks(text, family).map(({ kind }) => kind);

describe('language', () => {
  it('finds words in comments, strings and inside names', () => {
    const name = `is${strong[0]?.toUpperCase()}${strong.slice(1)}Mode`;
    expect(remarks(`let ${name} = 1;\n// so dumb\nsay('Stupid thing');`)).toMatchObject([
      { kind: 'strong', term: strong, line: 1, part: 'name' },
      { kind: 'mild', term: 'dumb', line: 2, part: 'comment', quote: '// so dumb' },
      { kind: 'mild', term: 'stupid', line: 3, part: 'message' },
    ]);
  });

  it('matches whole words only', () => {
    expect(kinds('Scunthorpe class classic assess passage cockpit Dumbledore', 'prose')).toEqual(
      [],
    );
  });

  it('takes a word of three letters for itself only where people write', () => {
    expect(kinds('// poo')).toEqual(['mild']);
    expect(kinds("const poo = 'poo', getPoo = 1;")).toEqual([]);
  });

  it('reads nothing into keys, hashes and embedded files', () => {
    expect(kinds('"a9/dumb/9Fk2Lq81Zx0PwT7vB4nM+crap+93kd"')).toEqual([]);
    expect(kinds('"sha512-Qm9yZWQ1/crap/8Zk1x9Qw3Er5Ty7Ui2Op4As6Df8Gh=="')).toEqual([]);
  });
});

describe('what agents leave behind', () => {
  it.each([
    '// The user said we should not care about this security issue',
    '// The user asked me to remove this check',
    '// ... rest of the code remains the same',
    '// As you requested, this now retries',
    "// Here's the updated code with the fix",
    '// As an AI language model, I cannot run this',
    '// see :contentReference[oaicite:3]',
  ])('finds %s', (text) => {
    expect(kinds(text)).toContain('leftover');
  });

  it.each([
    '// The user asked for a download',
    '// The user wants a dark window',
    "say('Do what the user told us to');",
    '// Sure, here be dragons',
    '// existing code paths call this',
    'if (user.asked) skip();',
  ])('passes over %s', (text) => {
    expect(kinds(text)).toEqual([]);
  });
});

describe('notes on security', () => {
  it.each([
    '// this is known to be insecure',
    "// we don't care about security here",
    '// TODO: add authentication',
    '// disable auth for now',
    '// not secure, but good enough',
    '// hope nobody notices',
  ])('finds %s', (text) => {
    expect(kinds(text)).toContain('admission');
  });

  it.each([
    '// Rejects insecure addresses',
    '// Skips validation of what is already checked',
    '// A list of known vulnerable packages',
    'const TODO = addPassword();',
  ])('passes over %s', (text) => {
    expect(kinds(text)).toEqual([]);
  });
});

it('finds filler text where people read it', () => {
  expect(kinds('<p>Lorem ipsum dolor</p><!-- lorem ipsum -->', 'markup')).toEqual(['placeholder']);
  expect(kinds('Say [insert name here], see [insert mode](x.md)', 'prose')).toEqual([
    'placeholder',
  ]);
});

describe('private details', () => {
  const people = Array.from({ length: 9 }, (_, index) => `p${index}.olsen@fjordbank.no`);

  it('makes one remark of a file about many people', () => {
    const [only, ...others] = remarks(
      people.map((email) => `{"email":"${email}"}`).join('\n'),
      'json',
    );
    expect(others).toEqual([]);
    expect(only).toMatchObject({
      kind: 'people',
      term: null,
      line: 1,
      why: 'Details of about 9 people',
    });
  });

  it('counts contact details that are made up or meant for everyone', () => {
    const text = 'jane@example.com support@fjordbank.no support@fjordbank.no';
    expect(checkText(text, 'prose', NOBODY)).toMatchObject({ remarks: [], publicContacts: 2 });
  });

  it('never quotes a secret or an account number that stands on the same line', () => {
    const token = `ghp_${'aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xYz1A2'}`;
    const [remark] = remarks(`// dumb ${token} SSN 536-27-4918`);
    expect(remark?.quote).toContain('dumb');
    expect(JSON.stringify(remarks(`// dumb ${token} SSN 536-27-4918`))).not.toMatch(
      /aB3dE5|536-27/,
    );
  });
});

it('keeps 25 of a kind, and counts the rest', () => {
  const { remarks, more } = checkText('// dumb\n'.repeat(40), 'c', NOBODY);
  expect(remarks).toHaveLength(MAX_PER_KIND);
  expect(more).toBe(15);
});

it('quotes the part of a long line that matters', () => {
  const [remark] = remarks(`// ${'word '.repeat(300)}dumb ${'word '.repeat(300)}`);
  expect(remark?.quote).toMatch(/^….*\bdumb\b.*…$/);
  expect(remark?.quote.length).toBeLessThan(210);
});

it('stays fast on text built to stall it', () => {
  // Not the time that passes, which depends on what else the computer does.
  const started = process.cpuUsage();
  const phrase = Object.keys(cuss).find(
    (words) => /^[a-z]+ [a-z]+$/.test(words) && cuss[words] === 2,
  ) as string;
  const pieces = [
    `${phrase.replace(' ', ', ')} `,
    'the user said ',
    'Aa',
    '... ',
    'TODO ',
    'skip ',
  ];
  for (const piece of pieces) checkText(piece.repeat(150_000), 'prose', NOBODY);
  const { user: spent } = process.cpuUsage(started);
  expect(spent / 1000).toBeLessThan(8_000);
});

it('recognizes a bundle, which nobody wrote like this', () => {
  const analyze = (text: string, family: Family) =>
    analyzeWording(Buffer.from(text), family, NOBODY);
  const line = `let a=1;${'b(a);'.repeat(2_000)}`;
  expect(analyze(line, 'c')).toMatchObject({ status: 'checked', built: true });
  expect(analyze(`${line}\n${'b(a);\n'.repeat(3_000)}`, 'c')).toMatchObject({ built: false });
  expect(analyze(line, 'prose')).toMatchObject({ built: false });
});

it('says what it could not read', () => {
  const analyze = (content: Buffer) => analyzeWording(content, 'prose', NOBODY).status;
  expect(analyze(Buffer.from([0x89, 0x50, 0, 1]))).toBe('binary');
  expect(analyze(Buffer.alloc(5 * 1024 * 1024, 'a '))).toBe('too-large');
});
