/** The only page Linie windows load, in development and in release builds. */
export const RENDERER_URL = 'app://linie/index.html';

export function isTrustedRendererUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === 'app:' &&
    url.hostname === 'linie' &&
    url.port === '' &&
    url.username === '' &&
    url.password === ''
  );
}

const LOCAL_PROTOCOLS = new Set(['app:', 'blob:', 'data:', 'devtools:']);

/** True when loading this URL cannot reach the network. */
export function isLocalUrl(value: string): boolean {
  return URL.canParse(value) && LOCAL_PROTOCOLS.has(new URL(value).protocol);
}

/**
 * The only pages a click may open, in the browser and never in a window of Linie: those on
 * Hugging Face, where a model's license is.
 */
export function isBrowserLink(value: string): boolean {
  if (value.length > 2048 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === 'https:' &&
    url.hostname === 'huggingface.co' &&
    url.port === '' &&
    url.username === '' &&
    url.password === ''
  );
}
