import { expect, it } from 'vitest';
import { z } from 'zod';
import { explainFields } from './explain.ts';

it('says what each field of an answer is for, in the order they are written', () => {
  const schema = z.object({
    purpose: z.string().describe('What it does.'),
    concerns: z
      .array(z.object({ line: z.int().describe('Where.'), kind: z.enum(['a', 'b']) }))
      .max(3)
      .describe('Empty when there are none.'),
    isSafe: z.boolean(),
    title: z.string(),
  });
  expect(explainFields(z.toJSONSchema(schema)).split('\n').slice(1)).toEqual([
    '- purpose: What it does.',
    '- concerns: A list of at most 3. Empty when there are none.',
    '  - line: Where.',
    '  - kind: One of "a", "b"',
    '- isSafe: true or false',
    '- title',
  ]);
});
