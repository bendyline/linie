/**
 * What Gezel says when its engine is gone, for example because memory ran out. It starts the
 * engine again for the next question, also when it only tells of a lost connection.
 */
const COMES_BACK = /restart on the next request|\bunreachable at\b|\bfetch failed\b|^terminated$/i;

/**
 * Asks once more when the engine crashed. A crash ends every question that was open, so without
 * this a single one would look like a host that no longer works, and stop a whole scan.
 */
export async function againAfterCrash<Reply>(
  ask: () => Promise<Reply>,
  signal?: AbortSignal,
): Promise<Reply> {
  try {
    return await ask();
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof Error && COMES_BACK.test(error.message))) throw error;
    return ask();
  }
}
