import { hash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Answer, ScanResult, Wording } from '@bendyline/linie';
import { Engine } from '@bendyline/linie-engine';
import type { AiPort, Given, KeptTurns, Reference, Strategy } from '@bendyline/linie-engine/ai';
import { type Arm, strategyOf } from './arms.ts';
import { type Answered, type Files, lineOf } from './fixtures.ts';

export interface ReviewOptions {
  ai: AiPort;
  model: string;
  seed: number;
  arm: Arm;
  assess: boolean;
  /** Whether the model reads the files for the wording check too. */
  readWording?: boolean | undefined;
  reference: Reference | null;
  /** Where turns with tools are kept, to share them between arms and runs. */
  turns?: KeptTurns | undefined;
  /** What an oracle arm hands the assessment. */
  given?: Given | undefined;
  /** What the user kept about other findings. */
  answered?: readonly Answered[] | undefined;
}

export interface Reviewed extends ScanResult {
  /** Concerns about single files that did not hold up, and why. */
  setAside: { path: string; line: number; rule: string; title: string; why: string }[];
  /** Files without a usable answer, and why. */
  unread: string[];
  wording: Wording;
}

/** Review files as the product does, in a data folder that nothing else has touched. */
export async function reviewProject(files: Files, options: ReviewOptions): Promise<Reviewed> {
  const { ai, model, seed, arm, assess, readWording = false, reference, turns, given } = options;
  const { answered = [] } = options;
  // The security review comes along, and says nothing about wording. So it gets no time to think.
  const strategy: Strategy = readWording
    ? { ...strategyOf(arm, model), thinking: 'off', recheck: 'off' }
    : strategyOf(arm, model);
  const scratch = mkdtempSync(join(tmpdir(), 'liniebench-'));
  const folder = join(scratch, 'project');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  const engine = new Engine({ home: join(scratch, 'home'), ai, seed, reference, turns });
  try {
    engine.settings = { ...engine.settings, reviewWording: readWording };
    const { id } = engine.addFolder(folder);
    engine.store.putAnswers(id, answered.map(toAnswer(files)), Date.now());
    await engine.scan('project', { profile: 'project', model, strategy });
    if (assess) await engine.assess('project', { model, strategy, given });
    const reviews = await Promise.all(
      Object.keys(files).map(async (path) => ({
        path,
        review: (await engine.file('project', path))?.review ?? null,
      })),
    );
    return {
      ...engine.result('project'),
      wording: engine.wording('project'),
      setAside: reviews.flatMap(({ path, review }) =>
        review?.status === 'reviewed' ? review.setAside.map((item) => ({ path, ...item })) : [],
      ),
      unread: reviews.flatMap(({ path, review }) =>
        review && review.status !== 'reviewed' ? [`${path}: ${review.reason}`] : [],
      ),
    };
  } finally {
    await engine.close();
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** An answer as Linie keeps it once the user has read a filled-in work list. */
const toAnswer =
  (files: Files) =>
  ({ claim, category, title, note, at }: Answered): Answer => ({
    outcome: 'not-a-problem',
    note: note.replace('{line}', `${at.path}:${lineOf(files, at)}`),
    by: null,
    finding: {
      fingerprint: hash('sha256', `${claim.path}\0${claim.quote}`).slice(0, 16),
      rule: `ai/${category}`,
      ...{ severity: 'high', title, path: claim.path, line: lineOf(files, claim) },
      analyzer: 'ai-file-review',
      file: hash('sha256', files[claim.path] ?? ''),
    },
  });
