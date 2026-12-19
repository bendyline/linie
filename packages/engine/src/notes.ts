import { type FileFinding, FileFindingSchema } from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { z } from 'zod';

/**
 * What Linie learned while getting a release or a website, which its files
 * alone do not show. It is kept with the files.
 */
export const NotesSchema = z.strictObject({
  findings: z.array(z.strictObject({ path: z.string(), finding: FileFindingSchema })),
  /** Files in a release that are there but could not be opened. */
  closed: z.array(z.string()),
  /** Whether a website was also asked for files it does not link to. */
  askedForHidden: z.boolean().nullable(),
});
export type Notes = z.infer<typeof NotesSchema>;

export interface PlacedFinding {
  path: string;
  finding: FileFinding;
}

/** The notes about a snapshot, or null when it has none. */
export function notesOf(store: ContentStore, root: string): Notes | null {
  return NotesSchema.safeParse(store.notesOf(root)).data ?? null;
}
