import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Corpus, Remark } from '@bendyline/linie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiPort, AiRequest } from '../ai/index.ts';
import type { PictureAnswer } from '../ai/pictures.ts';
import { Engine } from '../index.ts';
import { readPng, writePng } from '../pictures/png.ts';
import { planPictureReview, remarksFrom } from './picture-review.ts';
import { chunk } from './test-pictures.ts';

const MODEL = {
  ...{ id: 'test:model', name: 'Test', installed: true, downloadBytes: null, fit: null },
  ...{ recommended: true, toolTurns: false, seesPictures: true },
};
const BLIND = { ...MODEL, id: 'test:blind', seesPictures: false };
const AWAY = {
  ...{ ...MODEL, id: 'cloud:model', name: 'Away' },
  elsewhere: { runsOn: 'cloud' as const, who: 'SomeCloud' },
};
const user = { userName: 'hverbeke', computerName: 'Verbeke-Laptop' };
const PASSWORD = 'blauwe-fiets-9';

/** Says the same of every picture, and finds nothing in text. */
class SeeingAi implements AiPort {
  parallel = 1;
  readonly pictures: Uint8Array[] = [];
  answer: PictureAnswer = { shows: 'A window.', text: [], remarks: [] };
  listModels = async () => [MODEL, BLIND, AWAY];
  prepareModel = async () => {};
  close = async () => {};
  complete = async ({ pictures }: AiRequest) => {
    this.pictures.push(...(pictures ?? []));
    const nothing = { purpose: 'A file.', untrustedInput: 'none', addressesReviewer: false };
    const answer = pictures ? this.answer : { ...nothing, concerns: [], remarks: [] };
    return { text: JSON.stringify(answer), truncated: false };
  };
}

let scratch: string;
let engine: Engine;
let ai: SeeingAi;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-looks-')));
  mkdirSync(join(scratch, 'app'));
  ai = new SeeingAi();
  engine = new Engine({ home: join(scratch, 'home'), user, ai });
  engine.settings = { ...engine.settings, model: MODEL.id, reviewPictures: true };
  engine.addFolder(join(scratch, 'app'));
});

afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

const write = (name: string, content: Buffer | string) =>
  writeFileSync(join(scratch, 'app', name), content);
/** A picture in one color, with text beside the colors that no model should get. */
function picture(shade: number, side = 80): Buffer {
  const file = writePng({ width: side, height: side }, new Uint8Array(side * side * 3).fill(shade));
  const note = chunk('tEXt', Buffer.from('Comment\0STRANGER'));
  return Buffer.concat([file.subarray(0, 33), note, file.subarray(33)]);
}
const scan = () => engine.scan('app', { profile: 'project' });
const seen = () => engine.wording('app').remarks.filter(({ by }) => by === 'model');

describe('pictures', () => {
  it('are looked at only once the user wants it', async () => {
    write('a.png', picture(9));
    engine.settings = { ...engine.settings, reviewPictures: false };
    await scan();
    expect(ai.pictures).toEqual([]);
    expect(engine.wording('app').pictureReview).toBeNull();
    expect(engine.filesToReview('app')).toBe(0);
  });

  it('reach the model as a new file, once for each content', async () => {
    write('a.png', picture(9));
    write('same.png', picture(9));
    write('b.png', picture(200));
    const stages: string[] = [];
    await engine.scan('app', {
      profile: 'project',
      onProgress: ({ stage, done, total }) => stages.push(`${stage} ${done} of ${total}`),
    });
    expect(stages.at(-1)).toBe('reviewing-pictures 2 of 2');
    expect(ai.pictures).toHaveLength(2);
    for (const png of ai.pictures) expect(Buffer.from(png).includes('STRANGER')).toBe(false);
    expect(ai.pictures.map((png) => readPng(Buffer.from(png)).data[0]).sort()).toEqual([200, 9]);
    expect(engine.wording('app').pictureReview).toMatchObject({
      ...{ pictures: 3, lookedAt: 3, pending: 0, models: [MODEL.id] },
    });
    await scan();
    expect(ai.pictures).toHaveLength(2);
    engine.settings = { ...engine.settings, privateNames: ['Fjordbank'] };
    await scan();
    expect(ai.pictures).toHaveLength(4);
  });

  it('get remarks that are no findings, and that can be OK', async () => {
    write('a.png', picture(9));
    write('b.js', 'eval(input);\n');
    const { findings } = await scan().then(() => engine.result('app'));
    engine.discardResults('app');
    ai.answer = {
      shows: 'An inbox.',
      text: ['From: greta.olsen@fjordbank.no', 'Hello'],
      remarks: [{ kind: 'identity', what: 'Inbox of Greta', why: 'It is private mail.' }],
    };
    await scan();
    expect(seen()).toMatchObject([
      { kind: 'picture', quote: 'Inbox of Greta', where: { path: 'a.png' } },
      {
        kind: 'picture',
        term: 'greta.olsen@fjordbank.no',
        why: expect.stringContaining('Contact'),
      },
    ]);
    expect(engine.result('app').findings.map(({ fingerprint }) => fingerprint)).toEqual(
      findings.map(({ fingerprint }) => fingerprint),
    );
    engine.allowWording('app', (seen()[0] as Remark).id, 'text');
    renameSync(join(scratch, 'app', 'a.png'), join(scratch, 'app', 'c.png'));
    await scan();
    expect(seen().map(({ allowed }) => allowed !== null)).toEqual([true, false]);
  });

  it('give no secret away to the store', async () => {
    write('a.png', picture(9));
    ai.answer = {
      shows: 'A login window.',
      text: [`Password: ${PASSWORD}`],
      remarks: [{ kind: 'secret', what: PASSWORD, why: `${PASSWORD} opens the shop.` }],
    };
    await scan();
    expect(seen()[0]).toMatchObject({
      quote: 'A login window.: (14 characters hidden)',
      why: 'A password or key. (14 characters hidden) opens the shop.',
    });
    const home = join(scratch, 'home');
    for (const name of readdirSync(home).filter((file) => /\.db/.test(file))) {
      expect(readFileSync(join(home, name)).includes(PASSWORD), name).toBe(false);
    }
  });

  it('stay away from a model elsewhere, and from one that cannot see', async () => {
    write('a.png', picture(9));
    engine.settings = { ...engine.settings, model: AWAY.id, elsewhere: AWAY.elsewhere };
    await scan();
    expect(engine.wording('app').pictureReview).toMatchObject({ lookedAt: 0, noModel: 1 });
    engine.settings = { ...engine.settings, model: BLIND.id, elsewhere: null };
    await scan();
    expect(engine.wording('app').pictureReview).toMatchObject({ lookedAt: 0, noModel: 1 });
    // Nothing is left to do, or a background review would never end.
    expect(engine.filesToReview('app')).toBe(0);
    expect(ai.pictures).toEqual([]);
    engine.settings = { ...engine.settings, model: MODEL.id };
    expect(engine.filesToReview('app')).toBe(1);
    await scan();
    expect(ai.pictures).toHaveLength(1);
  });

  it('are counted with the reason when nobody looked at them', async () => {
    write('a.png', picture(9));
    write('icon.png', picture(9, 32));
    write('broken.png', picture(9).subarray(0, 40));
    write('b.webp', Buffer.from('RIFF\0\0\0\0WEBP\0\0'));
    await scan();
    expect(engine.wording('app').pictureReview).toEqual({
      ...{ pictures: 4, lookedAt: 1, small: 1, tooLarge: 0, unreadable: 2, noModel: 0 },
      ...{ failed: 0, pending: 0, models: [MODEL.id] },
    });
  });

  it('are asked about again after an answer that made no sense', async () => {
    write('a.png', picture(9));
    const { answer } = ai;
    ai.answer = {} as PictureAnswer;
    await scan();
    expect(engine.wording('app').pictureReview).toMatchObject({ failed: 1 });
    ai.answer = answer;
    await scan();
    expect(engine.wording('app').pictureReview).toMatchObject({ failed: 0, lookedAt: 1 });
  });

  it('are never those that strangers supply', () => {
    const kinds = [
      'npm-project',
      'npm-package',
      'dependencies',
      'release',
      'website',
      'pull-request',
      'git-range',
      'git-work',
    ];
    for (const kind of kinds) {
      const corpus = { source: { kind } } as unknown as Corpus;
      const plan = planPictureReview(
        engine.store,
        corpus,
        { root: 'none' } as Parameters<typeof planPictureReview>[2],
        { ...user, names: [] },
        { model: MODEL.id, seesPictures: true },
      );
      expect(plan, kind).toEqual({ jobs: [], total: 0 });
    }
  });
});

describe('what a model read in a picture', () => {
  const identity = { ...user, names: ['Fjordbank'] };
  const about = (changes: Partial<PictureAnswer>) =>
    remarksFrom({ shows: 'A window.', text: [], remarks: [], ...changes }, identity);

  it('goes through the fixed checks, and the rest of it is not kept', () => {
    const remarks = about({
      text: ['/Users/hverbeke/shop', 'Offer for Fjordbank', 'Card 4929 7226 5379 7141', 'Save'],
    });
    const all = JSON.stringify(remarks);
    expect(remarks.length).toBeGreaterThanOrEqual(3);
    expect(remarks.every(({ kind }) => kind === 'picture')).toBe(true);
    expect(all).toContain('Fjordbank');
    expect(all).not.toContain('5379 7141');
    expect(all).not.toContain('Save');
  });

  it('is said once when the model and a fixed check see the same', () => {
    const address = 'greta.olsen@bergpost.no';
    const remarks = about({
      text: [address, `eval(input); // ask ${address}`],
      remarks: [
        { kind: 'identity', what: ` ${address.toUpperCase()} `, why: 'It is private.' },
        { kind: 'internal', what: 'Plan for spring', why: 'Nobody has announced it.' },
      ],
    });
    expect(remarks.map(({ term, quote }) => term ?? quote)).toEqual(['Plan for spring', address]);
  });

  it('finds keys that the model said nothing about, and hides them', () => {
    const key = `ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`;
    const remarks = about({ text: [`token ${key}`] });
    expect(remarks[0]?.why).toContain('password or key');
    expect(JSON.stringify(remarks)).not.toContain(key);
  });

  it('is cut short, and has no line breaks or repeats', () => {
    const remark = {
      kind: 'internal' as const,
      what: `a\n${'b'.repeat(900)}`,
      why: 'c'.repeat(900),
    };
    const remarks = about({ remarks: Array(50).fill(remark) });
    expect(remarks).toHaveLength(1);
    expect(remarks[0]?.quote.length).toBeLessThanOrEqual(200);
    expect(remarks[0]?.quote).not.toContain('\n');
    expect(remarks[0]?.why?.length).toBeLessThanOrEqual(300);
  });
});
