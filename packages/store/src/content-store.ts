import { hash as digest, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import {
  type Allowance,
  AllowanceSchema,
  type Answer,
  AnswerSchema,
  type Corpus,
  CorpusSchema,
  type CorpusSettings,
  CorpusSettingsSchema,
  type CorpusSource,
  type FileChange,
  type HandedOut,
  HandedOutSchema,
  LinieError,
  type Omission,
  type Scan,
  type ScanProfile,
  ScanSchema,
  type Snapshot,
  SnapshotSchema,
  type Triage,
  TriageSchema,
} from '@bendyline/linie';
import { openContentDatabase, openDatabase, transaction } from './database.ts';
import type { FolderCache, ReadEntry } from './inventory/read-folder.ts';
import { type Walk, walkFolder } from './inventory/walk.ts';
import {
  type SnapshotFile,
  type TreeEntry,
  decodeTree,
  diffTrees,
  encodeTree,
  listTree,
} from './tree.ts';

/** What was analyzed, and by exactly what. A result is reused only when all four match. */
export interface ResultKey {
  /** Hash of the file or tree that was analyzed. */
  subject: string;
  analyzer: string;
  version: string;
  /** Hash of anything else the result depends on, such as a model, a prompt or other results. */
  settings: string;
}

export interface SnapshotOptions {
  signal?: AbortSignal | undefined;
  /** Called now and then with the number of files read so far. */
  onProgress?: ((files: number) => void) | undefined;
}

export interface SnapshotOutcome {
  snapshot: Snapshot;
  /** False when nothing changed. `snapshot` is then the previous one. */
  changed: boolean;
}

/** Something downloaded, unpacked into a tree, with notes about it. */
/** An investigation as the store keeps it. The engine reads and checks the records. */
export interface InvestigationRow {
  id: string;
  corpusId: string;
  createdAt: number;
  updatedAt: number;
  record: unknown;
  /** Each turn's record, in order. */
  turns: unknown[];
}

export interface Artifact {
  tree: string;
  notes: unknown;
}

/** A work list as the store keeps it: what it was about, and not what it said. */
export interface WorkListRecord {
  id: string;
  writtenAt: number;
  findings: HandedOut[];
}

/** Folders whose cache is saved together. A scan that dies repeats at most this many. */
const CACHE_BATCH = 200;

/**
 * Packages from a public registry never change, and the next project may well use the same ones.
 * So what Linie learned about them outlives the corpora that used them. Their content does not:
 * it is large, and can be downloaded again.
 */
const LASTING_ARTIFACTS = 'npm:*';

/** A scan reports at least every few seconds, so this much silence means it is gone. */
const SCAN_DEAD_AFTER_MS = 60_000;

export type ScanUpdate = Partial<Pick<Scan, 'snapshotId' | 'state' | 'done' | 'total'>>;

interface NewTree {
  text: string;
  entries: ReadEntry[];
}

type Row = Record<string, unknown>;

export class ContentStore {
  readonly #db: DatabaseSync;
  readonly #home: string;
  #selectResult: StatementSync | undefined;
  #selectNewestResult: StatementSync | undefined;
  #selectResults: StatementSync | undefined;
  #contents: DatabaseSync | null = null;

  /** Open the store in Linie's data directory, creating it when needed. */
  constructor(home: string) {
    this.#home = home;
    this.#db = openDatabase(join(home, 'store', 'store.db'));
  }

  close(): void {
    this.#db.close();
    this.#contents?.close();
    this.#contents = null;
  }

  addCorpus(input: { name: string; source: CorpusSource; settings: CorpusSettings }): Corpus {
    const corpus = CorpusSchema.parse({ ...input, id: randomUUID(), createdAt: Date.now() });
    this.#db
      .prepare(
        'INSERT INTO corpora (id, name, source, settings, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        corpus.id,
        corpus.name,
        JSON.stringify(corpus.source),
        JSON.stringify(corpus.settings),
        corpus.createdAt,
      );
    return corpus;
  }

  /** Change some settings of a corpus, and keep the others. */
  changeCorpusSettings(id: string, changes: Partial<CorpusSettings>): void {
    const corpus = this.findCorpus(id);
    if (!corpus) return;
    const settings = CorpusSettingsSchema.parse({ ...corpus.settings, ...changes });
    this.#db
      .prepare('UPDATE corpora SET settings = ? WHERE id = ?')
      .run(JSON.stringify(settings), corpus.id);
  }

  listCorpora(): Corpus[] {
    return this.#db.prepare('SELECT * FROM corpora ORDER BY name').all().map(toCorpus);
  }

  /** Find a corpus by its id or its name. */
  findCorpus(idOrName: string): Corpus | null {
    const row = this.#db
      .prepare('SELECT * FROM corpora WHERE id = ?1 OR name = ?1 ORDER BY id = ?1 DESC')
      .get(idOrName);
    return row ? toCorpus(row) : null;
  }

  /**
   * Remove a corpus, its history, and everything no other corpus needs. What was learned about
   * public packages stays.
   */
  removeCorpus(id: string): void {
    this.#removeAndPrune(() => this.#db.prepare('DELETE FROM corpora WHERE id = ?').run(id));
  }

  /** Delete something, then what nothing reaches any more. */
  #removeAndPrune(remove: () => void): void {
    const pruned = transaction(this.#db, () => {
      remove();
      // A running scan may have saved trees that no snapshot points to yet.
      const running = this.#db
        .prepare("SELECT 1 FROM scans WHERE state = 'running' AND updated_at > ?")
        .get(Date.now() - SCAN_DEAD_AFTER_MS);
      if (!running) this.#prune();
      return !running;
    });
    if (pruned) this.#pruneContents();
  }

  /** Keep or change an investigation. Its turns stay. */
  putInvestigation(row: Omit<InvestigationRow, 'turns'>): void {
    this.#db
      .prepare(
        `INSERT INTO investigations (id, corpus_id, created_at, updated_at, record)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at, record = excluded.record`,
      )
      .run(row.id, row.corpusId, row.createdAt, row.updatedAt, JSON.stringify(row.record));
  }

  /** The investigations of a corpus, the latest first, without their turns. */
  listInvestigations(corpusId: string): Omit<InvestigationRow, 'turns'>[] {
    return this.#db
      .prepare('SELECT * FROM investigations WHERE corpus_id = ? ORDER BY updated_at DESC')
      .all(corpusId)
      .map(toInvestigation);
  }

  /** One investigation with its turns, in order. */
  getInvestigation(id: string): InvestigationRow | null {
    const row = this.#db.prepare('SELECT * FROM investigations WHERE id = ?').get(id);
    if (!row) return null;
    const turns = this.#db
      .prepare('SELECT record FROM investigation_turns WHERE investigation_id = ? ORDER BY ordinal')
      .all(id)
      .map((turn) => JSON.parse(turn.record as string) as unknown);
    return { ...toInvestigation(row), turns };
  }

  /** Delete an investigation, its turns, and the files only it had. */
  removeInvestigation(id: string): void {
    this.#removeAndPrune(() => this.#db.prepare('DELETE FROM investigations WHERE id = ?').run(id));
  }

  /** Keep a turn, or change it. `transcript` is what it added to the conversation. */
  putInvestigationTurn(id: string, ordinal: number, record: unknown, transcript: unknown): void {
    this.#db
      .prepare(
        `INSERT INTO investigation_turns (investigation_id, ordinal, record, transcript)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (investigation_id, ordinal)
         DO UPDATE SET record = excluded.record, transcript = excluded.transcript`,
      )
      .run(id, ordinal, JSON.stringify(record), zstdCompressSync(JSON.stringify(transcript)));
  }

  /** What each turn added to the conversation, in order. */
  investigationTranscripts(id: string): unknown[] {
    return this.#db
      .prepare(
        'SELECT transcript FROM investigation_turns WHERE investigation_id = ? ORDER BY ordinal',
      )
      .all(id)
      .map((row) => JSON.parse(zstdDecompressSync(row.transcript as Uint8Array).toString()));
  }

  /** Keep a file a person attached. Its content is read back with `getContent`. */
  attachFile(investigationId: string, content: Buffer): string {
    const hash = digest('sha256', content);
    const contents = this.#contentDatabase();
    contents
      .prepare('INSERT OR IGNORE INTO contents (hash, data) VALUES (?, ?)')
      .run(hash, zstdCompressSync(content));
    transaction(this.#db, () => {
      this.#db
        .prepare('INSERT OR IGNORE INTO files (hash, size, first_seen_at) VALUES (?, ?, ?)')
        .run(hash, content.length, Date.now());
      this.#db
        .prepare('INSERT OR IGNORE INTO investigation_files (investigation_id, hash) VALUES (?, ?)')
        .run(investigationId, hash);
    });
    return hash;
  }

  /** Forget a file an investigation had, and its content when nothing else has it. */
  detachFile(investigationId: string, hash: string): void {
    this.#removeAndPrune(() =>
      this.#db
        .prepare('DELETE FROM investigation_files WHERE investigation_id = ? AND hash = ?')
        .run(investigationId, hash),
    );
  }

  /** Content kept for a downloaded file, or null when Linie does not have it. */
  getContent(hash: string): Buffer | null {
    const row = this.#contentDatabase()
      .prepare('SELECT data FROM contents WHERE hash = ?')
      .get(hash);
    return row ? zstdDecompressSync(row.data as Uint8Array) : null;
  }

  /** Something downloaded earlier, by its id, or null when its content is no longer here. */
  getArtifact(id: string): Artifact | null {
    const tree = this.knownTree(id);
    if (tree === null) return null;
    const hasContent = this.#contentDatabase().prepare('SELECT 1 FROM contents WHERE hash = ?');
    for (const file of this.listFiles(tree)) if (!hasContent.get(file.hash)) return null;
    const row = this.#db.prepare('SELECT notes FROM artifacts WHERE id = ?').get(id);
    return { tree, notes: JSON.parse(row?.notes as string) };
  }

  /** The files of something downloaded at any time, even when only their results are left. */
  knownTree(id: string): string | null {
    const row = this.#db.prepare('SELECT tree FROM artifacts WHERE id = ?').get(id);
    return row ? (row.tree as string) : null;
  }

  /** The notes of something downloaded, by its tree. */
  notesOf(tree: string): unknown {
    const row = this.#db
      .prepare('SELECT notes FROM artifacts WHERE tree = ? ORDER BY rowid DESC LIMIT 1')
      .get(tree);
    return row ? JSON.parse(row.notes as string) : undefined;
  }

  /**
   * Keep something that was downloaded: its files, with their content, and
   * notes about it. The id must name this exact content, for example by a hash.
   */
  putArtifact(
    id: string,
    files: readonly { path: string; content: Buffer }[],
    notes: unknown,
  ): Artifact {
    const contents = this.#contentDatabase();
    const put = contents.prepare('INSERT OR IGNORE INTO contents (hash, data) VALUES (?, ?)');
    const now = Date.now();
    const leaves = new Map<string, TreeEntry>();
    const sizes = new Map<string, number>();
    transaction(contents, () => {
      for (const { path, content } of files) {
        const hash = digest('sha256', content);
        put.run(hash, zstdCompressSync(content));
        leaves.set(path, { name: path, kind: 'file', hash });
        sizes.set(hash, content.length);
      }
    });
    return transaction(this.#db, () => {
      const putFile = this.#db.prepare(
        'INSERT OR IGNORE INTO files (hash, size, first_seen_at) VALUES (?, ?, ?)',
      );
      for (const [hash, size] of sizes) putFile.run(hash, size, now);
      const tree = this.#putNested(leaves);
      this.#db
        .prepare('INSERT OR REPLACE INTO artifacts (id, tree, notes) VALUES (?, ?, ?)')
        .run(id, tree, JSON.stringify(notes));
      return { tree, notes };
    });
  }

  /** Put trees into folders, by path, and record the whole as a corpus's current state. */
  recordTrees(
    corpusId: string,
    trees: ReadonlyMap<string, string>,
    omissions: readonly Omission[],
  ): SnapshotOutcome {
    const leaves = [...trees].map(([path, hash]): [string, TreeEntry] => [
      path,
      { name: path, kind: 'folder', hash },
    ]);
    const root = transaction(this.#db, () => this.#putNested(new Map(leaves)));
    return this.recordTree(corpusId, root, omissions);
  }

  /** Record a stored tree as a corpus's current state. */
  recordTree(
    corpusId: string,
    root: string,
    omissions: readonly Omission[],
    /** Make a new snapshot even when nothing changed. */
    options: { always?: boolean } = {},
  ): SnapshotOutcome {
    return transaction(this.#db, () => {
      const size = this.#db.prepare('SELECT size FROM files WHERE hash = ?');
      let files = 0;
      let bytes = 0;
      for (const file of this.listFiles(root)) {
        files += 1;
        bytes += (size.get(file.hash)?.size as number | undefined) ?? 0;
      }
      const walk = { root, files, bytes, omissions: [...omissions] };
      return this.#recordSnapshot(corpusId, walk, options.always);
    });
  }

  /** Store the folders that lead to each path, and return the root. */
  #putNested(leaves: ReadonlyMap<string, TreeEntry>): string {
    const entries: TreeEntry[] = [];
    const below = new Map<string, Map<string, TreeEntry>>();
    for (const [path, leaf] of leaves) {
      const slash = path.indexOf('/');
      if (slash === -1) {
        entries.push({ ...leaf, name: path });
        continue;
      }
      const folder = path.slice(0, slash);
      const group = below.get(folder) ?? new Map<string, TreeEntry>();
      below.set(folder, group.set(path.slice(slash + 1), leaf));
    }
    for (const [name, group] of below) {
      // A file and a folder with one name cannot both exist on disk. The folder holds more.
      const clash = entries.findIndex((entry) => entry.name === name);
      if (clash !== -1) entries.splice(clash, 1);
      entries.push({ name, kind: 'folder', hash: this.#putNested(group) });
    }
    const tree = encodeTree(entries);
    this.#db
      .prepare('INSERT OR IGNORE INTO trees (hash, entries) VALUES (?, ?)')
      .run(tree.hash, tree.text);
    return tree.hash;
  }

  #contentDatabase(): DatabaseSync {
    this.#contents ??= openContentDatabase(join(this.#home, 'store', 'contents.db'));
    return this.#contents;
  }

  /** Record the current state of a folder. */
  async snapshotFolder(corpus: Corpus, options: SnapshotOptions = {}): Promise<SnapshotOutcome> {
    if (corpus.source.kind !== 'folder') throw new Error(`${corpus.name} is not a folder`);
    const getCache = this.#db.prepare(
      'SELECT files FROM folder_cache WHERE corpus_id = ? AND path = ?',
    );
    const putCache = this.#db.prepare(
      'INSERT OR REPLACE INTO folder_cache (corpus_id, path, files) VALUES (?, ?, ?)',
    );
    const unsavedCache = new Map<string, FolderCache>();
    const flushCache = () => {
      transaction(this.#db, () => {
        for (const [path, files] of unsavedCache) {
          putCache.run(corpus.id, path, JSON.stringify(files));
        }
      });
      unsavedCache.clear();
    };

    const treeExists = this.#db.prepare('SELECT 1 FROM trees WHERE hash = ?');
    const newTrees = new Map<string, NewTree>();

    const walk = await walkFolder({
      ...options,
      root: corpus.source.path,
      ignore: corpus.settings.ignore,
      linieHome: this.#home,
      loadCache: (path) => {
        const row = getCache.get(corpus.id, path);
        return row ? (JSON.parse(row.files as string) as FolderCache) : {};
      },
      saveCache: (path, files) => {
        unsavedCache.set(path, files);
        if (unsavedCache.size >= CACHE_BATCH) flushCache();
      },
      addTree: (entries, read) => {
        const tree = encodeTree(entries);
        if (!treeExists.get(tree.hash)) newTrees.set(tree.hash, { text: tree.text, entries: read });
        return tree.hash;
      },
    });
    flushCache();

    return transaction(this.#db, () => {
      this.#saveTrees(newTrees);
      return this.#recordSnapshot(corpus.id, walk);
    });
  }

  /** Newest first. */
  listSnapshots(corpusId: string): Snapshot[] {
    return this.#db
      .prepare('SELECT * FROM snapshots WHERE corpus_id = ? ORDER BY id DESC')
      .all(corpusId)
      .map(toSnapshot);
  }

  getSnapshot(id: number): Snapshot | null {
    const row = this.#db.prepare('SELECT * FROM snapshots WHERE id = ?').get(id);
    return row ? toSnapshot(row) : null;
  }

  latestSnapshot(corpusId: string): Snapshot | null {
    const row = this.#db
      .prepare('SELECT * FROM snapshots WHERE corpus_id = ? ORDER BY id DESC LIMIT 1')
      .get(corpusId);
    return row ? toSnapshot(row) : null;
  }

  /** The size of some content, and when it was first seen in any corpus. */
  fileFacts(hash: string): { bytes: number; firstSeenAt: number } | null {
    const row = this.#db.prepare('SELECT size, first_seen_at FROM files WHERE hash = ?').get(hash);
    return row ? { bytes: row.size as number, firstSeenAt: row.first_seen_at as number } : null;
  }

  /** The entries of one folder. */
  readFolder(tree: string): TreeEntry[] {
    return this.#readTree(tree);
  }

  /** Every file and link below a snapshot's root. */
  listFiles(root: string): Generator<SnapshotFile> {
    return listTree(this.#readTree, root);
  }

  diff(fromRoot: string, toRoot: string): FileChange[] {
    return diffTrees(this.#readTree, fromRoot, toRoot);
  }

  /** What a link names, as it is written there. */
  getLinkTarget(hash: string): string | null {
    const row = this.#db.prepare('SELECT target FROM links WHERE hash = ?').get(hash);
    return row ? (row.target as string) : null;
  }

  /** The stored result, or undefined when this exact analysis has not run. */
  getResult(key: ResultKey): unknown {
    // Asked once for every file, so preparing it each time would double the work.
    this.#selectResult ??= this.#db.prepare(
      `SELECT value FROM results
       WHERE subject = ? AND analyzer = ? AND version = ? AND settings = ?`,
    );
    const row = this.#selectResult.get(key.subject, key.analyzer, key.version, key.settings);
    return row ? JSON.parse(row.value as string) : undefined;
  }

  /** The newest result of any version, for content that can no longer be analyzed again. */
  getLatestResult(key: Omit<ResultKey, 'version'>): unknown {
    const row = this.#db
      .prepare(
        `SELECT value FROM results WHERE subject = ? AND analyzer = ? AND settings = ?
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(key.subject, key.analyzer, key.settings);
    return row ? JSON.parse(row.value as string) : undefined;
  }

  /** A result by everything but its subject, for answers whose settings name all they depend on. */
  findResult(key: Omit<ResultKey, 'subject'>): unknown {
    const row = this.#db
      .prepare('SELECT value FROM results WHERE analyzer = ? AND version = ? AND settings = ?')
      .get(key.analyzer, key.version, key.settings);
    return row ? JSON.parse(row.value as string) : undefined;
  }

  /** The newest result of one analyzer, whatever its version and settings. */
  getNewestResult(subject: string, analyzer: string): unknown {
    this.#selectNewestResult ??= this.#db.prepare(
      `SELECT value FROM results WHERE subject = ? AND analyzer = ?
       ORDER BY created_at DESC LIMIT 1`,
    );
    const row = this.#selectNewestResult.get(subject, analyzer);
    return row ? JSON.parse(row.value as string) : undefined;
  }

  /** Every result of one analyzer about some content, the newest first, and how each was made. */
  listResults(
    subject: string,
    analyzer: string,
  ): (Pick<ResultKey, 'version' | 'settings'> & { value: unknown })[] {
    this.#selectResults ??= this.#db.prepare(
      `SELECT version, settings, value FROM results WHERE subject = ? AND analyzer = ?
       ORDER BY created_at DESC`,
    );
    return this.#selectResults.all(subject, analyzer).map((row) => ({
      version: row.version as string,
      settings: row.settings as string,
      value: JSON.parse(row.value as string),
    }));
  }

  /**
   * Forget what some analyzers said about a corpus: about every file, link and folder in any of its
   * snapshots, and about each snapshot as a whole. Results belong to content, so a corpus with the
   * same content loses them too. Refused while a scan of the corpus runs. Returns how many went.
   */
  discardResults(corpusId: string, analyzers: readonly string[]): number {
    return transaction(this.#db, () => {
      const running = this.#db
        .prepare("SELECT 1 FROM scans WHERE corpus_id = ? AND state = 'running' AND updated_at > ?")
        .get(corpusId, Date.now() - SCAN_DEAD_AFTER_MS);
      if (running) throw new LinieError('A scan of this corpus is running');
      const { changes } = this.#db
        .prepare(
          `WITH RECURSIVE reach (kind, hash) AS (
             SELECT 'folder', root FROM snapshots WHERE corpus_id = ?
             UNION
             SELECT entry.value ->> 0, entry.value ->> 1
             FROM reach
             JOIN trees ON reach.kind = 'folder' AND trees.hash = reach.hash
             JOIN json_each(trees.entries) AS entry
           )
           DELETE FROM results
           WHERE analyzer IN (SELECT value FROM json_each(?))
             AND subject IN (SELECT hash FROM reach)`,
        )
        .run(corpusId, JSON.stringify(analyzers));
      return Number(changes);
    });
  }

  /** Save results together, which is far faster than one at a time. */
  putResults(results: readonly { key: ResultKey; value: unknown }[]): void {
    const now = Date.now();
    const put = this.#db.prepare(
      `INSERT OR REPLACE INTO results (subject, analyzer, version, settings, value, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    transaction(this.#db, () => {
      for (const { key, value } of results) {
        put.run(key.subject, key.analyzer, key.version, key.settings, JSON.stringify(value), now);
      }
    });
  }

  /**
   * Claim a corpus for scanning. Only one scan of a corpus runs at a time, across
   * every program using this store. A scan whose program died is marked as stopped.
   */
  startScan(corpusId: string, profile: ScanProfile): Scan {
    const now = Date.now();
    return transaction(this.#db, () => {
      const running = this.#db
        .prepare("SELECT updated_at FROM scans WHERE corpus_id = ? AND state = 'running'")
        .get(corpusId);
      if (running && now - (running.updated_at as number) < SCAN_DEAD_AFTER_MS) {
        throw new LinieError('A scan of this corpus is already running');
      }
      this.#db
        .prepare("UPDATE scans SET state = 'stopped' WHERE corpus_id = ? AND state = 'running'")
        .run(corpusId);
      const row = this.#db
        .prepare(
          `INSERT INTO scans (corpus_id, profile, state, started_at, updated_at)
           VALUES (?, ?, 'running', ?, ?) RETURNING *`,
        )
        .get(corpusId, profile, now, now);
      return toScan(row as Row);
    });
  }

  /** Record progress. This also shows other programs that the scan is alive. */
  updateScan(id: number, change: ScanUpdate): void {
    this.#db
      .prepare(
        `UPDATE scans SET updated_at = ?, snapshot_id = coalesce(?, snapshot_id),
           state = coalesce(?, state), done = coalesce(?, done), total = coalesce(?, total)
         WHERE id = ?`,
      )
      .run(
        Date.now(),
        change.snapshotId ?? null,
        change.state ?? null,
        change.done ?? null,
        change.total ?? null,
        id,
      );
  }

  latestScan(corpusId: string): Scan | null {
    const row = this.#db
      .prepare('SELECT * FROM scans WHERE corpus_id = ? ORDER BY id DESC LIMIT 1')
      .get(corpusId);
    return row ? toScan(row) : null;
  }

  /** Changes whenever a scan or a decision may have changed a corpus's findings. */
  findingsVersion(corpusId: string): string {
    const row = this.#db
      .prepare(
        `SELECT
           (SELECT max(id) || ':' || state || ':' || done FROM scans WHERE corpus_id = ?1) AS scan,
           (SELECT count(*) || ':' || coalesce(max(decided_at), 0) FROM triage
            WHERE corpus_id = ?1) AS triage,
           (SELECT count(*) || ':' || coalesce(max(created_at), 0) FROM results
            WHERE analyzer IN ('ai-assessment', 'ai-investigation')) AS assessments,
           (SELECT count(*) || ':' || coalesce(max(kept_at), 0) FROM answers
            WHERE corpus_id = ?1) AS answers`,
      )
      .get(corpusId);
    return `${row?.scan} ${row?.triage} ${row?.assessments} ${row?.answers}`;
  }

  /** Every decision the user made about findings in a corpus, by fingerprint. */
  listTriage(corpusId: string): Map<string, Triage> {
    const rows = this.#db.prepare('SELECT * FROM triage WHERE corpus_id = ?').all(corpusId);
    return new Map(
      rows.map((row) => [
        row.fingerprint as string,
        TriageSchema.parse({ state: row.state, note: row.note, decidedAt: row.decided_at }),
      ]),
    );
  }

  /** Record a decision about a finding, or take it back with null. */
  setTriage(corpusId: string, fingerprint: string, triage: Triage | null): void {
    if (triage) {
      this.#db
        .prepare(
          `INSERT OR REPLACE INTO triage (corpus_id, fingerprint, state, note, decided_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(corpusId, fingerprint, triage.state, triage.note, triage.decidedAt);
    } else {
      this.#db
        .prepare('DELETE FROM triage WHERE corpus_id = ? AND fingerprint = ?')
        .run(corpusId, fingerprint);
    }
  }

  /** Remember what a work list is about. Writing the same list again changes nothing. */
  putWorkList(corpusId: string, { id, writtenAt, findings }: WorkListRecord): void {
    this.#db
      .prepare(
        `INSERT OR IGNORE INTO work_lists (id, corpus_id, written_at, findings)
         VALUES (?, ?, ?, ?)`,
      )
      .run(id, corpusId, writtenAt, JSON.stringify(findings));
  }

  getWorkList(id: string): (WorkListRecord & { corpusId: string }) | null {
    const row = this.#db.prepare('SELECT * FROM work_lists WHERE id = ?').get(id);
    return row
      ? {
          id,
          corpusId: row.corpus_id as string,
          writtenAt: row.written_at as number,
          findings: HandedOutSchema.array().parse(JSON.parse(row.findings as string)),
        }
      : null;
  }

  /** What was said about findings in a corpus, the latest first. */
  listAnswers(corpusId: string): (Answer & { keptAt: number })[] {
    return this.#db
      .prepare('SELECT * FROM answers WHERE corpus_id = ? ORDER BY kept_at DESC, fingerprint')
      .all(corpusId)
      .map((row) => ({
        ...AnswerSchema.parse(JSON.parse(row.answer as string)),
        keptAt: row.kept_at as number,
      }));
  }

  /** Keep answers. A later one about the same finding takes the place of the one before. */
  putAnswers(corpusId: string, answers: readonly Answer[], keptAt: number): void {
    const put = this.#db.prepare(
      `INSERT OR REPLACE INTO answers (corpus_id, fingerprint, answer, kept_at)
       VALUES (?, ?, ?, ?)`,
    );
    transaction(this.#db, () => {
      for (const answer of answers) {
        const text = JSON.stringify(AnswerSchema.parse(answer));
        put.run(corpusId, answer.finding.fingerprint, text, keptAt);
      }
    });
  }

  /** Returns whether there was one. */
  removeAnswer(corpusId: string, fingerprint: string): boolean {
    const { changes } = this.#db
      .prepare('DELETE FROM answers WHERE corpus_id = ? AND fingerprint = ?')
      .run(corpusId, fingerprint);
    return Number(changes) > 0;
  }

  /** What the user said is OK in a corpus and everywhere, the latest first. */
  listAllowedWording(corpusId: string): Allowance[] {
    return this.#db
      .prepare(
        'SELECT * FROM wording_allowed WHERE corpus_id = ? OR corpus_id IS NULL ORDER BY id DESC',
      )
      .all(corpusId)
      .map((row) =>
        AllowanceSchema.parse({
          id: row.id,
          scope: row.corpus_id === null ? 'everywhere' : row.text === null ? 'project' : 'text',
          term: row.term,
          text: row.text,
          since: row.allowed_at,
        }),
      );
  }

  /** Remember that some wording is OK, in one corpus or, without one, in all. */
  allowWording(corpusId: string | null, term: string | null, text: string | null): void {
    transaction(this.#db, () => {
      const known = this.#db
        .prepare('SELECT 1 FROM wording_allowed WHERE corpus_id IS ? AND term IS ? AND text IS ?')
        .get(corpusId, term, text);
      if (known) return;
      this.#db
        .prepare(
          'INSERT INTO wording_allowed (corpus_id, term, text, allowed_at) VALUES (?, ?, ?, ?)',
        )
        .run(corpusId, term, text, Date.now());
    });
  }

  /** Take that back. */
  disallowWording(id: number): void {
    this.#db.prepare('DELETE FROM wording_allowed WHERE id = ?').run(id);
  }

  readonly #readTree = (hash: string): TreeEntry[] => {
    const row = this.#db.prepare('SELECT entries FROM trees WHERE hash = ?').get(hash);
    if (!row) throw new Error(`The store has no tree ${hash}`);
    return decodeTree(row.entries as string);
  };

  #saveTrees(trees: ReadonlyMap<string, NewTree>): void {
    const now = Date.now();
    const putTree = this.#db.prepare('INSERT OR IGNORE INTO trees (hash, entries) VALUES (?, ?)');
    const putFile = this.#db.prepare(
      'INSERT OR IGNORE INTO files (hash, size, first_seen_at) VALUES (?, ?, ?)',
    );
    const putLink = this.#db.prepare('INSERT OR IGNORE INTO links (hash, target) VALUES (?, ?)');
    for (const [hash, tree] of trees) {
      putTree.run(hash, tree.text);
      for (const entry of tree.entries) {
        if (entry.kind === 'file') putFile.run(entry.hash, entry.size, now);
        else putLink.run(entry.hash, entry.target);
      }
    }
  }

  #recordSnapshot(corpusId: string, walk: Walk, always = false): SnapshotOutcome {
    const now = Date.now();
    const omissions = JSON.stringify(walk.omissions);
    const previous = this.latestSnapshot(corpusId);
    const isSame = previous?.root === walk.root && JSON.stringify(previous.omissions) === omissions;
    if (isSame && !always) {
      this.#db.prepare('UPDATE snapshots SET checked_at = ? WHERE id = ?').run(now, previous.id);
      return { snapshot: { ...previous, checkedAt: now }, changed: false };
    }
    const row = this.#db
      .prepare(
        `INSERT INTO snapshots
           (corpus_id, root, parent_id, created_at, checked_at, files, bytes, omissions)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .get(corpusId, walk.root, previous?.id ?? null, now, now, walk.files, walk.bytes, omissions);
    return { snapshot: toSnapshot(row as Row), changed: true };
  }

  /** Delete everything that no remaining snapshot or lasting artifact can reach. */
  #prune(): void {
    this.#reach('reachable', 'SELECT root FROM snapshots');
    this.#reach(
      'known',
      `SELECT root FROM snapshots
       UNION SELECT tree FROM artifacts WHERE id GLOB '${LASTING_ARTIFACTS}'`,
    );
    this.#db.exec(`
      DELETE FROM trees WHERE hash NOT IN (SELECT hash FROM known);
      DELETE FROM files WHERE hash NOT IN (SELECT hash FROM known);
      DELETE FROM links WHERE hash NOT IN (SELECT hash FROM known);
      DELETE FROM results WHERE subject NOT IN (SELECT hash FROM known);
      DELETE FROM artifacts WHERE tree NOT IN (SELECT hash FROM known);
      DROP TABLE known;
    `);
  }

  /** List everything below some root folders, and all attached files, in a temporary table. */
  #reach(table: string, roots: string): void {
    this.#db.exec(`
      DROP TABLE IF EXISTS temp.${table};
      CREATE TEMP TABLE ${table} (hash TEXT PRIMARY KEY) WITHOUT ROWID;
      INSERT INTO ${table}
        WITH RECURSIVE reach (kind, hash) AS (
          SELECT 'folder', root FROM (${roots})
          UNION
          SELECT entry.value ->> 0, entry.value ->> 1
          FROM reach
          JOIN trees ON reach.kind = 'folder' AND trees.hash = reach.hash
          JOIN json_each(trees.entries) AS entry
        )
        SELECT DISTINCT hash FROM reach;
      INSERT OR IGNORE INTO ${table} SELECT hash FROM investigation_files;
    `);
  }

  /** Forget content that belonged only to what was just pruned. */
  #pruneContents(): void {
    const contents = this.#contentDatabase();
    const known = this.#db.prepare('SELECT 1 FROM reachable WHERE hash = ?');
    const remove = contents.prepare('DELETE FROM contents WHERE hash = ?');
    const all = contents.prepare('SELECT hash FROM contents').all();
    transaction(contents, () => {
      for (const { hash } of all) if (!known.get(hash as string)) remove.run(hash as string);
    });
    this.#db.exec('DROP TABLE reachable');
  }
}

function toInvestigation(row: Row): Omit<InvestigationRow, 'turns'> {
  return {
    id: row.id as string,
    corpusId: row.corpus_id as string,
    createdAt: row.created_at as number,
    updatedAt: row.updated_at as number,
    record: JSON.parse(row.record as string),
  };
}

function toCorpus(row: Row): Corpus {
  return CorpusSchema.parse({
    id: row.id,
    name: row.name,
    source: JSON.parse(row.source as string),
    settings: JSON.parse(row.settings as string),
    createdAt: row.created_at,
  });
}

function toScan(row: Row): Scan {
  const scan = ScanSchema.parse({
    id: row.id,
    corpusId: row.corpus_id,
    snapshotId: row.snapshot_id,
    profile: row.profile,
    state: row.state,
    done: row.done,
    total: row.total,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
  });
  const died = scan.state === 'running' && Date.now() - scan.updatedAt >= SCAN_DEAD_AFTER_MS;
  return died ? { ...scan, state: 'stopped' } : scan;
}

function toSnapshot(row: Row): Snapshot {
  return SnapshotSchema.parse({
    id: row.id,
    corpusId: row.corpus_id,
    root: row.root,
    parentId: row.parent_id,
    createdAt: row.created_at,
    checkedAt: row.checked_at,
    files: row.files,
    bytes: row.bytes,
    omissions: JSON.parse(row.omissions as string),
  });
}
