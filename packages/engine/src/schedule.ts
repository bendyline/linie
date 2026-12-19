import type { CorpusSummary, Settings } from '@bendyline/linie';

const NIGHT_STARTS = 22;
const NIGHT_ENDS = 6;

/** Whether a model may read files now without being asked. Never on battery. */
export function mayReviewUnattended(settings: Settings, now: Date, onBattery: boolean): boolean {
  if (!settings.model || onBattery) return false;
  if (settings.reviewWhen === 'always') return true;
  const hour = now.getHours();
  return settings.reviewWhen === 'overnight' && (hour >= NIGHT_STARTS || hour < NIGHT_ENDS);
}

/** These change without a sign: packages get new advisories, and websites new content. */
const CHECKED_DAILY = new Set<CorpusSummary['corpus']['source']['kind']>([
  'npm-project',
  'npm-package',
  'dependencies',
  'website',
]);
const DAY_MS = 86_400_000;

/** Whether it is time to check a corpus again without being asked. */
export function isDueForRecheck(
  settings: Settings,
  { corpus, checkedAt, scan }: CorpusSummary,
  now: Date,
): boolean {
  if (!settings.recheckDaily || !CHECKED_DAILY.has(corpus.source.kind)) return false;
  // A check that failed counts too. Otherwise it would be tried every minute.
  return now.getTime() - Math.max(checkedAt ?? 0, scan?.updatedAt ?? 0) > DAY_MS;
}

/**
 * The corpus to review next: the one whose last scan is longest ago, among those with work left.
 * What projects depend on is far more code than the projects, so it has to wait for them.
 */
export function nextToReview(
  candidates: readonly { summary: CorpusSummary; remaining: number }[],
): CorpusSummary | null {
  const waiting = candidates
    .filter(({ remaining }) => remaining > 0)
    .map(({ summary }) => summary)
    .sort(
      (a, b) =>
        Number(a.corpus.source.kind === 'dependencies') -
          Number(b.corpus.source.kind === 'dependencies') ||
        (a.scan?.updatedAt ?? 0) - (b.scan?.updatedAt ?? 0),
    );
  return waiting[0] ?? null;
}
