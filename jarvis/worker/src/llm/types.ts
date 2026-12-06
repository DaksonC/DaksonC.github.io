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
  signal: AbortSignal;
}

export type StreamEvent = { type: 'text'; text: string } | { type: 'usage'; usage: Tokens };

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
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
