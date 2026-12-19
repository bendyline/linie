// Small catalogs for tests, built like real ones but without a model.
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  BGE_SMALL_EN_V15_1,
  MARKDOWN_CHUNKS_2,
  compileKnowledgeCatalog,
  signManifest,
} from '@bendyline/gezel-knowledge';

export interface FixtureOptions {
  version: string;
  id?: string;
  publisher?: string;
  /** A private key in PEM format. Without one, the catalog is not signed. */
  signKey?: string;
}

const ARTICLES = {
  'cwe-95': ['Eval Injection', 'Text from outside is run as code. Never pass it to `eval`.'],
  'cwe-506': [
    'Embedded Malicious Code',
    'See [CWE-95](knowledge://bendyline/bendyline-security-reference/cwe-95) and [the source](https://cwe.example/506).',
  ],
} as const;

/** Writes a `.gezk` file with two articles about weaknesses. */
export async function writeCatalog(path: string, options: FixtureOptions): Promise<void> {
  const { version, id = 'bendyline-security-reference', publisher = 'bendyline' } = options;
  const workDir = await mkdtemp(join(tmpdir(), 'linie-catalog-'));
  await mkdir(dirname(path), { recursive: true });
  try {
    await compileKnowledgeCatalog({
      catalog: {
        id,
        version,
        name: 'Security reference',
        language: 'en',
        publisher: { id: publisher, name: publisher },
        createdAt: '2026-01-01T00:00:00.000Z',
        license: { name: 'Terms of CWE', attributionRequired: true },
      },
      topics: [{ id: 'weaknesses', name: 'Weaknesses' }],
      documents: (async function* () {
        for (const [articleId, [title, markdown]] of Object.entries(ARTICLES)) {
          yield {
            id: articleId,
            title: `${articleId.toUpperCase()}: ${title}`,
            slug: articleId,
            language: 'en',
            topicPath: ['weaknesses'],
            markdown,
            sourceUrl: `https://cwe.example/${articleId}`,
            attribution: { license: 'Terms of CWE', notice: 'Copyright MITRE' },
          };
        }
      })(),
      outputPath: path,
      workDir,
      embeddingProfile: BGE_SMALL_EN_V15_1,
      chunkingProfile: MARKDOWN_CHUNKS_2,
      // Different for each text, which is all that a build checks.
      embed: async (texts) => texts.map(vector),
      countTokens: (text) => text.split(/\s+/).length,
      ...(options.signKey
        ? { finalizeManifest: (manifest) => signManifest(manifest, options.signKey as string) }
        : {}),
    });
  } finally {
    await rm(workDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

function vector(text: string): number[] {
  let seed = [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7);
  const numbers = Array.from({ length: BGE_SMALL_EN_V15_1.dimensions }, () => {
    seed = (seed * 1_103_515_245 + 12_345) >>> 0;
    return (seed / 2 ** 32) * 2 - 1;
  });
  const length = Math.hypot(...numbers);
  return numbers.map((number) => number / length);
}
