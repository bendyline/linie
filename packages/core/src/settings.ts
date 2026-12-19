import { z } from 'zod';

const CHOICES = {
  /** The model that reviews files, or null to use none. */
  model: z.string().min(1).max(200).nullable(),
  /** What that model is called. Saved, because Gezel has to start before it can tell. */
  modelName: z.string().min(1).max(200).nullable(),
  /** When the desktop app may have the model read files on its own. */
  reviewWhen: z.enum(['never', 'overnight', 'always']),
  /** Check npm packages and websites again every day, as they change without a sign. */
  recheckDaily: z.boolean(),
};

/** Where a model runs that is not on this computer, so files leave the computer when it reads them. */
export const ElsewhereSchema = z.strictObject({
  runsOn: z.enum(['local-network', 'cloud']),
  /** Who gets what Linie sends, such as "OpenAI". */
  who: z.string().min(1).max(128),
});
export type Elsewhere = z.infer<typeof ElsewhereSchema>;

export const SettingsSchema = z.strictObject({
  ...CHOICES,
  // New settings need a default, or older settings files stop working.
  modelName: CHOICES.modelName.default(null),
  recheckDaily: CHOICES.recheckDaily.default(true),
  /**
   * Set only while the user agrees to send files to the chosen model, which is not on this
   * computer. No change from the page can set it: the app asks first.
   */
  elsewhere: ElsewhereSchema.nullable().default(null),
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
  elsewhere: null,
};

/** Another model never keeps the name of the one before it, nor what the user agreed to for that one. */
export function changeSettings(settings: Settings, changes: SettingsChanges): Settings {
  const forget = changes.model === undefined ? {} : { modelName: null, elsewhere: null };
  return { ...settings, ...forget, ...changes } as Settings;
}
