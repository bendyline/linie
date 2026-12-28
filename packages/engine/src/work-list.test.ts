import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeStanding } from '@bendyline/linie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { builtInKey } from './findings.ts';
import { Engine } from './index.ts';
import { writeReport } from './report/index.ts';

const TOKEN = 'ghp_aB3dE5gH7jK9mN1pQ3sT5vX7zA9cE1gI3kM5';

let scratch: string;
let engine: Engine;
let file: string;

beforeEach(async () => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-work-list-')));
  file = join(scratch, 'list.md');
  engine = new Engine({ home: join(scratch, 'home') });
  for (const name of ['app', 'other']) {
    mkdirSync(join(scratch, name));
    engine.addFolder(join(scratch, name));
  }
  write('a.js', 'eval(one);\n');
  write('b.js', 'eval(two);\n');
  await engine.scan('app');
});

afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

const write = (name: string, text: string) => writeFileSync(join(scratch, 'app', name), text);

const listAs = async (format: 'md' | 'json') =>
  (await writeReport(engine, 'app', { type: 'tasks', format, linieVersion: '1' })) as string;

const idOf = (path: string) =>
  engine.result('app').findings.find((finding) => finding.path === path)?.fingerprint as string;

/** Fill in the block of one finding, as an agent would. */
const answered = (text: string, id: string, outcome: string, note: string) =>
  text.replace(
    `finding: ${id}\noutcome: open\nnote:`,
    `finding: ${id}\noutcome: ${outcome}\nnote: ${note}`,
  );

function read(text: string) {
  writeFileSync(file, text);
  return engine.readWorkList('app', file);
}

describe('a work list that comes back', () => {
  it('is known although the code, and the finding with it, has changed', async () => {
    const [a, b] = [idOf('a.js'), idOf('b.js')];
    const list = answered(await listAs('md'), a, 'fixed', 'Parses JSON now.\nTested by hand.');
    write('a.js', 'JSON.parse(one);\n');
    await engine.scan('app');

    const back = read(list.replace('answered by:', 'answered by: Some Model'));
    expect(back).toMatchObject({
      open: 1,
      problems: [],
      answers: [
        {
          outcome: 'fixed',
          note: 'Parses JSON now.\nTested by hand.',
          by: 'Some Model',
          finding: { fingerprint: a, path: 'a.js' },
          standing: 'gone',
          fileChanged: true,
        },
      ],
    });
    expect(engine.result('app').answers).toEqual([]);

    engine.keepAnswers('app', back);
    expect(engine.result('app').answers).toMatchObject([{ outcome: 'fixed', standing: 'gone' }]);
    expect(engine.result('app').findings.map(({ fingerprint }) => fingerprint)).toEqual([b]);
  });

  it('does not take silence for an answer when nothing has looked again', async () => {
    const id = idOf('a.js');
    const list = answered(await listAs('md'), id, 'fixed', 'Done');
    // As after an update of Linie: what older checks said no longer counts, and none have run since.
    const { store } = engine;
    const { corpus, findings } = engine.result('app');
    const key = builtInKey({ path: 'a.js', hash: findings[0]?.file as string });
    const value = store.getResult(key);
    store.discardResults(corpus.id, ['built-in']);
    store.putResults([{ key: { ...key, version: 'older' }, value }]);
    await engine.close();
    engine = new Engine({ home: join(scratch, 'home') });
    expect(engine.result('app').findings).toEqual([]);
    const [answer] = read(list).answers;
    expect(answer).toMatchObject({ standing: 'unchecked', fileChanged: false });
    expect(answer && describeStanding(answer)).toContain('Linie has not looked again');

    await engine.scan('app');
    expect(read(list).answers).toMatchObject([{ standing: 'found' }]);
    // Moving the file moves the problem.
    renameSync(join(scratch, 'app', 'a.js'), join(scratch, 'app', 'moved.js'));
    await engine.scan('app');
    expect(read(list).answers).toMatchObject([{ standing: 'unchecked', fileChanged: true }]);
  });

  it('is not believed when Linie still finds the problem', async () => {
    const id = idOf('a.js');
    engine.keepAnswers('app', read(answered(await listAs('md'), id, 'fixed', 'Done')));
    const { answers, findings } = engine.result('app');
    expect(answers).toMatchObject([{ standing: 'found', fileChanged: false }]);
    expect(findings).toHaveLength(2);
    expect(findings.every(({ triage }) => triage === null)).toBe(true);
  });

  it('does not take a problem that only looks different for a fixed one', async () => {
    write('a.js', 'const f = (code) => {\n  return eval(code);\n};\n');
    await engine.scan('app');
    const id = idOf('a.js');
    const list = answered(await listAs('md'), id, 'fixed', 'Trimmed it.');
    write('a.js', 'const f = (code) => {\n\n  return eval(code.trim());\n};\n');
    await engine.scan('app');
    const back = read(list);
    const now = idOf('a.js');
    expect(now).not.toBe(id);
    expect(back.answers).toMatchObject([
      { standing: 'similar', fileChanged: true, current: { fingerprint: now, line: 3 } },
    ]);
    const [answer] = back.answers;
    expect(answer && describeStanding(answer)).toContain(
      'of the same kind in this file, in line 3',
    );

    engine.keepAnswers('app', back);
    // Whoever works on it next hears of the attempt.
    const { tasks } = await engine.workList('app');
    expect(tasks.find((task) => task.id === now)?.answeredBefore).toEqual({
      ...{ outcome: 'fixed', note: 'Trimmed it.', isAboutCodeNow: false },
    });
    expect(await listAs('md')).toContain('find out why that did not work');

    // Once it is gone for good, nothing is held against the answer.
    write('a.js', 'const f = (code) => {\n  return JSON.parse(code);\n};\n');
    await engine.scan('app');
    expect(engine.result('app').answers).toMatchObject([{ standing: 'gone', current: null }]);
  });

  it('does not blame a fix for the same problem in the lines next to it', async () => {
    write('a.js', 'eval(one);\neval(two);\neval(three);\n');
    await engine.scan('app');
    const second = engine
      .result('app')
      .findings.find(({ line, path }) => path === 'a.js' && line === 2);
    const list = answered(await listAs('md'), second?.fingerprint ?? '', 'fixed', 'Done');
    write('a.js', 'eval(one);\nJSON.parse(two);\neval(three);\n');
    await engine.scan('app');
    expect(read(list).answers).toMatchObject([{ standing: 'gone', current: null }]);
  });

  it('knows the same line again when the code around it changed', async () => {
    write('a.js', 'const f = (code) => {\n  return eval(code);\n};\n');
    await engine.scan('app');
    const id = idOf('a.js');
    const text = await listAs('md');
    write('a.js', 'const f = (code) => {\n  check(code);\n  return eval(code);\n};\n');
    await engine.scan('app');
    const now = idOf('a.js');
    const found = { standing: 'found', fileChanged: true, current: { fingerprint: now, line: 3 } };

    const fixed = read(answered(text, id, 'fixed', 'It is checked first'));
    expect(fixed.answers).toMatchObject([found]);
    expect(fixed.answers.map(describeStanding)).toEqual([
      'Linie still finds it, although the file changed.',
    ]);
    // The reason was about other code, so it cannot dismiss what is there now.
    const harmless = read(answered(text, id, 'not-a-problem', 'Nobody calls it'));
    expect(harmless.answers).toMatchObject([found]);
    expect(harmless.answers.map(describeStanding).join()).toContain('changed since this was said');
    expect(() => engine.keepAnswers('app', harmless, [id])).toThrow('whose code is still the same');
    engine.keepAnswers('app', harmless);
    // It has to be looked at again, so it does not wait behind the others.
    expect((await engine.workList('app')).tasks.map(({ id }) => id)[0]).toBe(now);
  });

  it('knows a finding that an update of Linie named anew', async () => {
    const { store } = engine;
    const { corpus, findings } = engine.result('app');
    const file = findings.find(({ path }) => path === 'a.js')?.file as string;
    const key = builtInKey({ path: 'a.js', hash: file });
    // As older versions kept it, without what is around.
    const value = store.getResult(key) as { findings: { around?: string }[] };
    value.findings = value.findings.map(({ around: _, ...finding }) => finding);
    store.discardResults(corpus.id, ['built-in']);
    store.putResults([{ key, value }]);
    await engine.close();
    engine = new Engine({ home: join(scratch, 'home') });
    const old = idOf('a.js');
    const list = answered(await listAs('md'), old, 'not-a-problem', 'A constant');

    engine.store.discardResults(corpus.id, ['built-in']);
    await engine.scan('app');
    const now = idOf('a.js');
    expect(now).not.toBe(old);
    const back = read(list);
    expect(back.answers).toMatchObject([
      { standing: 'found', fileChanged: false, current: { fingerprint: now } },
    ]);
    expect(back.answers.map(describeStanding)).toEqual(['Linie still finds it.']);
    engine.keepAnswers('app', back, [old]);
    expect(engine.result('app').answers).toMatchObject([{ standing: 'dismissed' }]);
    expect((await engine.workList('app')).tasks.map(({ path }) => path)).toEqual(['b.js']);
  });

  it('dismisses only what the user agrees to, one finding at a time', async () => {
    const [a, b] = [idOf('a.js'), idOf('b.js')];
    const text = answered(await listAs('md'), a, 'not-a-problem', '`one` is a constant, a.js:1');
    const back = read(answered(text, b, 'fixed', 'Done'));
    expect(() => engine.keepAnswers('app', back, [b])).toThrow('Only a finding');
    expect(() => engine.keepAnswers('app', back, ['nope'])).toThrow('Only a finding');
    expect(engine.result('app').answers).toEqual([]);

    engine.keepAnswers('app', back, [a]);
    const triages = engine.result('app').findings.map(({ path, triage }) => [path, triage?.note]);
    expect(triages).toEqual([
      ['a.js', 'From a work list: `one` is a constant, a.js:1'],
      ['b.js', undefined],
    ]);
    // The next list is about what is left.
    expect((await engine.workList('app')).tasks.map(({ id }) => id)).toEqual([b]);

    engine.forgetAnswer('app', a);
    expect(engine.result('app').answers).toHaveLength(1);
    expect(() => engine.forgetAnswer('app', a)).toThrow('no answer');
  });

  it('can be JSON', async () => {
    const id = idOf('b.js');
    const data = JSON.parse(await listAs('json'));
    data.answeredBy = 'Some Model';
    data.tasks.find((task: { id: string }) => task.id === id).answer = {
      outcome: 'needs-a-person',
      note: 'Who calls it?',
    };
    expect(read(JSON.stringify(data))).toMatchObject({
      open: 1,
      answers: [{ outcome: 'needs-a-person', by: 'Some Model', finding: { path: 'b.js' } }],
    });
    expect(() => read('{"format": ')).toThrow('no longer valid JSON');
    expect(() => read('{"format": "something-else"}')).toThrow('not a work list');
  });

  it('may be written a little differently', async () => {
    const [a, b] = [idOf('a.js'), idOf('b.js')];
    const text = answered(await listAs('md'), a, '**Not a problem**', 'It is: a "test" \\ `x`');
    const back = read(answered(text, b, 'Fixed.', '').replaceAll('\n', '\r\n'));
    expect(back.answers.map(({ outcome, note }) => [outcome, note])).toEqual([
      ['not-a-problem', 'It is: a "test" \\ `x`'],
      ['fixed', ''],
    ]);
  });

  it('says what it could not use', async () => {
    const [a, b] = [idOf('a.js'), idOf('b.js')];
    const text = answered(await listAs('md'), a, 'done', 'x');
    const extra = (id: string, outcome: string) =>
      `\n\`\`\`linie-answer\nfinding: ${id}\noutcome: ${outcome}\nnote: y\n\`\`\`\n`;
    const back = read(text + extra('0123', 'fixed') + extra(b, 'fixed') + extra(b, 'fixed'));
    expect(back.answers.map(({ finding }) => finding.fingerprint)).toEqual([b]);
    expect(back.problems).toEqual([
      `"done", the answer about ${a}, is none that Linie knows.`,
      'The list was not about a finding "0123".',
      `${b} was answered twice. The last answer counts.`,
    ]);
  });

  it('hides secrets and cuts what is too long', async () => {
    const note = `The key ${TOKEN} is old. ${'x'.repeat(5000)}`;
    const [answer] = read(answered(await listAs('md'), idOf('a.js'), 'fixed', note)).answers;
    expect(answer?.note).not.toContain(TOKEN);
    expect(answer?.note).toHaveLength(2000);
  });
});

describe('a work list that Linie refuses', () => {
  it('is about another project, or was never handed out', async () => {
    const text = await listAs('md');
    writeFileSync(file, text);
    await engine.scan('other');
    expect(() => engine.readWorkList('other', file)).toThrow('about "app", not "other"');
    expect(() => read(text.replace(/list: \w+/, 'list: 0123456789abcdef'))).toThrow(
      'did not write this work list',
    );
    expect(() => read('# Some other document')).toThrow('not a work list');
    expect(() => engine.readWorkList('app', join(scratch, 'none.md'))).toThrow('There is no file');
    expect(() => engine.readWorkList('app', scratch)).toThrow('There is no file');
  });

  it('was only looked at', async () => {
    const preview = await writeReport(engine, 'app', {
      ...{ type: 'tasks', format: 'md', linieVersion: '1' },
      isPreview: true,
    });
    expect(() => read(preview as string)).toThrow('did not write this work list');
  });
});

it('hides a secret in the lines around a finding', async () => {
  const body = Array.from({ length: 20 }, () => 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'.repeat(2));
  const key = ['-----BEGIN PRIVATE KEY-----', ...body].join('\n');
  write('c.js', `const key = \`${key}\`;\nconst token = '${TOKEN}';\neval(three);\n`);
  await engine.scan('app');
  const text = await listAs('md');
  expect(text).toContain('eval(three)');
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain('MIIEvQIBADANBgkqhkiG9w0BAQEFAASC');
});
