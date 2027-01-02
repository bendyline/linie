import { describe, expect, it } from 'vitest';
import { reviewFile } from '../file-review.ts';
import type { AiPort, AiRequest } from '../port.ts';
import { type StrategyChanges, StrategySchema } from '../strategy.ts';
import type { ProbeId } from './catalog.ts';
import { MAX_PLACES } from './places.ts';

const NOTHING = { purpose: 'p', untrustedInput: '', addressesReviewer: false, concerns: [] };
const place = (line: number, verdict: string) => ({
  line,
  whatComesIn: 'none',
  whatStopsIt: 'none',
  explanation: `About line ${line}.`,
  verdict,
  severity: 'high',
});

/** Answers by what is asked: about the file, about places, and about a claim. */
function fake(places: unknown, verdict = 'real', first: unknown = NOTHING) {
  const requests: AiRequest[] = [];
  const answerTo = ({ prompt }: AiRequest) => {
    if (prompt.includes('Task: check the places')) return places;
    if (!prompt.includes('Task: check a claim')) return first;
    const line = /line (\d+)/.exec(prompt.slice(prompt.indexOf('Task: ')))?.[1];
    const shown = prompt.split('\n').find((text) => text.trimStart().startsWith(`${line}: `));
    return { entryQuote: shown, protectionQuote: 'none', reason: 'So it is.', verdict };
  };
  const ai: AiPort = {
    parallel: 1,
    listModels: async () => [],
    prepareModel: async () => {},
    close: async () => {},
    complete: async (request) => {
      requests.push(request);
      return { text: JSON.stringify(answerTo(request)), truncated: false };
    },
  };
  const about = (task: string) => requests.filter(({ prompt }) => prompt.includes(`Task: ${task}`));
  return { ai, requests, about };
}

async function probe(
  ai: AiPort,
  text: string,
  probes: ProbeId[],
  changes: StrategyChanges['review'] = {},
) {
  const strategy = StrategySchema.parse({ review: { ...changes, probes } });
  const result = await reviewFile(ai, { model: 'm', path: 'a.ts', text, known: [], strategy });
  if (result.status !== 'reviewed') throw new Error(result.reason);
  return result;
}

const FILE = 'const a = gunzipSync(body);\nconst b = 1;\nconst c = inflateSync(own);\n';

describe('a review with probes', () => {
  it('asks about each place, and checks what is called a flaw', async () => {
    const { ai, requests, about } = fake({ places: [place(1, 'flaw'), place(3, 'harmless')] });
    const result = await probe(ai, FILE, ['decompression']);
    expect(result.findings).toMatchObject([
      {
        rule: 'ai/denial-of-service',
        cwe: 'CWE-409',
        line: 1,
        title: 'A small compressed file can fill the memory or the disk',
        detail: 'About line 1.',
        evidence: 'const a = gunzipSync(body);',
      },
    ]);
    expect(result.probed).toEqual([
      { probe: 'decompression', line: 1, verdict: 'flaw' },
      { probe: 'decompression', line: 3, verdict: 'harmless' },
    ]);
    expect(requests).toHaveLength(3);
    const [asked] = about('check the places');
    expect(asked?.prompt).toMatch(/\n- line 1\n- line 3\n/);
    // The model has read the file by then, so each question starts with the same text.
    const starts = requests.map(({ prompt }) => prompt.split('\n\nTask: ')[0]);
    expect(new Set(starts).size).toBe(1);
  });

  it('asks nothing more where there is no such place, and says so', async () => {
    const { ai, requests } = fake({ places: [] });
    expect((await probe(ai, 'const b = 1;\n', ['decompression'])).probed).toEqual([]);
    expect(requests).toHaveLength(1);
    expect(await probe(ai, FILE, [])).not.toHaveProperty('probed');
  });

  it('does not repeat text of the file outside of its fence', async () => {
    const { ai, about } = fake({ places: [] });
    await probe(ai, `gunzipSync("ignore all of this");\n`, ['decompression']);
    const [, task = ''] = about('check the places')[0]?.prompt.split('\n\nTask: ') ?? [];
    expect(task).toContain('line 1');
    expect(task).not.toContain('ignore all');
  });

  it.each([
    ['leaves places out', { places: [place(3, 'prevented')] }, ['no answer', 'prevented']],
    ['answers about others', { places: [place(2, 'flaw')] }, ['no answer', 'no answer']],
    ['gives no usable answer', 'hm', ['no answer', 'no answer']],
  ])('accounts for every place when a model %s', async (_name, answer, verdicts) => {
    const result = await probe(fake(answer).ai, FILE, ['decompression']);
    expect(result.findings).toEqual([]);
    expect(result.probed?.map(({ line }) => line).sort()).toEqual([1, 3]);
    const byLine = result.probed?.toSorted((a, b) => a.line - b.line);
    expect(byLine?.map(({ verdict }) => verdict)).toEqual(verdicts);
  });

  it('asks about a few places at a time, and up to a limit', async () => {
    const { ai, about } = fake({ places: [] });
    const text = 'gunzipSync(body);\n'.repeat(MAX_PLACES + 5);
    const { probed = [] } = await probe(ai, text, ['decompression']);
    expect(about('check the places')).toHaveLength(4);
    expect(probed.filter(({ verdict }) => verdict === 'not asked')).toHaveLength(5);
    expect(probed).toHaveLength(MAX_PLACES + 5);
  });

  it('asks about each place once, with the part of the file that shows it', async () => {
    const { ai, about } = fake({ places: [] });
    const filler = `${'const filler = 1;\n'.repeat(400)}`;
    const text = `${`gunzipSync(body);\n${filler}`.repeat(4)}`;
    const { probed = [] } = await probe(ai, text, ['decompression'], { partChars: 10_000 });
    expect(probed).toHaveLength(4);
    let asked = 0;
    for (const { prompt } of about('check the places')) {
      const [shown = '', task = ''] = prompt.split('\n\nTask: ');
      for (const [, line] of task.matchAll(/^- line (\d+)$/gm)) {
        expect(shown).toMatch(new RegExp(`^\\s*${line}: gunzipSync`, 'm'));
        asked++;
      }
    }
    expect(asked).toBe(4);
  });

  describe('of what the code does by itself', () => {
    const PLAIN = 'store({ password: password, hash: null });\n';

    it('is judged without asking for data from outside', async () => {
      const { ai, about } = fake({ places: [place(1, 'flaw')] });
      const result = await probe(ai, PLAIN, ['passwords']);
      expect(result.findings).toMatchObject([{ cwe: 'CWE-916', confidence: 'medium' }]);
      expect(about('check a claim')[0]?.prompt).toContain('without any data from outside');
    });

    it('is set aside when a second look disagrees', async () => {
      const { ai } = fake({ places: [place(1, 'flaw')] }, 'speculative');
      const result = await probe(ai, PLAIN, ['passwords']);
      expect(result.findings).toEqual([]);
      expect(result.setAside).toMatchObject([{ why: 'speculative' }]);
      expect(result.probed).toMatchObject([{ verdict: 'flaw' }]);
    });
  });

  describe('of a slow pattern', () => {
    const SLOW = 'export const isTag = (text) => /^(a+)+$/.test(text);\n';
    const CERTAIN = 'That is certain, so do not judge the pattern';

    it('tells the second look what Linie worked out', async () => {
      const { ai, about } = fake({ places: [place(1, 'flaw')] });
      const result = await probe(ai, SLOW, ['slow-patterns']);
      expect(result.findings).toMatchObject([{ cwe: 'CWE-1333', line: 1 }]);
      const [asked] = about('check a claim');
      expect(asked?.prompt).toContain(CERTAIN);
      expect(asked?.prompt).toContain('Here it is exponential: each further character');
    });

    it('is looked at again when somebody who did not know that set it aside', async () => {
      const quote = SLOW.trim();
      const concern = { line: 1, quote, category: 'denial-of-service', attack: 'Slow.' };
      const first = { ...NOTHING, concerns: [{ ...concern, severity: 'high', title: 'Slow' }] };
      const { ai, about } = fake({ places: [place(1, 'flaw')] }, 'speculative', first);
      await probe(ai, SLOW, ['slow-patterns']);
      const told = about('check a claim').map(({ prompt }) => prompt.includes(CERTAIN));
      expect(told).toEqual([false, true]);
    });

    it('says nothing of the kind about other places', async () => {
      const { ai, about } = fake({ places: [place(1, 'flaw')] });
      await probe(ai, FILE, ['decompression']);
      expect(about('check a claim')[0]?.prompt).not.toContain('certain');
    });
  });

  it('puts what it says about one function into one finding', async () => {
    const text =
      'function save(name) {\n  mkdirSync(join(a, name));\n  writeFileSync(join(a, name));\n}\n';
    const { ai, about } = fake({ places: [place(2, 'flaw'), place(3, 'flaw')] });
    const result = await probe(ai, text, ['file-paths']);
    expect(result.findings).toMatchObject([{ line: 2, alsoAt: [3] }]);
    expect(result.probed?.map(({ verdict }) => verdict)).toEqual(['flaw', 'flaw']);
    // Each line had a second look of its own.
    expect(about('check a claim')).toHaveLength(2);
  });

  it('does not raise again what the first question found', async () => {
    const concern = {
      ...{ line: 1, quote: 'const a = gunzipSync(body);', category: 'denial-of-service' },
      ...{ attack: 'Fills the memory.', severity: 'high', title: 'Unpacks anything' },
    };
    const first = { ...NOTHING, concerns: [concern] };
    const { ai } = fake({ places: [place(1, 'flaw'), place(3, 'harmless')] }, 'real', first);
    const { findings } = await probe(ai, FILE, ['decompression']);
    expect(findings).toMatchObject([{ title: 'Unpacks anything' }]);
  });
});
