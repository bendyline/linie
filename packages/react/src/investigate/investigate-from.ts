import type { InvestigationStart } from '@bendyline/linie';
import { createContext } from 'react';

/**
 * Starts a conversation in the Investigate tab about a finding or a file, with
 * the composer filled in but not sent.
 */
export type Investigate = (about: InvestigationStart, prompt: string) => void;

/** How to start one about something in a file. Null when no model may see the file. */
export const InvestigateFrom = createContext<(path: string) => Investigate | null>(() => null);
