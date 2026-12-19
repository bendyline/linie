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

export const SettingsSchema = z.strictObject({
  ...CHOICES,
  // New settings need a default, or older settings files stop working.
  modelName: CHOICES.modelName.default(null),
  recheckDaily: CHOICES.recheckDaily.default(true),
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
};

/** Another model never keeps the name of the one before it. */
export function changeSettings(settings: Settings, changes: SettingsChanges): Settings {
  const forget = changes.model === undefined ? {} : { modelName: null };
  return { ...settings, ...forget, ...changes } as Settings;
}
