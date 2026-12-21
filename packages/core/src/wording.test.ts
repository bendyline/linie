import { expect, it } from 'vitest';
import {
  type Allowance,
  type Remark,
  compareRemarks,
  openRemarks,
  remarkGroup,
  remarkTopics,
} from './wording.ts';

const remark = (changes: Partial<Remark>): Remark => ({
  id: 'r',
  kind: 'mild',
  by: 'check',
  term: 'dumb',
  quote: '// dumb',
  why: null,
  line: 1,
  audience: 'developers',
  where: { path: 'a.ts', file: 'f' },
  allowed: null,
  ...changes,
});

it('puts data about people first, wherever it is, and then what most people see', () => {
  const sorted = [
    remark({ id: 'comment' }),
    remark({ id: 'page', audience: 'users' }),
    remark({ id: 'strong', kind: 'strong' }),
    remark({ id: 'number in a test', kind: 'number', audience: 'tests' }),
    remark({ id: 'later line', line: 2 }),
    remark({ id: 'commit', where: { commit: 'z', subject: 's' } }),
  ].sort(compareRemarks);
  expect(sorted.map(({ id }) => id)).toEqual([
    'number in a test',
    'page',
    'strong',
    'comment',
    'later line',
    'commit',
  ]);
});

it('groups remarks about the same word, or for the same reason', () => {
  const admission = { kind: 'admission', term: null, why: 'Says so' } as const;
  const topics = remarkTopics([
    remark({ id: '1' }),
    remark({ id: '2', ...admission, quote: 'a' }),
    remark({ id: '3', quote: 'so dumb' }),
    remark({ id: '4', ...admission, quote: 'b' }),
    remark({ id: '5', ...admission, by: 'model', quote: 'c' }),
  ]);
  expect(topics.map(({ about, remarks }) => [about, remarks.map(({ id }) => id)])).toEqual([
    ['dumb', ['1', '3']],
    ['Says so', ['2', '4']],
    ['c', ['5']],
  ]);
  expect(topics.map(({ kind }) => remarkGroup(kind))).toEqual(['language', 'security', 'security']);
});

it('tells what still needs a decision', () => {
  const remarks = [remark({ id: '1' }), remark({ id: '2', allowed: {} as Allowance })];
  expect(openRemarks({ remarks }).map(({ id }) => id)).toEqual(['1']);
});
