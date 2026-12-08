import type { Tokens } from '../schemas.js';

/**
 * Shadow cost (ADR §3.8): what an answer would cost at paid market prices. The real cost is US$ 0 (free tiers);
 * this number feeds the "custo projetado por 1.000 conversas" on the project page (phase 4).
 *
 * Prices come from SHADOW_PRICES in wrangler.toml (USD per 1M tokens, keyed by model name as it appears in meta).
 * A model without a price is reported in `unpriced` and counts as zero, so a missing entry is visible, not silent.
 */
export interface Price {
  input: number;
  output: number;
}

export interface ShadowCostItem {
  stage: 'classifier' | 'rewrite' | 'generation' | 'view' | 'match_extract' | 'match_classify';
  model: string;
  input_tokens: number;
  output_tokens: number;
  input_usd: number;
  output_usd: number;
  usd: number;
  priced: boolean;
}

export interface ShadowCost {
  usd: number;
  items: ShadowCostItem[];
  unpriced: string[];
}

export function shadowCost(
  usage: ReadonlyArray<{ stage: ShadowCostItem['stage']; model: string | null; tokens: Tokens | null }>,
  prices: Readonly<Record<string, Price>>,
): ShadowCost {
  const items: ShadowCostItem[] = [];
  const unpriced = new Set<string>();
  for (const u of usage) {
    if (!u.model || !u.tokens) continue;
    const price = prices[u.model];
    if (!price) unpriced.add(u.model);
    const inputUsd = price ? (u.tokens.input * price.input) / 1_000_000 : 0;
    const outputUsd = price ? (u.tokens.output * price.output) / 1_000_000 : 0;
    items.push({
      stage: u.stage,
      model: u.model,
      input_tokens: u.tokens.input,
      output_tokens: u.tokens.output,
      input_usd: round(inputUsd),
      output_usd: round(outputUsd),
      usd: round(inputUsd + outputUsd),
      priced: Boolean(price),
    });
  }
  return { usd: round(items.reduce((n, i) => n + i.usd, 0)), items, unpriced: [...unpriced] };
}

function round(x: number): number {
  return Math.round(x * 1e9) / 1e9;
}
