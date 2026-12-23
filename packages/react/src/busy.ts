import type { CorpusSummary, ScanProgress } from '@bendyline/linie';

/**
 * What Linie is busy with, once the host has answered a question asked at tick `asked`. The host
 * knows, so its answer counts, except for a corpus whose events the window heard after it asked:
 * those are newer than the answer.
 */
export function busyAfter(
  current: ReadonlyMap<string, ScanProgress>,
  summaries: readonly CorpusSummary[],
  asked: number,
  heard: ReadonlyMap<string, number>,
): ReadonlyMap<string, ScanProgress> {
  const answer = new Map(summaries.map(({ corpus, progress }) => [corpus.id, progress]));
  const next = new Map(current);
  for (const id of new Set([...current.keys(), ...answer.keys()])) {
    if ((heard.get(id) ?? 0) > asked) continue;
    const progress = answer.get(id);
    if (progress) next.set(id, progress);
    else next.delete(id);
  }
  return next;
}
