const LIMIT = 2000;

/** Git repeats the remote's address in its errors, and the address can hold a password. */
export function readableError(stderr: string): string {
  const text = stderr
    .slice(0, LIMIT)
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[redacted]');
  const line = text.split('\n').find((part) => part.startsWith('fatal:'));
  return (line ?? text).trim() || 'Git failed without saying why';
}
