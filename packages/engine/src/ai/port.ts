import type { AiActivity, AiModel, ModelProgress } from '@bendyline/linie';

/**
 * The only way the engine reaches a model. Gezel implements it; tests use a
 * fake. A model gets the text in a request and returns text. It has no tools,
 * no files and no network.
 */
export interface AiPort {
  /** Requests worth having open at once. */
  readonly parallel: number;
  listModels(): Promise<AiModel[]>;
  /** Download a model, or finish preparing one that is already here. */
  prepareModel(id: string, options?: PrepareOptions): Promise<void>;
  complete(request: AiRequest): Promise<AiReply>;
  /** What the models do now, or null when that is not known. Starts nothing. */
  activity?(): Promise<AiActivity | null>;
  close(): Promise<void>;
}

export interface PrepareOptions {
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: ModelProgress) => void) | undefined;
}

export interface AiRequest {
  model: string;
  /** Linie's instructions. Never put text from a scanned file here. */
  system: string;
  prompt: string;
  /** JSON Schema that the reply must follow. */
  schema: object;
  maxTokens: number;
  /** Let a model that can think do so before it answers. */
  thinking?: boolean | undefined;
  /** For answers that can be repeated. Only the benchmark sets it. */
  seed?: number | undefined;
  signal?: AbortSignal | undefined;
}

export interface AiReply {
  text: string;
  /** The reply ran out of room, so it is not complete. */
  truncated: boolean;
  /** What it took, where the host says so. */
  tokens?: { prompt: number | null; answer: number | null };
}
