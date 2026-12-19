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
  arm('withdraw', 'A model may take back a concern after writing it down', { withdraw: true }),
  arm('withdraw-only', 'The same, instead of a second look', {
    withdraw: true,
    review: { secondLook: 'off' },
  }),
  arm('library', 'What a library is handed counts as data from outside', { outside: 'api' }),
  arm('depends', 'A weakness that needs a careless caller is kept, with low confidence', {
    dependent: 'keep',
  }),
  arm('library-depends', 'Both of these', { outside: 'api', dependent: 'keep' }),
  arm('name-last', 'A model describes a problem before it names it', { naming: 'last' }),
  arm('candidate', 'For libraries, dependent weaknesses kept, and named last', {
    outside: 'api',
    dependent: 'keep',
    naming: 'last',
  }),
  arm('library-withdraw', 'The same, and a model may take back a concern', {
    outside: 'api',
    withdraw: true,
  }),
  arm('short-second-look', 'A second look has a third of the room', { secondLookTokens: 400 }),
  arm('reference', 'The second look sees what the security reference says', {
    reference: 'second-look',
  }),
  arm('reference-first', 'The first look sees advice from the security reference', {
    reference: 'first-look',
  }),
  arm('reference-both', 'Both looks see the security reference', { reference: 'both' }),
  arm('passes', 'One question for each family of flaws', { review: { passes: 'by-kind' } }),
  arm('larger-parts', 'Twice as much code in one question', {
    review: { partChars: 40_000 },
    project: { materialChars: 52_000 },
  }),
  arm('bundles', 'Only file reviews, and reviews of files that import each other', {
    project: { steps: [], threats: false, bundleChars: 40_000 },
  }),
  arm('bundles-and-threats', 'Files that import each other, and threats directly', {
    project: { steps: [], bundleChars: 40_000 },
  }),
  arm(
    'recheck',
    'As `files-only`, and looks at each finding again with the files around it',
    { recheck: 'on' },
    false,
  ),
  arm('recheck-and-assess', 'As `recheck`, and then looks at the project as a whole', {
    recheck: 'on',
  }),
  arm('explained', 'Questions say what each field of the answer is for', { fields: 'explained' }),
  arm('explained-first', 'As `explained`, but not where a claim is judged', {
    fields: 'first-look',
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
  arm('thinking-judge', 'The same, only when they check a claim', { thinking: 'second-look' }),
];

export function findArm(id: string): Arm {
  const found = ARMS.find((candidate) => candidate.id === id);
  if (found) return found;
  throw new LinieError(`There is no arm "${id}". Choose from: ${ARMS.map((a) => a.id).join(', ')}`);
}
