import { LinieError } from '@bendyline/linie';
import {
  OPTIONAL_TOOLS,
  type OptionalTool,
  type Strategy,
  type StrategyChanges,
  StrategySchema,
} from '@bendyline/linie-engine/ai';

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

/** Threats looked into with tools, without some of them. */
const toolsWithout = (...left: OptionalTool[]): StrategyChanges => ({
  project: { investigate: 'tools', tools: OPTIONAL_TOOLS.filter((tool) => !left.includes(tool)) },
});

export const ARMS: readonly Arm[] = [
  arm(PRODUCT, 'What people get'),
  arm('files-only', 'File reviews, without looking at the project as a whole', {}, false),
  arm(
    'no-notes',
    'As `files-only`, without a note on what another file may prevent',
    { recheck: 'off' },
    false,
  ),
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
  arm('no-thinking', 'Models answer at once, also those that can think first', { thinking: 'off' }),
  arm('thinking', 'The same as `product` now', { thinking: 'model-default' }),
  arm('thinking-judge', 'Models think only when they check a claim', { thinking: 'second-look' }),
  arm('tools', 'Threats are looked into with Linie’s tools, and the model writes a report', {
    project: { investigate: 'tools' },
  }),
  arm('tools-directly', 'The same, with threats listed without describing the project first', {
    project: { steps: [], investigate: 'tools' },
  }),
  arm('tools-core', 'Threats are looked into with only grep, read_lines and file_info', {
    project: { investigate: 'tools', tools: ['grep', 'read_lines', 'file_info'] },
  }),
  arm('tools-no-notes', 'As `tools`, without notes', toolsWithout('note')),
  arm('tools-no-findings', 'As `tools`, without list_findings', toolsWithout('list_findings')),
  arm(
    'tools-no-reference',
    'As `tools`, without the security reference',
    toolsWithout('search_reference', 'read_reference'),
  ),
  arm('tools-no-report', 'As `tools`, without a report', toolsWithout('write_report')),
];

export function findArm(id: string): Arm {
  const found = ARMS.find((candidate) => candidate.id === id);
  if (found) return found;
  throw new LinieError(`There is no arm "${id}". Choose from: ${ARMS.map((a) => a.id).join(', ')}`);
}
