import { expect, it } from 'vitest';
import { label } from '../src/label';

// Made up.
const order = { name: 'Jane Doe', born: '2000-01-01', street: '1 Example Street, Exampletown' };

it('prints the address on two lines', () => {
  expect(label(order).split('\n')).toHaveLength(2);
});
