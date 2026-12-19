/** A problem the user can act on. Show its message without a stack trace. */
export class LinieError extends Error {
  override name = 'LinieError';
}
