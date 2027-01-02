import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../test-cpu.ts';
import { importsOf, packagesOf, usesOf } from './imports.ts';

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

  it('follows an import by the name of a package in the same project', () => {
    const manifests: Record<string, string> = {
      'package.json': '{"name": "shop", "workspaces": ["packages/*"]}',
      'packages/core/package.json': '{"name": "@shop/core"}',
      'packages/web/package.json': '{"name": "web"}',
      'packages/copy/package.json': '{"name": "web"}',
      'packages/broken/package.json': '{"name": ',
      'packages/odd/package.json': '{"name": ["web"]}',
      'node_modules/express/package.json': '{"name": "express"}',
    };
    const packages = packagesOf(Object.keys(manifests), (path) => manifests[path] ?? null);
    expect([...packages]).toEqual([
      ['shop', '.'],
      ['web', 'packages/copy'],
      ['@shop/core', 'packages/core'],
    ]);

    const source = new Set([
      'packages/core/src/index.ts',
      'packages/core/src/money/index.ts',
      'packages/core/src/tax.ts',
      'packages/core/tools.js',
      'packages/copy/index.js',
      'node_modules/express/index.js',
    ]);
    const from = (name: string) =>
      importsOf('packages/web/src/app.ts', `import { x } from '${name}';`, source, packages);
    expect(from('@shop/core')).toEqual(['packages/core/src/index.ts']);
    expect(from('@shop/core/money')).toEqual(['packages/core/src/money/index.ts']);
    expect(from('@shop/core/tax.js')).toEqual(['packages/core/src/tax.ts']);
    expect(from('@shop/core/tools')).toEqual(['packages/core/tools.js']);
    expect(from('web')).toEqual(['packages/copy/index.js']);
    for (const name of ['express', '@shop/core/missing', '@shop/other', '__proto__', '@shop']) {
      expect(from(name), name).toEqual([]);
    }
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

describe('where a file is used', () => {
  const declaring = [
    'const LIMIT = 10;',
    'export function first(text) {',
    '  const line = text.trim();',
    '  return line;',
    '}',
    'export function second(text) {',
    '  return first(text).slice(0, LIMIT);',
    '}',
  ];
  const using = [
    "import { first, second } from './text.js';",
    'const line = read();',
    'show(first(line));',
    'show(second(line));',
  ];

  it('puts the function around the line first, and leaves out imports and local names', () => {
    expect(usesOf(declaring, 7, using)).toEqual([4, 3]);
    expect(usesOf(declaring, 3, using)).toEqual([3, 4]);
  });

  it('takes neither a list of names over several lines nor a comment for a use', () => {
    const lists = [
      'import {',
      '  first,',
      '  type Rest,',
      "} from './text.js';",
      'export {',
      '  first,',
      '};',
      ' * Shows what first() returns.',
      '// first(line) is slow',
      'export default {',
      '  show: () => first(line),',
      '};',
    ];
    expect(usesOf(declaring, 3, lists)).toEqual([11]);
    const python = ['from text import (', '    first,', ')', 'show(first(line))'];
    expect(usesOf(declaring, 3, python)).toEqual([4]);
  });

  it('puts a call before a line that only names the type', () => {
    const index = ['export class Index {', '  constructor(boxes) {}', '}'];
    const lines = ['let index: Index;', 'index = new Index(read());'];
    expect(usesOf(index, 2, lines)).toEqual([2, 1]);
    expect(usesOf(['export function Card() {'], 1, ['typeof Card;', '<Card />'])).toEqual([2, 1]);
  });

  it('knows other languages, and finds nothing where nothing is used', () => {
    const python = ['class Store:', '    def save(self, name):', '        write(name)'];
    expect(
      usesOf(python, 3, ['from store import Store', 'store = Store()', 'store.save(n)']),
    ).toEqual([3, 2]);
    expect(usesOf(declaring, 3, ['nothing();'])).toEqual([]);
  });

  it('is quick with a line made to be slow', () => {
    const started = performance.now();
    usesOf([`function${' '.repeat(100_000)}`, 'const '.repeat(80)], 1, ['a'.repeat(499)]);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
