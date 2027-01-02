import { type Corpus, type Finding, type Snapshot, isGitsOwn } from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { importsOf, packagesOf } from './ai/imports.ts';
import type { Reference } from './ai/reference.ts';
import type { ResearchFile, ResearchProject } from './ai/research/project.ts';
import type { KeptTurns } from './ai/research/turns.ts';
import { type FileAnalysis, decode } from './analyzers/analyze-content.ts';
import type { DocumentFacts } from './analyzers/document.ts';
import { placeOf } from './analyzers/file-kind.ts';
import { contentOf, contentRequest } from './content.ts';
import type { Documents } from './documents.ts';
import { ASSESSMENT, builtInKey, newestReview, placeIn } from './findings.ts';
import { inLanes } from './net/downloader.ts';

/** Where the turns of research for an assessment are kept. */
export const TURN = 'ai-turn';
/** Turns are found by what they asked, so this changes only if the way they are kept does. */
const TURN_VERSION = '1';
/** More than there are processes for them, so that none waits. */
const DOCUMENTS_AT_ONCE = 4;

/**
 * A snapshot as Linie's tools show it to a model, without what is git's own.
 * Everything comes from the store. A path from a model can only select one of
 * these files: it never reaches the disk by itself.
 */
export function openResearch(
  store: ContentStore,
  corpus: Corpus,
  snapshot: Snapshot,
  {
    order,
    findings,
    reference,
    documents,
    everyFinding = false,
  }: {
    /** Paths in order of importance. Other files follow them. */
    order: readonly string[];
    /** Open findings of the snapshot. */
    findings: readonly Finding[];
    reference: Reference | null;
    documents: Documents;
    /** Show an assessment's findings too, as a conversation does. */
    everyFinding?: boolean;
  },
): ResearchProject {
  const isHidden = (path: string) => isGitsOwn(corpus.source, path);
  const all = [...store.listFiles(snapshot.root)].filter(
    (file) => file.kind === 'file' && !isHidden(file.path),
  );
  const rank = new Map(order.map((path, index) => [path, index]));
  const place = placeIn(corpus.source);
  const files = all
    .map((file): ResearchFile => {
      const analysis = store.getResult(builtInKey(file)) as FileAnalysis | undefined;
      const review = newestReview(store, file.hash);
      const known = review?.status === 'reviewed' ? review : null;
      const document = analysis?.status === 'analyzed' ? analysis.document : undefined;
      return {
        path: file.path,
        hash: file.hash,
        place: place({ path: file.path, rule: '', place: placeOf(file.path) }).place,
        unreadable: unreadable(analysis),
        lines: analysis?.status === 'analyzed' ? analysis.lines : null,
        capabilities: analysis?.status === 'analyzed' ? analysis.capabilities : [],
        notes: known && {
          purpose: known.purpose || null,
          untrustedInput: known.untrustedInput || null,
          assumes: known.assumes || null,
          passesOn: known.passesOn || null,
        },
        document: document && describeDocument(document),
      };
    })
    .sort(
      (a, b) =>
        (rank.get(a.path) ?? Number.POSITIVE_INFINITY) -
          (rank.get(b.path) ?? Number.POSITIVE_INFINITY) || (a.path < b.path ? -1 : 1),
    );
  const byPath = new Map(files.map((file) => [file.path, file]));

  const texts = new Map<string, string | null>();
  const read = (path: string): string | null => {
    if (texts.has(path)) return texts.get(path) ?? null;
    const file = byPath.get(path);
    if (file?.document) return null;
    let text: string | null = null;
    if (file && !file.unreadable) {
      try {
        const content = contentOf(contentRequest(store, corpus, file));
        text = content && decode(content);
      } catch {
        text = null;
      }
    }
    texts.set(path, text);
    return text;
  };
  const open = async (paths: readonly string[]): Promise<void> => {
    const unopened = paths.flatMap((path) => {
      const file = byPath.get(path);
      return file?.document && !texts.has(path) ? [file] : [];
    });
    await inLanes(unopened, DOCUMENTS_AT_ONCE, async (file) => {
      const document = await documents.read(contentRequest(store, corpus, file));
      texts.set(file.path, document?.text ?? null);
    });
  };

  let links: Map<string, { imports: string[]; importedBy: string[] }> | null = null;
  const linksOf = () => {
    if (links) return links;
    const code = files.filter(
      (file) => file.place === 'source' && !file.unreadable && !file.document,
    );
    const paths = new Set(code.map((file) => file.path));
    const packages = packagesOf(byPath.keys(), read);
    links = new Map(code.map((file) => [file.path, { imports: [], importedBy: [] }]));
    for (const { path } of code) {
      const text = read(path);
      const imports = text ? importsOf(path, text, paths, packages) : [];
      const entry = links.get(path);
      if (entry) entry.imports = imports;
      for (const other of imports) links.get(other)?.importedBy.push(path);
    }
    return links;
  };

  return {
    files,
    read,
    open,
    // An earlier assessment's own findings are what this one replaces. Shown
    // to the model, they would confirm themselves, and make every kept turn
    // that listed findings run again.
    findings: findings.filter(
      (finding) =>
        !finding.triage &&
        !isHidden(finding.path) &&
        (everyFinding || finding.analyzer !== ASSESSMENT),
    ),
    links: (path) => linksOf().get(path) ?? { imports: [], importedBy: [] },
    reference,
  };
}

function describeDocument({ unread }: DocumentFacts): string {
  const missing = unread.reduce((sum, { count }) => sum + count, 0);
  return `This is a document. Its lines are the text that Linie read from it, with a heading in brackets for each part.${missing > 0 ? ` Linie could not read ${missing} other parts of it, such as pictures.` : ''}`;
}

function unreadable(analysis: FileAnalysis | undefined): string | null {
  switch (analysis?.status) {
    case 'analyzed':
      return null;
    case 'binary':
    case 'too-large': {
      const what = analysis.status === 'binary' ? 'binary' : 'too large';
      return analysis.reason ? `${what}: ${analysis.reason}` : what;
    }
    case 'failed':
      return `could not be checked: ${analysis.reason}`;
    default:
      return 'not checked yet';
  }
}

/**
 * Keeps finished turns with the snapshot, found by what they asked. A kept
 * turn is repeated only while the tools still return what they did.
 */
export function keptTurnsIn(store: ContentStore, snapshot: Snapshot): KeptTurns {
  const address = (key: string) => ({ analyzer: TURN, version: TURN_VERSION, settings: key });
  return {
    get: (key) => store.findResult(address(key)),
    put: (key, log) =>
      store.putResults([{ key: { ...address(key), subject: snapshot.root }, value: log }]),
  };
}
