import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** One entry per schema version, applied in order. Never edit a released one. */
const MIGRATIONS = [
  `
  CREATE TABLE corpora (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL,
    settings TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;

  -- Content seen in any corpus. The content itself is not stored here.
  CREATE TABLE files (
    hash TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    first_seen_at INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE links (
    hash TEXT PRIMARY KEY,
    target TEXT NOT NULL
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE trees (
    hash TEXT PRIMARY KEY,
    entries TEXT NOT NULL
  ) STRICT;

  -- Things that were downloaded and unpacked, by a name that fixes their content.
  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY,
    tree TEXT NOT NULL,
    notes TEXT NOT NULL
  ) STRICT;

  CREATE TABLE snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    corpus_id TEXT NOT NULL REFERENCES corpora (id) ON DELETE CASCADE,
    root TEXT NOT NULL,
    parent_id INTEGER REFERENCES snapshots (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    checked_at INTEGER NOT NULL,
    files INTEGER NOT NULL,
    bytes INTEGER NOT NULL,
    omissions TEXT NOT NULL
  ) STRICT;
  CREATE INDEX snapshots_by_corpus ON snapshots (corpus_id, id);

  -- What each folder looked like on disk when its files were last hashed.
  CREATE TABLE folder_cache (
    corpus_id TEXT NOT NULL REFERENCES corpora (id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    files TEXT NOT NULL,
    PRIMARY KEY (corpus_id, path)
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE results (
    subject TEXT NOT NULL,
    analyzer TEXT NOT NULL,
    version TEXT NOT NULL,
    settings TEXT NOT NULL,
    value TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (subject, analyzer, version, settings)
  ) STRICT;

  CREATE INDEX results_by_analyzer ON results (analyzer, version, settings);

  CREATE TABLE scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    corpus_id TEXT NOT NULL REFERENCES corpora (id) ON DELETE CASCADE,
    snapshot_id INTEGER REFERENCES snapshots (id) ON DELETE SET NULL,
    profile TEXT NOT NULL,
    state TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL,
    -- Refreshed while the scan runs. A running scan that stops doing so has died.
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX scans_by_corpus ON scans (corpus_id, id);

  -- The user's decisions about findings.
  CREATE TABLE triage (
    corpus_id TEXT NOT NULL REFERENCES corpora (id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    state TEXT NOT NULL,
    note TEXT NOT NULL,
    decided_at INTEGER NOT NULL,
    PRIMARY KEY (corpus_id, fingerprint)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  UPDATE scans SET profile = 'summary' WHERE profile = 'standard';
  UPDATE scans SET profile = 'project' WHERE profile = 'comprehensive';
  `,
  `
  UPDATE scans SET profile = 'core' WHERE profile = 'summary';
  `,
  `
  -- Unreleased builds made these tables as version 2, without the new names of profiles above.
  -- So this has to work for data that already has them.

  -- Conversations with a model about a corpus. The engine writes the records.
  CREATE TABLE IF NOT EXISTS investigations (
    id TEXT PRIMARY KEY,
    corpus_id TEXT NOT NULL REFERENCES corpora (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    record TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS investigations_by_corpus ON investigations (corpus_id, updated_at);

  -- Each turn, with what it added to the conversation, compressed.
  CREATE TABLE IF NOT EXISTS investigation_turns (
    investigation_id TEXT NOT NULL REFERENCES investigations (id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL,
    record TEXT NOT NULL,
    transcript BLOB NOT NULL,
    PRIMARY KEY (investigation_id, ordinal)
  ) STRICT, WITHOUT ROWID;

  -- Files a person attached. Their content is in contents.db, as that of downloads is.
  CREATE TABLE IF NOT EXISTS investigation_files (
    investigation_id TEXT NOT NULL REFERENCES investigations (id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    PRIMARY KEY (investigation_id, hash)
  ) STRICT, WITHOUT ROWID;

  UPDATE scans SET profile = 'core' WHERE profile = 'standard';
  UPDATE scans SET profile = 'project' WHERE profile = 'comprehensive';
  `,
  `
  -- Wording that the user said is OK, by what is written and not by where.
  CREATE TABLE wording_allowed (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Without one, it is OK in every corpus.
    corpus_id TEXT REFERENCES corpora (id) ON DELETE CASCADE,
    term TEXT,
    text TEXT,
    allowed_at INTEGER NOT NULL,
    CHECK (term IS NOT NULL OR text IS NOT NULL)
  ) STRICT;
  CREATE INDEX wording_allowed_by_corpus ON wording_allowed (corpus_id);
  `,
  `
  -- Work lists that Linie wrote. By the time the answers come back, the code has changed and the
  -- findings with it, so this keeps what each list was about.
  CREATE TABLE work_lists (
    id TEXT PRIMARY KEY,
    corpus_id TEXT NOT NULL REFERENCES corpora (id) ON DELETE CASCADE,
    written_at INTEGER NOT NULL,
    findings TEXT NOT NULL
  ) STRICT;
  CREATE INDEX work_lists_by_corpus ON work_lists (corpus_id);

  -- What whoever worked on a finding says about it, once the user said to keep that. Apart from
  -- triage, which only the user decides.
  CREATE TABLE answers (
    corpus_id TEXT NOT NULL REFERENCES corpora (id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    answer TEXT NOT NULL,
    kept_at INTEGER NOT NULL,
    PRIMARY KEY (corpus_id, fingerprint)
  ) STRICT, WITHOUT ROWID;
  `,
];

/**
 * Content that exists nowhere else on disk. It is compressed inside a database
 * of its own, because loose copies of hostile files could be run by accident,
 * and antivirus software would remove them in the middle of a scan.
 */
export function openContentDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path, { timeout: 10_000 });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS contents (hash TEXT PRIMARY KEY, data BLOB NOT NULL) STRICT;
  `);
  return db;
}

export function openDatabase(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path, { timeout: 10_000 });
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
  transaction(db, () => migrate(db));
  return db;
}

function migrate(db: DatabaseSync): void {
  const { user_version: current } = db.prepare('PRAGMA user_version').get() as {
    user_version: number;
  };
  if (current > MIGRATIONS.length) {
    throw new Error('This data was written by a newer version of Linie. Update Linie to open it.');
  }
  for (const sql of MIGRATIONS.slice(current)) db.exec(sql);
  if (current < MIGRATIONS.length) db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
}

/** Run `work` in one write transaction. It must not be asynchronous. */
export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
