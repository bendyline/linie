import { z } from 'zod';

export const SettingsSchema = z.strictObject({
  /** The model that reviews files, or null to use none. */
  model: z.string().min(1).max(200).nullable(),
  /** When the desktop app may have the model read files on its own. */
  reviewWhen: z.enum(['never', 'overnight', 'always']),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = { model: null, reviewWhen: 'never' };
