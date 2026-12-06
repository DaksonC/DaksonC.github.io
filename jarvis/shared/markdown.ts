import { z } from 'zod';

export const FrontMatterSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, 'id must be kebab-case'),
  lang: z.enum(['pt', 'en']),
  section: z.string().min(1),
  title: z.string().min(1),
  source_url: z.url().refine((u) => u.startsWith('https://daksonc.github.io/'), 'source_url must point to the site'),
});
export type FrontMatter = z.infer<typeof FrontMatterSchema>;

export interface ParsedDoc {
  meta: FrontMatter;
  body: string;
}

/**
 * Parses the `---` front matter block (flat `key: value` pairs only, which is all the knowledge base uses)
 * and validates it. Throws with the file path on any problem.
 */
export function parseDoc(raw: string, path: string): ParsedDoc {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) throw new Error(`${path}: missing front matter`);
  const fields: Record<string, string> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) throw new Error(`${path}: invalid front matter line: ${line}`);
    fields[kv[1]!] = kv[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  const parsed = FrontMatterSchema.safeParse(fields);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`${path}: invalid front matter (${issues})`);
  }
  return { meta: parsed.data, body: match[2]! };
}

/** Removes HTML comments, so TODO(Cruz) notes and editor remarks are never indexed or answered. */
export function stripHtmlComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, '');
}
