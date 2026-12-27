import { z } from 'zod';

/**
 * What the wording check looks for: text that is no security problem and that its author would
 * still not want others to read. It stays apart from findings, so a swear word never changes what
 * Linie says about security.
 */
export const REMARK_KINDS = [
  /** Details of customers and the like, such as a file with an export of them. */
  'people',
  /** The number of a payment card, a bank account or a person. */
  'number',
  /** An email address, a phone number or an address of someone. */
  'contact',
  /** The user's own name, computer or home folder, or a private person. */
  'identity',
  /** Something only insiders know, such as a host name or a customer. */
  'internal',
  /** Text that says something is not secure, or that a problem was left alone. */
  'admission',
  /** A slur or strong profanity. One kind, so that nobody has to say which words are slurs. */
  'strong',
  'mild',
  /** About users, customers, colleagues or competitors. */
  'insult',
  /** What an AI agent or a chat left behind. */
  'leftover',
  /** Text that was to be replaced before anyone sees it. */
  'placeholder',
  /** Something in a picture, or in what its file says about it. */
  'picture',
] as const;
export const RemarkKindSchema = z.enum(REMARK_KINDS);
export type RemarkKind = z.infer<typeof RemarkKindSchema>;

export const REMARK_GROUPS = ['private', 'security', 'language', 'pictures'] as const;
export type RemarkGroup = (typeof REMARK_GROUPS)[number];

const GROUP_OF: Record<RemarkKind, RemarkGroup> = {
  people: 'private',
  number: 'private',
  contact: 'private',
  identity: 'private',
  internal: 'private',
  admission: 'security',
  strong: 'language',
  mild: 'language',
  insult: 'language',
  leftover: 'language',
  placeholder: 'language',
  picture: 'pictures',
};

export function remarkGroup(kind: RemarkKind): RemarkGroup {
  return GROUP_OF[kind];
}

/** Who gets to see a text, the most people first. */
export const AUDIENCES = ['users', 'readers', 'developers', 'tests'] as const;
export const AudienceSchema = z.enum(AUDIENCES);
export type Audience = z.infer<typeof AudienceSchema>;

/** Where a remark is about: a place in a file, or the message of a commit. */
export type RemarkPlace =
  | { path: string /** The hash of its content. */; file: string }
  | { commit: string /** The first line of its message. */; subject: string };

/** Longest word or name that can be allowed or listed. */
export const MAX_TERM_CHARS = 200;

/** How far "It's OK" reaches. */
export const ALLOWANCE_SCOPES = [
  /** This text, wherever it is in the project. */
  'text',
  /** This word or address, in any text of the project. */
  'project',
  /** This word or address, in every project. */
  'everywhere',
] as const;
export const AllowanceScopeSchema = z.enum(ALLOWANCE_SCOPES);
export type AllowanceScope = z.infer<typeof AllowanceScopeSchema>;

/**
 * Something the user said is OK. It goes by what is written and never by where, so it holds after a
 * file is renamed.
 */
export const AllowanceSchema = z.strictObject({
  id: z.number().int(),
  scope: AllowanceScopeSchema,
  /** The word or address. Null when a model remarked on a text as a whole. */
  term: z.string().nullable(),
  /** The text. Null when the word is OK in any text. */
  text: z.string().nullable(),
  since: z.number().int(),
});
export type Allowance = z.infer<typeof AllowanceSchema>;

/** One place that the author may want to look at. */
export interface Remark {
  /** Stays the same while the text around it moves. */
  id: string;
  kind: RemarkKind;
  /** Who noticed it. What a model says is untrusted, and a guess. */
  by: 'check' | 'model';
  /** The word, name or address it is about, or null when it is about the text as a whole. */
  term: string | null;
  /** From the file, shortened, with secrets and account numbers masked. Untrusted text. */
  quote: string;
  /** More about this one, or null when its kind says it all. Untrusted when a model wrote it. */
  why: string | null;
  line: number;
  audience: Audience;
  where: RemarkPlace;
  /** Why it is not shown, or null while it still needs a decision. */
  allowed: Allowance | null;
}

/** What the wording check did with each file. Every file is counted once. */
export interface WordingCoverage {
  files: number;
  checked: number;
  /** Someone else wrote it. */
  thirdParty: number;
  /** Made by a tool, from other files, which were checked, or by git for itself. */
  generated: number;
  /** Only what the file says about the picture was checked, such as where it was taken. */
  pictures: number;
  notText: number;
  tooLarge: number;
  /** It changed or vanished during the scan, or the check failed on it. */
  failed: number;
  /** No result yet. Never treat these as clean. */
  pending: number;
}

/** What a model did with the files that it is to read for this check. */
export interface WordingReviewCoverage {
  files: number;
  read: number;
  /** Of those, long ones of which it saw the start, the middle and the end. */
  inPart: number;
  /** They list people, so they did not go to a model on another computer. */
  heldBack: number;
  /** It gave no usable answer. The next scan with a model asks again. */
  failed: number;
  /** Remarks that did not quote the file, or did not hold up. */
  setAside: number;
  models: string[];
}

/** What a model did with the pictures in the user's own files. Every picture is counted once. */
export interface PictureReviewCoverage {
  pictures: number;
  lookedAt: number;
  /** Icons, with no room for anything that somebody could read. */
  small: number;
  tooLarge: number;
  /** Of a format that Linie cannot redraw, or damaged. */
  unreadable: number;
  /** The model cannot look at pictures, or is not on this computer. */
  noModel: number;
  /** It gave no usable answer. The next scan with a model asks again. */
  failed: number;
  /** No model has come to it yet. */
  pending: number;
  models: string[];
}

/** What the wording check says about the latest snapshot of a corpus. */
export interface Wording {
  /** Whether scans do this check. When not, this is what earlier ones left. */
  isOn: boolean;
  /** Most serious first. Includes what the user said is OK. */
  remarks: Remark[];
  coverage: WordingCoverage;
  /** Null when no model has read any of it. */
  review: WordingReviewCoverage | null;
  /** Null when no scan has tried to have a model look at any. */
  pictureReview: PictureReviewCoverage | null;
  /** Contact details where people put them for others to find, such as the author of a package. */
  publicContacts: number;
  /** Places beyond what Linie keeps for one file. */
  more: number;
  /** Commits whose messages were checked, or null where there are none to check. */
  commits: number | null;
  /**
   * Set for a comparison and for a release with an earlier one: the ids of the remarks that the
   * change brought.
   */
  added: string[] | null;
  /** What the user said is OK here, the latest first. Includes what is OK everywhere. */
  allowances: Allowance[];
}

const KIND_RANK = new Map(REMARK_KINDS.map((kind, index) => [kind, index]));

/** Real data about people is as bad in a test as anywhere. The rest goes by who gets to see it. */
export function compareRemarks(a: Remark, b: Remark): number {
  const rank = ({ kind }: Remark) => KIND_RANK.get(kind) as number;
  const isData = ({ kind }: Remark) => Number(kind === 'people' || kind === 'number');
  const at = ({ where }: Remark) => ('path' in where ? where.path : where.commit);
  return (
    isData(b) - isData(a) ||
    AUDIENCES.indexOf(a.audience) - AUDIENCES.indexOf(b.audience) ||
    rank(a) - rank(b) ||
    (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a.line - b.line)
  );
}

export const REMARK_GROUP_LABELS: Record<RemarkGroup, string> = {
  private: 'Private details',
  security: 'Notes on security',
  language: 'Language',
  pictures: 'Pictures',
};

export const REMARK_KIND_LABELS: Record<RemarkKind, string> = {
  people: 'Data about people',
  number: 'Account number',
  contact: 'Contact details',
  identity: 'Name or computer',
  internal: 'Internal detail',
  admission: 'Not secure',
  strong: 'Strong word',
  mild: 'Mild word',
  insult: 'Insult',
  leftover: 'Left by a chat or agent',
  placeholder: 'Filler text',
  picture: 'Picture',
};

/** Remarks about the same word, name or address, or for the same reason. */
export interface RemarkTopic {
  kind: RemarkKind;
  /** The word, name or address, or else what they have in common. Untrusted text. */
  about: string;
  remarks: Remark[];
}

/** Group remarks by what they are about, in the order of the first of each. */
export function remarkTopics(remarks: readonly Remark[]): RemarkTopic[] {
  const aboutOf = ({ by, term, why, quote }: Remark) =>
    // What a model says about a text is about that text alone.
    term ?? (by === 'check' ? why : null) ?? quote;
  const topics = Map.groupBy(remarks, (remark) => `${remark.kind}\0${aboutOf(remark)}`);
  return [...topics.values()].map((group) => {
    const first = group[0] as Remark;
    return { kind: first.kind, about: aboutOf(first), remarks: group };
  });
}

/** What the user still has to decide about. */
export function openRemarks({ remarks }: Pick<Wording, 'remarks'>): Remark[] {
  return remarks.filter(({ allowed }) => !allowed);
}
