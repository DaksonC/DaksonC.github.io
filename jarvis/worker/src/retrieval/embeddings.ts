import { z } from 'zod';
import { mockEmbed } from '../../../shared/mock-embedder.js';
import type { AiLike } from '../env.js';

export interface QueryEmbedder {
  readonly name: string;
  embed(text: string): Promise<number[]>;
}

const BgeOutput = z.object({ data: z.array(z.array(z.number())).min(1) }).loose();

/** bge-m3 through the Workers AI binding (ADR §3.4). */
export class WorkersAiEmbedder implements QueryEmbedder {
  constructor(
    private readonly ai: AiLike,
    readonly name: string,
  ) {}

  async embed(text: string): Promise<number[]> {
    const out = BgeOutput.parse(await this.ai.run(this.name, { text: [text] }));
    return out.data[0]!;
  }
}

/** Offline lexical stand-in, local development only (see shared/mock-embedder.ts). */
export class MockEmbedder implements QueryEmbedder {
  readonly name = 'mock-hash-1024';
  async embed(text: string): Promise<number[]> {
    return mockEmbed(text);
  }
}
