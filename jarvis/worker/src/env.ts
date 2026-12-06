/** Bindings and vars. Vars are validated in config.ts; bindings are typed through small interfaces so tests can fake them. */
export interface Env {
  DB: D1Database;
  /** Absent in env.local: retrieval then uses the in-memory index. */
  VECTORIZE?: VectorizeLike;
  /** Absent in env.local: Workers AI is then neither an embedder nor an LLM fallback. */
  AI?: AiLike;
  [key: string]: unknown;
}

/** The part of the Vectorize binding we use. */
export interface VectorizeLike {
  query(
    vector: number[],
    options: { topK: number; filter?: Record<string, string>; returnMetadata?: 'none' | 'indexed' | 'all'; returnValues?: boolean },
  ): Promise<{ matches: Array<{ id: string; score: number }> }>;
}

/** The part of the Workers AI binding we use (model names come from config, so the generic signature is enough). */
export interface AiLike {
  run(model: string, inputs: Record<string, unknown>, options?: AiRunOptions): Promise<unknown>;
}

/** Third argument of env.AI.run: routes the call through a Cloudflare AI Gateway (ADR §3.8). */
export interface AiRunOptions {
  gateway?: { id: string };
}
