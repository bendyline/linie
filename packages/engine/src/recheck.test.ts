import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AiPort, type StrategyChanges, StrategySchema } from './ai/index.ts';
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
const scan = async (changes: StrategyChanges = {}) => {
  const strategy = StrategySchema.parse(changes);
  await engine.scan('shop', { profile: 'project', model: MODEL.id, strategy });
  return engine.result('shop');
};
const fromModel = () =>
  engine.result('shop').findings.filter((finding) => finding.rule.startsWith('ai/'));

describe('looking again with the files around', () => {
  it('notes the line that may prevent a finding, and takes nothing off the list', async () => {
    const before = await scan({ recheck: 'off' });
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

  it('looks at a finding far down in a file that is too long for one question', async () => {
    const filler = (count: number) =>
      Array.from({ length: count }, (_, index) => `step(${index}, 'some more of the same');`);
    const guard = 'if (!isTrusted(user)) return;';
    const lines = [...filler(1_500), guard, CLAIMED, ...filler(1_500)];
    write('src/export.js', `${lines.join('\n')}\n`);
    // First a line in the other file, and then one in the long file itself.
    await scan();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(`1502: ${CLAIMED}`);
    expect(asked[0]).toContain(GUARD);
    expect(asked[0]?.length).toBeLessThan(35_000);
    expect(fromModel()).toMatchObject([
      { line: 1_502, perhapsPreventedBy: { path: 'src/app.js', line: 2 } },
    ]);

    answer = { ...prevented, fileThatPreventsIt: 'src/export.js', lineThatPreventsIt: guard };
    write('src/app.js', `${FILES['src/app.js']}\n`);
    await scan();
    expect(fromModel()).toMatchObject([
      { perhapsPreventedBy: { path: 'src/export.js', line: 1_501, code: guard } },
    ]);
  });

  it('shows a file of another package that imports it by the name of its package', async () => {
    write('src/app.js', '');
    write('packages/core/package.json', '{"name": "@shop/core"}');
    write('packages/core/src/index.js', `export const run = (user) => {\n${CLAIMED}\n};\n`);
    // In another folder at the top, so only the import leads to it.
    write('web/page.js', `import { run } from '@shop/core';\n${GUARD}\nrun(user);\n`);
    claimed = new Set(['packages/core/src/index.js']);
    answer = { ...prevented, fileThatPreventsIt: 'web/page.js' };
    await scan();
    expect(fromModel()).toMatchObject([{ perhapsPreventedBy: { path: 'web/page.js', line: 2 } }]);
  });

  it('can show where a file that is too long for the question uses the one with the finding', async () => {
    const filler = (count: number) =>
      Array.from({ length: count }, (_, index) => `step(${index}, 'some more of the same');`);
    const app = [FILES['src/app.js'].split('\n')[0], ...filler(1_500), GUARD, ...filler(1_500)];
    write('src/app.js', `${app.join('\n')}\n`);
    // It fits, but only passes the name on, so it does not take the place of a caller.
    write('src/index.js', "export {\n  run,\n} from './export.js';\n");
    await scan();
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toContain(GUARD);
    expect(fromModel()).toMatchObject([{ perhapsPreventedBy: null }]);

    await scan({ longCallers: 'where-used' });
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain(`1502: ${GUARD}`);
    expect(asked[1]?.length).toBeLessThan(35_000);
    expect(fromModel()).toMatchObject([
      { perhapsPreventedBy: { path: 'src/app.js', line: 1_502, code: GUARD } },
    ]);
  });

  it('asks the same as before about a file with a caller that fits', async () => {
    await scan({ longCallers: 'where-used' });
    const [first] = asked.splice(0);
    write('src/export.js', FILES['src/export.js'].replace(CLAIMED, `${CLAIMED} // again`));
    await scan({ longCallers: 'left-out' });
    const plain = (prompt = '') =>
      prompt.replaceAll(/[0-9a-f-]{36}/g, '').replaceAll(' // again', '');
    expect(plain(asked[0])).toBe(plain(first));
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
