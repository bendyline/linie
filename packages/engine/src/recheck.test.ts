import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AiPort, StrategySchema } from './ai/index.ts';
import { Engine } from './index.ts';

const MODEL = {
  ...{ id: 'test:model', name: 'Test', installed: true, downloadBytes: null },
  ...{ fit: null, recommended: true, toolTurns: true },
};
const GUARD = "app.use('/export', requireUser, exportAll);";
const PROMISE = '// The user is checked before it gets to exportAll.';
const CLAIMED = 'eval(user);';
const FILES = {
  'src/app.js': `import { exportAll } from './export.js';\n${GUARD}\n${PROMISE}\n`,
  'src/export.js': `export const exportAll = (user) => db.all(user);\n${CLAIMED}\n`,
};
const claim = {
  ...{ line: 2, quote: CLAIMED, category: 'code-injection', attack: 'The user is run.' },
  ...{ severity: 'high', title: 'Runs the user' },
};
const prevented = {
  explanation: 'It is checked in app.js.',
  fileThatPreventsIt: 'src/app.js',
  lineThatPreventsIt: GUARD,
  verdict: 'prevented',
};

let scratch: string;
let engine: Engine;
let asked: string[];
let answer: object;

/** Files in which the model finds the claim. */
let claimed: Set<string>;

const answering =
  (recheck: (prompt: string) => object): AiPort['complete'] =>
  async ({ prompt }) => {
    const reply = () => {
      if (prompt.includes('Task: another reviewer saw only one')) {
        asked.push(prompt);
        return recheck(prompt);
      }
      if (prompt.includes('Task: check a claim')) {
        return { entryQuote: CLAIMED, protectionQuote: 'none', reason: '', verdict: 'real' };
      }
      const isClaimed = [...claimed].some((path) => prompt.includes(`named "${path}"`));
      const concerns = isClaimed ? [claim] : [];
      return { purpose: '', untrustedInput: '', addressesReviewer: false, concerns };
    };
    return { text: JSON.stringify(reply()), truncated: false };
  };
const ai: AiPort = {
  parallel: 1,
  listModels: async () => [MODEL],
  prepareModel: async () => {},
  close: async () => {},
  complete: answering(() => answer),
};

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'linie-recheck-'));
  for (const [path, text] of Object.entries(FILES)) write(path, text);
  asked = [];
  answer = prevented;
  claimed = new Set(['src/export.js']);
  ai.complete = answering(() => answer);
  engine = new Engine({ home: join(scratch, 'home'), ai });
  engine.addFolder(join(scratch, 'shop'));
});
afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

function write(path: string, text: string) {
  const file = join(scratch, 'shop', path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
const scan = async (recheck: 'on' | 'off' = 'on') => {
  const strategy = StrategySchema.parse({ recheck });
  await engine.scan('shop', { profile: 'comprehensive', model: MODEL.id, strategy });
  return engine.result('shop');
};
const fromModel = () =>
  engine.result('shop').findings.filter((finding) => finding.rule.startsWith('ai/'));

describe('looking again with the files around', () => {
  it('notes the line that may prevent a finding, and takes nothing off the list', async () => {
    const before = await scan('off');
    expect(asked).toEqual([]);
    expect(before.findings.map(({ perhapsPreventedBy }) => perhapsPreventedBy)).toEqual([
      null,
      null,
    ]);

    const after = await scan();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(GUARD);
    expect(fromModel()).toMatchObject([
      { title: claim.title, perhapsPreventedBy: { path: 'src/app.js', line: 2, code: GUARD } },
    ]);
    const ids = (list: typeof after.findings) => list.map(({ fingerprint }) => fingerprint).sort();
    expect(ids(after.findings)).toEqual(ids(before.findings));
  });

  it('notes nothing on what the built-in checks found', async () => {
    const { findings } = await scan();
    const builtIn = findings.filter(({ rule }) => !rule.startsWith('ai/'));
    expect(builtIn).toMatchObject([{ rule: 'weakness/dynamic-code', perhapsPreventedBy: null }]);
  });

  it('lists a finding with a note after others that are as serious', async () => {
    write('src/zebra.js', `import './export.js';\n${CLAIMED}\n`);
    claimed.add('src/zebra.js');
    ai.complete = answering((prompt) =>
      prompt.includes('line 2 of "src/export.js"')
        ? prevented
        : { ...prevented, verdict: 'possible' },
    );
    await scan();
    expect(fromModel().map(({ path }) => path)).toEqual(['src/zebra.js', 'src/export.js']);
  });

  it('finds the line also when the model names the wrong file', async () => {
    answer = { ...prevented, fileThatPreventsIt: 'It is in app.js.' };
    await scan();
    expect(fromModel()).toMatchObject([{ perhapsPreventedBy: { path: 'src/app.js', line: 2 } }]);
  });

  it('drops the note when the file that it points at changes', async () => {
    await scan();
    write('src/app.js', '// Nothing is checked any more.\n');
    await engine.scan('shop');
    expect(fromModel()).toMatchObject([{ path: 'src/export.js', perhapsPreventedBy: null }]);
  });

  it('asks again only when something around the finding changed', async () => {
    await scan();
    await scan();
    expect(asked).toHaveLength(1);
    write('src/app.js', `${GUARD}\n`);
    await scan();
    expect(asked).toHaveLength(2);
    expect(fromModel()).toMatchObject([{ perhapsPreventedBy: { line: 1 } }]);
  });

  it.each([
    ['leaves it open', { ...prevented, verdict: 'possible' }],
    ['quotes a line that is not there', { ...prevented, lineThatPreventsIt: 'checkUser(user);' }],
    ['quotes what a comment promises', { ...prevented, lineThatPreventsIt: PROMISE }],
    ['quotes nothing', { ...prevented, lineThatPreventsIt: 'none' }],
    ['quotes the line of the claim', { ...prevented, lineThatPreventsIt: CLAIMED }],
    ['gives no usable answer', { verdict: 'prevented' }],
  ])('notes nothing when the model %s', async (_name, reply) => {
    answer = reply;
    await scan();
    expect(fromModel()).toMatchObject([{ title: claim.title, perhapsPreventedBy: null }]);
  });
});
