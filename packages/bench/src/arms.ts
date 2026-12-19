import { LinieError } from '@bendyline/linie';
import { type Strategy, type StrategyChanges, StrategySchema } from '@bendyline/linie-engine/ai';

/** One way to review. A benchmark compares arms that differ in a single thing. */
export interface Arm {
  id: string;
  label: string;
  strategy: Strategy;
  /** Whether a whole-project assessment follows the review of each file. */
  assess: boolean;
}

/** What people get. Every other arm is compared with it. */
export const PRODUCT = 'product';

function arm(id: string, label: string, changes: StrategyChanges = {}, assess = true): Arm {
  return { id, label, strategy: StrategySchema.parse(changes), assess };
}

export const ARMS: readonly Arm[] = [
  arm(PRODUCT, 'What people get'),
  arm('files-only', 'File reviews, without looking at the project as a whole', {}, false),
  arm('threats-directly', 'Threats without describing the project first', {
    project: { steps: [] },
  }),
  arm('overview-only', 'Threats after an overview, without data flows or access', {
    project: { steps: ['overview'] },
  }),
  arm('first-look', 'Concerns are believed without a second look', {
    review: { secondLook: 'off' },
  }),
  arm('longer-second-look', 'A second look may be three times as long', {
    secondLookTokens: 1200,
  }),
  arm('larger-parts', 'Twice as much code in one question', {
    review: { partChars: 40_000 },
    project: { materialChars: 52_000 },
  }),
  arm('links', 'Files are shown with those that import them', { project: { links: true } }),
  arm('contracts', 'Files are noted with what they rely on and pass on', {
    review: { notes: 'contracts' },
  }),
  arm('assumptions', 'What files rely on is checked against their callers', {
    review: { notes: 'contracts' },
    project: { links: true, checkAssumptions: true },
  }),
  arm('only-assumptions', 'The same, without describing the project first', {
    review: { notes: 'contracts' },
    project: { steps: [], links: true, checkAssumptions: true },
  }),
  arm('thinking', 'Models that can think before they answer do so', { thinking: 'model-default' }),
];

export function findArm(id: string): Arm {
  const found = ARMS.find((candidate) => candidate.id === id);
  if (found) return found;
  throw new LinieError(`There is no arm "${id}". Choose from: ${ARMS.map((a) => a.id).join(', ')}`);
}
