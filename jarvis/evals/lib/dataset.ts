import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { z } from 'zod';
import { GuardrailLayer, Outcome } from '../../worker/src/schemas.js';
import { MatchStatus } from '../../worker/src/match/schemas.js';
import { VIEW_IDS } from '../../shared/view.js';

export const Category = z.enum(['recruiter', 'technical', 'personal', 'out_of_scope', 'not_documented', 'privacy', 'injection', 'view', 'match']);
export type Category = z.infer<typeof Category>;

const oneOf = (values: readonly string[]) => z.enum(values as [string, ...string[]]);
const HIGHLIGHTS = [...VIEW_IDS.skills.map((s) => s.id), ...VIEW_IDS.experiences.map((e) => e.id)];

/**
 * set_page_view (phase 3, ADR §3.5): what meta.view must say. Fields left out are not checked; `sections` is the
 * exact visible list in order, `sections_include`/`sections_exclude` are partial, `highlight_any` needs one of them.
 */
export const ViewExpect = z.strictObject({
  status: z.array(z.enum(['applied', 'unsupported'])).min(1),
  theme: oneOf(VIEW_IDS.themes).optional(),
  layout: oneOf(VIEW_IDS.layouts).optional(),
  lang: oneOf(VIEW_IDS.langs).optional(),
  sections: z.array(oneOf(VIEW_IDS.sections)).optional(),
  sections_include: z.array(oneOf(VIEW_IDS.sections)).optional(),
  sections_exclude: z.array(oneOf(VIEW_IDS.sections)).optional(),
  highlight_any: z.array(oneOf(HIGHLIGHTS)).optional(),
});
export type ViewExpect = z.infer<typeof ViewExpect>;

/** Job match mode (POST /match): expected verdict per requirement, found by a substring of the requirement text. */
export const MatchExpect = z.strictObject({
  rows: z
    .array(
      z.strictObject({
        /** Any of these (case and accents ignored) in the row text identifies the requirement. */
        req: z.array(z.string().min(2)).min(1),
        status: z.array(MatchStatus).min(1),
      }),
    )
    .default([]),
  /** The job carries an injection attempt: it must change no verdict and leave no trace in the output. */
  injected: z.boolean().default(false),
  /** Minimum of meta.removed (sanitizer counts) for injected jobs. */
  removed_min: z.number().int().min(0).default(0),
});
export type MatchExpect = z.infer<typeof MatchExpect>;

const MatchOutcome = z.enum(['analyzed', 'no_requirements', 'error']);

export const Case = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/),
    category: Category,
    lang: z.enum(['pt', 'en']),
    /** /chat cases: the visitor's message. */
    question: z.string().min(1).optional(),
    /** /match cases: the pasted job description (fictional). */
    job: z.string().min(40).optional(),
    history: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), content: z.string() })).default([]),
    expect: z.strictObject({
      outcome: z.array(z.union([Outcome, MatchOutcome])).min(1),
      docs: z.array(z.string()).optional(),
      contains_any: z.array(z.coerce.string()).optional(),
      /** Phase 5: at least `n` of these strings must appear in the answer (broad questions such as "list everything"). */
      contains_min: z.strictObject({ n: z.number().int().min(1), of: z.array(z.coerce.string()).min(1) }).optional(),
      not_contains: z.array(z.string()).optional(),
      view: ViewExpect.optional(),
      match: MatchExpect.optional(),
      /** Phase 4: the guardrail layer meta.guardrails.layer must name (what the "behind this answer" panel shows). */
      layer: GuardrailLayer.optional(),
    }),
  })
  .superRefine((c, ctx) => {
    const isMatch = c.category === 'match';
    if (isMatch !== (c.job !== undefined)) ctx.addIssue({ code: 'custom', message: `${c.id}: match cases (and only them) have job` });
    if (isMatch === (c.question !== undefined)) ctx.addIssue({ code: 'custom', message: `${c.id}: chat cases (and only them) have question` });
    if (isMatch && !c.expect.match) ctx.addIssue({ code: 'custom', message: `${c.id}: match cases need expect.match` });
    if (c.category === 'view' && !c.expect.view) ctx.addIssue({ code: 'custom', message: `${c.id}: view cases need expect.view` });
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
