import { expect, it } from 'vitest';
import { secbench } from './index.js';

it('has unique task ids', () => {
  const ids = secbench.tasks.map((task) => task.id);
  expect(new Set(ids).size).toBe(ids.length);
});
