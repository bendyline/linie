import { FileFindingSchema, RemarkKindSchema } from '@bendyline/linie';
import type { ContentStore } from '@bendyline/linie-store';
import { z } from 'zod';
import { NOT_DRAWN } from '../pictures/redraw.ts';
import { PARTS } from './segments.ts';

export const WORDING_REVIEW = 'ai-wording';

const RemarkSchema = z.strictObject({
  kind: RemarkKindSchema,
  term: z.string().nullable(),
  quote: z.string(),
  why: z.string().nullable(),
  line: z.int().min(1),
  part: z.enum(PARTS),
});

/** Stored for each file. Results outlive updates, so check the shape when reading one. */
const WordingReviewSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('read'),
    model: z.string(),
    /** The file is long, and the model saw its start, middle and end. */
    inPart: z.boolean(),
    remarks: z.array(RemarkSchema),
    /** What looks like a real password or key, for the findings. Its value is hidden. */
    secrets: z.array(FileFindingSchema),
    /** Remarks that did not quote the file, or did not hold up. */
    setAside: z.int(),
  }),
  /** It lists people, so it did not go to a model on another computer. */
  z.strictObject({ status: z.literal('held-back'), model: z.string() }),
  z.strictObject({ status: z.literal('failed'), reason: z.string() }),
]);
export type WordingReview = z.infer<typeof WordingReviewSchema>;

export const PICTURE_REVIEW = 'ai-pictures';

/** Stored for each picture that a model was to look at. */
export const PictureReviewSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('looked-at'),
    model: z.string(),
    remarks: z.array(RemarkSchema),
  }),
  /** `no-model`: the model could not look at pictures, or was not on this computer. */
  z.strictObject({ status: z.literal('skipped'), why: z.enum([...NOT_DRAWN, 'no-model']) }),
  z.strictObject({ status: z.literal('failed'), reason: z.string() }),
]);
export type PictureReview = z.infer<typeof PictureReviewSchema>;

/** What a model last said about a picture. One in an outdated shape counts as none. */
export function newestPictureReview(store: ContentStore, hash: string): PictureReview | undefined {
  return PictureReviewSchema.safeParse(store.getNewestResult(hash, PICTURE_REVIEW)).data;
}

/** What a model last said about the wording of some content. One in an outdated shape counts as none. */
export function newestWordingReview(store: ContentStore, hash: string): WordingReview | undefined {
  return WordingReviewSchema.safeParse(store.getNewestResult(hash, WORDING_REVIEW)).data;
}
