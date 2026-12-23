import { z } from 'zod';

const id = z.string().min(1).max(200);

/** What the UI can ask about models. */
export const ModelRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  /** Download a model, or continue where that stopped. */
  z.strictObject({ action: z.literal('add'), id }),
  z.strictObject({ action: z.literal('cancel'), id }),
  z.strictObject({ action: z.literal('remove'), id }),
  /** Look at a model on Hugging Face, by its link or name. Downloads no weights. */
  z.strictObject({
    action: z.literal('review'),
    reference: z.string().min(1).max(1000),
    choice: z.string().min(1).max(512).optional(),
  }),
  /** Let the user pick GGUF files, and look at those. The page never names a file. */
  z.strictObject({ action: z.literal('pick-files') }),
  /** Add what was looked at, or forget it. */
  z.strictObject({ action: z.literal('accept'), id }),
  z.strictObject({ action: z.literal('discard'), id }),
  /** See which command lines of AI companies the user has. This starts them. */
  z.strictObject({ action: z.literal('look-for-command-lines') }),
  /** Add one of their models. Linie asks it a short question, with nothing from a file in it. */
  z.strictObject({
    action: z.literal('add-from-command-line'),
    commandLine: z.string().min(1).max(64),
    model: id,
  }),
]);
export type ModelRequest = z.infer<typeof ModelRequestSchema>;
