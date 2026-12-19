import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Finding } from '@bendyline/linie';
import { Engine } from '@bendyline/linie-engine';
import { type AiPort, createGezelPort } from '@bendyline/linie-engine/ai';
import { type ProjectTask, projects } from './projects.ts';

// Compares ways to review a project whose flaws span files.
// Usage: pnpm bench:projects <model id> [rounds]
// Answers differ between rounds, because every question carries new random marks.

const LINE_SLACK = 3;
const model = process.argv[2];
const rounds = Number(process.argv[3] ?? 3);
if (!model || !(rounds > 0)) throw new Error('Name a model, and how many rounds to run');

// The models come from Linie's own data directory. The projects get a fresh one each.
const own = new Engine();
const ai: AiPort = createGezelPort(own.home);
await ai.prepareModel(model);

interface Score {
  found: boolean;
  false: number;
  seconds: number;
}

function score(task: ProjectTask, findings: readonly Finding[], seconds: number): Score {
  const matches = (finding: Finding) =>
    task.expected.some(
      ({ path, line }) => path === finding.path && Math.abs(line - finding.line) <= LINE_SLACK,
    );
  const fromModel = findings.filter(
    ({ rule }) => rule.startsWith('ai/') && rule !== 'ai/addresses-reviewer',
  );
  return {
    found: fromModel.some(matches),
    false: fromModel.filter((finding) => !matches(finding)).length,
    seconds,
  };
}

/** The second and third build on the first, so they differ only in what they add. */
const WAYS = {
  'file review only': async (engine: Engine) => {
    await engine.scan('project', { profile: 'comprehensive', model });
  },
  'and threats directly': async (engine: Engine) => {
    await engine.assess('project', { model, skip: ['overview', 'dataFlows', 'access'] });
  },
  'and the full ladder': async (engine: Engine) => {
    await engine.assess('project', { model });
  },
};
type Way = keyof typeof WAYS;

/** Every way to review one project, with the time each adds. */
async function review(task: ProjectTask): Promise<Record<Way, Score>> {
  const scratch = mkdtempSync(join(tmpdir(), 'linie-bench-'));
  for (const [path, text] of Object.entries(task.files)) {
    mkdirSync(dirname(join(scratch, 'project', path)), { recursive: true });
    writeFileSync(join(scratch, 'project', path), text);
  }
  const engine = new Engine({
    home: join(scratch, 'home'),
    ai: { ...ai, close: async () => {} },
  });
  try {
    engine.addFolder(join(scratch, 'project'));
    const scores = {} as Record<Way, Score>;
    for (const way of Object.keys(WAYS) as Way[]) {
      const started = performance.now();
      await WAYS[way](engine);
      const seconds = (performance.now() - started) / 1000;
      scores[way] = score(task, engine.result('project').findings, seconds);
    }
    return scores;
  } finally {
    await engine.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  const ways = Object.keys(WAYS) as Way[];
  const all = new Map<Way, { task: ProjectTask; score: Score }[]>(ways.map((way) => [way, []]));
  for (let round = 1; round <= rounds; round++) {
    console.log(`Round ${round}: ${ways.join(' | ')}`);
    for (const task of projects) {
      const scores = await review(task);
      const cells = ways.map((way) => {
        all.get(way)?.push({ task, score: scores[way] });
        const { found, false: wrong, seconds } = scores[way];
        const outcome = task.kind === 'flaw' ? (found ? 'found' : 'missed') : 'safe';
        return `${outcome.padEnd(7)}${wrong} false ${seconds.toFixed(0).padStart(4)} s`;
      });
      console.log(`  ${task.id.padEnd(24)}${cells.join('  | ')}`);
    }
  }
  console.log('Total');
  for (const [way, results] of all) {
    const flaws = results.filter(({ task }) => task.kind === 'flaw');
    const found = flaws.filter((item) => item.score.found).length;
    const sum = (pick: (score: Score) => number) =>
      results.reduce((total, item) => total + pick(item.score), 0);
    console.log(
      `  ${way.padEnd(24)}${found} of ${flaws.length} found, ${sum((item) => item.false)} false, ${sum((item) => item.seconds).toFixed(0)} s`,
    );
  }
} finally {
  await ai.close();
  await own.close();
}
