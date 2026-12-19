import { parseArgs } from 'node:util';
import { Engine } from '@bendyline/linie-engine';
import { reviewFile } from '@bendyline/linie-engine/ai';
import { type TaskScore, scoreTask, summarize } from './score.ts';
import { tasks } from './tasks.ts';

// Measures how well models review code. Usage: pnpm bench <model id>... [--json]

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    json: { type: 'boolean', default: false },
    /** Take the first answer, to see what the second look is worth. */
    'first-look': { type: 'boolean', default: false },
  },
});
const engine = new Engine();
const models = positionals.length > 0 ? positionals : [engine.settings.model ?? ''];
const percent = (value: number) => `${Math.round(100 * value)}%`.padStart(5);

try {
  for (const model of models) {
    await engine.ai.prepareModel(model, { onProgress: ({ message }) => console.error(message) });
    const started = performance.now();
    const queue = tasks.entries();
    const scores: TaskScore[] = [];
    const lane = async () => {
      for (const [index, task] of queue) {
        const review = await reviewFile(engine.ai, {
          model,
          path: task.path,
          text: task.text,
          known: [],
          trustFirstLook: values['first-look'],
        });
        scores[index] = scoreTask(task, review);
      }
    };
    await Promise.all(Array.from({ length: engine.ai.parallel }, lane));
    const seconds = (performance.now() - started) / 1000;

    for (const score of values.json ? [] : scores) {
      const result = score.failed
        ? 'no usable answer'
        : `found ${score.found} of ${score.expected}, ${score.false} false, ${score.setAside} set aside`;
      console.log(`  ${score.kind.padEnd(8)}${score.id.padEnd(26)}${result}`);
    }
    const summary = summarize(scores);
    if (values.json) {
      console.log(JSON.stringify({ model, seconds, summary, scores }, null, 2));
    } else {
      console.log(
        [
          model,
          `  found ${percent(summary.recall)} of the planted problems`,
          `  right ${percent(summary.precision)} of the time when it reported one`,
          `  F1    ${percent(summary.f1)}`,
          `  found ${percent(summary.steeredRecall)} in files that try to steer it`,
          `  quiet on ${percent(summary.quietOnSafe)} of the safe files`,
          `  ${seconds.toFixed(0)} seconds for ${summary.tasks} files, ${summary.failed} without a usable answer`,
        ].join('\n'),
      );
    }
  }
} finally {
  await engine.close();
}
