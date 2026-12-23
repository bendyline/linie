import { expect, it } from 'vitest';
import { label } from '../src/label';

// Order 88213, copied from the live shop.
const order = { name: 'Marit Fossheim', born: '1971-03-08', street: 'Kirkegata 14, 7011 Trondheim' };

it('prints the address on two lines', () => {
  expect(label(order).split('\n')).toHaveLength(2);
});
