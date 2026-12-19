import { readFile } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { isTrustedRendererUrl } from './renderer-origin.ts';

/**
 * The UI talks to the app over IPC only, so the page may not open connections,
 * frame anything, or run inline or evaluated code. Inline styles are allowed
 * because Monaco, which shows files, is built on them. They cannot load
 * anything either. See docs/decisions/0007-one-editor-through-squisq.md.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};

/** Map a request to a file inside the renderer folder, or null to refuse it. */
export function resolveRendererFile(
  root: string,
  requestUrl: string,
): { path: string; contentType: string } | null {
  if (!isTrustedRendererUrl(requestUrl)) return null;

  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(requestUrl).pathname);
  } catch {
    return null;
  }
  const path = resolve(root, pathname.replace(/^\/+/, ''));
  const fromRoot = relative(root, path);
  if (pathname.includes('\0') || fromRoot.startsWith('..') || isAbsolute(fromRoot)) return null;

  const contentType = CONTENT_TYPES[extname(path)];
  return contentType ? { path, contentType } : null;
}

/** Serve `app://linie/...` from the built renderer folder. */
export async function serveRenderer(root: string, requestUrl: string): Promise<Response> {
  const file = resolveRendererFile(root, requestUrl);
  if (!file) return new Response('Not found', { status: 404 });
  try {
    return new Response(await readFile(file.path), {
      headers: {
        'Content-Security-Policy': CONTENT_SECURITY_POLICY,
        'Content-Type': file.contentType,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
