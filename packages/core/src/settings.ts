import { z } from 'zod';
import { ScannerIdSchema } from './scanner.ts';
import { isThroughGezel } from './text.ts';
import { MAX_TERM_CHARS } from './wording.ts';

const CHOICES = {
  /** The model that reviews files, or null to use none. */
  model: z.string().min(1).max(200).nullable(),
  /** What that model is called. Saved, because Gezel has to start before it can tell. */
  modelName: z.string().min(1).max(200).nullable(),
  /** When the desktop app may have the model read files on its own. */
  reviewWhen: z.enum(['never', 'overnight', 'always']),
  /** Check npm packages and websites again every day, as they change without a sign. */
  recheckDaily: z.boolean(),
  /** Look for text in the user's own files that others should not read. */
  checkWording: z.boolean(),
  /** Whether a model that reviews files also reads them for the wording check. */
  reviewWording: z.boolean(),
  /** Whether a model on this computer looks at the pictures in the user's own projects. */
  reviewPictures: z.boolean(),
  /**
   * Names that the wording check looks for, such as those of customers. The list stays on this
   * computer, and is never part of a question to a model or of a report.
   */
  privateNames: z.array(z.string().trim().min(2).max(MAX_TERM_CHARS)).max(200),
};

/** Where a model runs that is not on this computer, so files leave the computer when it reads them. */
export const ElsewhereSchema = z.strictObject({
  runsOn: z.enum(['local-network', 'cloud']),
  /** Who gets what Linie sends, such as "OpenAI". */
  who: z.string().min(1).max(128),
});
export type Elsewhere = z.infer<typeof ElsewhereSchema>;

/** A program that the user allowed Linie to run, and where it was when they did. */
export const ProgramConsentSchema = z.strictObject({
  path: z.string().min(1).max(4096),
  since: z.number().int(),
});
export type ProgramConsent = z.infer<typeof ProgramConsentSchema>;

export const SettingsSchema = z.strictObject({
  ...CHOICES,
  // New settings need a default, or older settings files stop working.
  modelName: CHOICES.modelName.default(null),
  recheckDaily: CHOICES.recheckDaily.default(true),
  checkWording: CHOICES.checkWording.default(true),
  reviewWording: CHOICES.reviewWording.default(false),
  reviewPictures: CHOICES.reviewPictures.default(false),
  privateNames: CHOICES.privateNames.default([]),
  /**
   * Set only while the user agrees to send files to the chosen model, which is not on this
   * computer. No change from the page can set it: the app asks first.
   */
  elsewhere: ElsewhereSchema.nullable().default(null),
  /** Use the user's own Gezel whenever it is open. Set by connecting to it, which Gezel asks about. */
  useGezel: z.boolean().default(false),
  /** Set only while the user lets `gh` read from GitHub. No change from the page can set it. */
  github: ProgramConsentSchema.nullable().default(null),
  /** Set only while the user lets `git` read repositories that Linie cannot. Same rule. */
  git: ProgramConsentSchema.nullable().default(null),
  /** The scanners of others that the user added. No change from the page can set it. */
  scanners: z
    .partialRecord(ScannerIdSchema, z.strictObject({ since: z.number().int() }))
    .default({}),
});
export type Settings = z.infer<typeof SettingsSchema>;

/** Some settings, to change without touching the others. */
export const SettingsChangesSchema = z.strictObject(CHOICES).partial();
export type SettingsChanges = z.infer<typeof SettingsChangesSchema>;

export const DEFAULT_SETTINGS: Settings = {
  model: null,
  modelName: null,
  reviewWhen: 'never',
  recheckDaily: true,
  checkWording: true,
  reviewWording: false,
  reviewPictures: false,
  privateNames: [],
  elsewhere: null,
  useGezel: false,
  github: null,
  git: null,
  scanners: {},
};

/** Another model never keeps the name of the one before it, nor what the user agreed to for that one. */
export function changeSettings(settings: Settings, changes: SettingsChanges): Settings {
  const forget = changes.model === undefined ? {} : { modelName: null, elsewhere: null };
  return { ...settings, ...forget, ...changes } as Settings;
}

/** The user's Gezel is used no more, and so none of its models. No other one takes its place unasked. */
export function withoutGezel(settings: Settings): Settings {
  const isLost = settings.model !== null && isThroughGezel(settings.model);
  return { ...(isLost ? changeSettings(settings, { model: null }) : settings), useGezel: false };
}
