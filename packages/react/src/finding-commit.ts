import type { Commit } from '@bendyline/linie';
import { createContext } from 'react';

/**
 * Finds the commit that brought a finding into a comparison. Null where there is no history to
 * search, such as in a project of its own.
 */
export const FindingCommit = createContext<
  ((fingerprint: string) => Promise<Commit | null>) | null
>(null);
