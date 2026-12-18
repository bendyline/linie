import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONTENT_SECURITY_POLICY, serveRenderer } from './renderer-protocol.js';

let folder: string;
let root: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'linie-renderer-'));
  root = join(folder, 'renderer');
  await mkdir(root);
  await writeFile(join(root, 'index.html'), '<!doctype html>');
  await writeFile(join(root, 'main.js.map'), '{}');
  await writeFile(join(folder, 'secret.html'), 'secret');
});

afterAll(() => rm(folder, { recursive: true, force: true }));

describe('serveRenderer', () => {
  it('serves a file with the content policy', async () => {
    const response = await serveRenderer(root, 'app://linie/index.html');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('Content-Security-Policy')).toBe(CONTENT_SECURITY_POLICY);
    expect(await response.text()).toBe('<!doctype html>');
  });

  it.each([
    ['a path above the folder', 'app://linie/..%2Fsecret.html'],
    ['a path above the folder with backslashes', 'app://linie/..%5Csecret.html'],
    ['another host', 'app://other/index.html'],
    ['a missing file', 'app://linie/missing.html'],
    ['a file type the UI does not use', 'app://linie/main.js.map'],
    ['a null byte', 'app://linie/index.html%00.html'],
    ['a malformed escape', 'app://linie/%E0%A4%A'],
  ])('refuses %s', async (_name, url) => {
    expect((await serveRenderer(root, url)).status).toBe(404);
  });
});
