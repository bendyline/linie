import { FileFindingSchema } from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { z } from 'zod';

/** What Linie knows about one package as a whole. Findings in its files are stored per file. */
export const PackageRecordSchema = z.strictObject({
  registryCheckedAt: z.number(),
  /** From npm's metadata. */
  registry: z.array(FileFindingSchema),
  /** From OSV. Asked again in every scan. */
  advisories: z.array(FileFindingSchema),
  /** From how the package was packed. */
  packing: z.array(FileFindingSchema),
  /** From comparing it with the version before. */
  comparison: z.array(FileFindingSchema),
});
export type PackageRecord = z.infer<typeof PackageRecordSchema>;

export function packageKey(id: string, tree: string) {
  return { subject: tree, analyzer: 'npm-package', version: '1', settings: id };
}

export function readRecord(store: ContentStore, id: string, tree: string): PackageRecord | null {
  return PackageRecordSchema.safeParse(store.getResult(packageKey(id, tree))).data ?? null;
}
