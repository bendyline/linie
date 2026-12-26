import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from './database.ts';

let scratch: string;
let path: string;

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'linie-database-'));
  path = join(scratch, 'store.db');
});
afterEach(() => rmSync(scratch, { recursive: true, force: true }));

/** Data as an unreleased build left it, opened again. */
function reopen(version: number, before: string) {
  const old = openDatabase(path);
  old.exec(`
    INSERT INTO corpora VALUES ('c', 'app', '{}', '{}', 1);
    ${before}
    -- Made by later versions.
    DROP TABLE wording_allowed;
    DROP TABLE work_lists;
    DROP TABLE answers;
    PRAGMA user_version = ${version};
  `);
  old.close();
  const db = openDatabase(path);
  const profiles = db.prepare('SELECT profile FROM scans ORDER BY id').all();
  const investigations = db.prepare('SELECT id FROM investigations').all();
  db.close();
  return {
    profiles: profiles.map(({ profile }) => profile),
    investigations: investigations.map(({ id }) => id),
  };
}

const scanned = (...profiles: string[]) =>
  profiles
    .map(
      (profile) =>
        `INSERT INTO scans (corpus_id, profile, state, started_at, updated_at)
         VALUES ('c', '${profile}', 'done', 1, 1);`,
    )
    .join('\n');

describe('data from an unreleased build', () => {
  it('keeps its conversations, and gets the new names of profiles', () => {
    const conversation = "INSERT INTO investigations VALUES ('i', 'c', 1, 1, '{}');";
    const before = conversation + scanned('light', 'standard', 'comprehensive');
    expect(reopen(2, before)).toEqual({
      profiles: ['light', 'core', 'project'],
      investigations: ['i'],
    });
  });

  it('gets the tables for conversations when it has only the new names', () => {
    const before = `
      DROP TABLE investigation_files;
      DROP TABLE investigation_turns;
      DROP TABLE investigations;
      ${scanned('core', 'full')}`;
    expect(reopen(3, before)).toEqual({ profiles: ['core', 'full'], investigations: [] });
  });
});
