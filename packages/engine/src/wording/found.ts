import type { RemarkKind } from '@bendyline/linie';

/** Something the wording check noticed, by its offsets in the text. */
export interface Found {
  kind: RemarkKind;
  start: number;
  end: number;
  /** The word, name or address, as it is compared with what the user allowed. */
  term: string | null;
  why: string | null;
}
