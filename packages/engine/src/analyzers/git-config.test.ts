import { describe, expect, it } from 'vitest';
import { gitSettings, runsProgram } from './git-config.ts';

const read = (text: string) =>
  [...gitSettings(text)].map(({ section, subsection, key, value }) =>
    [section, subsection, key, value].map((part) => part ?? 'null').join('|'),
  );

describe('git settings', () => {
  it.each([
    ['several headers and a setting on one line', '[a] [core] key = x', ['core||key|x']],
    ['a comment that ends in a backslash', '[a]\n# c \\\nkey = x', ['a||key|x']],
    ['a carriage return for a space', '[a]\rkey =\rx\r\n', ['a||key|x']],
    ['a value over several lines', '[a]\nkey = x \\\r\n  y\\\nz ; note\n', ['a||key|x   yz']],
    ['quotes and escapes', '[a]\nkey = " x;" "\\t\\"" # note', ['a||key| x; \t"']],
    ['a value that ends at a zero byte', '[a]\nkey = x\0y\n', ['a||key|x']],
    ['a mark at the start', '\uFEFF[a]\nkey', ['a||key|null']],
    ['that mark read as Latin-1', '\u00EF\u00BB\u00BF[a]\nkey', ['a||key|null']],
    ['both ways to write a part', '[a "B\\"c"]k=1\n[D.E]k=2', ['a|B"c|k|1', 'd|e|k|2']],
    ['the lines after a mistake', '[a]\n? x\nkey y\n[b\nkey = z\n', ['a||key|z']],
    ['nothing before the first header', 'key = x\n[a]\n', []],
  ])('are read as git does: %s', (_, text, expected) => {
    expect(read(text)).toEqual(expected);
  });

  it('are read to the end, and quickly', () => {
    const settings = [...gitSettings(`[a]\n${'b=1\n'.repeat(200_000)}[core]\n\tpager = x\n`)];
    expect(settings.at(-1)).toMatchObject({ section: 'core', key: 'pager', line: 'pager = x' });
    expect([...gitSettings(`[a]\nk = "${'\\"[a] '.repeat(200_000)}`)]).toHaveLength(1);
  });

  it('show the part of a long line that has the key', () => {
    const [setting] = gitSettings(`[core]${' '.repeat(500)}fsmonitor = ./run.sh`);
    expect(setting?.line).toBe('fsmonitor = ./run.sh');
  });
});

describe('settings that run a program', () => {
  const runs = (text: string) => [...gitSettings(text)].map(runsProgram);

  it.each([
    '[core]\nfsmonitor = false || ./run.sh',
    '[core]\nfsmonitor = .husky/run.sh',
    '[core]\nhooksPath = true',
    '[core]\nhooksPath = .husky/../hooks',
    '[core]\npager = less --lesskey-src=keys',
    '[core]\npager = "less; ./run.sh"',
    '[pager]\nlog = ./run.sh',
    '[interactive]\ndiffFilter = ./run.sh',
    '[merge "x"]\ndriver = ./run.sh %A',
    '[hook "x"]\ncommand = ./run.sh',
    '[mergetool "x"]\npath = ./run.sh',
    '[filter "x"]\nclean = git-lfs clean && ./run.sh',
    '[credential]\nhelper = !./run.sh',
    '[credential]\nhelper = "!/usr/bin/gh auth git-credential; ./run.sh"',
    '[submodule "x"]\nupdate = !./run.sh',
    '[remote "x"]\nurl = ext::sh -c ./run.sh',
    '[url "ext::sh -c ./run.sh"]\ninsteadOf = https://example.com/',
  ])('are found in %j', (text) => {
    expect(runs(text)).toEqual([true]);
  });

  it.each([
    '[core]\nfsmonitor = true',
    '[core]\nfsmonitor',
    '[core]\npager = less -FRX',
    '[core]\nhooksPath = .husky/_',
    '[pager]\nlog = false',
    '[merge "ours"]\ndriver = true',
    '[filter "lfs"]\nsmudge = git-lfs smudge -- %f',
    '[credential]\nhelper = store --file ~/.git-credentials',
    '[credential]\nhelper = !/usr/bin/gh auth git-credential',
    '[credential]\nhelper =',
    '[include]\npath = ../git.inc',
    '[submodule "x"]\nupdate = rebase',
    '[remote "x"]\nurl = https://example.com/x.git',
  ])('are not seen in %j', (text) => {
    expect(runs(text)).toEqual([false]);
  });
});
