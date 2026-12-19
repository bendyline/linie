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

/** The corpus to review next: the one whose last scan is longest ago, among those with work left. */
export function nextToReview(
  candidates: readonly { summary: CorpusSummary; remaining: number }[],
): CorpusSummary | null {
  const waiting = candidates
    .filter(({ remaining }) => remaining > 0)
    .map(({ summary }) => summary)
    .sort((a, b) => (a.scan?.updatedAt ?? 0) - (b.scan?.updatedAt ?? 0));
  return waiting[0] ?? null;
}
