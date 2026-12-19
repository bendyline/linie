import type { LinieHost } from '@bendyline/linie';
import { Search, type Target } from './search.tsx';
import { Wordmark } from './wordmark.tsx';

export interface TitleBarProps {
  host: LinieHost;
  isHome: boolean;
  onHome(): void;
  onOpen(target: Target): void;
}

/** The top of the window. The logo leads home. The system draws its own buttons over one end. */
export function TitleBar({ host, isHome, onHome, onOpen }: TitleBarProps) {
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
    </header>
  );
}
