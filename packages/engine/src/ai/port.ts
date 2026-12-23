import type { AiGezelLinkState, AiLibraryModel } from '@bendyline/gezel-app-kit';
import type { HostModelLibrary } from '@bendyline/gezel-app-kit/host';
import { type AiActivity, type AiModel, LinieError, type ModelProgress } from '@bendyline/linie';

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
  /**
   * The same models as a list that a person manages: what is here, what can be
   * added, and how far downloads are. Absent where models are not managed.
   */
  library?(hooks: LibraryHooks): HostModelLibrary;
  /**
   * What the models do now and the memory in use, or null when that is not known. Starts nothing,
   * and does not measure memory for someone who uses no model here.
   */
  activity?(usesModel: boolean): Promise<AiActivity | null>;
  /** The Gezel that the user has open, whose models join those above while it is connected. */
  readonly gezel?: UserGezel;
  close(): Promise<void>;
}

/** The connection to the user's own Gezel. None of these reject: the state says what went wrong. */
export interface UserGezel {
  /** Call it only when the user asks, because Gezel then asks them to approve Linie. */
  connect(): Promise<AiGezelLinkState>;
  /** Look for it now, with the permission it gave before. Asks nobody anything. */
  resume(): Promise<AiGezelLinkState>;
  /** Give the permission back and forget it. */
  disconnect(): Promise<void>;
  /** Tells one listener of each change. */
  onState(listener: (state: AiGezelLinkState) => void): void;
}

/** A model that cannot be reached any more, which says nothing about the file it was asked about. */
export class ModelGoneError extends LinieError {}

export interface LibraryHooks {
  /** A download was asked for and starts. */
  onStart(model: AiLibraryModel): void;
  /** A model that was added can be used now. */
  onReady(model: AiLibraryModel): void;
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
  /**
   * PNG files to look at with the prompt. Only ones that Linie wrote itself, never a scanned file,
   * and only for a model on this computer (decision 0020).
   */
  pictures?: readonly Uint8Array[] | undefined;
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
  /** Gezel's name for this call, as its events give it. */
  callId?: string | undefined;
}

export interface TurnToolResult {
  /** What the model reads. */
  text: string;
  /** The call failed, and the text says how to do better. */
  isError?: boolean;
  /** When it failed: why, in words for a person, without the advice to the model. Default: the text. */
  problem?: string;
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
  /** The conversation so far: the `transcript` of each earlier reply, in order, unchanged. */
  history?: readonly TurnMessage[] | undefined;
  /** Facts for this turn only, put before the task. Untrusted text in it is fenced. */
  context?: string | undefined;
  /** Lets Gezel keep a conversation's prompt, and keeps two of its turns from running at once. */
  conversationId?: string | undefined;
  /** Each thing that happens while the turn runs. */
  onEvent?: ((event: TurnEvent) => void) | undefined;
}

export interface TurnReply {
  /** What the model said last. */
  text: string;
  /** `end_turn` when a tool ended it, `tool_limit` when the calls ran out. */
  finish: 'stop' | 'length' | 'cancelled' | 'tool_limit' | 'end_turn';
  tokens?: { prompt: number | null; answer: number | null };
  /** What to add to the conversation, as the host wrote it, to send back as history. */
  transcript?: TurnMessage[];
}

/** An entry of a conversation, as Gezel keeps it. Every part of it may hold untrusted text. */
export type TurnMessage =
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string;
      toolCalls?: { id: string; name: string; arguments: string }[];
    }
  | { role: 'tool'; toolCallId: string; content: string };

/** What happens while a turn runs. */
export type TurnEvent =
  | {
      type: 'started';
      contextWindow: number;
      maxOutputTokens: number | null;
      /** How much of each tool's description the model was shown. */
      toolListing: 'full' | 'compact' | 'core';
      /** How the history was fitted into the window. */
      history: { kept: number; trimmed: number; condensed: number };
    }
  | { type: 'progress'; phase: string; outputTokens: number | null }
  /** More of what the model says. Gezel leaves out tool calls a model writes as text. */
  | { type: 'delta'; text: string }
  /** More of what the model thinks before it answers, apart from what it says. */
  | { type: 'reasoning'; text: string }
  | { type: 'notice'; code: string; message: string }
  | {
      type: 'tool-started';
      callId: string;
      name: string;
      input: Record<string, unknown>;
      budgetChars: number;
    }
  | {
      type: 'tool-finished';
      callId: string;
      name: string;
      isError: boolean;
      durationMs: number;
      resultChars: number;
      /** Gezel cut the result to fit. */
      truncated: boolean;
    }
  | { type: 'context'; usedTokens: number; window: number; condensed: boolean };

export interface AiReply {
  text: string;
  /** The reply ran out of room, so it is not complete. */
  truncated: boolean;
  /** What it took, where the host says so. */
  tokens?: { prompt: number | null; answer: number | null };
}
