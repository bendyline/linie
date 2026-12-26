import { spawn } from 'node:child_process';
import { hash } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Answer, Corpus, HandedOut } from '@bendyline/linie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContentStore } from './index.ts';

let scratch: string;
let folder: string;
let store: ContentStore;

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'linie-store-')));
  folder = join(scratch, 'project');
  mkdirSync(folder);
  store = new ContentStore(join(scratch, 'home'));
});

afterEach(() => {
  store.close();
  rmSync(scratch, { recursive: true, force: true });
});

function write(files: Record<string, string | Uint8Array>, root = folder): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

function addCorpus(path = folder, ignore: string[] = [], into = store): Corpus {
  return into.addCorpus({ name: path, source: { kind: 'folder', path }, settings: { ignore } });
}

const paths = (root: string) => [...store.listFiles(root)].map((file) => file.path);

describe('snapshotFolder', () => {
  it('gives the same files the same hash on every system', async () => {
    write({
      'README.md': '# Hi\r\n',
      'src/index.ts': 'export {};\n',
      'src/größe/日本.txt': 'ünï',
      'data.bin': new Uint8Array([0, 1, 2, 255]),
      'empty.txt': '',
    });
    mkdirSync(join(folder, 'empty-folder'));
    const { snapshot } = await store.snapshotFolder(addCorpus());
    // Never update this value to make the test pass: it would orphan stored history.
    expect(snapshot.root).toBe('4ab66c77100755a39e174ba78db216acdf6543c69241cd9f63bcf51e4d8518d4');
    expect(snapshot).toMatchObject({ files: 5, bytes: 26, omissions: [], parentId: null });
  });

  it('hashes a file larger than one read', async () => {
    const content = new Uint8Array(2.5 * 1024 * 1024).fill(7);
    write({ big: content });
    const { snapshot } = await store.snapshotFolder(addCorpus());
    expect([...store.listFiles(snapshot.root)]).toEqual([
      { path: 'big', kind: 'file', hash: hash('sha256', content) },
    ]);
  });

  it('returns the same snapshot when nothing changed', async () => {
    write({ a: '1' });
    const corpus = addCorpus();
    const first = await store.snapshotFolder(corpus);
    const second = await store.snapshotFolder(corpus);
    expect(first.changed).toBe(true);
    expect(second.changed).toBe(false);
    expect(second.snapshot.id).toBe(first.snapshot.id);
    expect(store.listSnapshots(corpus.id)).toHaveLength(1);
  });

  it('links each new snapshot to the one before it', async () => {
    write({ a: '1', b: '2' });
    const corpus = addCorpus();
    const first = await store.snapshotFolder(corpus);
    write({ a: 'one' });
    unlinkSync(join(folder, 'b'));
    const second = await store.snapshotFolder(corpus);
    expect(second.snapshot.parentId).toBe(first.snapshot.id);
    expect(store.diff(first.snapshot.root, second.snapshot.root)).toMatchObject([
      { type: 'modified', path: 'a' },
      { type: 'removed', path: 'b' },
    ]);
  });

  it('notices a change that hides behind the old size and modified time', async () => {
    write({ a: 'safe' });
    const corpus = addCorpus();
    await sleep(2100); // Older than the timestamp slack, so the cache is used.
    await store.snapshotFolder(corpus);
    const { atime, mtime } = statSync(join(folder, 'a'));
    write({ a: 'evil' });
    utimesSync(join(folder, 'a'), atime, mtime);
    expect((await store.snapshotFolder(corpus)).changed).toBe(true);
  });

  it('records what it leaves out', async () => {
    write({
      'index.js': '1',
      'node_modules/dep/index.js': '2',
      'packages/a/node_modules/dep/index.js': '3',
      'build/out.js': '4',
      'src/build/keep.js': '5',
      '.git/config': '6',
      '.git/hooks/pre-commit': '7',
      '.git/hooks/lib/run.sh': '8',
      '.git/hooks/pre-push.sample': '9',
      '.git/info/exclude': '10',
      '.git/objects/ab/cdef': '11',
      'docs/hooks/pre-push.sample': '12',
    });
    const { snapshot } = await store.snapshotFolder(addCorpus(folder, ['node_modules', 'build']));
    expect(paths(snapshot.root)).toEqual([
      '.git/config',
      '.git/hooks/lib/run.sh',
      '.git/hooks/pre-commit',
      'docs/hooks/pre-push.sample',
      'index.js',
    ]);
    expect(snapshot.omissions).toEqual([
      { path: '.git', reason: 'git-internals' },
      { path: 'build', reason: 'ignored' },
      { path: 'node_modules', reason: 'ignored' },
      { path: 'packages/a/node_modules', reason: 'ignored' },
      { path: 'src/build', reason: 'ignored' },
    ]);
  });

  it('keeps the settings and hooks of worktrees and submodules, whatever they are named', async () => {
    const lib = '.git/modules/vendor/lib';
    write({
      '.git/HEAD': '1',
      '.git/config.worktree': '2',
      '.git/worktrees/app/HEAD': '3',
      '.git/worktrees/app/config.worktree': '4',
      '.git/worktrees/app/commondir': '../..',
      '.git/worktrees/app/index': '5',
      // This name has a folder of its own for each part.
      [`${lib}/HEAD`]: '6',
      [`${lib}/config`]: '7',
      [`${lib}/hooks/post-checkout`]: '8',
      [`${lib}/hooks/post-checkout.sample`]: '9',
      [`${lib}/objects/ab/cdef`]: '10',
      [`${lib}/refs/heads/config`]: '11',
      [`${lib}/modules/deep/HEAD`]: '12',
      [`${lib}/modules/deep/config`]: '13',
      // These are submodules, and not the hooks or storage of a repository.
      '.git/modules/hooks/HEAD': '14',
      '.git/modules/hooks/config': '15',
      '.git/modules/hooks/index': '16',
      '.git/modules/objects/HEAD': '17',
      '.git/modules/objects/config': '18',
      // Git sees no repository here.
      '.git/modules/gone/config': '19',
    });
    const { snapshot } = await store.snapshotFolder(addCorpus());
    expect(paths(snapshot.root).sort()).toEqual([
      '.git/config.worktree',
      '.git/modules/hooks/config',
      '.git/modules/objects/config',
      `${lib}/config`,
      `${lib}/hooks/post-checkout`,
      `${lib}/modules/deep/config`,
      '.git/worktrees/app/commondir',
      '.git/worktrees/app/config.worktree',
    ]);
    expect(snapshot.omissions).toEqual([{ path: '.git', reason: 'git-internals' }]);
  });

  it('does not let a stray file hide the submodules or hooks of a repository', async () => {
    write({
      '.git/modules/HEAD': '1',
      '.git/modules/lib/HEAD': '2',
      '.git/modules/lib/config': '3',
      '.git/hooks/HEAD': '4',
      '.git/hooks/pre-commit': '5',
    });
    const { snapshot } = await store.snapshotFolder(addCorpus());
    expect(paths(snapshot.root).sort()).toEqual([
      '.git/hooks/HEAD',
      '.git/hooks/pre-commit',
      '.git/modules/lib/config',
    ]);
  });

  it('matches an ignore rule with a slash only at that path', async () => {
    write({ 'a/out/x': '1', 'b/out/x': '2' });
    const { snapshot } = await store.snapshotFolder(addCorpus(folder, ['a/out']));
    expect(paths(snapshot.root)).toEqual(['b/out/x']);
  });

  it("leaves out Linie's own data when it is inside the folder", async () => {
    write({ project: 'x' }, join(scratch, 'elsewhere'));
    const { snapshot } = await store.snapshotFolder(addCorpus(scratch));
    expect(paths(snapshot.root)).toEqual(['elsewhere/project']);
    expect(snapshot.omissions).toEqual([{ path: 'home', reason: 'linie-data' }]);
  });

  it('records a link to a folder without following it', async () => {
    write({ 'secret.txt': 'outside' }, join(scratch, 'outside'));
    // A junction is the one kind of link Windows lets every user create.
    symlinkSync(join(scratch, 'outside'), join(folder, 'link'), 'junction');
    const { snapshot } = await store.snapshotFolder(addCorpus());
    const files = [...store.listFiles(snapshot.root)];
    expect(files).toMatchObject([{ path: 'link', kind: 'link' }]);
    expect(store.getLinkTarget(files[0]?.hash ?? '')).toContain('/outside');
    expect(store.getLinkTarget('gone')).toBeNull();
  });

  it('fails when the folder is gone, and keeps the last snapshot', async () => {
    write({ a: '1' });
    const corpus = addCorpus();
    const { snapshot } = await store.snapshotFolder(corpus);
    rmSync(folder, { recursive: true });
    await expect(store.snapshotFolder(corpus)).rejects.toThrow('ENOENT');
    expect(store.latestSnapshot(corpus.id)?.id).toBe(snapshot.id);
  });

  it('stops when asked to', async () => {
    write(Object.fromEntries(Array.from({ length: 100 }, (_, n) => [`f${n}/x`, 'x'])));
    const corpus = addCorpus();
    const stop = new AbortController();
    const running = store.snapshotFolder(corpus, {
      signal: stop.signal,
      onProgress: () => stop.abort(),
    });
    await expect(running).rejects.toThrow('abort');
    expect(store.latestSnapshot(corpus.id)).toBeNull();
  });

  it('continues from where a killed scan stopped', async () => {
    write(Object.fromEntries(Array.from({ length: 2000 }, (_, n) => [`f${n}/x`, String(n)])));
    const corpus = addCorpus();
    await sleep(2100);

    const script = `
      import { ContentStore } from '@bendyline/linie-store';
      const store = new ContentStore(${JSON.stringify(join(scratch, 'home'))});
      await store.snapshotFolder(store.listCorpora()[0], {
        onProgress: (files) => { if (files >= 600) process.kill(process.pid, 'SIGKILL'); },
      });`;
    const child = spawn(
      process.execPath,
      ['--conditions=@bendyline/source', '--input-type=module', '--eval', script],
      { cwd: join(import.meta.dirname, '..', '..', 'engine'), stdio: 'inherit' },
    );
    await once(child, 'exit');
    expect(store.latestSnapshot(corpus.id)).toBeNull();
    const db = new DatabaseSync(join(scratch, 'home', 'store', 'store.db'), { readOnly: true });
    const cached = db.prepare('SELECT count(*) AS folders FROM folder_cache').get();
    db.close();
    expect(cached?.folders).toBeGreaterThanOrEqual(400);

    const resumed = await store.snapshotFolder(corpus);
    const fresh = new ContentStore(join(scratch, 'fresh-home'));
    const clean = await fresh.snapshotFolder(addCorpus(folder, [], fresh));
    fresh.close();
    expect(resumed.snapshot.root).toBe(clean.snapshot.root);
    expect(resumed.snapshot.files).toBe(2000);
  });
});

describe('removeCorpus', () => {
  it('deletes what only that corpus used, and keeps what others share', async () => {
    const otherFolder = join(scratch, 'other');
    write({ shared: 'same', mine: 'only here' });
    write({ shared: 'same' }, otherFolder);
    const corpus = addCorpus();
    const other = addCorpus(otherFolder);
    const { snapshot } = await store.snapshotFolder(corpus);
    const kept = await store.snapshotFolder(other);

    const key = (subject: string) => ({ subject, analyzer: 'a', version: '1', settings: '' });
    const files = new Map([...store.listFiles(snapshot.root)].map((f) => [f.path, f.hash]));
    const mine = files.get('mine') ?? '';
    const shared = files.get('shared') ?? '';
    store.putResults([
      { key: key(mine), value: 'private' },
      { key: key(shared), value: 'shared' },
    ]);

    store.removeCorpus(corpus.id);
    expect(store.listCorpora()).toEqual([other]);
    expect(store.getResult(key(mine))).toBeUndefined();
    expect(store.getResult(key(shared))).toBe('shared');
    expect(() => paths(snapshot.root)).toThrow('no tree');
    expect(paths(kept.snapshot.root)).toEqual(['shared']);
  });
});

describe('artifacts', () => {
  const files = (...entries: [string, string][]) =>
    entries.map(([path, content]) => ({ path, content: Buffer.from(content) }));

  it('keep their content, and give it back', () => {
    const artifact = store.putArtifact('x@1', files(['lib/a.js', 'one'], ['b.js', 'two']), [
      'note',
    ]);
    expect(store.getArtifact('x@1')).toEqual(artifact);
    expect(store.getArtifact('x@2')).toBeNull();
    const listed = [...store.listFiles(artifact.tree)];
    expect(listed.map((file) => file.path)).toEqual(['b.js', 'lib/a.js']);
    expect(store.getContent(listed[1]?.hash ?? '')?.toString()).toBe('one');
    expect(store.getContent('0'.repeat(64))).toBeNull();
  });

  it('have the same tree as the same files in a folder', async () => {
    write({ 'lib/a.js': 'one', 'b.js': 'two' });
    const { snapshot } = await store.snapshotFolder(addCorpus());
    const artifact = store.putArtifact('x', files(['b.js', 'two'], ['lib/a.js', 'one']), null);
    expect(artifact.tree).toBe(snapshot.root);
  });

  it('can be put together into one corpus, and are forgotten with it', () => {
    const corpus = addCorpus();
    const a = store.putArtifact('a', files(['index.js', 'a']), null);
    const b = store.putArtifact('b', files(['index.js', 'b']), null);
    const trees = new Map([
      ['a@1', a.tree],
      ['@scope/b@1', b.tree],
    ]);
    const missing = { path: 'c@1', reason: 'not-downloaded', detail: 'gone' } as const;
    const { snapshot } = store.recordTrees(corpus.id, trees, [missing]);
    expect(paths(snapshot.root)).toEqual(['@scope/b@1/index.js', 'a@1/index.js']);
    expect(snapshot).toMatchObject({ files: 2, bytes: 2, omissions: [missing] });
    expect(store.recordTrees(corpus.id, trees, [missing]).changed).toBe(false);

    const [file] = [...store.listFiles(snapshot.root)];
    store.removeCorpus(corpus.id);
    expect(store.getArtifact('a')).toBeNull();
    expect(store.getContent(file?.hash ?? '')).toBeNull();
  });

  it('survive the removal of another corpus while a scan is still collecting them', () => {
    const other = addCorpus(join(scratch, 'other'));
    const corpus = addCorpus();
    const scan = store.startScan(corpus.id, 'light');
    const artifact = store.putArtifact('a', files(['index.js', 'a']), null);
    store.removeCorpus(other.id);
    expect(paths(artifact.tree)).toEqual(['index.js']);
    store.updateScan(scan.id, { state: 'done' });
  });

  it('cope with a file and a folder of the same name', () => {
    const artifact = store.putArtifact('a', files(['x', 'file'], ['x/y', 'below']), null);
    expect(paths(artifact.tree)).toEqual(['x/y']);
  });
});

describe('investigations', () => {
  const row = (id: string, corpusId: string, record: unknown = { title: id }) => ({
    id,
    corpusId,
    createdAt: 1,
    updatedAt: 2,
    record,
  });

  it('keep their turns, in order, when the record changes', () => {
    const corpus = addCorpus();
    store.putInvestigation(row('one-investigation', corpus.id));
    store.putInvestigationTurn('one-investigation', 1, { said: 'second' }, [{ role: 'user' }]);
    store.putInvestigationTurn('one-investigation', 0, { said: 'first' }, []);
    store.putInvestigationTurn('one-investigation', 1, { said: 'second, done' }, [{ n: 2 }]);
    store.putInvestigation({ ...row('one-investigation', corpus.id), updatedAt: 9, record: 'new' });

    expect(store.getInvestigation('one-investigation')).toEqual({
      ...row('one-investigation', corpus.id, 'new'),
      updatedAt: 9,
      turns: [{ said: 'first' }, { said: 'second, done' }],
    });
    expect(store.investigationTranscripts('one-investigation')).toEqual([[], [{ n: 2 }]]);
    expect(store.getInvestigation('another-one')).toBeNull();
  });

  it('are listed by corpus, the latest first', () => {
    const corpus = addCorpus();
    const other = addCorpus(join(scratch, 'other'));
    store.putInvestigation({ ...row('older-one', corpus.id), updatedAt: 1 });
    store.putInvestigation({ ...row('newer-one', corpus.id), updatedAt: 5 });
    store.putInvestigation(row('elsewhere', other.id));
    expect(store.listInvestigations(corpus.id).map(({ id }) => id)).toEqual([
      'newer-one',
      'older-one',
    ]);
  });

  it('keep attached files while one of them has it, and then forget them', () => {
    const corpus = addCorpus();
    const other = addCorpus(join(scratch, 'other'));
    store.putInvestigation(row('first-one', corpus.id));
    store.putInvestigation(row('second-one', corpus.id));
    const log = store.attachFile('first-one', Buffer.from('GET /export?user=1'));
    expect(store.attachFile('second-one', Buffer.from('GET /export?user=1'))).toBe(log);

    // Pruning after another corpus goes does not take what investigations hold.
    store.removeCorpus(other.id);
    expect(store.getContent(log)?.toString()).toBe('GET /export?user=1');
    store.detachFile('first-one', log);
    expect(store.getContent(log)).not.toBeNull();
    store.removeInvestigation('second-one');
    expect(store.getContent(log)).toBeNull();
  });

  it('go with their corpus, and so does what they had', () => {
    const corpus = addCorpus();
    store.putInvestigation(row('doomed-one', corpus.id));
    store.putInvestigationTurn('doomed-one', 0, {}, []);
    const log = store.attachFile('doomed-one', Buffer.from('a log'));
    store.removeCorpus(corpus.id);
    expect(store.getInvestigation('doomed-one')).toBeNull();
    expect(store.getContent(log)).toBeNull();
  });
});

describe('discardResults', () => {
  it('forgets what some analyzers said about all that a corpus held, wherever else it is', async () => {
    const otherFolder = join(scratch, 'other');
    write({ 'src/old': 'gone since', shared: 'same' });
    write({ shared: 'same', theirs: 'only there' }, otherFolder);
    const corpus = addCorpus();
    const other = addCorpus(otherFolder);
    const first = await store.snapshotFolder(corpus);
    unlinkSync(join(folder, 'src/old'));
    write({ 'src/new': 'new' });
    const { snapshot } = await store.snapshotFolder(corpus);
    const theirs = await store.snapshotFolder(other);

    const hashes = (root: string) =>
      Object.fromEntries([...store.listFiles(root)].map((file) => [file.path, file.hash]));
    const { 'src/old': old = '' } = hashes(first.snapshot.root);
    const { 'src/new': added = '', shared = '' } = hashes(snapshot.root);
    const { theirs: only = '' } = hashes(theirs.snapshot.root);
    const key = (subject: string, analyzer = 'checks') => ({
      subject,
      analyzer,
      version: '1',
      settings: '',
    });
    const subjects = [old, added, shared, only, snapshot.root, theirs.snapshot.root];
    store.putResults([
      ...subjects.map((subject) => ({ key: key(subject), value: 1 })),
      { key: key(added, 'conversation'), value: 1 },
    ]);

    expect(store.discardResults(corpus.id, ['checks', 'unused'])).toBe(4);
    // Earlier snapshots, the snapshot as a whole, and content that another corpus shares.
    for (const subject of [old, added, shared, snapshot.root]) {
      expect(store.getResult(key(subject))).toBeUndefined();
    }
    expect(store.getResult(key(added, 'conversation'))).toBe(1);
    expect(store.getResult(key(only))).toBe(1);
    expect(store.getResult(key(theirs.snapshot.root))).toBe(1);
    expect(paths(snapshot.root)).toEqual(['shared', 'src/new']);
  });

  it('is refused while a scan of the corpus runs', () => {
    const corpus = addCorpus();
    const scan = store.startScan(corpus.id, 'light');
    expect(() => store.discardResults(corpus.id, ['checks'])).toThrow('is running');
    store.updateScan(scan.id, { state: 'done' });
    expect(store.discardResults(corpus.id, ['checks'])).toBe(0);
  });
});

describe('results', () => {
  it('are reused only for the same analysis', () => {
    const key = { subject: 'h', analyzer: 'secrets', version: '1', settings: 'rules-1' };
    store.putResults([{ key, value: { found: ['x'] } }]);
    expect(store.getResult(key)).toEqual({ found: ['x'] });
    for (const other of [
      { subject: 'i' },
      { analyzer: 'unicode' },
      { version: '2' },
      { settings: 'rules-2' },
    ]) {
      expect(store.getResult({ ...key, ...other })).toBeUndefined();
    }
  });
});

describe('work lists and answers', () => {
  const finding = (fingerprint: string): HandedOut => ({
    ...{ fingerprint, rule: 'code/eval', severity: 'high', title: 'Runs text as code' },
    ...{ path: 'a.js', line: 1, analyzer: 'code', file: 'a'.repeat(64) },
  });
  const answer = (fingerprint: string, note: string): Answer => ({
    ...{ outcome: 'fixed', note, by: null, finding: finding(fingerprint) },
  });

  it('stay as they were handed out', () => {
    const { id: corpusId } = addCorpus();
    store.putWorkList(corpusId, { id: 'list', writtenAt: 1, findings: [finding('one')] });
    store.putWorkList(corpusId, { id: 'list', writtenAt: 2, findings: [] });
    const kept = { id: 'list', corpusId, writtenAt: 1, findings: [finding('one')] };
    expect(store.getWorkList('list')).toEqual(kept);
    expect(store.getWorkList('other')).toBeNull();
  });

  it('hold the last answer about each finding, and are part of what a result is about', () => {
    const { id } = addCorpus();
    const before = store.findingsVersion(id);
    store.putAnswers(id, [answer('one', 'first'), answer('two', '')], 1);
    store.putAnswers(id, [answer('one', 'second')], 2);
    expect(store.listAnswers(id)).toEqual([
      { ...answer('one', 'second'), keptAt: 2 },
      { ...answer('two', ''), keptAt: 1 },
    ]);
    const after = store.findingsVersion(id);
    expect(after).not.toBe(before);
    expect(store.removeAnswer(id, 'two')).toBe(true);
    expect(store.removeAnswer(id, 'two')).toBe(false);
    expect(store.findingsVersion(id)).not.toBe(after);
  });

  it('go with their corpus', () => {
    const { id } = addCorpus();
    store.putWorkList(id, { id: 'list', writtenAt: 1, findings: [finding('one')] });
    store.putAnswers(id, [answer('one', '')], 1);
    store.removeCorpus(id);
    expect(store.getWorkList('list')).toBeNull();
    expect(store.listAnswers(id)).toEqual([]);
  });
});

describe('the database', () => {
  it('can be open twice at once', async () => {
    write({ a: '1' });
    const second = new ContentStore(join(scratch, 'home'));
    const corpus = addCorpus();
    await Promise.all([store.snapshotFolder(corpus), second.snapshotFolder(corpus)]);
    expect(second.listSnapshots(corpus.id)).toHaveLength(1);
    second.close();
  });
});
