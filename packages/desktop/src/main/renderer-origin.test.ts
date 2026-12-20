import { describe, expect, it } from 'vitest';
import {
  RENDERER_URL,
  isBrowserLink,
  isLocalUrl,
  isTrustedRendererUrl,
} from './renderer-origin.ts';

describe('isTrustedRendererUrl', () => {
  it('accepts the page Linie loads', () => {
    expect(isTrustedRendererUrl(RENDERER_URL)).toBe(true);
  });

  it.each([
    'app://other/index.html',
    'app://linie:8080/index.html',
    'app://user@linie/index.html',
    'https://linie/index.html',
    'file:///index.html',
    'about:blank',
    'not a url',
  ])('rejects %s', (url) => {
    expect(isTrustedRendererUrl(url)).toBe(false);
  });
});

describe('isLocalUrl', () => {
  it.each(['app://linie/a.js', 'data:text/plain,x', 'devtools://devtools/x'])(
    'allows %s',
    (url) => {
      expect(isLocalUrl(url)).toBe(true);
    },
  );

  it.each(['http://127.0.0.1/', 'https://example.com/', 'ws://example.com/', 'file:///etc/passwd'])(
    'blocks %s',
    (url) => {
      expect(isLocalUrl(url)).toBe(false);
    },
  );
});

describe('isBrowserLink', () => {
  it('opens a page on Hugging Face', () => {
    expect(isBrowserLink('https://huggingface.co/Qwen/Qwen3.8-27B')).toBe(true);
  });

  it.each([
    'http://huggingface.co/Qwen/Qwen3.8-27B',
    'https://huggingface.co.example.com/',
    'https://evil.example/huggingface.co/',
    'https://user@huggingface.co/',
    'https://huggingface.co:8443/',
    'javascript:alert(1)',
    'file:///etc/passwd',
    `https://huggingface.co/${'a'.repeat(2048)}`,
    'not a url',
  ])('refuses %s', (url) => {
    expect(isBrowserLink(url)).toBe(false);
  });
});
