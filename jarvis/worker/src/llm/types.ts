import type { Tokens } from '../schemas.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  messages: ChatMessage[];
  maxTokens: number;
  temperature: number;
  /** Ask for a JSON object (classifier). Providers that cannot enforce it still get the instruction in the prompt. */
  json?: boolean;
  /** Tool calling (OpenAI format). Only sent to providers with supportsTools; the others get JSON mode instead. */
  tools?: ToolSpec[];
  /** "required": the model must call one of the tools. */
  toolChoice?: 'auto' | 'required';
  signal: AbortSignal;
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
}

export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'usage'; usage: Tokens }
  /** A complete tool call; `arguments` is the raw JSON text the model wrote (validated by the caller). */
  | { type: 'tool_call'; name: string; arguments: string };

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  /** Whether this provider/model takes `tools` (TOOL_CALLING_PROVIDERS). Otherwise JSON mode with the same schema. */
  readonly supportsTools?: boolean;
  stream(req: CompletionRequest): AsyncIterable<StreamEvent>;
}

export class ProviderError extends Error {
  constructor(
    readonly provider: string,
    message: string,
    readonly status?: number,
  ) {
    super(`${provider}: ${message}`);
  }
}

/** Rough token estimate when the provider does not report usage (about 4 characters per token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
