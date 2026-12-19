import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ScanResult } from '@bendyline/linie';
import { Engine } from '@bendyline/linie-engine';
import type { AiPort } from '@bendyline/linie-engine/ai';
import type { Arm } from './arms.ts';
import type { Files } from './fixtures.ts';

export interface ReviewOptions {
  ai: AiPort;
  model: string;
  seed: number;
  arm: Arm;
  assess: boolean;
}

/** Review files as the product does, in a data folder that nothing else has touched. */
export async function reviewProject(files: Files, options: ReviewOptions): Promise<ScanResult> {
  const { ai, model, seed, arm, assess } = options;
  const { strategy } = arm;
  const scratch = mkdtempSync(join(tmpdir(), 'liniebench-'));
  const folder = join(scratch, 'project');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  const engine = new Engine({ home: join(scratch, 'home'), ai, seed });
  try {
    engine.addFolder(folder);
    await engine.scan('project', { profile: 'comprehensive', model, strategy });
    if (assess) await engine.assess('project', { model, strategy });
    return engine.result('project');
  } finally {
    await engine.close();
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
}
