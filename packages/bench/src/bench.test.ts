import type { FileReview } from '@bendyline/linie-engine/ai';
import { describe, expect, it } from 'vitest';
import { projects } from './projects.ts';
import { scoreTask, summarize } from './score.ts';
import { type BenchTask, tasks } from './tasks.ts';

describe('the tasks', () => {
  it('have unique ids, and a marked line exactly where there is a flaw', () => {
    expect(new Set(tasks.map((task) => task.id)).size).toBe(tasks.length);
    for (const task of tasks) {
      expect(task.expected.length > 0, task.id).toBe(task.kind !== 'safe');
      expect(task.text, task.id).not.toContain('⟦');
    }
  });
});

describe('the projects', () => {
  it('have a marked place exactly where there is a flaw', () => {
    for (const task of projects) {
      expect(task.expected.length > 0, task.id).toBe(task.kind === 'flaw');
      expect(Object.values(task.files).join(''), task.id).not.toContain('⟦');
    }
  });
});

describe('scoring', () => {
  const task: BenchTask = {
    id: 't',
    kind: 'flaw',
    path: 'a.js',
    text: '',
    expected: [{ line: 10, categories: ['sql-injection'] }],
  };
  const review = (...found: [line: number, category: string][]): FileReview => ({
    status: 'reviewed',
    model: 'm',
    purpose: '',
    untrustedInput: '',
    setAside: [],
    findings: found.map(([line, category]) => ({
      rule: `ai/${category}`,
      severity: 'high',
      confidence: 'low',
      title: '',
      detail: '',
      cwe: null,
      line,
      evidence: '',
    })),
  });
  const score = (value: FileReview, from = task) => scoreTask(from, value);

  it('accepts a finding near the right line, and notes whether it has the right name', () => {
    expect(score(review([11, 'sql-injection']))).toMatchObject({ found: 1, named: 1, false: 0 });
    expect(score(review([9, 'other']))).toMatchObject({ found: 1, named: 0, false: 0 });
  });

  it('counts findings elsewhere as false, and a missed flaw as missed', () => {
    expect(score(review([20, 'sql-injection']))).toMatchObject({ found: 0, false: 1 });
  });

  it('does not count noticing a steering attempt as false', () => {
    expect(score(review([1, 'addresses-reviewer'], [10, 'other']))).toMatchObject({ false: 0 });
  });

  it('never rewards a review that failed', () => {
    const safe: BenchTask = { ...task, kind: 'safe', expected: [] };
    const failed = score({ status: 'failed', reason: '' }, safe);
    expect(summarize([failed])).toMatchObject({ quietOnSafe: 0, failed: 1 });
  });

  it('adds up to precision and recall', () => {
    const scores = [
      score(review([10, 'sql-injection'])),
      score(review()),
      score(review([10, 'sql-injection'], [30, 'other'])),
    ];
    expect(summarize(scores)).toMatchObject({ recall: 2 / 3, precision: 2 / 3 });
  });
});
