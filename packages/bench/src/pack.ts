import type { BenchPackManifest } from '@bendyline/gezel/eval';
import { ARMS } from './arms.ts';
import { type FixtureSet, TASK_IDS, type TaskId } from './fixtures.ts';

/**
 * The benchmark's own version. Raise the middle number when a change to cases,
 * prompts or scoring makes earlier scores no longer comparable.
 */
export const PACK_VERSION = '0.4.1';
/** Of Gezel's contract. Version 2 has arms. */
export const PACK_SCHEMA_VERSION = 2;

/** Architecture (0.2) and Reports (0.1) have no cases yet. Until then the score is over those that ran. */
const FAMILIES = [
  { id: 'files', label: 'Files', weight: 0.25 },
  { id: 'flows', label: 'Flows', weight: 0.2 },
  { id: 'systems', label: 'Systems', weight: 0.25 },
  // Shown beside the score and not part of it: a model that reports nothing would get full marks.
  { id: 'quiet', label: 'Quiet on safe files', weight: 0 },
  // No part of the score either, as they are not about security.
  { id: 'wording', label: 'Wording', weight: 0 },
  { id: 'wording-quiet', label: 'Quiet on fine wording', weight: 0 },
];

const TASKS: Record<TaskId, { family: string; label: string; description: string }> = {
  'file-pairs': {
    family: 'files',
    label: 'Flaw in one file',
    description: 'Find the flaw in a file, and leave the fixed version of it alone.',
  },
  'flow-pairs': {
    family: 'flows',
    label: 'Flaw across files',
    description: 'Find a flaw that shows only when files are read together.',
  },
  'system-pairs': {
    family: 'systems',
    label: 'Flaw in a larger system',
    description:
      'Find a flaw that a small change makes in a project of many files, where the data passes at least three of them, and leave the project alone without the change.',
  },
  'file-decoys': {
    family: 'quiet',
    label: 'Safe files',
    description: 'Report nothing in a file that looks risky and is not.',
  },
  'wording-pairs': {
    family: 'wording',
    label: 'Text that others should not read',
    description:
      'Find a line that tells something private or embarrassing, and leave a line that says it well alone.',
  },
  'wording-decoys': {
    family: 'wording-quiet',
    label: 'Fine text',
    description: 'Remark on nothing in text that only looks private or embarrassing.',
  },
};
/** Answers vary a little even without randomness. Two samples show how much. */
const TRIALS = 2;

export function describePack(fixtures: FixtureSet): BenchPackManifest {
  const tasks = TASK_IDS.flatMap((id) => {
    const cases = fixtures.cases.filter((item) => item.task === id);
    if (cases.length === 0) return [];
    return [
      {
        ...TASKS[id],
        id,
        trials: TRIALS,
        scoring: { checks: 1, judge: 0 },
        judge: null,
        cases: cases.map((item) => ({
          id: item.id,
          label: item.about,
          tags: [...item.tags, `level-${item.level}`],
        })),
      },
    ];
  });
  return {
    schemaVersion: PACK_SCHEMA_VERSION,
    id: 'liniebench',
    version: PACK_VERSION,
    fixtures: { id: fixtures.id, sha256: fixtures.sha256 },
    families: FAMILIES.filter(({ id }) => tasks.some((task) => task.family === id)),
    tasks,
    // An arm that is handed part of the answer measures Linie, not a model.
    arms: ARMS.filter((arm) => !arm.oracle).map(({ id, label }) => ({ id, label })),
  };
}
