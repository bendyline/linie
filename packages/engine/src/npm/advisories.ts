import type { Severity } from '@bendyline/linie';
import { z } from 'zod';
import { type Downloader, inLanes } from '../net/downloader.ts';

const OSV = 'https://api.osv.dev/v1';
/** OSV accepts at most this many questions in one request. */
const BATCH = 1000;
const MAX_BYTES = 50_000_000;

export interface Advisory {
  id: string;
  /** Other names for it, such as a CVE number. */
  aliases: string[];
  summary: string;
  severity: Severity;
  /** The package itself is malware, not just flawed. */
  malicious: boolean;
  /** The first version without the problem, when there is one. */
  fixedIn: string[];
}

const BatchSchema = z.object({
  results: z.array(
    z.object({
      vulns: z.array(z.object({ id: z.string().regex(/^[\w:.-]{1,100}$/) })).optional(),
      next_page_token: z.string().optional(),
    }),
  ),
});
const AdvisorySchema = z.object({
  id: z.string(),
  aliases: z.array(z.string()).catch([]),
  summary: z.string().catch(''),
  details: z.string().catch(''),
  withdrawn: z.string().optional(),
  database_specific: z.object({ severity: z.string().optional() }).catch({}),
  affected: z
    .array(
      z.object({
        package: z.object({ ecosystem: z.string(), name: z.string() }).optional(),
        ranges: z.array(z.object({ events: z.array(z.record(z.string(), z.string())) })).catch([]),
      }),
    )
    .catch([]),
});

const SEVERITIES: Record<string, Severity> = {
  LOW: 'low',
  MODERATE: 'medium',
  MEDIUM: 'medium',
  HIGH: 'high',
  CRITICAL: 'critical',
};

/** Ask OSV, a public database, which known problems each package version has. */
export async function fetchAdvisories(
  downloader: Downloader,
  packages: readonly { name: string; version: string }[],
  signal?: AbortSignal,
): Promise<Map<string, Advisory[]>> {
  const ids = new Map<string, string[]>();
  let questions = packages.map(({ name, version }) => ({
    id: `${name}@${version}`,
    query: { package: { ecosystem: 'npm', name }, version } as Record<string, unknown>,
  }));
  while (questions.length > 0) {
    const batch = questions.slice(0, BATCH);
    questions = questions.slice(BATCH);
    const answer = BatchSchema.parse(
      await downloader.postJson(
        `${OSV}/querybatch`,
        { queries: batch.map((question) => question.query) },
        { why: `Ask OSV about ${batch.length} packages`, maxBytes: MAX_BYTES, signal },
      ),
    );
    for (const [index, { vulns = [], next_page_token: next }] of answer.results.entries()) {
      const question = batch[index];
      if (!question) continue;
      if (vulns.length > 0) {
        ids.set(question.id, [...(ids.get(question.id) ?? []), ...vulns.map(({ id }) => id)]);
      }
      // Long answers come in pages. Skipping one could hide malware.
      if (next) questions.push({ ...question, query: { ...question.query, page_token: next } });
    }
  }

  const details = new Map<string, z.infer<typeof AdvisorySchema>>();
  await inLanes(new Set([...ids.values()].flat()), 8, async (id) => {
    const json = await downloader.getJson(`${OSV}/vulns/${encodeURIComponent(id)}`, {
      why: `Read advisory ${id}`,
      maxBytes: MAX_BYTES,
      signal,
    });
    details.set(id, AdvisorySchema.parse(json));
  });

  return new Map(
    [...ids].map(([key, list]) => {
      const name = key.slice(0, key.lastIndexOf('@'));
      return [
        key,
        list.flatMap((id) => {
          const data = details.get(id);
          return data && !data.withdrawn ? [toAdvisory(data, name)] : [];
        }),
      ];
    }),
  );
}

function toAdvisory(data: z.infer<typeof AdvisorySchema>, name: string): Advisory {
  const malicious = data.id.startsWith('MAL-');
  const fixedIn = data.affected
    .filter((item) => item.package?.ecosystem === 'npm' && item.package.name === name)
    .flatMap((item) => item.ranges)
    .flatMap((range) => range.events)
    .flatMap((event) => (event.fixed ? [event.fixed] : []));
  return {
    id: data.id,
    aliases: data.aliases,
    summary: data.summary || data.details.split('\n')[0] || data.id,
    severity: malicious
      ? 'critical'
      : (SEVERITIES[data.database_specific.severity?.toUpperCase() ?? ''] ?? 'medium'),
    malicious,
    fixedIn: [...new Set(fixedIn)],
  };
}
