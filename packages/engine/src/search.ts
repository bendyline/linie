import {
  type Corpus,
  type FileHit,
  type Finding,
  type SearchResults,
  describeSource,
  severityRank,
} from '@bendyline/linie';

/** As many of each kind as fit below the search field. */
const SHOWN = { corpora: 4, findings: 6, files: 8 };

export interface Searched {
  corpus: Corpus;
  findings: readonly Finding[];
  files: Iterable<{ path: string }>;
}

/** Find what contains every word of a text, in any order. Dismissed findings stay out. */
export function search(all: readonly Searched[], text: string): SearchResults {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (...parts: string[]) => {
    const where = parts.join('\n').toLowerCase();
    return words.length > 0 && words.every((word) => where.includes(word));
  };

  const corpora = all
    .filter(({ corpus }) => has(corpus.name, describeSource(corpus.source)))
    .map(({ corpus }) => ({ corpusId: corpus.id, name: corpus.name }));
  const findings = all.flatMap(({ corpus, findings }) =>
    findings
      .filter((finding) => !finding.triage && has(finding.title, finding.rule, finding.path))
      .map(({ fingerprint, title, severity, path, line }) => ({
        corpusId: corpus.id,
        name: corpus.name,
        fingerprint,
        title,
        severity,
        path,
        line,
      })),
  );
  findings.sort((a, b) => severityRank(b.severity) - severityRank(a.severity));

  const files: (FileHit & { byName: boolean })[] = [];
  for (const { corpus, files: inCorpus } of all) {
    for (const { path } of inCorpus) {
      if (!has(path)) continue;
      const byName = has(path.slice(path.lastIndexOf('/') + 1));
      files.push({ corpusId: corpus.id, name: corpus.name, path, byName });
    }
  }
  // Who types a name wants that file, not all that is in a folder of that name.
  files.sort((a, b) => Number(b.byName) - Number(a.byName) || a.path.length - b.path.length);

  return {
    corpora: corpora.slice(0, SHOWN.corpora),
    findings: findings.slice(0, SHOWN.findings),
    files: files
      .slice(0, SHOWN.files)
      .map(({ corpusId, name, path }) => ({ corpusId, name, path })),
    totals: { corpora: corpora.length, findings: findings.length, files: files.length },
  };
}
