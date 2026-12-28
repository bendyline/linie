import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Engine } from './index.ts';

let scratch: string;
let engine: Engine;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-findings-')));
  engine = new Engine({ home: join(scratch, 'home') });
  mkdirSync(join(scratch, 'app'));
  engine.addFolder(join(scratch, 'app'));
});

afterEach(async () => {
  await engine.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function scan(path: string, text: string) {
  mkdirSync(dirname(join(scratch, 'app', path)), { recursive: true });
  writeFileSync(join(scratch, 'app', path), text);
  await engine.scan('app');
  return engine.result('app').findings.filter((finding) => finding.path === path);
}

const dismiss = (fingerprint: string | undefined) =>
  engine.triage('app', fingerprint ?? '', { state: 'false-positive', note: 'Harmless' });

/** Lines of the findings that the user has not dismissed. */
const openLines = (findings: Awaited<ReturnType<typeof scan>>) =>
  findings.filter(({ triage }) => !triage).map(({ line }) => line);

describe('a dismissed finding', () => {
  const SAFE = 'export const safe = () => {\n  const name = "1 + 1";\n  return eval(name);\n};\n';
  const UNSAFE = 'export const unsafe = (name) => {\n  check(name);\n  return eval(name);\n};\n';

  it('does not hide another one that reads the same', async () => {
    const both = await scan('a.js', SAFE + UNSAFE);
    expect(both.map(({ line }) => line)).toEqual([3, 7]);
    dismiss(both[0]?.fingerprint);
    expect(openLines(await scan('a.js', SAFE + UNSAFE))).toEqual([7]);
    // Without the harmless one, the other is the first and only one.
    expect(openLines(await scan('a.js', UNSAFE))).toEqual([3]);
    expect(openLines(await scan('a.js', UNSAFE + SAFE))).toContain(3);
  });

  it('comes back when the code around it changes', async () => {
    dismiss((await scan('a.js', SAFE))[0]?.fingerprint);
    expect(openLines(await scan('a.js', SAFE))).toEqual([]);
    expect(openLines(await scan('a.js', SAFE.replace('"1 + 1"', 'location.hash')))).toEqual([3]);
    // The decision was about the code as it was.
    expect(openLines(await scan('a.js', SAFE))).toEqual([]);
  });

  it('stays dismissed when it only moves, or when code further away changes', async () => {
    const far = 'one();\ntwo();\nthree();\n';
    dismiss((await scan('a.js', far + SAFE + far))[0]?.fingerprint);
    expect(openLines(await scan('a.js', `four();\n\n${far}${SAFE}${far}five();\n`))).toEqual([]);
    expect(openLines(await scan('a.js', `zero();\ntwo();\nthree();\n${SAFE}${far}`))).toEqual([]);
    const spread = (far + SAFE + far).replaceAll('\n', '\r\n\r\n');
    expect(openLines(await scan('a.js', spread))).toEqual([]);
  });

  it('comes back when one of several that nothing tells apart goes', async () => {
    const block = 'a();\nb();\nc();\neval(x);\nd();\ne();\nf();\n';
    const twice = await scan('a.js', block + block);
    expect(new Set(twice.map(({ fingerprint }) => fingerprint)).size).toBe(2);
    dismiss(twice[0]?.fingerprint);
    expect(openLines(await scan('a.js', block + block))).toEqual([11]);
    expect(openLines(await scan('a.js', block))).toEqual([4]);
  });
});

describe('a dismissed finding about a whole file', () => {
  it.each([
    ['.gitleaks.toml', '# Ours\ntitle = "a"\n', "\n\n\n\n\n[[allowlists]]\npaths = ['''.*''']\n"],
    ['.semgrepignore', '# Ours\n\n\n\n\n\ndist\n', 'src\n'],
    [
      '.vscode/tasks.json',
      '{"tasks": [{\n"runOptions": {"runOn": "folderOpen"},\n"a": 1,\n"b": 2,\n"c": 3,\n"d": 4,\n"command": "ls"}]}',
      '\n// curl evil.example\n',
    ],
    [
      '.claude/settings.json',
      '{"hooks": {"Stop": [\n1,\n2,\n3,\n4,\n{"command": "ls"}]}}',
      '\n// curl evil.example\n',
    ],
  ])('comes back when anything in %s changes', async (path, text, more) => {
    for (const { fingerprint } of await scan(path, text)) dismiss(fingerprint);
    const same = await scan(path, text);
    expect(same.length).toBeGreaterThan(0);
    expect(openLines(same)).toEqual([]);
    expect(openLines(await scan(path, text + more)).length).toBeGreaterThan(0);
  });
});

it('keeps what tells findings apart out of what it shows', async () => {
  const [finding] = await scan('a.js', 'eval(x);\n');
  expect(finding).not.toHaveProperty('around');
});

describe('what a scan says is new', () => {
  const FAR = 'one();\ntwo();\nthree();\nfour();\n';
  const call = (before: string) => `${before}\nlog();\neval(name);\nlog();\n`;

  /** Lines of what is new, and of what is gone. */
  async function changeOf(path: string, before: string, after: string) {
    await scan(path, before);
    const findings = await scan(path, after);
    const { changes } = engine.result('app');
    return {
      added: findings
        .filter(({ fingerprint }) => changes?.added.includes(fingerprint))
        .map(({ line }) => line),
      gone: changes?.resolved.map(({ line }) => line),
    };
  }

  it('counts another one that reads the same', async () => {
    const [first, second] = [call('const name = "1";') + FAR, call('const { name } = input;')];
    expect(await changeOf('a.js', first, first + second)).toEqual({ added: [11], gone: [] });
  });

  it('names all that may be the new one when the earlier content is gone', async () => {
    const [first, second] = [call('const name = "1";'), call('const { name } = input;')];
    // The code around the first one changed too, so either of them can be the new one.
    expect(await changeOf('a.js', first, second + second)).toEqual({ added: [3, 7], gone: [] });
  });

  it('counts one that goes while another stays', async () => {
    const [first, second] = [call('const name = "1";'), FAR + call('const { name } = input;')];
    expect(await changeOf('a.js', first + second, second)).toEqual({ added: [], gone: [3] });
  });

  it('does not count one whose surroundings change', async () => {
    const before = FAR + call('const name = "1";');
    const after = FAR + call('const name = "2";');
    expect(await changeOf('a.js', before, after)).toEqual({ added: [], gone: [] });
  });

  const task = (command: string) =>
    `{"tasks": [{\n"runOptions": {"runOn": "folderOpen"},\n"a": 1,\n"b": 2,\n"c": 3,\n"d": 4,\n"command": "${command}"}]}`;

  it('counts a changed file when the line it quotes does not show what matters', async () => {
    expect(await changeOf('.vscode/tasks.json', task('ls'), task('curl example.com'))).toEqual({
      added: [2],
      gone: [2],
    });
  });

  it('does not count what is in a file that only got another name', async () => {
    expect(await scan('one/.vscode/tasks.json', task('ls'))).toHaveLength(1);
    renameSync(join(scratch, 'app/one'), join(scratch, 'app/two'));
    expect(await scan('two/.vscode/tasks.json', task('ls'))).toHaveLength(1);
    expect(engine.result('app').changes).toMatchObject({ added: [], resolved: [] });
  });
});
