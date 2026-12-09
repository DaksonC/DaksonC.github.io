import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// A workflow GitHub cannot parse never runs: the PR shows no checks and the manual deploy disappears.
// Phase 5 shipped one ("run: ... echo "kb:status skipped: ..."" is a mapping inside a plain scalar).
const DIR = join(import.meta.dirname, '..', '..', '..', '.github', 'workflows');

describe('GitHub workflows', () => {
  for (const file of readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f))) {
    it(`${file} is valid YAML with jobs`, () => {
      const doc = parse(readFileSync(join(DIR, file), 'utf8'), { strict: true, uniqueKeys: true }) as { jobs?: unknown };
      expect(doc && typeof doc === 'object' && doc.jobs).toBeTruthy();
    });
  }
});
