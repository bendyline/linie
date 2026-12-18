import { resolveLinieHome } from '@bendyline/linie-store';

export interface EngineOptions {
  /** Linie's data directory. Defaults to `$LINIE_HOME`, then `~/.linie`. */
  home?: string;
}

export interface Engine {
  readonly home: string;
}

/** Entry point shared by the CLI and the desktop app. */
export function createEngine(options: EngineOptions = {}): Engine {
  return { home: options.home ?? resolveLinieHome() };
}
