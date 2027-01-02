import { LinieError } from '@bendyline/linie';
import {
  type Given,
  OPTIONAL_TOOLS,
  type OptionalTool,
  PROBE_IDS,
  type ProbeId,
  type Strategy,
  type StrategyChanges,
  StrategySchema,
  strategyFor,
} from '@bendyline/linie-engine/ai';

import type { Case } from './fixtures.ts';
import { canPointAt } from './point.ts';

/**
 * What an oracle arm is handed from the key: the true threat with the files it passes, those files
 * with a plain question, the true threat alone, the architecture of the host, or the lines of the flaw
 * with its kind, without or with a second question about the check that it names. Such an arm shows
 * what the steps before it are worth, and where flaws get lost. It never gets a score of its own.
 */
export type Oracle = 'threat' | 'files' | 'hypothesis' | 'architecture' | 'place' | 'guard';

/** One way to review. A benchmark compares arms that differ in a single thing. */
export interface Arm {
  id: string;
  label: string;
  /**
   * What it changes in how the product questions a model, which is not the same for every model.
   * So each arm differs from `product` in one thing, whichever model it runs with.
   */
  changes: StrategyChanges;
  /** Whether a whole-project assessment follows the review of each file. */
  assess: boolean;
  oracle?: Oracle | undefined;
}

/** What people get. Every other arm is compared with it. */
export const PRODUCT = 'product';

function arm(id: string, label: string, changes: StrategyChanges = {}, assess = true): Arm {
  StrategySchema.parse(changes); // A mistake shows when the benchmark starts.
  return { id, label, changes, assess };
}

/** How an arm questions a model. */
export function strategyOf(arm: Arm, model: string): Strategy {
  return strategyFor(model, arm.changes);
}

function oracle(id: string, label: string, kind: Oracle, changes: StrategyChanges = {}): Arm {
  return { ...arm(id, label, changes), oracle: kind };
}

/** Threats looked into with tools, without some of them. */
const toolsWithout = (...left: OptionalTool[]): StrategyChanges => ({
  project: { investigate: 'tools', tools: OPTIONAL_TOOLS.filter((tool) => !left.includes(tool)) },
});

/** As `files-only`, and then asks about the places where these kinds of flaws can be. */
const probing = (id: string, label: string, ...probes: ProbeId[]) =>
  arm(id, label, { review: { probes } }, false);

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
  arm('shown', 'Only what the code gets from users and networks counts as data from outside', {
    outside: 'shown',
  }),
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
  arm('severity-by-reach', 'Severity goes by who can cause a problem and what they gain', {
    severity: 'by-reach',
  }),
  arm('overload-by-size', 'Claims about time, memory and crashes need a size', {
    overload: 'by-size',
  }),
  arm('steering-quoted', 'Text that speaks to a reviewer has to be quoted', {
    review: { steering: 'quoted' },
  }),
  probing('probes', 'As `files-only`, and asks about each place where a flaw can be', ...PROBE_IDS),
  probing(
    'probes-load',
    'As `probes`, only for flaws that cost time, memory or the program',
    ...(['slow-patterns', 'unlimited-work', 'deep-nesting', 'decompression', 'crash'] as const),
  ),
  arm('long-callers', 'Of callers that are too long to show, the lines around the use', {
    longCallers: 'where-used',
  }),
  arm(
    'similar-answers',
    'As `files-only`, and what was said about similar findings is shown',
    { answers: 'similar' },
    false,
  ),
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
  oracle('oracle-threat', 'Handed the true threat and the files it passes', 'threat', {
    project: { steps: [] },
  }),
  oracle('oracle-files', 'Handed the files the flaw passes, with a plain question', 'files', {
    project: { steps: [] },
  }),
  oracle(
    'oracle-threat-depends',
    'As `oracle-threat`, and a weakness that needs a careless caller is kept',
    'threat',
    { project: { steps: [] }, dependent: 'keep' },
  ),
  oracle(
    'oracle-files-depends',
    'As `oracle-files`, and a weakness that needs a careless caller is kept',
    'files',
    { project: { steps: [] }, dependent: 'keep' },
  ),
  oracle(
    'oracle-hypothesis',
    'Handed the true threat, and finds the files with tools',
    'hypothesis',
    { project: { steps: [], investigate: 'tools' } },
  ),
  oracle(
    'gold-architecture',
    'Handed how the project is built, and thinks of threats itself',
    'architecture',
  ),
  oracle(
    'oracle-place',
    'Handed the lines of a flaw and its kind, and asked before and after the fix if it is there',
    'place',
  ),
  oracle(
    'oracle-guard',
    'As `oracle-place`, and asked to get around the check when it says that one prevents the flaw',
    'guard',
  ),
];

/** Whether an arm is pointed at the place of a flaw. It gets a question or two, and no assessment. */
export const isPointed = ({ oracle }: Pick<Arm, 'oracle'>): boolean =>
  oracle === 'place' || oracle === 'guard';

/** A question about the files that the flaw passes, which says nothing of what is wrong. */
const PLAIN_THREAT = {
  title: 'Data from outside that crosses these files',
  attacker: 'Anyone who can send requests to the project, or leave data in it that it reads later.',
  scenario:
    'Follow each value that a client or a stored record decides through these files, from where it enters to where it is used, and look for a check that one file relies on and no other makes.',
} as const;

/** Whether an arm can run a case: an oracle needs what it is handed in the key. */
export function appliesTo(arm: Arm, item: Case): boolean {
  if (!arm.oracle) return true;
  if (arm.oracle === 'architecture') return item.architecture !== null && item.fixed !== null;
  if (isPointed(arm)) return canPointAt(item);
  return (
    item.flaws.length > 0 &&
    item.flaws.every((flaw) => flaw.route && (arm.oracle === 'files' || flaw.threat))
  );
}

/** What an oracle arm starts its assessment from. The same for both versions of a case. */
export function givenFor(arm: Arm, item: Case): Given | undefined {
  if (!arm.oracle || isPointed(arm) || !appliesTo(arm, item)) return undefined;
  if (arm.oracle === 'architecture') {
    const { overview, dataFlows, access } = item.architecture as NonNullable<Case['architecture']>;
    return { overview, dataFlows, access };
  }
  return {
    threats: item.flaws.map((flaw) => ({
      ...(arm.oracle === 'files' ? PLAIN_THREAT : (flaw.threat as NonNullable<typeof flaw.threat>)),
      severity: 'high' as const,
      paths: arm.oracle === 'hypothesis' ? [] : (flaw.route ?? []).slice(0, 6),
    })),
  };
}

export function findArm(id: string): Arm {
  const found = ARMS.find((candidate) => candidate.id === id);
  if (found) return found;
  throw new LinieError(`There is no arm "${id}". Choose from: ${ARMS.map((a) => a.id).join(', ')}`);
}
