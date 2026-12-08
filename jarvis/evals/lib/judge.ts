import { z } from 'zod';
import type { PublicMeta as Meta } from '../../worker/src/schemas.js';

export interface JudgeConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

const Verdict = z.object({
  score: z.number().min(0).max(1),
  unsupported: z.array(z.string()).default([]),
  /** Phase 5: how well the answer serves the question (report-only answer_informative). Null when the judge omits it. */
  informative: z.number().min(0).max(1).nullable().default(null),
});
export type Verdict = z.infer<typeof Verdict>;

const PROMPT = [
  'You grade the faithfulness of an answer to its source documents.',
  'Score = fraction of the factual claims in the ANSWER that are fully supported by the DOCUMENTS (1.0 = all supported).',
  'A claim that adds numbers, levels, dates, opinions or details not in the documents is unsupported.',
  'Refusals or "not documented" answers with no factual claims score 1.0.',
  'Separately, grade "informative": how well the ANSWER serves the QUESTION, using only what the DOCUMENTS allow.',
  '1.0 = it answers directly in the first sentence and gives the concrete facts the documents hold (companies, periods, numbers, names);',
  '0.5 = correct but vague, a bare yes/no, or it leaves out relevant facts that are in the documents; 0.0 = it does not answer.',
  'Faithfulness and informativeness are independent: never lower one because of the other.',
  'Reply with JSON only: {"score": <0..1>, "unsupported": ["<claim>", ...], "informative": <0..1>}.',
].join('\n');

/**
 * LLM-as-judge (ADR §3.7) on an OpenAI-compatible endpoint. Must be a different model from the generator,
 * otherwise the model grades itself; the caller enforces that.
 */
export async function judgeFaithfulness(cfg: JudgeConfig, answer: string, meta: Meta, question = ''): Promise<Verdict> {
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
        { role: 'user', content: `DOCUMENTS:\n${docs}\n\nQUESTION:\n${question}\n\nANSWER:\n${answer}` },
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
