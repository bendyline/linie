import type { InvestigationStart } from '@bendyline/linie';
import { createContext } from 'react';

/**
 * Starts a conversation in the Investigate tab about a finding or a file, with
 * the composer filled in but not sent. Null where no conversation can start.
 */
export const InvestigateFrom = createContext<
  ((about: InvestigationStart, prompt: string) => void) | null
>(null);
