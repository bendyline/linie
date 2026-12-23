import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ScanProgress } from '@bendyline/linie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiPort, AiRequest } from '../ai/index.ts';
import { type TestRepository, makeRepository } from '../git/test-repository.ts';
import { Engine } from '../index.ts';
import { exportReport } from '../report/index.ts';

const MODEL = {
  ...{ id: 'test:model', name: 'Test', installed: true, downloadBytes: null, fit: null },
  ...{ recommended: true, toolTurns: false },
};
const AWAY = {
  ...{ ...MODEL, id: 'cloud:model', name: 'Away' },
  elsewhere: { runsOn: 'cloud' as const, who: 'SomeCloud' },
};
const user = { userName: 'hverbeke', computerName: 'Verbeke-Laptop' };

interface Said {
  kind: string;
  quote?: string;
  line?: number;
  why?: string;
}

/** Says of each line with one of the given words what the test wants, and finds no flaws. */
class FakeAi implements AiPort {
  parallel = 1;
  /** Questions about wording, and those about anything else. */
  readonly wording: string[] = [];
  readonly others: string[] = [];
  notices: Record<string, Said> = {};
  /** What the second question about a secret gets. */
  verdict: { secret: string; verdict: string } = { secret: 'none', verdict: 'example' };
  /** Give no usable answer when a question has this in it. */
  chokesOn: string | null = null;

  listModels = async () => [MODEL, AWAY];
  prepareModel = async () => {};
  close = async () => {};
  complete = async ({ system, prompt }: AiRequest) => {
    const isWording = system.startsWith('You help people look over');
    (isWording ? this.wording : this.others).push(`${system}\n${prompt}`);
    const reply = (value: object) => ({ text: JSON.stringify(value), truncated: false });
    if (!isWording) {
      const facts = { purpose: 'A file.', untrustedInput: 'none', addressesReviewer: false };
      return reply({ ...facts, concerns: [] });
    }
    if (this.chokesOn && prompt.includes(this.chokesOn)) return { text: 'no', truncated: false };
    if (prompt.includes('Task: check a claim')) return reply({ ...this.verdict, reason: '' });
    const remarks: object[] = [];
    let file = 0;
    for (const line of prompt.split('\n')) {
      file = Number(/^File (\d+) is named/.exec(line)?.[1] ?? file);
      const [, number, text = ''] = /^(\d+): (.*)$/.exec(line) ?? [];
      for (const [word, said] of Object.entries(this.notices)) {
        if (number === undefined || !text.includes(word)) continue;
        remarks.push({ file, line: Number(number), quote: text, why: 'Because.', ...said });
      }
    }
    return reply({ remarks });
  };
}

let scratch: string;
let engine: Engine;
let ai: FakeAi;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-reads-')));
  mkdirSync(join(scratch, 'app'));
  ai = new FakeAi();
  engine = new Engine({ home: join(scratch, 'home'), user, ai });
  engine.settings = { ...engine.settings, model: MODEL.id, reviewWording: true };
  engine.addFolder(join(scratch, 'app'));
});

afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(scratch, 'app', path)), { recursive: true });
    writeFileSync(join(scratch, 'app', path), content);
  }
}
const scan = () => engine.scan('app', { profile: 'project' });

/** What a model said, as "kind path:line quote". */
const said = (name = 'app') =>
  engine
    .wording(name)
    .remarks.filter(({ by }) => by === 'model')
    .map(
      ({ kind, line, quote, where }) =>
        `${kind} ${'path' in where ? where.path : ''}:${line} ${quote}`,
    );

describe('what a model says about wording', () => {
  it('is listed at the line it quotes, by who sees it, and stays apart from security', async () => {
    write({
      'src/deal.ts': 'const rate = 3;\n// Fjordbank pays half of this\nuse(rate);',
      'README.md': '# App\n\nOur users are too slow to read this.',
    });
    ai.notices = {
      Fjordbank: { kind: 'internal', why: 'Names a customer.' },
      slow: { kind: 'insult' },
    };
    await scan();
    expect(said()).toEqual([
      'insult README.md:3 Our users are too slow to read this.',
      'internal src/deal.ts:2 // Fjordbank pays half of this',
    ]);
    const { remarks, review } = engine.wording('app');
    expect(remarks[1]).toMatchObject({ why: 'Names a customer.', term: null, by: 'model' });
    expect(review).toEqual({
      ...{ files: 2, read: 2, inPart: 0, heldBack: 0, failed: 0, setAside: 0 },
      models: [MODEL.id],
    });
    const result = engine.result('app');
    expect(result.findings).toEqual([]);
    for (const format of ['sarif', 'md'] as const) {
      const report = await exportReport(result, format, { linieVersion: '1', now: 0 });
      expect(JSON.stringify(report)).not.toContain('Fjordbank');
    }
  });

  it('counts only with words that are in the file, and never repeats a fixed check', async () => {
    write({ 'a.md': 'One dumb idea.\nNothing here.' });
    ai.notices = {
      Nothing: { kind: 'insult', quote: 'words that are not there' },
      dumb: { kind: 'slur' },
    };
    await scan();
    expect(said()).toEqual(['strong a.md:1 One dumb idea.']);
    expect(engine.wording('app').review?.setAside).toBe(1);
    expect(ai.wording[0]).toContain('- file 1, line 1: already listed as mild word');
  });

  it('can be OK like anything else', async () => {
    write({ 'a.md': 'Our users are slow.' });
    ai.notices = { slow: { kind: 'insult' } };
    await scan();
    engine.allowWording('app', engine.wording('app').remarks[0]?.id ?? '', 'text');
    expect(engine.wording('app').remarks[0]?.allowed).toMatchObject({ scope: 'text' });
  });
});

describe('what a model gets to read', () => {
  it('is nothing unless the user turned it on, and nothing in a scan without a model', async () => {
    write({ 'a.md': 'Hello there.' });
    await engine.scan('app');
    expect(ai.wording).toEqual([]);
    engine.settings = { ...engine.settings, reviewWording: false };
    await scan();
    expect(ai.wording).toEqual([]);
    expect(engine.wording('app').review).toBeNull();
    expect(engine.filesToReview('app')).toBe(0);
    engine.settings = { ...engine.settings, reviewWording: true };
    expect(engine.filesToReview('app')).toBe(1);
  });

  it('is only the lines of a program that have words, and other files as a whole', async () => {
    write({
      'a.ts': 'const secretSauce = 1;\n// A comment.\nrun();\nlog("Two words");\n/* One\n more */',
      'b.yaml': 'name: demo\nowner: someone',
      'vendor/c.md': 'By others.',
      'locales/sv.json': '{"a": "Hej du"}',
    });
    await scan();
    expect(ai.wording).toHaveLength(1);
    const [question = ''] = ai.wording;
    expect(question).not.toContain('secretSauce');
    expect(question).not.toContain('run();');
    for (const line of ['2: // A comment.', '4: log("Two words");', '5: /* One', '6:  more */']) {
      expect(question).toContain(line);
    }
    expect(question).toContain('2: owner: someone');
    expect(question).not.toMatch(/By others|Hej du/);
  });

  it('is asked once, by itself after a shared question failed', async () => {
    write({ 'a.md': 'Fine.', 'b.md': 'Choke here.' });
    ai.chokesOn = 'Choke';
    const stages: string[] = [];
    const onProgress = ({ stage, done, total }: ScanProgress) =>
      stages.push(`${stage} ${done} of ${total}`);
    await engine.scan('app', { profile: 'project', onProgress });
    expect(engine.wording('app').review).toMatchObject({ files: 2, read: 0, failed: 2 });
    expect(stages.at(-1)).toBe('reviewing-wording 2 of 2');
    // Background scans do not try the same ones for ever.
    expect(engine.filesToReview('app')).toBe(0);
    ai.wording.length = 0;
    await scan();
    expect(ai.wording).toHaveLength(2);
    expect(engine.wording('app').review).toMatchObject({ read: 1, failed: 1 });
    ai.chokesOn = null;
    await scan();
    ai.wording.length = 0;
    await scan();
    expect(ai.wording).toEqual([]);
  });

  it('is the start, the middle and the end of long data', async () => {
    const rows = Array.from({ length: 5_000 }, (_, index) => `row ${index},value`);
    write({ 'data.csv': rows.join('\n') });
    await scan();
    expect(ai.wording).toHaveLength(1);
    for (const row of ['1: row 0,', '2501: row 2500,', '5000: row 4999,']) {
      expect(ai.wording[0]).toContain(row);
    }
    expect(ai.wording[0]).not.toContain('row 1200,');
    expect(engine.wording('app').review).toMatchObject({ read: 1, inPart: 1 });
  });

  it('takes several questions for a long text, with the right line numbers', async () => {
    const lines = Array.from({ length: 900 }, (_, index) => `Sentence ${index} says little.`);
    lines[850] = 'Our users are slow.';
    write({ 'long.md': lines.join('\n') });
    ai.notices = { slow: { kind: 'insult' } };
    await scan();
    expect(ai.wording).toHaveLength(2);
    expect(said()).toEqual(['insult long.md:851 Our users are slow.']);
  });
});

describe('a password that a model notices', () => {
  const LINE = 'Log in with admin and Sommerregen-77 to see it.';

  it('becomes one finding with its value hidden, after a second question', async () => {
    write({ 'docs/setup.md': `# Setup\n\n${LINE}` });
    ai.notices = {
      Sommerregen: { kind: 'secret' },
      'Log in': { kind: 'internal', why: 'Gives away Sommerregen-77.' },
    };
    ai.verdict = { secret: 'Sommerregen-77', verdict: 'real' };
    await scan();
    expect(ai.wording).toHaveLength(2);
    const { findings } = engine.result('app');
    expect(findings).toMatchObject([
      {
        ...{ rule: 'ai/exposed-secret', path: 'docs/setup.md', line: 3, analyzer: 'ai-wording' },
        evidence: 'Log in with admin and (14 characters hidden) to see it.',
      },
    ]);
    expect(engine.wording('app').remarks.map(({ kind }) => kind)).toEqual(['internal']);
    expect(engine.wording('app').remarks[0]?.why).toBe('Gives away (14 characters hidden).');
    const home = join(scratch, 'home');
    const kept = readdirSync(home, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.db(?:-wal)?$/.test(name))
      .map((name) => readFileSync(join(home, name), 'latin1'));
    expect(kept.join('')).toContain('characters hidden');
    expect(kept.join('')).not.toContain('Sommerregen-77');
  });

  it.each([
    ['an example', { secret: 'Sommerregen-77', verdict: 'example' }],
    ['not on that line', { secret: 'something-else', verdict: 'real' }],
  ])('is no finding when it is %s', async (_, verdict) => {
    write({ 'setup.md': LINE });
    ai.notices = { Sommerregen: { kind: 'secret' } };
    ai.verdict = verdict;
    await scan();
    expect(engine.result('app').findings).toEqual([]);
    expect(engine.wording('app').review?.setAside).toBe(1);
  });

  it('is left to the fixed check that has the same line', async () => {
    const token = `ghp_${'aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0zC3fI6'}`;
    write({ 'setup.md': `The token is ${token}` });
    ai.notices = { token: { kind: 'secret' } };
    ai.verdict = { secret: token, verdict: 'real' };
    await scan();
    expect(engine.result('app').findings.map(({ rule }) => rule)).toEqual(['secret/github-token']);
  });
});

describe('a model on another computer', () => {
  beforeEach(() => {
    engine.settings = {
      ...engine.settings,
      ...{ model: AWAY.id, elsewhere: AWAY.elsewhere, privateNames: ['Fjordbank'] },
    };
  });

  it('gets no address, number, name or secret that Linie knows, and its remarks still fit', async () => {
    const hidden = [
      'greta.olsen@fjordmail.no',
      '4539 1488 0343 6467',
      '/Users/hverbeke',
      'Verbeke-Laptop',
      'Fjordbank',
      'db01.corp.internal',
    ];
    write({
      'docs/Fjordbank.md': `Ask ${hidden[0]}, slowly.\nCard ${hidden[1]} is in ${hidden[2]}/x.`,
      'src/a.ts': `// ${hidden[3]} reads ${hidden[4]} from https://${hidden[5]}/ slowly\nrun(1);`,
    });
    ai.notices = { slowly: { kind: 'insult' } };
    await scan();
    expect(ai.wording).toHaveLength(1);
    for (const detail of hidden) expect(ai.wording[0]).not.toContain(detail);
    // What it said is about a line, so the quotation can come from the file itself.
    expect(said()).toEqual([
      `insult docs/Fjordbank.md:1 Ask ${hidden[0]}, slowly.`,
      `insult src/a.ts:1 // ${hidden[3]} reads ${hidden[4]} from https://${hidden[5]}/ slowly`,
    ]);
  });

  it('never gets a file that lists people', async () => {
    const rows = Array.from({ length: 12 }, (_, index) => `Person ${index},p${index}@fjordmail.no`);
    write({ 'customers.csv': ['name,email', ...rows].join('\n'), 'a.md': 'Hello.' });
    await scan();
    expect(ai.wording.join('')).not.toContain('Person 1');
    expect(engine.wording('app').review).toMatchObject({ files: 2, read: 1, heldBack: 1 });
    expect(engine.filesToReview('app')).toBe(0);
  });
});

describe('a comparison', () => {
  let repo: TestRepository;
  beforeEach(() => {
    repo = makeRepository();
  });
  afterEach(() => repo.remove());

  it('has as new only what a model says about text that was not there, and sends no message', async () => {
    const MARK = 'ZZ-STRANGER-TEXT-ZZ';
    repo.commit('start', { 'a.md': 'Old users are slow.\n' });
    repo.git('checkout', '-q', '-b', 'feature');
    repo.commit(`more ${MARK}`, { 'a.md': 'Old users are slow.\nNew users are slow.\n' });
    ai.notices = { slow: { kind: 'insult' } };
    const { id } = engine.gitRange(repo.folder, 'main', 'feature');
    await engine.scan(id, { profile: 'project' });
    const { remarks, added } = engine.wording(id);
    expect(said(id)).toHaveLength(2);
    expect(remarks.filter((remark) => added?.includes(remark.id))).toMatchObject([
      { quote: 'New users are slow.' },
    ]);
    expect(ai.wording.length).toBeGreaterThan(0);
    expect([...ai.wording, ...ai.others].filter((text) => text.includes(MARK))).toEqual([]);
  });
});
