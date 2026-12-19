import { z } from 'zod';

/** The catalogs that Linie comes with. */
export const CatalogIdSchema = z.enum(['help', 'security']);
export type CatalogId = z.infer<typeof CatalogIdSchema>;

export interface CatalogTopic {
  id: string;
  parentId: string | null;
  name: string;
  /** Its own articles and those of the topics under it. */
  totalDocumentCount: number;
}

/** An article as a list shows it. */
export interface CatalogEntry {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  /** Its place among the others, or null when they are sorted by name. */
  ordinal: number | null;
}

export interface CatalogArticle extends CatalogEntry {
  markdown: string;
  topicId: string;
  sourceUrl: string | null;
  sourceUpdatedAt: string | null;
  attribution: Record<string, string> | null;
}

export const CatalogPageRequestSchema = z.strictObject({
  topicId: z.string().min(1).max(64).optional(),
  offset: z.number().int().min(0).optional(),
  /** Return the page that holds this article instead of the one at `offset`. */
  around: z.string().min(1).max(512).optional(),
  limit: z.number().int().min(1).max(200),
});
export type CatalogPageRequest = z.infer<typeof CatalogPageRequestSchema>;

export interface CatalogPage {
  documents: CatalogEntry[];
  total: number;
  offset: number;
}

export interface CatalogHit {
  id: string;
  documentId: string;
  title: string;
  snippet: string | null;
}

/** The security reference on this computer. It can be newer than the app. */
export interface ReferenceState {
  /** Null when this build of Linie came without one. */
  copy: { version: string; documents: number } | null;
  /** Linie knows how to tell a real update from a false one. */
  canUpdate: boolean;
}

export interface ReferenceUpdate {
  version: string;
  bytes: number;
}
