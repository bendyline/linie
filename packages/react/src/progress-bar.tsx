import type { AiModelTransfer } from '@bendyline/gezel-app-kit';
import { type ModelProgress, bytes, printable } from '@bendyline/linie';

/** How far a download is, such as `8.4 GB of 16.5 GB`, or what else is going on. */
export function progressLabel({ bytes: size, message, percent }: ModelProgress): string {
  if (size) return `${bytes(size.done)} of ${bytes(size.total)}`;
  return percent === null ? printable(message) : `${printable(message)}: ${Math.round(percent)}%`;
}

/** The same for a model, whose engine may come first. */
export function transferLabel({ bytesDone, bytesTotal, percent }: AiModelTransfer): string {
  const size = bytesDone !== null && bytesTotal ? { done: bytesDone, total: bytesTotal } : null;
  return progressLabel({ message: 'Getting ready', percent, bytes: size });
}

/** A bar with its amount in the middle. Without a known amount, it only shows that work goes on. */
export function ProgressBar({ progress, label }: { progress: ModelProgress; label: string }) {
  const { percent } = progress;
  const text = progressLabel(progress);
  return (
    <div
      className="linie-progress"
      role="progressbar"
      tabIndex={-1}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent === null ? undefined : Math.round(percent)}
      aria-valuetext={text}
    >
      <div
        className={percent === null ? 'linie-unknown' : undefined}
        style={{ width: `${percent ?? 100}%` }}
      />
      <span>{text}</span>
    </div>
  );
}
