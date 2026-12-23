import { z } from 'zod';
import type { AiReply, AiRequest } from './port.ts';

/**
 * The request and reply of an OpenAI-compatible chat, as Linie uses it. The app
 * and the benchmark share this, so the benchmark measures what people get.
 */
export function chatRequest(request: AiRequest) {
  // It only says which standard the schema follows, and some hosts refuse it.
  const { $schema: _, ...schema } = request.schema as { $schema?: string };
  return {
    model: request.model,
    messages: [
      { role: 'system' as const, content: request.system },
      { role: 'user' as const, content: contentOf(request) },
    ],
    // The same question should get the same answer.
    temperature: 0,
    max_tokens: request.maxTokens,
    ...(request.thinking ? {} : { reasoning_effort: 'none' }),
    ...(request.seed === undefined ? {} : { seed: request.seed }),
    response_format: {
      type: 'json_schema' as const,
      json_schema: { name: 'answer', schema, strict: true },
    },
  };
}

/** Text alone stays as it always was, so that no answer about it changes. */
function contentOf({ prompt, pictures = [] }: AiRequest) {
  if (pictures.length === 0) return prompt;
  return [
    ...pictures.map((png) => ({
      type: 'image_url' as const,
      image_url: { url: `data:image/png;base64,${Buffer.from(png).toString('base64')}` },
    })),
    { type: 'text' as const, text: prompt },
  ];
}

const Count = z.int().min(0).nullish().catch(null);
const ReplySchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullish().catch(null) }),
        finish_reason: z.string().nullish(),
      }),
    )
    .min(1),
  usage: z.object({ prompt_tokens: Count, completion_tokens: Count }).nullish().catch(null),
});

export function readChatReply(reply: unknown): AiReply {
  const { choices, usage } = ReplySchema.parse(reply);
  const [choice] = choices;
  return {
    text: choice?.message.content ?? '',
    truncated: choice?.finish_reason === 'length',
    tokens: {
      prompt: usage?.prompt_tokens ?? null,
      answer: usage?.completion_tokens ?? null,
    },
  };
}
