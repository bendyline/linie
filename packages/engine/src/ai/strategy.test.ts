import { describe, expect, it } from 'vitest';
import { assessmentVersion } from './assess.ts';
import { chatRequest, readChatReply } from './chat.ts';
import { fileReviewVersion, reviewFile } from './file-review.ts';
import type { AiPort, AiRequest } from './port.ts';
import { DEFAULT_STRATEGY, type StrategyChanges, StrategySchema, versionOf } from './strategy.ts';

const strategy = (changes: StrategyChanges) => StrategySchema.parse(changes);
const LINE = 'run(request.query.command);';
const CONCERN = {
  line: 1,
  quote: LINE,
  category: 'command-injection',
  attack: 'Anyone runs a command.',
  severity: 'high',
  title: 'Runs what it is sent',
};

function fake(): AiPort & { requests: AiRequest[] } {
  const requests: AiRequest[] = [];
  return {
    parallel: 1,
    requests,
    listModels: async () => [],
    prepareModel: async () => {},
    close: async () => {},
    complete: async (request) => {
      requests.push(request);
      const answer = request.prompt.includes('Task: check a claim')
        ? { entryQuote: 'none', protectionQuote: 'none', reason: '', verdict: 'speculative' }
        : {
            purpose: '',
            abilities: [],
            untrustedInput: '',
            addressesReviewer: false,
            concerns: [CONCERN],
          };
      return { text: JSON.stringify(answer), truncated: false };
    },
  };
}
const FILE = { model: 'm', path: 'a.js', text: `${LINE}\n`, known: [] };

describe('a strategy', () => {
  it('names only what it changes, and refuses what it does not know', () => {
    const changed = strategy({ review: { secondLook: 'off' } });
    expect(changed).toEqual({
      ...DEFAULT_STRATEGY,
      review: { ...DEFAULT_STRATEGY.review, secondLook: 'off' },
    });
    expect(StrategySchema.safeParse({ review: { secondLok: 'off' } }).success).toBe(false);
  });

  it('gives its answers a version of their own, where it changes the questions', () => {
    const review = strategy({ review: { partChars: 40_000 } });
    expect(fileReviewVersion(review)).not.toBe(fileReviewVersion());
    expect(assessmentVersion(review)).toBe(assessmentVersion(DEFAULT_STRATEGY));

    const project = strategy({ project: { steps: [] } });
    expect(fileReviewVersion(project)).toBe(fileReviewVersion());
    expect(assessmentVersion(project)).not.toBe(assessmentVersion(DEFAULT_STRATEGY));
  });

  it('keeps stored answers when a setting is added that nobody changed', () => {
    const before = versionOf(['question'], { size: 1 }, { size: 1 });
    expect(versionOf(['question'], { size: 1, extra: 'no' }, { size: 1, extra: 'no' })).toBe(
      before,
    );
    expect(versionOf(['question'], { size: 1, extra: 'yes' }, { size: 1, extra: 'no' })).not.toBe(
      before,
    );
  });

  it('can leave out the second look, and is then less sure', async () => {
    const careful = fake();
    expect(await reviewFile(careful, FILE)).toMatchObject({ findings: [] });
    expect(careful.requests).toHaveLength(2);

    const quick = fake();
    const review = await reviewFile(quick, {
      ...FILE,
      strategy: strategy({ review: { secondLook: 'off' } }),
    });
    expect(review).toMatchObject({ findings: [{ confidence: 'low' }], setAside: [] });
    expect(quick.requests).toHaveLength(1);
  });

  it('can give the second look more room', async () => {
    const ai = fake();
    await reviewFile(ai, { ...FILE, strategy: strategy({ secondLookTokens: 1200 }) });
    expect(ai.requests.map((request) => request.maxTokens)).toEqual([2000, 1200]);
  });

  it('leaves room to think, when a model may', async () => {
    const [plain, thinking] = [fake(), fake()];
    await reviewFile(plain, FILE);
    await reviewFile(thinking, { ...FILE, strategy: strategy({ thinking: 'model-default' }) });
    const [before, after] = [plain.requests[0], thinking.requests[0]] as [AiRequest, AiRequest];
    expect(after.maxTokens).toBeGreaterThan(before.maxTokens);
    expect(chatRequest(before)).toMatchObject({ reasoning_effort: 'none' });
    expect(chatRequest(after)).not.toHaveProperty('reasoning_effort');
  });
});

describe('a seed', () => {
  const prompts = async (seed?: number) => {
    const ai = fake();
    await reviewFile(ai, { ...FILE, seed });
    return ai.requests.map((request) => request.prompt);
  };

  it('repeats the same questions, and other seeds ask with other marks', async () => {
    expect(await prompts(1)).toEqual(await prompts(1));
    expect(await prompts(1)).not.toEqual(await prompts(2));
    expect(await prompts()).not.toEqual(await prompts());
  });
});

describe('a chat reply', () => {
  it('tells what it took and whether it was cut off', () => {
    const reply = {
      choices: [{ message: { content: '{}' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 12, completion_tokens: 3 },
    };
    expect(readChatReply(reply)).toEqual({
      text: '{}',
      truncated: true,
      tokens: { prompt: 12, answer: 3 },
    });
  });

  it('is empty without text, and refused without a choice', () => {
    const reply = { choices: [{ message: { content: null } }] };
    expect(readChatReply(reply)).toMatchObject({ text: '', tokens: { prompt: null } });
    expect(() => readChatReply({ error: 'busy' })).toThrow();
  });
});
