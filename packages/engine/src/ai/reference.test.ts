import type { CatalogArticle } from '@bendyline/linie';
import { describe, expect, it } from 'vitest';
import { fileReviewVersion, reviewFile } from './file-review.ts';
import type { AiPort, AiRequest } from './port.ts';
import { openReference } from './reference.ts';
import { DEFAULT_STRATEGY, type Strategy, StrategySchema } from './strategy.ts';

function article(
  id: string,
  title: string,
  cwe: string,
  advice: string,
  code = '',
): CatalogArticle {
  const markdown = `# ${title}

| Security severity (CVSS-style) | 8.8 |
| Weaknesses | [${cwe}](https://cwe.mitre.org/) |

## Overview

About ${title}.

## Recommendation

${advice}

## Example

\`\`\`javascript
${code}
\`\`\`
`;
  return {
    ...{ id, title, slug: id, summary: null, ordinal: null, markdown, topicId: 'codeql' },
    ...{ sourceUrl: null, sourceUpdatedAt: null, attribution: null },
  };
}
const ARTICLES = [
  article(
    'codeql-js-sql-injection',
    'Database query built from user input (JavaScript and TypeScript)',
    'CWE-89',
    'Use [query parameters](https://example.com), or check that the value is no object.',
    'await collection.findOne({ token: request.body.token });',
  ),
  article(
    'codeql-js-zipslip',
    'Archive extraction (JavaScript and TypeScript)',
    'CWE-22',
    'Check that each entry of the archive stays in the folder.',
    'zip.entries().forEach((entry) => write(entry.fileName));',
  ),
  article(
    'codeql-js-path-injection',
    'Uncontrolled data used in path expression (JavaScript and TypeScript)',
    'CWE-22',
    'Resolve the path and compare it with the folder.',
    'fs.readFile(path.join(ROOT, name));',
  ),
  article('codeql-js-redirect', 'Server-side URL redirect (JavaScript)', 'CWE-601', 'Keep a list.'),
  article('codeql-py-sql-injection', 'SQL query (Python)', 'CWE-89', 'Use %s in Python.'),
  article('cwe-862', 'CWE-862: Missing Authorization', 'CWE-862', 'Check.'),
];
const reference = openReference(
  {
    article: (id) => ARTICLES.find((item) => item.id === id) ?? null,
    page: ({ topicId, offset = 0, limit }) => ({
      documents: ARTICLES.filter((item) => item.topicId === topicId).slice(offset, offset + limit),
      total: ARTICLES.length,
      offset,
    }),
  },
  '2026.12.2',
);
const claim = (cwe: string | null, title: string) => ({ cwe, title, detail: '' });

describe('the security reference', () => {
  it('explains a kind of flaw in the language of the file', () => {
    const text = reference.about('src/a.ts', claim('CWE-89', 'SQL injection'));
    expect(text).toBe(
      'Database query built from user input\n\nAbout Database query built from user input (JavaScript and TypeScript).\n\nUse query parameters, or check that the value is no object.',
    );
    expect(reference.about('a.py', claim('CWE-89', 'SQL injection'))).toContain('Use %s in Python');
    expect(reference.about('a.sql', claim('CWE-89', 'SQL injection'))).toBeNull();
  });

  it('chooses the article that fits the claim best', () => {
    const about = (title: string) => reference.about('a.js', claim('CWE-22', title)) ?? '';
    expect(about('Zip archive extraction writes outside the folder')).toContain('Archive');
    expect(about('The path of a download is not checked')).toContain('path expression');
  });

  it('says nothing about a broad weakness unless the title fits too', () => {
    expect(reference.about('a.js', claim('CWE-862', 'No owner check'))).toBeNull();
    expect(reference.about('a.js', claim('CWE-20', 'Anything goes'))).toBeNull();
    expect(reference.about('a.js', claim('CWE-20', 'Open URL redirect'))).toContain('redirect');
  });

  it('knows which mistakes go with the functions that a file uses', () => {
    const [first] = reference.typical('a.js', 'const reset = await resets.findOne({ token });');
    expect(first).toMatch(/^Database query built from user input: Use query parameters/);
    expect(reference.typical('a.js', 'const day = 1;')).toEqual([]);
  });
});

describe('a strategy that uses it', () => {
  const LINE = 'const user = await users.findOne({ token: request.body.token });';
  async function prompts(use: Strategy['reference']) {
    const asked: AiRequest[] = [];
    const concern = {
      ...{ line: 1, quote: LINE, category: 'sql-injection', severity: 'high' },
      ...{ attack: 'The token is an object.', title: 'Query object injection' },
    };
    const ai: AiPort = {
      parallel: 1,
      listModels: async () => [],
      prepareModel: async () => {},
      close: async () => {},
      complete: async (request) => {
        asked.push(request);
        const answer = request.prompt.includes('Task: check a claim')
          ? { entryQuote: LINE, protectionQuote: 'none', reason: '', verdict: 'real' }
          : {
              ...{ purpose: '', untrustedInput: '', addressesReviewer: false },
              concerns: [concern],
            };
        return { text: JSON.stringify(answer), truncated: false };
      },
    };
    const strategy = StrategySchema.parse({ reference: use });
    await reviewFile(ai, { model: 'm', path: 'a.js', text: LINE, known: [], strategy, reference });
    return asked.map(({ prompt }) => /security reference/.test(prompt));
  }

  it.each([
    ['none', [false, false]],
    ['first-look', [true, false]],
    ['second-look', [false, true]],
    ['both', [true, true]],
  ] as const)('shows it when it should: %s', async (use, expected) => {
    expect(await prompts(use)).toEqual(expected);
  });

  it('asks again when the reference is another one', () => {
    const strategy = StrategySchema.parse({ reference: 'second-look' });
    const newer = { ...reference, version: '2027.1.1' };
    expect(fileReviewVersion(strategy, newer)).not.toBe(fileReviewVersion(strategy, reference));
    // Who does not use it, does not care.
    expect(fileReviewVersion(DEFAULT_STRATEGY, newer)).toBe(fileReviewVersion());
  });
});
