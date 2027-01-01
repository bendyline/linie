import { describe, expect, it } from 'vitest';
import { parseCommit } from './source.ts';

const ID = 'c'.repeat(40);
const TREE = `tree ${'a'.repeat(40)}`;
const ADA = 'Ada <ada@example.com> 1700000000 +0100';
const BEN = 'Ben <ben@example.com> 1700000060 -0800';

const read = (...header: string[]) =>
  parseCommit(
    ID,
    Buffer.from(`${[TREE, ...header].join('\n')}\n\nSubject\n\nauthor Eve <e@x> 1 +0000\n`),
  );

describe('reading a commit', () => {
  it('tells who wrote it and when, and when it was committed', () => {
    const parent = 'b'.repeat(40);
    expect(read(`parent ${parent}`, `author ${ADA}`, `committer ${BEN}`)).toMatchObject({
      id: ID,
      tree: 'a'.repeat(40),
      parents: [parent],
      author: 'Ada',
      authored: 1700000000,
      time: 1700000060,
      subject: 'Subject',
    });
  });

  it.each([
    ['a name with brackets', 'author Ada <ada> <ada@example.com> 5 +0000', 'Ada <ada>'],
    ['no name', 'author  <ada@example.com> 5 +0000', ''],
    ['no address', 'author Ada <> 5 +0000', 'Ada'],
    ['a line separator in a name', 'author A\u2028da <ada@example.com> 5 +0000', 'A\u2028da'],
  ])('reads %s', (_what, line, author) => {
    expect(read(line, `committer ${BEN}`)).toMatchObject({ author, authored: 5, time: 1700000060 });
  });

  it.each([
    ['is missing', []],
    ['has no time', ['author Ada <ada@example.com>']],
    ['has no address', ['author Ada 5 +0000']],
    // What follows belongs to somebody else.
    ['has an address that does not end', ['author Ada <ada@example.com 5 +0000']],
  ])('goes by the committer when the author %s', (_what, lines) => {
    expect(read(...lines, `committer ${BEN}`)).toMatchObject({
      author: '',
      authored: 1700000060,
      time: 1700000060,
    });
  });

  it('goes by the author when the committer is damaged, and by nothing when both are', () => {
    expect(read(`author ${ADA}`, 'committer Ben')).toMatchObject({ time: 1700000000 });
    expect(read('author Ada', 'committer Ben')).toMatchObject({ author: '', time: 0, authored: 0 });
  });

  // Somebody else makes the commits that Linie reads. Going over such a line again for each of its
  // parts takes more than ten seconds here, and going over it once takes a few milliseconds.
  const many = (text: string) => text.repeat(300_000 / text.length);
  it.each([
    ['an author', [`author ${many(' <')}`, 'committer Ben']],
    ['a committer', [`author ${ADA}`, `committer ${many(' <')}`]],
    ['addresses that end', [`author ${many(' <>')}`, `committer ${many(' <> 1')}`]],
    ['a time', [`author Ada <a> ${many('1')}`, `committer Ben <b> ${many('1')}`]],
    ['many lines', [many('author Ada <\n'), many('committer Ben <\n')]],
  ])('reads %s of great length at once', (_what, lines) => {
    const started = performance.now();
    read(...lines);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
