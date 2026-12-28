import { expect, test } from 'vitest';
import { packageFolder } from './licenses.mjs';

test('finds the package that a bundled file belongs to', () => {
  const pnpm = '../../node_modules/.pnpm/react@18.3.1/node_modules/react';
  expect(packageFolder(`${pnpm}/cjs/react.production.min.js`)).toBe(pnpm);
  expect(packageFolder(`\0${pnpm}/index.js?commonjs-module`)).toBe(pnpm);
  expect(packageFolder('C:\\linie\\node_modules\\@tiptap\\core\\dist\\index.js')).toBe(
    'C:/linie/node_modules/@tiptap/core',
  );
  expect(packageFolder('../engine/src/engine.ts')).toBeNull();
});
