import { EnginePill } from '@bendyline/gezel-app-kit/react';
import type { LinieHost } from '@bendyline/linie';
import { useCallback } from 'react';
import { Search, type Target } from './search.tsx';
import { Wordmark } from './wordmark.tsx';

export interface TitleBarProps {
  host: LinieHost;
  isHome: boolean;
  /** The user chose a model, so AI may start to work at any time. */
  hasModel: boolean;
  onHome(): void;
  onOpen(target: Target): void;
}

/** The top of the window. The logo leads home. The system draws its own buttons over one end. */
export function TitleBar({ host, isHome, hasModel, onHome, onOpen }: TitleBarProps) {
  const readActivity = useCallback(async () => {
    const activity = await host.getAiActivity();
    // A model that is no longer chosen can stay in memory for some minutes.
    return hasModel || activity?.models.length ? activity : null;
  }, [host, hasModel]);
  return (
    <header className="linie-titlebar">
      <button
        type="button"
        aria-label="Linie home"
        title="Home"
        aria-current={isHome ? 'page' : undefined}
        onClick={onHome}
      >
        <Wordmark small />
      </button>
      <Search host={host} onOpen={onOpen} />
      <EnginePill read={readActivity} />
    </header>
  );
}
