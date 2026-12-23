import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../test-cpu.ts';
import { importsOf } from './imports.ts';

const files = new Set([
  'src/app.ts',
  'src/db.ts',
  'src/routes/index.ts',
  'src/routes/users.js',
  'shop/__init__.py',
  'shop/web.py',
  'shop/orders.py',
  'shop/money/rates.py',
]);

describe('importsOf', () => {
  it.each([
    ['import { db } from "./db.js";', ['src/db.ts']],
    ["import './routes/users.js';", ['src/routes/users.js']],
    ["export * from './routes';", ['src/routes/index.ts']],
    ["const { db } = require('./db');", ['src/db.ts']],
    ["await import('./db.ts')", ['src/db.ts']],
    ["} from './db.js'; import x from './app.js';", ['src/db.ts']],
    ["import express from 'express';", []],
    ["import x from './missing.js';", []],
    ["import x from '../../../etc/passwd';", []],
  ])('reads %s', (line, expected) => {
    expect(importsOf('src/app.ts', line, files)).toEqual(expected);
  });

  it.each([
    ['from shop.orders import mark_paid', ['shop/orders.py']],
    ['from shop import orders, web', ['shop/orders.py']],
    ['from shop import VERSION', ['shop/__init__.py']],
    ['from .orders import mark_paid  # a comment', ['shop/orders.py']],
    ['from . import orders', ['shop/orders.py']],
    ['from .money import rates', ['shop/money/rates.py']],
    ['from shop import (orders, web as page)', ['shop/orders.py']],
    ['from . import (\n    orders,  # what people buy\n    missing,\n)', ['shop/orders.py']],
    ['from .orders import (\n    mark_paid,\n)', ['shop/orders.py']],
    ['import os, shop.orders', ['shop/orders.py']],
    ['import requests', []],
  ])('reads %s', (line, expected) => {
    expect(importsOf('shop/web.py', line, files)).toEqual(expected);
  });

  it('gives up quickly on a line made to slow it down', () => {
    const spent = cpuMsOf(() => {
      importsOf('shop/web.py', `import ${'a,'.repeat(200_000)}`, files);
      importsOf('shop/web.py', `${`from ${'.'.repeat(400)}\n`.repeat(20_000)}`, files);
      importsOf('shop/web.py', 'from a import ('.repeat(60_000), files);
      importsOf('shop/web.py', `from a import (${'\n'.repeat(400_000)}`, files);
      importsOf('shop/web.py', 'from a import (\n'.repeat(60_000), files);
      importsOf('src/app.ts', `${`import${' '.repeat(450)}\n`.repeat(20_000)}`, files);
    });
    expect(spent).toBeLessThan(2_000);
  });
});
