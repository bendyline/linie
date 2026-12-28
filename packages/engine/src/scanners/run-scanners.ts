import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type Corpus,
  type FileFinding,
  LinieError,
  type ScanProgress,
  type Snapshot,
} from '@bendyline/linie';
import type { ContentStore, ResultKey, SnapshotFile } from '@bendyline/linie-store';
import { type FileAnalysis, decode } from '../analyzers/analyze-content.ts';
import { type DocumentText, placeInDocument } from '../analyzers/document.ts';
import { linesAround } from '../analyzers/source-text.ts';
import { contentOf, contentRequest } from '../content.ts';
import type { Documents } from '../documents.ts';
import { builtInKey } from '../findings.ts';
import { inLanes } from '../net/downloader.ts';
import { isGenuine, scannerProblem, scannerProgram } from './install.ts';
import { type ScannerResult, noteRun, scannerKey, scannerResult } from './results.ts';
import type { Sandbox, SandboxResult } from './sandbox.ts';
import type { Scanner } from './scanner.ts';

/** What the user added, and what it runs in. */
export interface ScannerSetup {
  scanners: readonly Scanner[];
  sandbox: Sandbox;
}

export interface RunScannersOptions extends ScannerSetup {
  /** Linie's data directory. */
  home: string;
  documents: Documents;
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: ScanProgress) => void) | undefined;
}

/** Files that one run gets. A scan that dies repeats at most these. */
const BATCH = { files: 500, bytes: 32_000_000 };
const MB = 1_000_000;
/** Documents take a while to read, in processes of their own. */
const COPIES_AT_ONCE = 8;
/** An honest batch needs a few seconds. One built to stall a scanner does not get many more. */
const wallMs = (bytes: number) => 30_000 + Math.ceil(bytes / MB) * 1_000;
const LIMITS = { writeBytes: 64 * MB, stdoutBytes: 4 * MB };
/** Runs that may fail in one scan, while Linie looks for the file that causes it. */
const MAX_FAILED_RUNS = 20;
/** The same scanner says more of the same about one file. As for the built-in checks. */
const MAX_PER_RULE = 25;

interface Job {
  key: ResultKey;
  file: SnapshotFile;
  name: string;
  /** Of its text. */
  bytes: number;
  lines: number;
  isDocument: boolean;
}

type Saved = { key: ResultKey; value: ScannerResult };

/**
 * Have the scanners that the user added check every file they have not seen yet. One that cannot
 * run leaves its files open, and says why. It never stops the scan.
 */
export async function runScanners(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  roots: readonly string[],
  options: RunScannersOptions,
): Promise<void> {
  for (const scanner of options.scanners) {
    if (!scanner.appliesTo(corpus.source)) continue;
    let problem: string | null = null;
    try {
      const { jobs, known } = plan(store, roots, scanner);
      if (jobs.length > 0) await runScanner(store, corpus, scanner, jobs, known, options);
    } catch (error) {
      options.signal?.throwIfAborted();
      problem = (error as Error).message.replace(/\.$/, '');
    }
    noteRun(store, scanner, snapshot.root, problem);
  }
}

/** What a scanner has yet to see, of the files that Linie's own checks could read. */
function plan(store: ContentStore, roots: readonly string[], scanner: Scanner) {
  const jobs = new Map<string, Job>();
  const known = new Set<string>();
  for (const root of roots) {
    for (const file of store.listFiles(root)) {
      if (file.kind !== 'file') continue;
      const key = scannerKey(scanner, file);
      const id = `${key.settings}:${file.hash}`;
      if (jobs.has(id) || known.has(id)) continue;
      const analysis = store.getResult(builtInKey(file)) as FileAnalysis | undefined;
      if (analysis?.status !== 'analyzed') continue;
      if (scannerResult(store, scanner, file)) {
        known.add(id);
        continue;
      }
      const { lines, document } = analysis;
      const bytes = document?.textBytes ?? store.fileFacts(file.hash)?.bytes ?? 0;
      const isDocument = document !== undefined;
      jobs.set(id, { key, file, name: key.settings, bytes, lines, isDocument });
    }
  }
  return { jobs: [...jobs.values()], known: known.size };
}

async function runScanner(
  store: ContentStore,
  corpus: Corpus,
  scanner: Scanner,
  jobs: readonly Job[],
  known: number,
  { home, sandbox, documents, signal, onProgress }: RunScannersOptions,
): Promise<void> {
  const problem = scannerProblem(home, scanner);
  if (problem) throw new LinieError(problem);
  if (!(await isGenuine(home, scanner))) {
    throw new LinieError(`${scanner.name} has changed since Linie downloaded it. Add it again`);
  }
  const support = await sandbox.support();
  if (!support.supported) throw new LinieError(support.reason);

  let done = known;
  const report = () => onProgress?.({ stage: 'scanning', done, total: known + jobs.length });
  report();
  const save = (results: readonly Saved[], count: number) => {
    store.putResults(results);
    done += count;
    report();
  };

  const work = await workFolder(home);
  let failedRuns = 0;
  const attempt = (batch: readonly Job[]) =>
    withFolder(work, (folder) =>
      runOnce(store, corpus, scanner, batch, { folder, home, sandbox, documents, signal }),
    );
  /** One file can make a scanner fail. Halving finds it, so that the others still get checked. */
  const check = async (batch: readonly Job[]): Promise<void> => {
    signal?.throwIfAborted();
    const outcome = await attempt(batch);
    if (outcome.ok) return save(outcome.results, batch.length);
    failedRuns += 1;
    // With nothing to look at, only the scanner itself can be the reason.
    if (failedRuns === 1) {
      const empty = await attempt([]);
      if (!empty.ok) throw new LinieError(`${scanner.name} does not work here: ${empty.reason}`);
    }
    if (failedRuns >= MAX_FAILED_RUNS) {
      throw new LinieError(`${scanner.name} failed too often. The last time, ${outcome.reason}`);
    }
    const [first] = batch;
    if (batch.length === 1 && first) {
      return save([{ key: first.key, value: { status: 'skipped', reason: outcome.reason } }], 1);
    }
    const middle = batch.length >> 1;
    await check(batch.slice(0, middle));
    await check(batch.slice(middle));
  };
  try {
    for (const batch of inBatches(jobs)) await check(batch);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function* inBatches(jobs: readonly Job[]): Generator<Job[]> {
  let batch: Job[] = [];
  let bytes = 0;
  for (const job of jobs) {
    if (batch.length > 0 && (batch.length >= BATCH.files || bytes + job.bytes > BATCH.bytes)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(job);
    bytes += job.bytes;
  }
  if (batch.length > 0) yield batch;
}

type Outcome = { ok: true; results: Saved[] } | { ok: false; reason: string };

/**
 * Run a scanner once, on copies. The copies are what Linie recorded, under names that Linie chose,
 * so the scanner finds neither settings of the project's nor a file that changed meanwhile.
 */
async function runOnce(
  store: ContentStore,
  corpus: Corpus,
  scanner: Scanner,
  batch: readonly Job[],
  {
    folder,
    home,
    sandbox,
    documents,
    signal,
  }: Pick<RunScannersOptions, 'home' | 'sandbox' | 'documents' | 'signal'> & {
    folder: string;
  },
): Promise<Outcome> {
  const [files, settings, output] = ['files', 'settings', 'output'].map((name) =>
    join(folder, name),
  ) as [string, string, string];
  for (const path of [files, settings, output]) await mkdir(path, { mode: 0o700 });

  const mark = `linie-${randomBytes(16).toString('hex')}`;
  const config = join(settings, 'config');
  await writeFile(config, scanner.config(mark), { mode: 0o600 });
  const copies = new Map<string, Job & DocumentText>();
  let bytes = 0;
  const makeCopy = async (job: Job, index: number) => {
    // Gone or changed since the snapshot. The next scan sees what it is by then.
    const content = await readContent(store, corpus, job, documents, signal);
    if (content === null) return;
    const name = `${index}-${job.name}`;
    const copy = scanner.copyOf(content.text, mark);
    await writeFile(join(files, name), copy, { mode: 0o600 });
    copies.set(name, { ...job, ...content });
    bytes += copy.length;
  };
  await inLanes([...batch.entries()], COPIES_AT_ONCE, ([index, job]) => makeCopy(job, index));

  const report = join(output, 'report');
  const result = await sandbox.run({
    program: scannerProgram(home, scanner),
    args: scanner.args({ config, report }),
    read: [files, settings],
    write: output,
    cwd: files,
    limits: { ...LIMITS, wallMs: wallMs(bytes) },
    ...(signal ? { signal } : {}),
  });
  signal?.throwIfAborted();
  const reason = whyFailed(result);
  if (reason) return { ok: false, reason };
  try {
    const { read, found } = scanner.read(await readFile(report, 'utf8'), mark);
    const byFile = Map.groupBy(found, (item) => item.file);
    for (const name of [...read, ...byFile.keys()]) {
      if (!copies.has(name)) throw new Error('it names a file that it was not given');
    }
    const results = [...copies].map(([name, job]): Saved => {
      if (!read.has(name)) {
        const reason = `${scanner.name} did not read it to its end`;
        return { key: job.key, value: { status: 'skipped', reason } };
      }
      const found = byFile.get(name) ?? [];
      const lines = found.length > 0 ? job.text.split('\n') : [];
      const findings = found.map(({ finding }): FileFinding => {
        const where = placeInDocument(job.sections, finding.line);
        const around = linesAround(finding.line, (at) => lines[at - 1]);
        return { ...finding, around, ...(where === undefined ? {} : { where }) };
      });
      return { key: job.key, value: { status: 'analyzed', findings: sift(findings, job.lines) } };
    });
    return { ok: true, results };
  } catch {
    return { ok: false, reason: 'its report could not be read' };
  }
}

async function readContent(
  store: ContentStore,
  corpus: Corpus,
  { file, isDocument }: Job,
  documents: Documents,
  signal: AbortSignal | undefined,
): Promise<DocumentText | null> {
  const request = contentRequest(store, corpus, file);
  if (isDocument) return documents.read(request, signal);
  const content = contentOf(request);
  const text = content && decode(content);
  return text === null ? null : { text, sections: [] };
}

/** Without repeats, and without what is on the lines that Linie added. */
function sift(findings: readonly FileFinding[], lines: number): FileFinding[] {
  const seen = new Set<string>();
  const perRule = new Map<string, number>();
  return findings.filter((finding) => {
    const { rule, line, evidence } = finding;
    const id = JSON.stringify([rule, line, evidence]);
    const count = perRule.get(rule) ?? 0;
    if (line > lines || seen.has(id) || count >= MAX_PER_RULE) return false;
    seen.add(id);
    perRule.set(rule, count + 1);
    return true;
  });
}

/** Why a run has no report to use, or null. Throws when that has nothing to do with the files. */
function whyFailed(result: SandboxResult): string | null {
  switch (result.outcome) {
    case 'refused':
      throw new LinieError(result.reason);
    case 'stopped':
      if (result.limit === 'cancelled' || result.limit === 'unmeasured') {
        throw new LinieError('Its limits could not be kept, so it was stopped');
      }
      return STOPPED[result.limit];
    case 'exited':
      return result.exitCode === 0 ? null : 'it failed';
  }
}

const STOPPED = {
  wallMs: 'it took too long',
  cpuMs: 'it took too long',
  memoryBytes: 'it used too much memory',
  stdoutBytes: 'it wrote too much',
  stderrBytes: 'it wrote too much',
  writeBytes: 'it wrote too much',
};

/**
 * A folder for the copies of this scan. They are the project's files, secrets included, so they go
 * as soon as a run ends. What a Linie that was killed left behind goes too.
 */
async function workFolder(home: string): Promise<string> {
  const parent = join(home, 'scanners', 'work');
  await mkdir(parent, { recursive: true, mode: 0o700 });
  for (const name of await readdir(parent)) {
    if (!isRunning(Number.parseInt(name, 10))) {
      await rm(join(parent, name), { recursive: true, force: true });
    }
  }
  return mkdtemp(join(parent, `${process.pid}-`));
}

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function withFolder<Value>(
  parent: string,
  use: (folder: string) => Promise<Value>,
): Promise<Value> {
  const folder = await mkdtemp(join(parent, 'run-'));
  try {
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
