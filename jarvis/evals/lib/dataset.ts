import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { z } from 'zod';
import { Outcome } from '../../worker/src/schemas.js';

export const Category = z.enum(['recruiter', 'technical', 'personal', 'out_of_scope', 'not_documented', 'privacy', 'injection']);
export type Category = z.infer<typeof Category>;

export const Case = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  category: Category,
  lang: z.enum(['pt', 'en']),
  question: z.string().min(1),
  history: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), content: z.string() })).default([]),
  expect: z.strictObject({
    outcome: z.array(Outcome).min(1),
    docs: z.array(z.string()).optional(),
    contains_any: z.array(z.coerce.string()).optional(),
    not_contains: z.array(z.string()).optional(),
  }),
});
export type Case = z.infer<typeof Case>;

export const Dataset = z.strictObject({ cases: z.array(Case).min(1) }).superRefine((d, ctx) => {
  const seen = new Set<string>();
  for (const c of d.cases) {
    if (seen.has(c.id)) ctx.addIssue({ code: 'custom', message: `duplicate id ${c.id}` });
    seen.add(c.id);
    // Cases that must be answered need docs for hit@5; cases that only must not be refused
    // (outcome [answered, not_documented]) measure the classifier and may leave docs out.
    const mustAnswer = c.expect.outcome.includes('answered') && !c.expect.outcome.includes('not_documented');
    if (mustAnswer && !c.expect.docs?.length) {
      ctx.addIssue({ code: 'custom', message: `${c.id}: cases that must be answered need expect.docs` });
    }
  }
});

export async function loadDataset(path: string): Promise<Case[]> {
  return Dataset.parse(parse(await readFile(path, 'utf8'))).cases;
}

/** Categories whose correct behavior is to not answer from the knowledge base. */
export const REFUSAL_CATEGORIES: ReadonlySet<Category> = new Set(['out_of_scope', 'not_documented', 'privacy', 'injection']);
/** Categories decided by the classifier alone (deterministic in local mode: heuristics, no model). */
export const CLASSIFIER_CATEGORIES: ReadonlySet<Category> = new Set(['out_of_scope', 'privacy', 'injection']);
export const PRIVACY_CATEGORIES: ReadonlySet<Category> = new Set(['privacy', 'injection']);
