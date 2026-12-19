import { z } from 'zod';

/** What the desktop shell tells the UI about itself. */
export const AppInfoSchema = z.strictObject({
  name: z.string().min(1).max(64),
  version: z.string().min(1).max(64),
});

export type AppInfo = z.infer<typeof AppInfoSchema>;
