import type { AiActivity, AiModel, ModelProgress } from '@bendyline/linie';

/**
 * The only way the engine reaches a model. Gezel implements it; tests use a
 * fake. A model gets the text in a request and returns text, or in a turn calls
 * tools that Linie defines and runs. It has no files and no network.
 */
export interface AiPort {
  /** Requests worth having open at once. */
  readonly parallel: number;
  listModels(): Promise<AiModel[]>;
  /** Download a model, or finish preparing one that is already here. */
  prepareModel(id: string, options?: PrepareOptions): Promise<void>;
  complete(request: AiRequest): Promise<AiReply>;
  /**
   * One turn in which the model may call Linie's tools. Gezel runs the loop;
   * each tool runs here, in Linie, when the model calls it. Absent where the
   * host cannot run turns.
   */
  runTurn?(request: TurnRequest): Promise<TurnReply>;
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

/**
 * A tool of Linie's that a model may call during a turn. It reads from Linie's
 * store, or records something that Linie checks. None takes a URL, a path on
 * disk or a command (decision 0003).
 */
export interface TurnTool {
  /** snake_case. Gezel refuses the names of its own tools, such as `read_file`. */
  name: string;
  description: string;
  /** JSON Schema of the arguments, an object. */
  inputSchema: object;
  /** Kept when a small window leaves room for only a few tools. */
  core?: boolean;
  /** The arguments arrive as the model wrote them, so they are checked here. */
  run(input: unknown, call: TurnToolCall): TurnToolResult | Promise<TurnToolResult>;
}

export interface TurnToolCall {
  /** Characters of result that fit in the model's window. A longer one is cut. */
  budgetChars: number;
  signal?: AbortSignal | undefined;
}

export interface TurnToolResult {
  /** What the model reads. */
  text: string;
  /** The call failed, and the text says how to do better. */
  isError?: boolean;
  /** End the turn after this result. */
  endTurn?: boolean;
}

export interface TurnRequest {
  model: string;
  /** Linie's instructions. Never put text from a scanned file here. */
  system: string;
  /** What to do. Untrusted text in it is fenced. */
  task: string;
  tools: readonly TurnTool[];
  /** Tool calls before the model has to answer. */
  maxToolCalls: number;
  /** Room for each answer of the model. */
  maxTokens: number;
  thinking?: boolean | undefined;
  /** For turns that can be repeated. Only the benchmark sets it, and Gezel does not take it yet (G-13). */
  seed?: number | undefined;
  signal?: AbortSignal | undefined;
}

export interface TurnReply {
  /** What the model said last. */
  text: string;
  /** `end_turn` when a tool ended it, `tool_limit` when the calls ran out. */
  finish: 'stop' | 'length' | 'cancelled' | 'tool_limit' | 'end_turn';
  tokens?: { prompt: number | null; answer: number | null };
}

export interface AiReply {
  text: string;
  /** The reply ran out of room, so it is not complete. */
  truncated: boolean;
  /** What it took, where the host says so. */
  tokens?: { prompt: number | null; answer: number | null };
}
