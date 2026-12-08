import { z } from 'zod';
import type { PublicMeta as Meta } from '../../worker/src/schemas.js';

export interface JudgeConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

const Verdict = z.object({ score: z.number().min(0).max(1), unsupported: z.array(z.string()).default([]) });
export type Verdict = z.infer<typeof Verdict>;

const PROMPT = [
  'You grade the faithfulness of an answer to its source documents.',
  'Score = fraction of the factual claims in the ANSWER that are fully supported by the DOCUMENTS (1.0 = all supported).',
  'A claim that adds numbers, levels, dates, opinions or details not in the documents is unsupported.',
  'Refusals or "not documented" answers with no factual claims score 1.0.',
  'Reply with JSON only: {"score": <0..1>, "unsupported": ["<claim>", ...]}.',
].join('\n');

/**
 * LLM-as-judge (ADR §3.7) on an OpenAI-compatible endpoint. Must be a different model from the generator,
 * otherwise the model grades itself; the caller enforces that.
 */
export async function judgeFaithfulness(cfg: JudgeConfig, answer: string, meta: Meta): Promise<Verdict> {
  const docs = (meta.retrieval?.chunks ?? []).map((c) => `[${c.n}] ${c.text}`).join('\n\n');
  const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: PROMPT },
        { role: 'user', content: `DOCUMENTS:\n${docs}\n\nANSWER:\n${answer}` },
      ],
    }),
  });
  if (!res.ok) throw new Error(`judge HTTP ${res.status}`);
  const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = body.choices?.[0]?.message?.content ?? '';
  const json = /\{[\s\S]*\}/.exec(content)?.[0];
  if (!json) throw new Error('judge returned no JSON');
  return Verdict.parse(JSON.parse(json));
}
