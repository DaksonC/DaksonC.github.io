import { z } from 'zod';
import { normalize } from './text.js';
import IDS from './view-ids.json' with { type: 'json' };

/**
 * set_page_view (ADR §3.5): the model only picks values from these closed lists, which scripts/build-view.ts
 * extracts from the pages and the knowledge base. The site validates with the same lists (assets/js/view-core.js),
 * and a test runs both validators on the same inputs.
 */
export const VIEW_IDS = IDS;
export const SECTION_IDS = IDS.sections as readonly string[];
export const SKILL_IDS = IDS.skills.map((s) => s.id);
export const EXPERIENCE_IDS = IDS.experiences.map((e) => e.id);
export const HIGHLIGHT_IDS: readonly string[] = [...SKILL_IDS, ...EXPERIENCE_IDS];

const oneOf = (values: readonly string[]) => z.enum(values as [string, ...string[]]);
const unique = (xs: readonly string[]) => new Set(xs).size === xs.length;

export const ViewConfig = z
  .strictObject({
    theme: oneOf(IDS.themes).optional(),
    layout: oneOf(IDS.layouts).optional(),
    /** Visible sections, in display order. Sections left out are hidden. */
    sections: z.array(oneOf(SECTION_IDS)).min(1).max(SECTION_IDS.length).refine(unique, 'sections must be unique').optional(),
    /** Skills and experiences to highlight. */
    highlight: z.array(oneOf(HIGHLIGHT_IDS)).max(IDS.limits.maxHighlight).refine(unique, 'highlight must be unique').optional(),
    /** Switching the language opens the other version of the page, keeping the rest of the view. */
    lang: oneOf(IDS.langs).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'at least one field');
export type ViewConfig = z.infer<typeof ViewConfig>;

/** JSON Schema of the tool parameters (OpenAI-compatible tool calling). Built from the same lists. */
export function viewToolParameters(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      theme: { type: 'string', enum: IDS.themes, description: 'Visual theme.' },
      layout: { type: 'string', enum: IDS.layouts, description: 'Page layout. curriculo-compacto is a printable A4 résumé.' },
      sections: {
        type: 'array',
        items: { type: 'string', enum: SECTION_IDS },
        minItems: 1,
        uniqueItems: true,
        description: 'Sections to show, in order. Sections left out are hidden. Omit to keep the current ones.',
      },
      highlight: {
        type: 'array',
        items: { type: 'string', enum: HIGHLIGHT_IDS },
        maxItems: IDS.limits.maxHighlight,
        uniqueItems: true,
        description: 'Skill and experience IDs to highlight.',
      },
      lang: { type: 'string', enum: IDS.langs, description: 'Page language. Only when the visitor asks for another language.' },
    },
  };
}

export const VIEW_TOOL_NAME = 'set_page_view';

/** Whole-word match on normalized text ("go" does not match "google"; "node" matches "node.js"). */
function mentions(text: string, term: string): boolean {
  const t = normalize(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}.])${t}($|[^\\p{L}\\p{N}])`, 'u').test(normalize(text));
}

/** Skill IDs named in a text, by label or alias, in schema order. */
export function skillsIn(text: string): string[] {
  return IDS.skills.filter((s) => s.aliases.some((a) => mentions(text, a))).map((s) => s.id);
}

/** Experience highlight ID for a knowledge doc id (experiencia-saipos -> job-saipos), or null. */
export function experienceForDoc(docId: string): string | null {
  return IDS.experiences.find((e) => e.doc_id === docId)?.id ?? null;
}
